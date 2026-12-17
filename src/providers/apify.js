// Instagram + TikTok via Apify actors.
// Neither platform offers an official API that returns view counts for *other* creators'
// videos, so we use Apify's maintained public scrapers. Actor ids are configurable.
import { normalizeHandle } from '../platforms.js';
import { titleFromCaption } from '../format.js';

const APIFY = 'https://api.apify.com/v2';

class ApifyClient {
  constructor({ token, fetchImpl = fetch, timeoutSecs = 240 }) {
    this.token = token;
    this.fetch = fetchImpl;
    this.timeoutSecs = timeoutSecs;
  }

  /** Run an actor synchronously and return its dataset items. */
  async run(actorId, input) {
    const url = `${APIFY}/acts/${actorId.replace('/', '~')}/run-sync-get-dataset-items?timeout=${this.timeoutSecs}&clean=true`;
    const res = await this.fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${this.token}` },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout((this.timeoutSecs + 30) * 1000),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) throw new Error(`Apify ${actorId} ${res.status}: ${body?.error?.message ?? res.statusText}`);
    return Array.isArray(body) ? body : [];
  }
}

/** Group scraped items back to the handle they came from. */
function groupByHandle(handles, videos) {
  const byKey = new Map(handles.map((h) => [normalizeHandle(h), []]));
  for (const v of videos) byKey.get(normalizeHandle(v.authorHandle))?.push(v);
  return handles.map((handle) => ({ handle, videos: byKey.get(normalizeHandle(handle)) ?? [] }));
}

// ---------------------------------------------------------------- Instagram

export class InstagramProvider {
  platform = 'instagram';

  constructor({ token, profileActor = 'apify/instagram-reel-scraper', postActor = 'apify/instagram-scraper', fetchImpl }) {
    this.client = token ? new ApifyClient({ token, fetchImpl }) : null;
    this.profileActor = profileActor;
    this.postActor = postActor;
  }

  get enabled() {
    return Boolean(this.client);
  }

  async fetchRecent(handles, { limit = 15 } = {}) {
    try {
      const items = await this.client.run(this.profileActor, {
        username: handles.map(normalizeHandle),
        resultsLimit: limit,
      });
      return groupByHandle(handles, items.map(mapInstagram).filter(Boolean));
    } catch (error) {
      return handles.map((handle) => ({ handle, videos: [], error }));
    }
  }

  async fetchByRefs(refs) {
    if (refs.length === 0) return [];
    const items = await this.client.run(this.postActor, {
      directUrls: refs.map((r) => r.url),
      resultsType: 'posts',
      resultsLimit: 1,
    });
    return items.map(mapInstagram).filter(Boolean);
  }
}

export function mapInstagram(item) {
  const isVideo = item.type === 'Video' || item.productType === 'clips' || item.videoUrl || item.videoPlayCount != null;
  const code = item.shortCode ?? item.code;
  if (!isVideo || !code) return null;
  return {
    platform: 'instagram',
    videoId: code,
    url: `https://www.instagram.com/reel/${code}/`,
    title: titleFromCaption(item.caption),
    description: item.caption ?? '',
    thumbnailUrl: item.displayUrl ?? item.thumbnailUrl ?? null,
    publishedAt: item.timestamp ?? null,
    // Instagram's public "views" on reels = plays.
    views: Number(item.videoPlayCount ?? item.videoViewCount ?? item.playCount ?? 0) || 0,
    likes: item.likesCount ?? null,
    comments: item.commentsCount ?? null,
    authorName: item.ownerFullName || item.ownerUsername || null,
    authorHandle: item.ownerUsername ?? null,
  };
}

// ---------------------------------------------------------------- TikTok

export class TikTokProvider {
  platform = 'tiktok';

  constructor({ token, actor = 'clockworks/tiktok-scraper', fetchImpl }) {
    this.client = token ? new ApifyClient({ token, fetchImpl }) : null;
    this.actor = actor;
  }

  get enabled() {
    return Boolean(this.client);
  }

  async fetchRecent(handles, { limit = 15 } = {}) {
    try {
      const items = await this.client.run(this.actor, {
        profiles: handles.map(normalizeHandle),
        resultsPerPage: limit,
        shouldDownloadVideos: false,
        shouldDownloadCovers: false,
      });
      return groupByHandle(handles, items.map(mapTikTok).filter(Boolean));
    } catch (error) {
      return handles.map((handle) => ({ handle, videos: [], error }));
    }
  }

  async fetchByRefs(refs) {
    if (refs.length === 0) return [];
    const items = await this.client.run(this.actor, {
      postURLs: refs.map((r) => r.url),
      shouldDownloadVideos: false,
      shouldDownloadCovers: false,
    });
    return items.map(mapTikTok).filter(Boolean);
  }
}

export function mapTikTok(item) {
  if (!item.id) return null;
  const author = item.authorMeta ?? {};
  const created = item.createTimeISO ?? (item.createTime ? new Date(item.createTime * 1000).toISOString() : null);
  return {
    platform: 'tiktok',
    videoId: String(item.id),
    url: item.webVideoUrl ?? `https://www.tiktok.com/@${author.name ?? '_'}/video/${item.id}`,
    title: titleFromCaption(item.text),
    description: item.text ?? '',
    thumbnailUrl: item.videoMeta?.coverUrl ?? item.covers?.[0] ?? null,
    publishedAt: created,
    views: Number(item.playCount ?? 0) || 0,
    likes: item.diggCount ?? null,
    comments: item.commentCount ?? null,
    authorName: author.nickName || author.name || null,
    authorHandle: author.name ?? null,
  };
}
