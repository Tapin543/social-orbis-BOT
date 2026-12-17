import test from 'node:test';
import assert from 'node:assert/strict';
import { formatViews, titleFromCaption } from '../src/format.js';
import { parseVideoUrl } from '../src/url.js';
import { normalizeCampaigns, matchesCampaignContent } from '../src/campaigns.js';
import { buildViralAlertEmbed, ALERT_FOOTER } from '../src/embeds.js';
import { buildAlertMessage } from '../src/notifier.js';
import { mapVideo } from '../src/providers/youtube.js';
import { mapInstagram, mapTikTok } from '../src/providers/apify.js';
import { silentLogger } from '../src/logger.js';

test('formatViews', () => {
  assert.equal(formatViews(999), '999');
  assert.equal(formatViews(10_000), '10K');
  assert.equal(formatViews(11_649), '11.6K');
  assert.equal(formatViews(11_100), '11.1K');
  assert.equal(formatViews(9_999), '9.9K');
  assert.equal(formatViews(1_250_000), '1.2M');
  assert.equal(formatViews(100_000), '100K');
});

test('parseVideoUrl', () => {
  assert.equal(parseVideoUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=3').videoId, 'dQw4w9WgXcQ');
  assert.equal(parseVideoUrl('https://youtu.be/dQw4w9WgXcQ').videoId, 'dQw4w9WgXcQ');
  assert.equal(parseVideoUrl('https://youtube.com/shorts/dQw4w9WgXcQ?si=x').videoId, 'dQw4w9WgXcQ');
  assert.deepEqual(parseVideoUrl('https://www.instagram.com/samiratta/reel/DAbCdEf/?igsh=1'), {
    platform: 'instagram', videoId: 'DAbCdEf', url: 'https://www.instagram.com/reel/DAbCdEf/',
  });
  assert.equal(parseVideoUrl('https://www.tiktok.com/@chan/video/7312345678901234567').videoId, '7312345678901234567');
  assert.equal(parseVideoUrl('https://vm.tiktok.com/ZMabc/').needsResolve, true);
  assert.equal(parseVideoUrl('not a url'), null);
});

test('campaign config validation', () => {
  assert.throws(() => normalizeCampaigns({ campaigns: [] }), /non-empty/);
  assert.throws(() => normalizeCampaigns({ campaigns: [{ name: 'x' }] }), /"id" is required/);
  assert.throws(() => normalizeCampaigns({ campaigns: [{ id: 'a' }, { id: 'a' }] }, silentLogger), /duplicate/);
  const [c] = normalizeCampaigns({ campaigns: [{ id: 'invo-q1', minViews: 500 }] }, silentLogger);
  assert.equal(c.minViews, 10_000, 'Invo minimum enforced');
  assert.deepEqual(c.milestones, [10_000]);
  const [other] = normalizeCampaigns({ campaigns: [{ id: 'acme', milestones: [5_000] }] }, silentLogger);
  assert.deepEqual(other.milestones, [5_000], 'non-Invo campaigns may use lower thresholds');
});

test('content matching uses whole words and hashtags', () => {
  const [c] = normalizeCampaigns({ campaigns: [{ id: 'invo', match: { keywords: ['invo'], hashtags: ['#invopartner'] } }] }, silentLogger);
  assert.ok(matchesCampaignContent(c, { title: 'Copy trading with Invo' }));
  assert.ok(matchesCampaignContent(c, { title: 'x', description: 'go to invo.com' }));
  assert.ok(matchesCampaignContent(c, { title: 'x', description: 'love this #InvoPartner #ad' }));
  assert.ok(!matchesCampaignContent(c, { title: 'Sending an invoice' }));
});

test('viral alert embed matches the reference layout', () => {
  const embed = buildViralAlertEmbed({
    milestone: 10_000,
    reachedAt: '2026-12-12T11:46:00Z',
    campaign: { name: 'Invo Creator Program' },
    video: {
      key: 'youtube:abc', platform: 'youtube', creator_name: 'Chanyoung Woo', views: 11_649,
      title: 'Relatable Frustration to Invo Creator Program Hack', url: 'https://www.youtube.com/watch?v=abc',
      thumbnail_url: 'https://i.ytimg.com/vi/abc/hqdefault.jpg',
    },
  });
  assert.equal(embed.title, '🚨 VIRAL ALERT · 10K milestone');
  assert.match(embed.description, /^▶️ \*\*Chanyoung Woo\*\* just crossed \*\*10K views\*\* on \*\*YouTube\*\* 🔥/);
  assert.match(embed.description, /📄 \*Relatable Frustration to Invo Creator Program Hack\*/);
  assert.match(embed.description, /Now at \*\*11\.6K\*\* views/);
  assert.match(embed.description, /\[\*\*Watch it \/ go pump it\*\*\]\(https:\/\/www\.youtube\.com\/watch\?v=abc\)/);
  assert.match(embed.description, /Campaign · \*\*Invo Creator Program\*\*/);
  assert.equal(embed.thumbnail.url, 'https://i.ytimg.com/vi/abc/hqdefault.jpg');
  assert.equal(embed.footer.text, ALERT_FOOTER);
  assert.equal(embed.timestamp, '2026-12-12T11:46:00.000Z');
});

test('titles with markdown are escaped', () => {
  const e = buildViralAlertEmbed({
    milestone: 10_000, reachedAt: new Date(), video: { platform: 'instagram', creator_name: 'a_b', views: 1, title: '*hack* [x](y)', url: 'https://i/x' },
  });
  assert.match(e.description, /📸 \*\*a\\_b\*\*/);
  assert.match(e.description, /\\\*hack\\\* \\\[x\\\]\\\(y\\\)/);
});

test('alert mentions', () => {
  const alert = { milestone: 10_000, reachedAt: new Date(), video: { platform: 'youtube', views: 1, url: 'https://x' } };
  assert.deepEqual(buildAlertMessage(alert, '@everyone').allowedMentions, { parse: ['everyone'] });
  assert.deepEqual(buildAlertMessage(alert, '<@&42>').allowedMentions, { roles: ['42'] });
  const none = buildAlertMessage(alert, '');
  assert.equal(none.content, undefined);
  assert.deepEqual(none.allowedMentions, { parse: [] });
});

test('provider mappers', () => {
  const yt = mapVideo({
    id: 'abc', snippet: { title: 'T', publishedAt: '2026-12-01T00:00:00Z', channelTitle: 'Chan', thumbnails: { high: { url: 'h' }, maxres: { url: 'm' } } },
    statistics: { viewCount: '11649', likeCount: '10' },
  });
  assert.equal(yt.views, 11_649);
  assert.equal(yt.thumbnailUrl, 'm');
  assert.equal(yt.comments, null);

  const ig = mapInstagram({
    type: 'Video', shortCode: 'DAbC', caption: 'Unethical Money Hacks: Copy Trading with Invo #invo #money\nmore',
    videoPlayCount: 11_100, displayUrl: 'd', timestamp: '2026-12-13T08:00:00.000Z', ownerUsername: 'samiratta', ownerFullName: 'Samir Atta',
  });
  assert.equal(ig.title, 'Unethical Money Hacks: Copy Trading with Invo');
  assert.equal(ig.views, 11_100);
  assert.equal(ig.url, 'https://www.instagram.com/reel/DAbC/');
  assert.equal(mapInstagram({ type: 'Image', shortCode: 'x' }), null, 'photos are not videos');

  const tt = mapTikTok({ id: '73', text: 'invo hack', playCount: 12_000, createTime: 1765530000, authorMeta: { name: 'chan', nickName: 'Chan' }, webVideoUrl: 'https://www.tiktok.com/@chan/video/73', videoMeta: { coverUrl: 'c' } });
  assert.equal(tt.views, 12_000);
  assert.equal(tt.authorHandle, 'chan');
  assert.equal(tt.thumbnailUrl, 'c');
});
