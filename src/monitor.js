// The Social Orbis engine: discover campaign videos -> refresh views -> detect milestones -> alert.
import {
  accountsForPlatform,
  inCampaignWindow,
  isCampaignActive,
  matchesCampaignContent,
} from './campaigns.js';
import { normalizeHandle, videoKey } from './platforms.js';
import { resolveVideoUrl } from './url.js';

const HOUR = 3600_000;
const DAY = 24 * HOUR;

export const DEFAULT_MONITOR_CONFIG = {
  recentLimit: 15, // videos fetched per account per check
  lookbackDays: 14, // only discover videos published within this window
  trackDays: 30, // keep refreshing a video this long after it was published
  backfillAlertHours: 48, // a video first seen already past 10K alerts only if published this recently
  maxAlertsPerTick: 10, // cap per cycle so a backlog never floods the channel
  maxSendAttempts: 10,
  snapshotRetentionDays: 35,
  intervalsMinutes: { youtube: 15, instagram: 60, tiktok: 60 },
};

export class Monitor {
  constructor({ store, campaigns, providers, notifier, config = {}, logger = console, now = () => new Date() }) {
    this.store = store;
    this.providers = providers;
    this.notifier = notifier;
    this.logger = logger;
    this.now = now;
    this.config = {
      ...DEFAULT_MONITOR_CONFIG,
      ...config,
      intervalsMinutes: { ...DEFAULT_MONITOR_CONFIG.intervalsMinutes, ...config.intervalsMinutes },
    };
    this.setCampaigns(campaigns);
    this.lastRun = new Map();
    this.state = { lastTickAt: null, lastResult: null, lastErrors: [] };
    this.queue = Promise.resolve();
    this.busy = false;
    this.timer = null;
  }

  setCampaigns(campaigns) {
    this.campaigns = campaigns;
    this.campaignsById = new Map(campaigns.map((c) => [c.id, c]));
  }

  /** Serialise every mutation so a slash command can never race a scheduled tick (no double alerts). */
  #exclusive(fn) {
    const run = this.queue.then(async () => {
      this.busy = true;
      try {
        return await fn();
      } finally {
        this.busy = false;
      }
    });
    this.queue = run.catch(() => {});
    return run;
  }

  // ------------------------------------------------------------------ scheduling

  start() {
    const minutes = Math.max(1, Math.min(...Object.values(this.config.intervalsMinutes)));
    const loop = async () => {
      if (!this.busy) {
        try {
          await this.tick();
        } catch (err) {
          this.logger.error('[monitor] tick crashed:', err);
        }
      }
      this.timer = setTimeout(loop, minutes * 60_000);
    };
    this.logger.info(`[monitor] started, checking every ${minutes} min`);
    loop();
  }

  stop() {
    clearTimeout(this.timer);
    this.timer = null;
  }

  /** Resolves once any in-flight cycle / command has finished. */
  idle() {
    return this.queue;
  }

  #isDue(platform, nowMs) {
    const last = this.lastRun.get(platform);
    const every = (this.config.intervalsMinutes[platform] ?? 15) * 60_000;
    // 10s slack so jittery timers don't skip a cycle.
    return last == null || nowMs - last >= every - 10_000;
  }

  // ------------------------------------------------------------------ main cycle

  /** One monitoring cycle. `force` ignores per-platform intervals. */
  tick({ force = false } = {}) {
    return this.#exclusive(() => this.#tick(force));
  }

  async #tick(force) {
    const nowDate = this.now();
    const nowMs = nowDate.getTime();
    const ctx = {
      now: nowDate.toISOString(),
      nowMs,
      touched: new Set(),
      fresh: new Set(),
      errors: [],
      result: { discovered: 0, refreshed: 0, alertsQueued: 0, alertsSent: 0, platforms: [] },
    };

    const retired = this.store.retireOlderThan(new Date(nowMs - this.config.trackDays * DAY).toISOString());
    if (retired) this.logger.info(`[monitor] stopped tracking ${retired} video(s) older than ${this.config.trackDays} days`);

    for (const [platform, provider] of Object.entries(this.providers)) {
      if (!provider?.enabled) continue;
      if (!force && !this.#isDue(platform, nowMs)) continue;
      this.lastRun.set(platform, nowMs);
      ctx.result.platforms.push(platform);
      await this.#discover(platform, provider, ctx);
      await this.#refresh(platform, provider, ctx);
    }

    for (const key of ctx.touched) this.#evaluate(key, ctx);
    await this.#flushAlerts(ctx);

    if (nowMs - (this.store.getMeta('last_prune') ?? 0) > DAY) {
      this.store.pruneSnapshots(new Date(nowMs - this.config.snapshotRetentionDays * DAY).toISOString());
      this.store.setMeta('last_prune', nowMs);
    }

    this.state = { lastTickAt: ctx.now, lastResult: ctx.result, lastErrors: ctx.errors };
    for (const e of ctx.errors) this.logger.warn(`[monitor] ${e}`);
    const r = ctx.result;
    if (r.platforms.length || r.alertsSent) {
      this.logger.info(`[monitor] checked ${r.platforms.join(', ') || '-'}: ${r.discovered} new, ${r.refreshed} refreshed, ${r.alertsSent} alert(s) sent`);
    }
    return { ...ctx.result, errors: ctx.errors };
  }

  /** Find recently published campaign videos on each watched account. */
  async #discover(platform, provider, ctx) {
    const accounts = accountsForPlatform(this.campaigns, platform, new Date(ctx.nowMs));
    if (accounts.length === 0) return;
    const handles = [...new Map(accounts.map((a) => [a.handleKey, a.handle])).values()];

    let results;
    try {
      results = await provider.fetchRecent(handles, { limit: this.config.recentLimit });
    } catch (err) {
      ctx.errors.push(`${platform} discovery failed: ${err.message}`);
      return;
    }

    const lookbackCutoff = ctx.nowMs - this.config.lookbackDays * DAY;
    for (const { handle, videos, error } of results) {
      if (error) {
        ctx.errors.push(`${platform} @${normalizeHandle(handle)}: ${error.message}`);
        continue;
      }
      const owners = accounts.filter((a) => a.handleKey === normalizeHandle(handle));
      for (const v of videos) {
        const key = videoKey(platform, v.videoId);
        const existing = this.store.getVideo(key);
        if (existing) {
          if (!existing.tracking) continue; // untracked or retired
          this.store.updateVideoStats(key, v, ctx.now);
          ctx.touched.add(key);
          continue;
        }
        const published = Date.parse(v.publishedAt);
        if (Number.isFinite(published) && published < lookbackCutoff) continue;
        const owner = owners.find((o) => inCampaignWindow(o.campaign, v.publishedAt) && matchesCampaignContent(o.campaign, v));
        if (!owner) continue;

        this.store.insertVideo({
          ...v,
          key,
          campaignId: owner.campaign.id,
          creatorName: owner.creator.name,
          creatorHandle: handle,
          source: 'discovered',
        }, ctx.now);
        this.store.updateVideoStats(key, v, ctx.now);
        ctx.touched.add(key);
        ctx.fresh.add(key);
        ctx.result.discovered++;
        this.logger.info(`[monitor] new ${platform} video for ${owner.campaign.id}: "${v.title}" by ${owner.creator.name} (${v.views} views)`);
      }
    }
  }

  /** Refresh tracked videos that discovery didn't already cover (older uploads, manual adds). */
  async #refresh(platform, provider, ctx) {
    const stale = this.store.trackedVideos(platform).filter((v) => !ctx.touched.has(v.key));
    if (stale.length === 0) return;
    let fresh;
    try {
      fresh = await provider.fetchByRefs(stale.map((v) => ({ videoId: v.video_id, url: v.url })));
    } catch (err) {
      ctx.errors.push(`${platform} refresh failed: ${err.message}`);
      return;
    }
    const byId = new Map(fresh.map((f) => [String(f.videoId), f]));
    for (const v of stale) {
      const f = byId.get(String(v.video_id));
      if (!f) {
        this.store.setVideoError(v.key, 'not returned by platform (deleted or private?)', ctx.now);
        continue;
      }
      this.store.updateVideoStats(v.key, f, ctx.now);
      ctx.touched.add(v.key);
      ctx.result.refreshed++;
    }
  }

  /**
   * Claim any newly reached milestones. Only the highest one is announced; lower ones
   * crossed in the same jump are recorded as "skipped" so they never alert later.
   */
  #evaluate(key, ctx) {
    const video = this.store.getVideo(key);
    const campaign = video && this.campaignsById.get(video.campaign_id);
    if (!video?.tracking || !campaign) return;

    const claimed = this.store.alertMilestones(key);
    const reached = campaign.milestones.filter((m) => video.views >= m && !claimed.has(m));
    if (reached.length === 0) return;

    // A video we're seeing for the first time that's already past the milestone and isn't
    // recent (e.g. first deployment, creator added mid-campaign) is recorded silently.
    const published = Date.parse(video.published_at ?? video.first_seen_at);
    const stale = ctx.fresh.has(key) && Number.isFinite(published) && ctx.nowMs - published > this.config.backfillAlertHours * HOUR;
    const top = reached.at(-1);

    for (const m of reached) {
      const status = stale ? 'seeded' : m === top ? 'pending' : 'skipped';
      if (this.store.reserveAlert(key, m, video.views, status, ctx.now) && status === 'pending') {
        ctx.result.alertsQueued++;
        this.logger.info(`[monitor] ${key} crossed ${m} views (${video.views}); alert queued`);
      }
    }
    if (stale) this.logger.info(`[monitor] ${key} was already past ${top} when first seen; recorded without alert`);
  }

  /** Send queued alerts. Failed sends stay queued and are retried next cycle. */
  async #flushAlerts(ctx) {
    const pending = this.store.pendingAlerts(this.config.maxSendAttempts).slice(0, this.config.maxAlertsPerTick);
    for (const a of pending) {
      const video = this.store.getVideo(a.video_key);
      const campaign = video && this.campaignsById.get(video.campaign_id);
      try {
        const sent = await this.notifier.sendViralAlert({ video, campaign, milestone: a.milestone, reachedAt: a.reached_at });
        this.store.markAlertSent(a.video_key, a.milestone, sent ?? {}, new Date().toISOString());
        ctx.result.alertsSent++;
      } catch (err) {
        this.store.markAlertFailed(a.video_key, a.milestone, err.message);
        ctx.errors.push(`alert for ${a.video_key} @ ${a.milestone} failed (attempt ${a.attempts + 1}): ${err.message}`);
      }
    }
  }

  // ------------------------------------------------------------------ manual tracking

  /** Add a video by URL to a campaign. Returns the stored video row. */
  trackUrl({ url, campaignId, creatorName }) {
    return this.#exclusive(async () => {
      const campaign = this.campaignsById.get(campaignId);
      if (!campaign) throw new Error(`Unknown campaign "${campaignId}"`);
      if (!isCampaignActive(campaign, this.now())) throw new Error(`Campaign "${campaign.name}" is not active`);

      const parsed = await resolveVideoUrl(url);
      if (!parsed?.videoId) throw new Error('Unsupported or unrecognised video URL (YouTube, Instagram and TikTok links are supported)');
      const provider = this.providers[parsed.platform];
      if (!provider?.enabled) throw new Error(`${parsed.platform} monitoring isn't configured (missing API credentials)`);

      const key = videoKey(parsed.platform, parsed.videoId);
      const existing = this.store.getVideo(key);
      if (existing) {
        this.store.setTracking(key, true);
        return { video: this.store.getVideo(key), created: false };
      }

      const [fresh] = await provider.fetchByRefs([{ videoId: parsed.videoId, url: parsed.url }]);
      if (!fresh) throw new Error('Could not fetch that video (is it public?)');

      const nowDate = this.now();
      const ctx = {
        now: nowDate.toISOString(),
        nowMs: nowDate.getTime(),
        touched: new Set([key]),
        fresh: new Set([key]),
        errors: [],
        result: { alertsQueued: 0, alertsSent: 0 },
      };
      this.store.insertVideo({
        ...fresh,
        key,
        url: fresh.url ?? parsed.url,
        campaignId,
        creatorName: creatorName || fresh.authorName,
        creatorHandle: fresh.authorHandle,
        source: 'manual',
      }, ctx.now);
      this.store.updateVideoStats(key, fresh, ctx.now);
      this.#evaluate(key, ctx);
      await this.#flushAlerts(ctx);
      return { video: this.store.getVideo(key), created: true, alertsSent: ctx.result.alertsSent };
    });
  }

  untrackUrl(url) {
    return this.#exclusive(async () => {
      const parsed = await resolveVideoUrl(url);
      if (!parsed?.videoId) return false;
      return this.store.setTracking(videoKey(parsed.platform, parsed.videoId), false);
    });
  }
}
