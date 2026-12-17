import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS videos (
  key             TEXT PRIMARY KEY,          -- "<platform>:<videoId>"
  platform        TEXT NOT NULL,
  video_id        TEXT NOT NULL,
  campaign_id     TEXT NOT NULL,
  creator_name    TEXT,
  creator_handle  TEXT,
  title           TEXT,
  url             TEXT NOT NULL,
  thumbnail_url   TEXT,
  published_at    TEXT,
  views           INTEGER NOT NULL DEFAULT 0,
  likes           INTEGER,
  comments        INTEGER,
  source          TEXT NOT NULL DEFAULT 'discovered',  -- discovered | manual
  tracking        INTEGER NOT NULL DEFAULT 1,
  first_seen_at   TEXT NOT NULL,
  last_checked_at TEXT,
  last_error      TEXT
);
CREATE INDEX IF NOT EXISTS idx_videos_tracking ON videos (tracking, platform);
CREATE INDEX IF NOT EXISTS idx_videos_published ON videos (published_at);

CREATE TABLE IF NOT EXISTS snapshots (
  video_key TEXT NOT NULL,
  taken_at  TEXT NOT NULL,
  views     INTEGER NOT NULL,
  likes     INTEGER,
  comments  INTEGER,
  PRIMARY KEY (video_key, taken_at)
);

-- One row per (video, milestone). The primary key is the duplicate-alert guard:
-- a milestone can only ever be reserved once, even across restarts.
CREATE TABLE IF NOT EXISTS alerts (
  video_key      TEXT NOT NULL,
  milestone      INTEGER NOT NULL,
  status         TEXT NOT NULL,            -- pending | sent | skipped | seeded
  views_at_reach INTEGER NOT NULL,
  reached_at     TEXT NOT NULL,
  sent_at        TEXT,
  channel_id     TEXT,
  message_id     TEXT,
  attempts       INTEGER NOT NULL DEFAULT 0,
  last_error     TEXT,
  PRIMARY KEY (video_key, milestone)
);
CREATE INDEX IF NOT EXISTS idx_alerts_status ON alerts (status);

CREATE TABLE IF NOT EXISTS kv (
  key   TEXT PRIMARY KEY,
  value TEXT
);
`;

export class Store {
  constructor(path = ':memory:') {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
    this.db.exec(SCHEMA);
    this.stmts = new Map();
  }

  #q(sql) {
    let s = this.stmts.get(sql);
    if (!s) {
      s = this.db.prepare(sql);
      this.stmts.set(sql, s);
    }
    return s;
  }

  close() {
    this.db.close();
  }

  // ---------- key/value ----------
  getMeta(key) {
    const row = this.#q('SELECT value FROM kv WHERE key = ?').get(key);
    return row ? JSON.parse(row.value) : undefined;
  }

  setMeta(key, value) {
    this.#q('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, JSON.stringify(value));
  }

  // ---------- videos ----------
  getVideo(key) {
    return this.#q('SELECT * FROM videos WHERE key = ?').get(key);
  }

  /** Insert a newly discovered / manually added video. */
  insertVideo(v, now) {
    this.#q(`
      INSERT INTO videos (key, platform, video_id, campaign_id, creator_name, creator_handle, title, url,
                          thumbnail_url, published_at, views, likes, comments, source, first_seen_at, last_checked_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(key) DO NOTHING`).run(
      v.key, v.platform, v.videoId, v.campaignId, v.creatorName ?? null, v.creatorHandle ?? null,
      v.title ?? null, v.url, v.thumbnailUrl ?? null, v.publishedAt ?? null,
      v.views ?? 0, v.likes ?? null, v.comments ?? null, v.source ?? 'discovered', now, now,
    );
  }

  /**
   * Update stats from a fresh fetch. Views never go backwards (platforms sometimes
   * report a lower count briefly); metadata is refreshed when the platform supplies it.
   */
  updateVideoStats(key, v, now) {
    this.#q(`
      UPDATE videos SET
        views = MAX(views, ?),
        likes = COALESCE(?, likes),
        comments = COALESCE(?, comments),
        title = COALESCE(?, title),
        thumbnail_url = COALESCE(?, thumbnail_url),
        published_at = COALESCE(published_at, ?),
        creator_name = COALESCE(creator_name, ?),
        last_checked_at = ?,
        last_error = NULL
      WHERE key = ?`).run(
      v.views ?? 0, v.likes ?? null, v.comments ?? null, v.title ?? null, v.thumbnailUrl ?? null,
      v.publishedAt ?? null, v.authorName ?? null, now, key,
    );
    this.#q('INSERT OR IGNORE INTO snapshots (video_key, taken_at, views, likes, comments) VALUES (?, ?, ?, ?, ?)')
      .run(key, now, v.views ?? 0, v.likes ?? null, v.comments ?? null);
  }

  setVideoError(key, message, now) {
    this.#q('UPDATE videos SET last_error = ?, last_checked_at = ? WHERE key = ?').run(String(message).slice(0, 500), now, key);
  }

  setTracking(key, tracking) {
    return this.#q('UPDATE videos SET tracking = ? WHERE key = ?').run(tracking ? 1 : 0, key).changes > 0;
  }

  trackedVideos(platform) {
    return platform
      ? this.#q('SELECT * FROM videos WHERE tracking = 1 AND platform = ?').all(platform)
      : this.#q('SELECT * FROM videos WHERE tracking = 1').all();
  }

  /** Stop tracking videos published (or first seen) before the cutoff. Returns count. */
  retireOlderThan(cutoffIso) {
    return this.#q(`UPDATE videos SET tracking = 0
                    WHERE tracking = 1 AND COALESCE(published_at, first_seen_at) < ?`).run(cutoffIso).changes;
  }

  latestVideos({ campaignId, platform, limit = 10 } = {}) {
    const where = ['1 = 1'];
    const args = [];
    if (campaignId) { where.push('campaign_id = ?'); args.push(campaignId); }
    if (platform) { where.push('platform = ?'); args.push(platform); }
    return this.db.prepare(`SELECT * FROM videos WHERE ${where.join(' AND ')}
                            ORDER BY COALESCE(published_at, first_seen_at) DESC LIMIT ?`).all(...args, limit);
  }

  /** Videos ranked by views gained in the last `hours` (traction). */
  trending({ hours = 24, limit = 10, nowIso }) {
    const since = new Date(new Date(nowIso).getTime() - hours * 3600_000).toISOString();
    return this.#q(`
      SELECT v.*, v.views - COALESCE(
               (SELECT s.views FROM snapshots s WHERE s.video_key = v.key AND s.taken_at <= ? ORDER BY s.taken_at DESC LIMIT 1),
               (SELECT s.views FROM snapshots s WHERE s.video_key = v.key ORDER BY s.taken_at ASC LIMIT 1),
               v.views) AS gained
      FROM videos v
      WHERE v.tracking = 1
      ORDER BY gained DESC, v.views DESC
      LIMIT ?`).all(since, limit);
  }

  pruneSnapshots(beforeIso) {
    return this.#q('DELETE FROM snapshots WHERE taken_at < ?').run(beforeIso).changes;
  }

  // ---------- alerts ----------
  alertMilestones(key) {
    return new Set(this.#q('SELECT milestone FROM alerts WHERE video_key = ?').all(key).map((r) => r.milestone));
  }

  /** Atomically claim a milestone. Returns false if it was already claimed. */
  reserveAlert(key, milestone, views, status, now) {
    return this.#q(`INSERT OR IGNORE INTO alerts (video_key, milestone, status, views_at_reach, reached_at)
                    VALUES (?, ?, ?, ?, ?)`).run(key, milestone, status, views, now).changes === 1;
  }

  pendingAlerts(maxAttempts) {
    return this.#q(`SELECT * FROM alerts WHERE status = 'pending' AND attempts < ?
                    ORDER BY reached_at ASC, milestone ASC`).all(maxAttempts);
  }

  markAlertSent(key, milestone, { channelId, messageId }, now) {
    this.#q(`UPDATE alerts SET status = 'sent', sent_at = ?, channel_id = ?, message_id = ?, attempts = attempts + 1, last_error = NULL
             WHERE video_key = ? AND milestone = ?`).run(now, channelId ?? null, messageId ?? null, key, milestone);
  }

  markAlertFailed(key, milestone, error) {
    this.#q(`UPDATE alerts SET attempts = attempts + 1, last_error = ? WHERE video_key = ? AND milestone = ?`)
      .run(String(error).slice(0, 500), key, milestone);
  }

  recentAlerts(limit = 10) {
    return this.#q(`SELECT a.*, v.title, v.creator_name, v.platform, v.url, v.views
                    FROM alerts a JOIN videos v ON v.key = a.video_key
                    WHERE a.status = 'sent' ORDER BY a.sent_at DESC LIMIT ?`).all(limit);
  }

  stats() {
    const one = (sql) => this.#q(sql).get();
    return {
      videos: one('SELECT COUNT(*) AS n FROM videos').n,
      tracking: one('SELECT COUNT(*) AS n FROM videos WHERE tracking = 1').n,
      alertsSent: one("SELECT COUNT(*) AS n FROM alerts WHERE status = 'sent'").n,
      alertsPending: one("SELECT COUNT(*) AS n FROM alerts WHERE status = 'pending'").n,
      byPlatform: this.#q('SELECT platform, COUNT(*) AS n FROM videos WHERE tracking = 1 GROUP BY platform').all(),
    };
  }
}
