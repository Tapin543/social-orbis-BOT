import 'dotenv/config';
import { resolve } from 'node:path';

const num = (name, fallback) => {
  const raw = process.env[name];
  if (raw == null || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) throw new Error(`${name} must be a non-negative number (got "${raw}")`);
  return n;
};
const str = (name, fallback = null) => process.env[name]?.trim() || fallback;
const bool = (name, fallback = false) => {
  const raw = process.env[name]?.trim().toLowerCase();
  return raw ? ['1', 'true', 'yes', 'on'].includes(raw) : fallback;
};

export function loadConfig() {
  return {
    discordToken: str('DISCORD_TOKEN'),
    guildId: str('DISCORD_GUILD_ID'),
    alertChannelId: str('DISCORD_ALERT_CHANNEL_ID'),
    alertChannelName: str('ALERT_CHANNEL_NAME', 'social-orbis'),
    alertMention: str('ALERT_MENTION', '@everyone'),
    alertReaction: str('ALERT_REACTION', '🔥'),
    dryRun: bool('DRY_RUN', false),

    campaignsFile: resolve(str('CAMPAIGNS_FILE', './config/campaigns.json')),
    databasePath: resolve(str('DATABASE_PATH', './data/social-orbis.db')),

    youtubeApiKey: str('YOUTUBE_API_KEY'),
    apifyToken: str('APIFY_TOKEN'),
    apifyInstagramActor: str('APIFY_INSTAGRAM_ACTOR', 'apify/instagram-reel-scraper'),
    apifyInstagramPostActor: str('APIFY_INSTAGRAM_POST_ACTOR', 'apify/instagram-scraper'),
    apifyTikTokActor: str('APIFY_TIKTOK_ACTOR', 'clockworks/tiktok-scraper'),

    monitor: {
      recentLimit: num('RECENT_VIDEOS_PER_ACCOUNT', 15),
      lookbackDays: num('LOOKBACK_DAYS', 14),
      trackDays: num('TRACK_DAYS', 30),
      backfillAlertHours: num('BACKFILL_ALERT_HOURS', 48),
      maxAlertsPerTick: num('MAX_ALERTS_PER_CHECK', 10),
      intervalsMinutes: {
        youtube: num('YOUTUBE_POLL_MINUTES', 15),
        instagram: num('INSTAGRAM_POLL_MINUTES', 60),
        tiktok: num('TIKTOK_POLL_MINUTES', 60),
      },
    },
  };
}
