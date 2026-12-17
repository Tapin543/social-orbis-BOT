import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/db.js';
import { Monitor } from '../src/monitor.js';
import { normalizeCampaigns } from '../src/campaigns.js';
import { MockProvider } from '../src/providers/mock.js';
import { silentLogger } from '../src/logger.js';

const T0 = new Date('2026-12-12T10:00:00Z');

function setup({ milestones, match = { keywords: ['invo'] } } = {}) {
  let now = new Date(T0);
  const campaigns = normalizeCampaigns({
    campaigns: [{
      id: 'invo', name: 'Invo Creator Program', brand: 'Invo', startDate: '2026-12-01',
      ...(milestones ? { milestones } : {}),
      match,
      creators: [
        { name: 'Chanyoung Woo', youtube: '@chanyoung' },
        { name: 'Samir Atta', instagram: 'samiratta' },
      ],
    }],
  }, silentLogger);
  const yt = new MockProvider('youtube');
  const ig = new MockProvider('instagram');
  const sent = [];
  const notifier = {
    fail: null,
    async sendViralAlert(a) {
      if (this.fail) throw new Error(this.fail);
      sent.push(a);
      return { channelId: 'c', messageId: String(sent.length) };
    },
  };
  const store = new Store(':memory:');
  const monitor = new Monitor({
    store, campaigns, notifier, logger: silentLogger,
    providers: { youtube: yt, instagram: ig },
    now: () => now,
  });
  return {
    store, monitor, yt, ig, sent, notifier,
    advance(min) { now = new Date(now.getTime() + min * 60_000); },
  };
}

const ytVideo = (over = {}) => ({
  videoId: 'abc123def45', title: 'Relatable Frustration to Invo Creator Program Hack',
  url: 'https://www.youtube.com/watch?v=abc123def45', thumbnailUrl: 'https://i.ytimg.com/x.jpg',
  publishedAt: '2026-12-12T08:00:00Z', views: 4_000, ...over,
});

test('alerts once when a video crosses 10K, then keeps tracking without repeating', async () => {
  const s = setup();
  s.yt.addVideo('@chanyoung', ytVideo());
  await s.monitor.tick({ force: true });
  assert.equal(s.sent.length, 0, 'no alert under 10K');

  s.yt.setViews('abc123def45', 11_600);
  await s.monitor.tick({ force: true });
  assert.equal(s.sent.length, 1);
  assert.equal(s.sent[0].milestone, 10_000);
  assert.equal(s.sent[0].video.views, 11_600);
  assert.equal(s.sent[0].video.creator_name, 'Chanyoung Woo');

  s.yt.setViews('abc123def45', 25_000);
  await s.monitor.tick({ force: true });
  await s.monitor.tick({ force: true });
  assert.equal(s.sent.length, 1, 'no duplicate alert');
  assert.equal(s.store.getVideo('youtube:abc123def45').views, 25_000, 'still tracking views');
});

test('exactly 10,000 views triggers; 9,999 does not', async () => {
  const s = setup();
  s.yt.addVideo('@chanyoung', ytVideo({ views: 9_999 }));
  await s.monitor.tick({ force: true });
  assert.equal(s.sent.length, 0);
  s.yt.setViews('abc123def45', 10_000);
  await s.monitor.tick({ force: true });
  assert.equal(s.sent.length, 1);
});

test('dedupe survives a restart (state lives in the database)', async () => {
  const s = setup();
  s.yt.addVideo('@chanyoung', ytVideo({ views: 12_000 }));
  await s.monitor.tick({ force: true });
  assert.equal(s.sent.length, 1);

  const restarted = new Monitor({
    store: s.store, campaigns: s.monitor.campaigns, notifier: s.notifier, logger: silentLogger,
    providers: { youtube: s.yt }, now: () => T0,
  });
  await restarted.tick({ force: true });
  assert.equal(s.sent.length, 1);
});

test('ignores creator videos that are not part of the campaign', async () => {
  const s = setup();
  s.yt.addVideo('@chanyoung', ytVideo({ videoId: 'zzzzzzzzzzz', title: 'My morning routine', views: 50_000 }));
  s.yt.addVideo('@chanyoung', ytVideo({ videoId: 'invoice0000', title: 'How I send an invoice', views: 50_000 }));
  await s.monitor.tick({ force: true });
  assert.equal(s.sent.length, 0);
  assert.equal(s.store.stats().videos, 0);
});

test('ignores videos published before the campaign started', async () => {
  const s = setup();
  s.yt.addVideo('@chanyoung', ytVideo({ publishedAt: '2026-11-20T00:00:00Z', views: 50_000 }));
  await s.monitor.tick({ force: true });
  assert.equal(s.store.stats().videos, 0);
});

test('Invo campaigns cannot alert below 10K even if configured lower', async () => {
  const s = setup({ milestones: [1_000, 5_000, 10_000] });
  assert.deepEqual(s.monitor.campaigns[0].milestones, [10_000]);
  s.yt.addVideo('@chanyoung', ytVideo({ views: 6_000 }));
  await s.monitor.tick({ force: true });
  assert.equal(s.sent.length, 0);
});

test('a jump across several milestones announces only the highest', async () => {
  const s = setup({ milestones: [10_000, 50_000, 100_000] });
  s.yt.addVideo('@chanyoung', ytVideo({ views: 2_000 }));
  await s.monitor.tick({ force: true });
  s.yt.setViews('abc123def45', 60_000);
  await s.monitor.tick({ force: true });
  assert.deepEqual(s.sent.map((a) => a.milestone), [50_000]);
  s.yt.setViews('abc123def45', 120_000);
  await s.monitor.tick({ force: true });
  assert.deepEqual(s.sent.map((a) => a.milestone), [50_000, 100_000]);
});

test('old videos already past 10K on first sight are recorded silently; fresh ones alert', async () => {
  const s = setup();
  s.yt.addVideo('@chanyoung', ytVideo({ videoId: 'oldvideo000', publishedAt: '2026-12-05T00:00:00Z', views: 40_000 }));
  s.ig.addVideo('samiratta', {
    videoId: 'DAbCdEf', title: 'Unethical Money Hacks: Copy Trading with Invo', url: 'https://www.instagram.com/reel/DAbCdEf/',
    publishedAt: '2026-12-12T06:00:00Z', views: 11_100, authorHandle: 'samiratta',
  });
  await s.monitor.tick({ force: true });
  assert.equal(s.sent.length, 1);
  assert.equal(s.sent[0].video.platform, 'instagram');
  assert.equal(s.sent[0].video.creator_name, 'Samir Atta');
  // The silently recorded video never alerts later either.
  s.yt.setViews('oldvideo000', 45_000);
  await s.monitor.tick({ force: true });
  assert.equal(s.sent.length, 1);
});

test('failed Discord sends are retried on the next check, and only sent once', async () => {
  const s = setup();
  s.yt.addVideo('@chanyoung', ytVideo({ views: 15_000 }));
  s.notifier.fail = 'Missing Access';
  const r = await s.monitor.tick({ force: true });
  assert.equal(s.sent.length, 0);
  assert.match(r.errors.join(), /Missing Access/);
  assert.equal(s.store.stats().alertsPending, 1);

  s.notifier.fail = null;
  await s.monitor.tick({ force: true });
  await s.monitor.tick({ force: true });
  assert.equal(s.sent.length, 1);
  assert.equal(s.store.stats().alertsPending, 0);
});

test('provider errors are reported and do not stop other platforms', async () => {
  const s = setup();
  s.yt.failNext = new Error('quotaExceeded');
  s.ig.addVideo('samiratta', {
    videoId: 'DAbCdEf', title: 'Invo copy trading', url: 'https://www.instagram.com/reel/DAbCdEf/',
    publishedAt: '2026-12-12T06:00:00Z', views: 11_100, authorHandle: 'samiratta',
  });
  const r = await s.monitor.tick({ force: true });
  assert.match(r.errors.join(), /quotaExceeded/);
  assert.equal(s.sent.length, 1);
});

test('per-platform intervals: instagram is not re-polled before its interval', async () => {
  const s = setup();
  await s.monitor.tick();
  s.advance(15);
  const r = await s.monitor.tick();
  assert.deepEqual(r.platforms, ['youtube']);
  s.advance(45);
  const r2 = await s.monitor.tick();
  assert.deepEqual(r2.platforms, ['youtube', 'instagram']);
});

test('concurrent ticks never double-send', async () => {
  const s = setup();
  s.yt.addVideo('@chanyoung', ytVideo({ views: 15_000 }));
  await Promise.all([s.monitor.tick({ force: true }), s.monitor.tick({ force: true }), s.monitor.tick({ force: true })]);
  assert.equal(s.sent.length, 1);
});

test('manual tracking by URL alerts when the video is fresh and past 10K', async () => {
  const s = setup();
  s.yt.addVideo('@someoneelse', ytVideo({ videoId: 'manual00001', title: 'Untagged collab', views: 10_500 }));
  const { video, created } = await s.monitor.trackUrl({ url: 'https://youtu.be/manual00001', campaignId: 'invo', creatorName: 'Guest' });
  assert.equal(created, true);
  assert.equal(video.creator_name, 'Guest');
  assert.equal(s.sent.length, 1);
  await assert.rejects(s.monitor.trackUrl({ url: 'https://example.com/x', campaignId: 'invo' }), /Unsupported/);
});

test('trending ranks by views gained in the window', async () => {
  const s = setup();
  s.yt.addVideo('@chanyoung', ytVideo({ videoId: 'aaaaaaaaaaa', views: 1_000 }));
  s.yt.addVideo('@chanyoung', ytVideo({ videoId: 'bbbbbbbbbbb', views: 5_000 }));
  await s.monitor.tick({ force: true });
  s.advance(60);
  s.yt.setViews('aaaaaaaaaaa', 9_000);
  s.yt.setViews('bbbbbbbbbbb', 6_000);
  await s.monitor.tick({ force: true });
  const rows = s.store.trending({ hours: 24, limit: 5, nowIso: new Date(T0.getTime() + 3600_000).toISOString() });
  assert.deepEqual(rows.map((r) => [r.video_id, r.gained]), [['aaaaaaaaaaa', 8_000], ['bbbbbbbbbbb', 1_000]]);
});
