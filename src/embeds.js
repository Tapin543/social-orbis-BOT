// Discord embed payloads (plain API objects, so they're testable without a Discord client).
import { discordRelative, escapeMarkdown, formatViews, truncate } from './format.js';
import { platformMeta } from './platforms.js';

export const ALERT_COLOR = 0xed4245; // Discord red, like the reference alerts
const INFO_COLOR = 0x5865f2;
export const ALERT_FOOTER = 'Every view counts · go pump it 🔥';

/**
 * 🚨 VIRAL ALERT · 10K milestone
 * ▶️ Creator just crossed 10K views on YouTube 🔥
 * 📄 Video title
 * Now at 11.6K views
 * ▶️ Watch it / go pump it
 */
export function buildViralAlertEmbed({ video, campaign, milestone, reachedAt }) {
  const p = platformMeta(video.platform);
  const creator = escapeMarkdown(video.creator_name || video.creator_handle || 'A creator');
  const title = escapeMarkdown(truncate(video.title || 'Untitled video', 200));
  const label = formatViews(milestone);

  const lines = [
    `${p.emoji} **${creator}** just crossed **${label} views** on **${p.name}** 🔥`,
    '',
    `📄 *${title}*`,
  ];
  if (campaign) lines.push(`🎯 Campaign · **${escapeMarkdown(campaign.name)}**`);
  lines.push(
    '',
    `Now at **${formatViews(video.views)}** views`,
    '',
    `▶️ [**Watch it / go pump it**](${video.url})`,
  );

  const embed = {
    color: ALERT_COLOR,
    title: `🚨 VIRAL ALERT · ${label} milestone`,
    url: video.url,
    description: lines.join('\n'),
    footer: { text: ALERT_FOOTER },
    timestamp: new Date(reachedAt).toISOString(),
  };
  if (isHttpUrl(video.thumbnail_url)) embed.thumbnail = { url: video.thumbnail_url };
  return embed;
}

/** "Latest campaign videos" list for /orbis latest. */
export function buildLatestEmbed(videos, { campaignsById, title = '🛰️ Social Orbis · Latest campaign videos' } = {}) {
  const lines = videos.map((v, i) => {
    const p = platformMeta(v.platform);
    const crossed = topMilestone(v, campaignsById);
    const badge = crossed ? ` · 🚨 ${formatViews(crossed)}+` : '';
    return `**${i + 1}.** ${p.emoji} [${escapeMarkdown(truncate(v.title || 'Untitled', 70))}](${v.url})\n` +
      `   ${escapeMarkdown(v.creator_name || v.creator_handle || '?')} · **${formatViews(v.views)}** views · ${discordRelative(v.published_at || v.first_seen_at)}${badge}`;
  });
  return {
    color: INFO_COLOR,
    title,
    description: lines.join('\n') || '_No campaign videos found yet._',
    footer: { text: 'Social Orbis · campaign monitor' },
  };
}

/** Fastest-growing videos for /orbis trending. */
export function buildTrendingEmbed(rows, hours) {
  const lines = rows.map((v, i) => {
    const p = platformMeta(v.platform);
    return `**${i + 1}.** ${p.emoji} [${escapeMarkdown(truncate(v.title || 'Untitled', 70))}](${v.url})\n` +
      `   ${escapeMarkdown(v.creator_name || '?')} · **+${formatViews(Math.max(0, v.gained))}** in ${hours}h · now ${formatViews(v.views)}`;
  });
  return {
    color: 0xf5a623,
    title: `📈 Gaining traction · last ${hours}h`,
    description: lines.join('\n') || '_Not enough data yet; check back after a few polls._',
    footer: { text: 'Every view counts · go pump it 🔥' },
  };
}

export function buildStatusEmbed({ stats, monitorState, campaigns, providers, channelId }) {
  const enabled = Object.values(providers).map((p) => `${platformMeta(p.platform).emoji} ${platformMeta(p.platform).name}: ${p.enabled ? '✅' : '⚪ not configured'}`);
  const last = monitorState.lastTickAt ? discordRelative(monitorState.lastTickAt) : 'never';
  const errs = monitorState.lastErrors?.length ? monitorState.lastErrors.slice(0, 5).map((e) => `• ${truncate(e, 150)}`).join('\n') : 'none';
  return {
    color: INFO_COLOR,
    title: '🛰️ Social Orbis · Status',
    fields: [
      { name: 'Alert channel', value: channelId ? `<#${channelId}>` : 'not set', inline: true },
      { name: 'Last check', value: last, inline: true },
      { name: 'Active campaigns', value: String(campaigns.filter((c) => c.active).length), inline: true },
      { name: 'Tracked videos', value: String(stats.tracking), inline: true },
      { name: 'Alerts sent', value: String(stats.alertsSent), inline: true },
      { name: 'Alerts queued', value: String(stats.alertsPending), inline: true },
      { name: 'Platforms', value: enabled.join('\n') },
      { name: 'Recent errors', value: errs },
    ],
  };
}

export function buildCampaignsEmbed(campaigns) {
  return {
    color: INFO_COLOR,
    title: '🎯 Social Orbis · Campaigns',
    fields: campaigns.slice(0, 25).map((c) => ({
      name: `${c.active ? '🟢' : '⚪'} ${c.name}`,
      value: [
        `id: \`${c.id}\``,
        `milestones: ${c.milestones.map(formatViews).join(', ')} (min ${formatViews(c.minViews)})`,
        `creators: ${c.creators.length}`,
        c.match.keywords.length || c.match.hashtags.length
          ? `matching: ${[...c.match.keywords, ...c.match.hashtags.map((h) => `#${h}`)].join(', ')}`
          : 'matching: all videos from listed creators',
      ].join('\n'),
    })),
  };
}

function topMilestone(video, campaignsById) {
  const c = campaignsById?.get(video.campaign_id);
  if (!c) return null;
  return c.milestones.filter((m) => video.views >= m).at(-1) ?? null;
}

const isHttpUrl = (u) => typeof u === 'string' && /^https?:\/\//.test(u);
