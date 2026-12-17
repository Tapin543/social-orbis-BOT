import { MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import { SUPPORTED_PLATFORMS, platformMeta } from './platforms.js';
import {
  buildCampaignsEmbed,
  buildLatestEmbed,
  buildStatusEmbed,
  buildTrendingEmbed,
} from './embeds.js';
import { formatViews } from './format.js';

export function buildCommands() {
  const platformChoices = SUPPORTED_PLATFORMS.map((p) => ({ name: platformMeta(p).name, value: p }));
  return [
    new SlashCommandBuilder()
      .setName('orbis')
      .setDescription('Social Orbis: viral campaign tracker')
      .addSubcommand((s) => s
        .setName('latest')
        .setDescription('Latest campaign videos and their views')
        .addStringOption((o) => o.setName('campaign').setDescription('Campaign id').setAutocomplete(true))
        .addStringOption((o) => o.setName('platform').setDescription('Platform').addChoices(...platformChoices))
        .addIntegerOption((o) => o.setName('limit').setDescription('How many (max 15)').setMinValue(1).setMaxValue(15)))
      .addSubcommand((s) => s
        .setName('trending')
        .setDescription('Videos gaining the most views right now')
        .addIntegerOption((o) => o.setName('hours').setDescription('Window in hours (default 24)').setMinValue(1).setMaxValue(168)))
      .addSubcommand((s) => s.setName('status').setDescription('Monitor health and stats'))
      .addSubcommand((s) => s.setName('campaigns').setDescription('List monitored campaigns'))
      .addSubcommand((s) => s
        .setName('track')
        .setDescription('Manually add a campaign video by URL (Manage Server)')
        .addStringOption((o) => o.setName('url').setDescription('YouTube / Instagram / TikTok link').setRequired(true))
        .addStringOption((o) => o.setName('campaign').setDescription('Campaign id').setRequired(true).setAutocomplete(true))
        .addStringOption((o) => o.setName('creator').setDescription('Creator name to show in alerts')))
      .addSubcommand((s) => s
        .setName('untrack')
        .setDescription('Stop tracking a video (Manage Server)')
        .addStringOption((o) => o.setName('url').setDescription('Video link').setRequired(true)))
      .addSubcommand((s) => s.setName('check').setDescription('Run a monitoring check now (Manage Server)')),
  ].map((c) => c.toJSON());
}

const ADMIN_ONLY = new Set(['track', 'untrack', 'check']);

export function createInteractionHandler({ monitor, store, providers, getChannelId, logger = console }) {
  return async (interaction) => {
    if (interaction.isAutocomplete()) {
      const q = String(interaction.options.getFocused() ?? '').toLowerCase();
      const choices = monitor.campaigns
        .filter((c) => c.id.toLowerCase().includes(q) || c.name.toLowerCase().includes(q))
        .slice(0, 25)
        .map((c) => ({ name: `${c.name}`.slice(0, 100), value: c.id }));
      return interaction.respond(choices).catch(() => {});
    }
    if (!interaction.isChatInputCommand() || interaction.commandName !== 'orbis') return;

    const sub = interaction.options.getSubcommand();
    if (ADMIN_ONLY.has(sub) && !interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
      return interaction.reply({ content: '🔒 You need **Manage Server** to do that.', flags: MessageFlags.Ephemeral });
    }

    try {
      switch (sub) {
        case 'latest': {
          const videos = store.latestVideos({
            campaignId: interaction.options.getString('campaign') ?? undefined,
            platform: interaction.options.getString('platform') ?? undefined,
            limit: interaction.options.getInteger('limit') ?? 10,
          });
          return interaction.reply({ embeds: [buildLatestEmbed(videos, { campaignsById: monitor.campaignsById })] });
        }
        case 'trending': {
          const hours = interaction.options.getInteger('hours') ?? 24;
          const rows = store.trending({ hours, limit: 10, nowIso: new Date().toISOString() });
          return interaction.reply({ embeds: [buildTrendingEmbed(rows, hours)] });
        }
        case 'status':
          return interaction.reply({
            embeds: [buildStatusEmbed({
              stats: store.stats(),
              monitorState: monitor.state,
              campaigns: monitor.campaigns,
              providers,
              channelId: getChannelId(),
            })],
            flags: MessageFlags.Ephemeral,
          });
        case 'campaigns':
          return interaction.reply({ embeds: [buildCampaignsEmbed(monitor.campaigns)], flags: MessageFlags.Ephemeral });
        case 'track': {
          await interaction.deferReply({ flags: MessageFlags.Ephemeral });
          const { video, created, alertsSent } = await monitor.trackUrl({
            url: interaction.options.getString('url', true),
            campaignId: interaction.options.getString('campaign', true),
            creatorName: interaction.options.getString('creator') ?? undefined,
          });
          const p = platformMeta(video.platform);
          return interaction.editReply(
            `${created ? '✅ Now tracking' : '🔁 Already tracked (re-enabled)'} ${p.emoji} **${video.title}** by ${video.creator_name ?? 'unknown'}: ` +
            `${formatViews(video.views)} views${alertsSent ? ' · 🚨 milestone alert posted!' : ''}`,
          );
        }
        case 'untrack': {
          const ok = await monitor.untrackUrl(interaction.options.getString('url', true));
          return interaction.reply({ content: ok ? '🛑 Stopped tracking that video.' : 'That video isn\'t tracked.', flags: MessageFlags.Ephemeral });
        }
        case 'check': {
          await interaction.deferReply({ flags: MessageFlags.Ephemeral });
          const r = await monitor.tick({ force: true });
          return interaction.editReply(
            `🛰️ Checked ${r.platforms.join(', ') || 'no configured platforms'}: ${r.discovered} new video(s), ${r.refreshed} refreshed, ${r.alertsSent} alert(s) sent.` +
            (r.errors.length ? `\n⚠️ ${r.errors.length} error(s), see \`/orbis status\`.` : ''),
          );
        }
        default:
          return undefined;
      }
    } catch (err) {
      logger.error(`[commands] /orbis ${sub} failed:`, err);
      const content = `⚠️ ${err.message}`;
      return interaction.deferred || interaction.replied
        ? interaction.editReply(content).catch(() => {})
        : interaction.reply({ content, flags: MessageFlags.Ephemeral }).catch(() => {});
    }
  };
}
