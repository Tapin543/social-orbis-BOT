// YouTube Data API v3 provider.
// Quota per check: 1 unit per creator (uploads playlist) + 1 unit per 50 videos refreshed.
import { normalizeHandle } from '../platforms.js';

const API = 'https://www.googleapis.com/youtube/v3';

export class YouTubeProvider {
  platform = 'youtube';

  constructor({ apiKey, store, fetchImpl = fetch }) {
    this.apiKey = apiKey;
    this.store = store;
    this.fetch = fetchImpl;
  }

  get enabled() {
    return Boolean(this.apiKey);
  }

  async #get(path, params) {
    const url = new URL(`${API}/${path}`);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    url.searchParams.set('key', this.apiKey);
    const res = await this.fetch(url);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(`YouTube API ${res.status}: ${body?.error?.message ?? res.statusText}`);
    }
    return body;
  }

  /** "@handle", "handle" or a "UC…" channel id -> uploads playlist id (cached). */
  async #uploadsPlaylist(handle) {
    const cacheKey = `yt:uploads:${normalizeHandle(handle)}`;
    const cached = this.store?.getMeta(cacheKey);
    if (cached) return cached;

    const raw = String(handle).trim();
    const params = { part: 'contentDetails' };
    if (/^UC[\w-]{22}$/.test(raw)) params.id = raw;
    else params.forHandle = raw.startsWith('@') ? raw : `@${raw}`;

    const body = await this.#get('channels', params);
    const uploads = body.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
    if (!uploads) throw new Error(`YouTube channel not found for "${handle}"`);
    this.store?.setMeta(cacheKey, uploads);
    return uploads;
  }

  /** Recent uploads for each handle: [{ handle, videos, error }]. */
  async fetchRecent(handles, { limit = 15 } = {}) {
    const results = [];
    for (const handle of handles) {
      try {
        const playlistId = await this.#uploadsPlaylist(handle);
        const body = await this.#get('playlistItems', {
          part: 'contentDetails',
          playlistId,
          maxResults: String(Math.min(limit, 50)),
        });
        const ids = (body.items ?? []).map((it) => it.contentDetails?.videoId).filter(Boolean);
        const videos = await this.fetchByRefs(ids.map((videoId) => ({ videoId })));
        results.push({ handle, videos });
      } catch (error) {
        results.push({ handle, videos: [], error });
      }
    }
    return results;
  }

  /** Fresh stats for known videos. */
  async fetchByRefs(refs) {
    const ids = [...new Set(refs.map((r) => r.videoId))];
    const out = [];
    for (let i = 0; i < ids.length; i += 50) {
      const body = await this.#get('videos', { part: 'snippet,statistics', id: ids.slice(i, i + 50).join(',') });
      for (const item of body.items ?? []) out.push(mapVideo(item));
    }
    return out;
  }
}

export function mapVideo(item) {
  const sn = item.snippet ?? {};
  const st = item.statistics ?? {};
  const th = sn.thumbnails ?? {};
  const thumb = th.maxres ?? th.standard ?? th.high ?? th.medium ?? th.default;
  return {
    platform: 'youtube',
    videoId: item.id,
    url: `https://www.youtube.com/watch?v=${item.id}`,
    title: sn.title ?? null,
    description: sn.description ?? '',
    thumbnailUrl: thumb?.url ?? `https://i.ytimg.com/vi/${item.id}/hqdefault.jpg`,
    publishedAt: sn.publishedAt ?? null,
    views: toInt(st.viewCount),
    likes: st.likeCount == null ? null : toInt(st.likeCount),
    comments: st.commentCount == null ? null : toInt(st.commentCount),
    authorName: sn.channelTitle ?? null,
    authorHandle: null,
  };
}

const toInt = (v) => Number.parseInt(v ?? '0', 10) || 0;
