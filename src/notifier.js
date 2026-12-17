import { ChannelType, PermissionFlagsBits } from 'discord.js';
import { buildViralAlertEmbed } from './embeds.js';

/** Build the message payload (content mention + embed). Exported for tests / dry runs. */
export function buildAlertMessage(alert, mention) {
  const payload = { embeds: [buildViralAlertEmbed(alert)], allowedMentions: { parse: [] } };
  if (mention) {
    payload.content = mention;
    const role = mention.match(/^<@&(\d+)>$/);
    if (mention === '@everyone' || mention === '@here') payload.allowedMentions = { parse: ['everyone'] };
    else if (role) payload.allowedMentions = { roles: [role[1]] };
  }
  return payload;
}

/** Posts viral alerts into the dedicated Social Orbis channel. */
export class DiscordNotifier {
  constructor({ client, channelId, mention, reaction, logger = console }) {
    this.client = client;
    this.channelId = channelId;
    this.mention = mention;
    this.reaction = reaction;
    this.logger = logger;
  }

  async sendViralAlert(alert) {
    const channel = await this.client.channels.fetch(this.channelId);
    if (!channel?.isTextBased()) throw new Error(`Alert channel ${this.channelId} is not a text channel`);
    const message = await channel.send(buildAlertMessage(alert, this.mention));
    if (this.reaction) await message.react(this.reaction).catch((e) => this.logger.warn(`[discord] react failed: ${e.message}`));
    // Announcement channels: publish so following servers get it too.
    if (channel.type === ChannelType.GuildAnnouncement) await message.crosspost().catch(() => {});
    this.logger.info(`[discord] alert posted for ${alert.video.key} (${alert.milestone})`);
    return { channelId: channel.id, messageId: message.id };
  }
}

/** DRY_RUN / no-token mode: print alerts instead of posting. */
export class ConsoleNotifier {
  constructor({ mention, logger = console } = {}) {
    this.mention = mention;
    this.logger = logger;
    this.sent = [];
  }

  async sendViralAlert(alert) {
    const payload = buildAlertMessage(alert, this.mention);
    this.sent.push(payload);
    this.logger.info(`[dry-run] would post:\n${JSON.stringify(payload, null, 2)}`);
    return { channelId: 'dry-run', messageId: `dry-${this.sent.length}` };
  }
}

/**
 * Find the dedicated alert channel: explicit id, else a channel named ALERT_CHANNEL_NAME
 * in the guild, else create it (needs Manage Channels).
 */
export async function resolveAlertChannel(client, { alertChannelId, guildId, alertChannelName }, logger = console) {
  if (alertChannelId) {
    const ch = await client.channels.fetch(alertChannelId);
    if (!ch?.isTextBased()) throw new Error(`DISCORD_ALERT_CHANNEL_ID ${alertChannelId} is not a text channel the bot can see`);
    return ch.id;
  }
  if (!guildId) throw new Error('Set DISCORD_ALERT_CHANNEL_ID, or DISCORD_GUILD_ID so the bot can find/create #' + alertChannelName);
  const guild = await client.guilds.fetch(guildId);
  const channels = await guild.channels.fetch();
  const existing = channels.find((c) => c?.name === alertChannelName && c.isTextBased());
  if (existing) return existing.id;

  const me = await guild.members.fetchMe();
  if (!me.permissions.has(PermissionFlagsBits.ManageChannels)) {
    throw new Error(`#${alertChannelName} doesn't exist and the bot lacks Manage Channels to create it`);
  }
  const created = await guild.channels.create({
    name: alertChannelName,
    type: ChannelType.GuildText,
    topic: '🛰️ Social Orbis: automatic viral alerts for campaign videos. Every view counts · go pump it 🔥',
  });
  logger.info(`[discord] created #${alertChannelName} (${created.id})`);
  return created.id;
}
