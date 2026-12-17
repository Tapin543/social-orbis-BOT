import { readFileSync } from 'node:fs';
import { SUPPORTED_PLATFORMS, normalizeHandle } from './platforms.js';

/** Invo campaigns never alert below this. */
export const INVO_MIN_VIEWS = 10_000;
const DEFAULT_MILESTONES = [10_000];

const isInvo = (c) => /\binvo\b/i.test(`${c.brand ?? ''} ${c.name ?? ''} ${c.id ?? ''}`);

export function loadCampaigns(path, logger = console) {
  const raw = JSON.parse(readFileSync(path, 'utf8'));
  return normalizeCampaigns(raw, logger);
}

/**
 * Validate + normalise the campaigns config.
 * Throws on structural errors so a typo can't silently disable monitoring.
 */
export function normalizeCampaigns(raw, logger = console) {
  const list = Array.isArray(raw) ? raw : raw?.campaigns;
  if (!Array.isArray(list) || list.length === 0) {
    throw new Error('campaigns config must contain a non-empty "campaigns" array');
  }
  const seen = new Set();
  return list.map((c, i) => {
    const where = `campaigns[${i}]`;
    if (!c.id || typeof c.id !== 'string') throw new Error(`${where}: "id" is required`);
    if (seen.has(c.id)) throw new Error(`${where}: duplicate campaign id "${c.id}"`);
    seen.add(c.id);

    const invo = isInvo(c);
    let minViews = Number(c.minViews ?? (invo ? INVO_MIN_VIEWS : 0));
    if (invo && minViews < INVO_MIN_VIEWS) {
      logger.warn?.(`[campaigns] ${c.id}: Invo campaigns have a ${INVO_MIN_VIEWS} view minimum; raising minViews from ${minViews}`);
      minViews = INVO_MIN_VIEWS;
    }

    const requested = (c.milestones ?? DEFAULT_MILESTONES).map(Number);
    if (requested.some((m) => !Number.isFinite(m) || m <= 0)) {
      throw new Error(`${where}: milestones must be positive numbers`);
    }
    const dropped = requested.filter((m) => m < minViews);
    if (dropped.length) {
      logger.warn?.(`[campaigns] ${c.id}: ignoring milestones below the ${minViews} minimum: ${dropped.join(', ')}`);
    }
    let milestones = [...new Set(requested.filter((m) => m >= minViews))].sort((a, b) => a - b);
    if (milestones.length === 0) milestones = [Math.max(minViews, DEFAULT_MILESTONES[0])];

    const creators = (c.creators ?? []).map((cr, j) => {
      if (!cr.name) throw new Error(`${where}.creators[${j}]: "name" is required`);
      const accounts = {};
      for (const p of SUPPORTED_PLATFORMS) {
        if (cr[p]) accounts[p] = String(cr[p]).trim();
      }
      return { name: cr.name, accounts };
    });

    return {
      id: c.id,
      name: c.name ?? c.id,
      brand: c.brand ?? null,
      active: c.active !== false,
      startDate: parseDate(c.startDate, `${where}.startDate`),
      endDate: parseDate(c.endDate, `${where}.endDate`),
      minViews,
      milestones,
      match: {
        keywords: (c.match?.keywords ?? []).map((k) => String(k).toLowerCase()),
        hashtags: (c.match?.hashtags ?? []).map((h) => String(h).replace(/^#/, '').toLowerCase()),
      },
      creators,
    };
  });
}

function parseDate(v, where) {
  if (v == null || v === '') return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw new Error(`${where}: invalid date "${v}"`);
  return d;
}

export function isCampaignActive(campaign, now = new Date()) {
  if (!campaign.active) return false;
  if (campaign.startDate && now < campaign.startDate) return false;
  if (campaign.endDate && now > campaign.endDate) return false;
  return true;
}

/** Was the video published inside the campaign's window? */
export function inCampaignWindow(campaign, publishedAt) {
  const t = new Date(publishedAt);
  if (Number.isNaN(t.getTime())) return true; // unknown date: let content rules decide
  if (campaign.startDate && t < campaign.startDate) return false;
  if (campaign.endDate && t > campaign.endDate) return false;
  return true;
}

/**
 * Does the video's text match the campaign's keyword / hashtag rules?
 * No rules configured = every video from the campaign's creators counts.
 */
export function matchesCampaignContent(campaign, video) {
  const { keywords, hashtags } = campaign.match;
  if (keywords.length === 0 && hashtags.length === 0) return true;
  const text = `${video.title ?? ''}\n${video.description ?? ''}`.toLowerCase();
  // Whole-word match: "invo" matches "Invo app" / "#invo" / "invo.com" but not "invoice".
  if (keywords.some((k) => new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(k)}($|[^\\p{L}\\p{N}])`, 'u').test(text))) {
    return true;
  }
  const tags = new Set([...text.matchAll(/#([\p{L}\p{N}_]+)/gu)].map((m) => m[1]));
  return hashtags.some((h) => tags.has(h));
}

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** All (campaign, creator) pairs that watch a given platform handle. */
export function accountsForPlatform(campaigns, platform, now = new Date()) {
  const out = [];
  for (const campaign of campaigns) {
    if (!isCampaignActive(campaign, now)) continue;
    for (const creator of campaign.creators) {
      const handle = creator.accounts[platform];
      if (handle) out.push({ campaign, creator, handle, handleKey: normalizeHandle(handle) });
    }
  }
  return out;
}
