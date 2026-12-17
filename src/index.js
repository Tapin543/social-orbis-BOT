// Social Orbis: viral campaign tracker bot.
import { Client, Events, GatewayIntentBits } from 'discord.js';
import { loadConfig } from './config.js';
import { loadCampaigns } from './campaigns.js';
import { Store } from './db.js';
import { Monitor } from './monitor.js';
import { createProviders } from './providers/index.js';
import { ConsoleNotifier, DiscordNotifier, resolveAlertChannel } from './notifier.js';
import { buildCommands, createInteractionHandler } from './commands.js';
import { logger } from './logger.js';

const config = loadConfig();
const campaigns = loadCampaigns(config.campaignsFile, logger);
const store = new Store(config.databasePath);
const providers = createProviders(config, store);

const enabled = Object.values(providers).filter((p) => p.enabled).map((p) => p.platform);
logger.info(`[orbis] ${campaigns.length} campaign(s); platforms enabled: ${enabled.join(', ') || 'none'}`);
if (enabled.length === 0) logger.warn('[orbis] no platform credentials set (YOUTUBE_API_KEY / APIFY_TOKEN); nothing will be monitored');

const shutdown = (monitor, client) => async (signal) => {
  logger.info(`[orbis] ${signal}, shutting down`);
  monitor.stop();
  await monitor.idle(); // let an in-flight cycle finish
  client?.destroy();
  store.close();
  process.exit(0);
};

if (config.dryRun || !config.discordToken) {
  if (!config.dryRun) logger.warn('[orbis] DISCORD_TOKEN not set; running in dry-run mode (alerts are printed, not posted)');
  const monitor = new Monitor({
    store, campaigns, providers, logger,
    notifier: new ConsoleNotifier({ mention: config.alertMention, logger }),
    config: config.monitor,
  });
  monitor.start();
  for (const s of ['SIGINT', 'SIGTERM']) process.once(s, shutdown(monitor));
} else {
  const client = new Client({ intents: [GatewayIntentBits.Guilds] });
  let channelId = null;
  const notifier = new DiscordNotifier({ client, channelId: null, mention: config.alertMention, reaction: config.alertReaction, logger });
  const monitor = new Monitor({ store, campaigns, providers, notifier, logger, config: config.monitor });

  client.once(Events.ClientReady, async (c) => {
    logger.info(`[discord] logged in as ${c.user.tag}`);
    try {
      channelId = await resolveAlertChannel(client, config, logger);
      notifier.channelId = channelId;
      logger.info(`[discord] viral alerts go to channel ${channelId}`);

      const commands = buildCommands();
      if (config.guildId) await (await client.guilds.fetch(config.guildId)).commands.set(commands);
      else await client.application.commands.set(commands);
      logger.info(`[discord] registered /orbis commands ${config.guildId ? 'in guild' : 'globally'}`);

      monitor.start();
    } catch (err) {
      logger.error('[discord] startup failed:', err.message);
      process.exit(1);
    }
  });

  client.on(Events.InteractionCreate, createInteractionHandler({ monitor, store, providers, getChannelId: () => channelId, logger }));
  client.on(Events.Error, (err) => logger.error('[discord] client error:', err));
  for (const s of ['SIGINT', 'SIGTERM']) process.once(s, shutdown(monitor, client));

  await client.login(config.discordToken);
}
