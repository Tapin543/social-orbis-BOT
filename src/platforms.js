// Display metadata per platform. `emoji` is the platform icon used in alerts.
export const PLATFORMS = {
  youtube: { id: 'youtube', name: 'YouTube', emoji: '▶️' },
  instagram: { id: 'instagram', name: 'Instagram', emoji: '📸' },
  tiktok: { id: 'tiktok', name: 'TikTok', emoji: '🎵' },
  facebook: { id: 'facebook', name: 'Facebook', emoji: '📘' },
  x: { id: 'x', name: 'X', emoji: '🐦' },
};

export const SUPPORTED_PLATFORMS = ['youtube', 'instagram', 'tiktok'];

export function platformMeta(platform) {
  return PLATFORMS[platform] ?? { id: platform, name: platform, emoji: '🎬' };
}

export const videoKey = (platform, videoId) => `${platform}:${videoId}`;

/** Normalise a handle for comparisons: "@Foo" -> "foo". */
export const normalizeHandle = (h) => String(h ?? '').trim().replace(/^@/, '').toLowerCase();
