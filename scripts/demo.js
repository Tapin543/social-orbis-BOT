// Offline demo: simulates two campaign videos growing past 10K and prints the alerts
// exactly as they'd be posted. No Discord token or API keys needed.  `npm run demo`
import { Store } from '../src/db.js';
import { Monitor } from '../src/monitor.js';
import { normalizeCampaigns } from '../src/campaigns.js';
import { MockProvider } from '../src/providers/mock.js';
import { ConsoleNotifier } from '../src/notifier.js';
import { buildLatestEmbed } from '../src/embeds.js';
import { silentLogger } from '../src/logger.js';

const campaigns = normalizeCampaigns({
  campaigns: [{
    id: 'invo-creator-program', name: 'Invo Creator Program', brand: 'Invo', startDate: '2026-12-01',
    match: { keywords: ['invo'] },
    creators: [
      { name: 'Chanyoung Woo', youtube: '@chanyoungwoo' },
      { name: 'Samir Atta', instagram: 'samiratta' },
    ],
  }],
});

const now = new Date();
const hoursAgo = (h) => new Date(now.getTime() - h * 3600_000).toISOString();
const youtube = new MockProvider('youtube');
const instagram = new MockProvider('instagram');
youtube.addVideo('@chanyoungwoo', {
  videoId: 'dQw4w9WgXcQ', title: 'Relatable Frustration to Invo Creator Program Hack',
  url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', thumbnailUrl: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
  publishedAt: hoursAgo(20), views: 8_400,
});
youtube.addVideo('@chanyoungwoo', {
  videoId: 'aaaaaaaaaaa', title: 'My desk setup (not sponsored)', url: 'https://www.youtube.com/watch?v=aaaaaaaaaaa',
  publishedAt: hoursAgo(5), views: 90_000,
});
instagram.addVideo('samiratta', {
  videoId: 'DAbCdEfGhIj', title: 'Unethical Money Hacks: Copy Trading with Invo',
  url: 'https://www.instagram.com/reel/DAbCdEfGhIj/', thumbnailUrl: 'https://picsum.photos/seed/orbis/360/640',
  publishedAt: hoursAgo(12), views: 9_200, authorHandle: 'samiratta',
});

const notifier = new ConsoleNotifier({ mention: '@everyone', logger: silentLogger });
const monitor = new Monitor({ store: new Store(':memory:'), campaigns, providers: { youtube, instagram }, notifier, logger: silentLogger });

const step = async (label) => {
  const before = notifier.sent.length;
  const r = await monitor.tick({ force: true });
  console.log(`\n── ${label}: ${r.discovered} new, ${r.refreshed} refreshed, ${r.alertsSent} alert(s)`);
  for (const p of notifier.sent.slice(before)) {
    const e = p.embeds[0];
    console.log(`\n${p.content}\n┃ ${e.title}\n┃ ${e.description.replaceAll('\n', '\n┃ ')}\n┃ [thumbnail] ${e.thumbnail?.url}\n┃ ${e.footer.text} • ${e.timestamp}`);
  }
};

await step('Check 1 (both videos under 10K; the off-topic 90K video is ignored)');
youtube.setViews('dQw4w9WgXcQ', 11_649);
await step('Check 2 (YouTube video crossed 10K)');
instagram.setViews('DAbCdEfGhIj', 11_100);
youtube.setViews('dQw4w9WgXcQ', 13_020);
await step('Check 3 (Instagram reel crossed 10K; YouTube keeps growing, no repeat)');
await step('Check 4 (nothing new: no duplicates)');

console.log('\n── /orbis latest\n' + buildLatestEmbed(monitor.store.latestVideos(), { campaignsById: monitor.campaignsById }).description);
