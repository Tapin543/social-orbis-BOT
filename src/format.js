// Number / text helpers shared by embeds, commands and logs.

const UNITS = [
  [1e9, 'B'],
  [1e6, 'M'],
  [1e3, 'K'],
];

/**
 * Compact view count: 11_649 -> "11.6K", 10_000 -> "10K", 1_250_000 -> "1.2M".
 * Rounds DOWN so we never overstate a count (9_960 never shows as "10K").
 */
export function formatViews(n) {
  const value = Math.max(0, Math.floor(Number(n) || 0));
  for (const [size, suffix] of UNITS) {
    if (value >= size) {
      const tenths = Math.floor((value * 10) / size) / 10;
      return `${Number.isInteger(tenths) ? tenths.toFixed(0) : tenths.toFixed(1)}${suffix}`;
    }
  }
  return String(value);
}

/** Escape Discord markdown so video titles can't break the embed formatting. */
export function escapeMarkdown(text) {
  return String(text ?? '').replace(/([\\*_~`|>\[\]()])/g, '\\$1');
}

export function truncate(text, max) {
  const s = String(text ?? '').trim();
  return s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`;
}

/** Derive a title for platforms that only have captions (Instagram, TikTok). */
export function titleFromCaption(caption, max = 120) {
  const firstLine = String(caption ?? '')
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l.replace(/[#@]\S+/g, '').trim().length > 0);
  if (!firstLine) return 'Untitled video';
  // Drop trailing hashtag clouds but keep inline words.
  const cleaned = firstLine.replace(/(\s+#\S+)+\s*$/, '').trim();
  return truncate(cleaned || firstLine, max);
}

/** Discord relative timestamp markup, e.g. "2 hours ago". */
export function discordRelative(dateLike) {
  const ms = new Date(dateLike).getTime();
  return Number.isFinite(ms) ? `<t:${Math.floor(ms / 1000)}:R>` : 'unknown';
}
