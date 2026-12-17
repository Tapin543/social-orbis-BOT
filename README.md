# 🛰️ Social Orbis: Viral Campaign Tracker

A Discord bot that watches campaign creators on YouTube, Instagram and TikTok, tracks the views on every
new campaign video, and posts a **🚨 VIRAL ALERT** to a dedicated channel the moment an Invo video
crosses **10,000 views**. Nobody has to post anything by hand.

![Alert preview](docs/alert-preview.png)

## How it works

```
 every 15–60 min           ┌──────────────┐        ┌──────────────┐        ┌───────────────────┐
 per platform  ──────────► │  1. Discover │ ─────► │ 2. Refresh   │ ─────► │ 3. Milestones     │
                           │ recent posts │        │ view counts  │        │ ≥ 10K? claim once │
                           └──────────────┘        └──────────────┘        └─────────┬─────────┘
                                                                                     ▼
                                                                         ┌───────────────────────┐
                                                                         │ 4. Post embed to      │
                                                                         │    #social-orbis      │
                                                                         └───────────────────────┘
```

1. **Discover:** for each active campaign, fetch the latest uploads from every creator account and keep
   the ones that are (a) published inside the campaign window and (b) match the campaign's keywords or hashtags
   (e.g. mention "Invo"). Off-topic uploads from the same creator are ignored.
2. **Refresh:** every tracked video's views are re-checked on each cycle and stored as a snapshot,
   which powers the "gaining traction" ranking. Tracking continues after 10K, for `TRACK_DAYS` (default 30)
   after publishing.
3. **Detect:** when a video's views are **≥ 10,000** (or a higher configured milestone), the
   `(video, milestone)` pair is written to SQLite under a primary key. That row *is* the duplicate guard,
   so the same milestone can never alert twice, even across restarts or overlapping checks.
4. **Alert:** the embed is posted to the dedicated channel with `@everyone` and a 🔥 reaction. If Discord
   is unreachable, the alert stays queued and retries on the next cycle.

### Reliability rules
| Situation | Behaviour |
|---|---|
| Video hits exactly 10,000 | Alerts (threshold is `>=`) |
| Video jumps 9K → 60K with milestones 10K/50K | One alert, for 50K; 10K is recorded as skipped |
| Bot restarts | Alert history is in SQLite, so nothing re-alerts |
| First deploy, or a creator is added mid-campaign, and their *old* video is already at 40K | Recorded silently: only videos published within `BACKFILL_ALERT_HOURS` (48h) alert on first sight |
| Discord send fails | Stays queued, retried each cycle (up to 10 attempts) |
| One platform's API errors | Logged and shown in `/orbis status`; other platforms keep working |
| Invo campaign configured with a milestone below 10K | Dropped at startup with a warning; 10K is the enforced minimum |

## Setup

### 1. Discord bot
1. https://discord.com/developers/applications → **New Application** → **Bot** → copy the token.
2. **OAuth2 → URL Generator**: scopes `bot` + `applications.commands`; permissions
   **View Channels, Send Messages, Embed Links, Add Reactions, Mention Everyone**
   (+ **Manage Channels** if you want the bot to create `#social-orbis` itself).
3. Open the generated URL and add the bot to your server.

No privileged intents are needed.

### 2. Platform credentials
| Platform | What you need | Notes |
|---|---|---|
| YouTube | `YOUTUBE_API_KEY`: Google Cloud → enable *YouTube Data API v3* → API key | ~2 quota units per creator per check; the default 10K/day quota covers ~50 creators at 15-min polling |
| Instagram, TikTok | `APIFY_TOKEN` from apify.com | Neither platform's official API exposes view counts for other people's videos, so these use Apify's maintained scrapers (paid per run, hence the 60-min default) |

Platforms without credentials are simply skipped.

### 3. Configure campaigns
Edit `config/campaigns.json`:

```json
{
  "campaigns": [
    {
      "id": "invo-creator-program",
      "name": "Invo Creator Program",
      "brand": "Invo",
      "startDate": "2026-12-01",
      "milestones": [10000, 50000, 100000],
      "match": { "keywords": ["invo"], "hashtags": ["invo", "invopartner"] },
      "creators": [
        { "name": "Chanyoung Woo", "youtube": "@chanyoungwoo", "tiktok": "chanyoungwoo" },
        { "name": "Samir Atta", "instagram": "samiratta" }
      ]
    }
  ]
}
```

* Any campaign whose `brand`, `name` or `id` contains **Invo** gets a hard 10,000-view minimum.
* `match` is optional: leave it out to treat *every* new video from those creators as a campaign video.
* `milestones` beyond 10K are optional extras (each alerts once).
* YouTube accepts `@handle` or a `UC…` channel id.

### 4. Run
```bash
cp .env.example .env    # then fill in DISCORD_TOKEN, DISCORD_GUILD_ID, YOUTUBE_API_KEY, APIFY_TOKEN
```
```bash
npm install
```
```bash
npm start
```

On startup the bot uses `DISCORD_ALERT_CHANNEL_ID`, or finds/creates `#social-orbis` in `DISCORD_GUILD_ID`,
registers `/orbis`, runs a first check immediately, then keeps polling.

Try it with no keys at all:
```bash
npm run demo     # simulated videos crossing 10K; prints the exact alert payloads
```
```bash
npm test         # 22 tests: milestones, dedupe, retries, matching, embeds, URL parsing
```

### Docker / hosting
```bash
docker build -t social-orbis .
```
```bash
docker run -d --env-file .env -v orbis-data:/data -v "$PWD/config:/app/config" social-orbis
```
Keep `/data` on a persistent volume. It holds the alert history that prevents duplicates.

## Slash commands
| Command | Who | What |
|---|---|---|
| `/orbis latest [campaign] [platform] [limit]` | everyone | Latest campaign videos with views (🚨 marks the ones past 10K) |
| `/orbis trending [hours]` | everyone | Videos gaining the most views in the window |
| `/orbis campaigns` | everyone | Campaigns, milestones, creators, matching rules |
| `/orbis status` | everyone | Last check, tracked videos, alerts sent/queued, platform health, recent errors |
| `/orbis track <url> <campaign> [creator]` | Manage Server | Add a video the discovery missed (e.g. a collab on another account) |
| `/orbis untrack <url>` | Manage Server | Stop tracking a video |
| `/orbis check` | Manage Server | Run a check right now |

## Configuration reference
See `.env.example`. Key knobs: `YOUTUBE_POLL_MINUTES` (15), `INSTAGRAM_POLL_MINUTES` / `TIKTOK_POLL_MINUTES` (60),
`LOOKBACK_DAYS` (14), `TRACK_DAYS` (30), `BACKFILL_ALERT_HOURS` (48), `MAX_ALERTS_PER_CHECK` (10),
`ALERT_MENTION` (`@everyone`, `@here`, `<@&roleId>` or empty), `ALERT_REACTION` (🔥), `DRY_RUN`.

## Project layout
```
src/
  index.js          entry point: Discord client, channel setup, command registration
  monitor.js        discovery → refresh → milestone detection → alert queue
  db.js             SQLite (node:sqlite): videos, view snapshots, alerts (dedupe), kv cache
  campaigns.js      config validation, Invo 10K minimum, content matching
  embeds.js         VIRAL ALERT embed + /orbis list embeds
  notifier.js       posts to Discord (or console in dry-run), finds/creates #social-orbis
  commands.js       /orbis slash commands
  providers/        youtube.js (Data API v3), apify.js (Instagram, TikTok), mock.js
```

Requires Node.js 22.13+ (uses the built-in `node:sqlite`, so there are no native modules to compile).
