// Parse a public video URL into { platform, videoId, url }.

const YT_ID = /^[A-Za-z0-9_-]{11}$/;

export function parseVideoUrl(input) {
  let u;
  try {
    u = new URL(String(input).trim());
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^(www|m|music)\./, '').toLowerCase();
  const parts = u.pathname.split('/').filter(Boolean);

  if (host === 'youtu.be' && YT_ID.test(parts[0] ?? '')) {
    return yt(parts[0]);
  }
  if (host === 'youtube.com') {
    const v = u.searchParams.get('v');
    if (v && YT_ID.test(v)) return yt(v);
    if (['shorts', 'live', 'embed'].includes(parts[0]) && YT_ID.test(parts[1] ?? '')) return yt(parts[1]);
  }
  if (host === 'instagram.com') {
    const i = parts.findIndex((p) => ['p', 'reel', 'reels', 'tv'].includes(p));
    if (i >= 0 && parts[i + 1]) {
      const code = parts[i + 1];
      return { platform: 'instagram', videoId: code, url: `https://www.instagram.com/reel/${code}/` };
    }
  }
  if (host === 'tiktok.com') {
    const i = parts.indexOf('video');
    if (i >= 0 && /^\d+$/.test(parts[i + 1] ?? '')) {
      return { platform: 'tiktok', videoId: parts[i + 1], url: `https://www.tiktok.com/${parts.slice(0, i + 2).join('/')}` };
    }
  }
  if (host === 'vm.tiktok.com' || host === 'vt.tiktok.com') {
    // Short link: needs resolving (see resolveVideoUrl).
    return { platform: 'tiktok', videoId: null, url: u.toString(), needsResolve: true };
  }
  return null;
}

/** Like parseVideoUrl, but follows TikTok short links to find the real video id. */
export async function resolveVideoUrl(input, fetchImpl = fetch) {
  const parsed = parseVideoUrl(input);
  if (!parsed?.needsResolve) return parsed;
  const res = await fetchImpl(parsed.url, { redirect: 'follow' });
  return parseVideoUrl(res.url);
}

function yt(id) {
  return { platform: 'youtube', videoId: id, url: `https://www.youtube.com/watch?v=${id}` };
}
