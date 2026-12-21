import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './load-ts.mjs';
const { animeExportPlan } = await loadTs('core/services/anime/export.ts');
const { buildReelTimeline } = await loadTs('core/services/reels/assemble.ts');
const { parseResolution } = await loadTs('core/services/timeline-render.ts');
const { segmentsToAss } = await loadTs('core/services/captions.ts');
const base = 'https://studio.supabase.co';
const prefix = base + '/storage/v1/object/public/renders/me/';
const urls = [4, 2, 3, 1].map((i) => prefix + 'fast-video/' + i + '/video.mp4');
const input = {
  urls,
  title: 'Moon',
  durationsMs: [3333, 3333, 3333, 5000],
  resolution: '1080x1920',
};
const plan = (patch) => animeExportPlan({ ...input, ...patch }, 'me', base);
test('15 second vertical edit preserves order, corrects rounding and allows upscale', () => {
  for (const resolution of ['1080x1920', '2160x3840']) {
    const reel = plan({ resolution });
    assert.equal(reel.resolution, resolution);
    const built = buildReelTimeline(reel, {
      videoTrackId: 'v',
      audioTrackId: 'a',
      captionTrackId: null,
      voiceUrl: null,
    });
    assert.deepEqual(
      built.video.map((v) => v.asset_url),
      urls
    );
    assert.deepEqual(
      built.video.map((v) => v.start_ms),
      [0, 3334, 6667, 10000]
    );
    assert.equal(built.durationMs, 15000);
  }
});
test('rejects untrusted sources and invalid timelines', () => {
  for (const url of [
    urls[0].replace('/me/', '/other/'),
    urls[0].replace('https:', 'http:'),
    urls[0].replace('studio', 'foreign'),
    prefix + '%2e%2e%2fsecret.mp4',
    prefix + '../other/video.mp4',
    urls[0] + '?x',
    urls[0] + '#x',
    urls[0].replace('https://', 'https://user@'),
    prefix + 'image.png',
  ]) {
    assert.equal(plan({ urls: [url, ...urls.slice(1)] }), null, url);
  }
  for (const patch of [
    { resolution: '7680x7680' },
    { durationsMs: [5000, 5000, 5000] },
    { durationsMs: [2000, 2000, 2000, 2000] },
    { durationsMs: [6000, 3000, 3000, 3000] },
    { userId: 'other' },
  ])
    assert.equal(plan(patch), null);
});
test('exact lettering follows corrected video timing including shot one', () => {
  const words = ['Wait…  GO!', '', '駅 7 — Midnight.', ''];
  const reel = plan({ words, resolution: '2160x3840' });
  assert.equal(reel.captions, true);
  assert.deepEqual(parseResolution(reel.resolution), [2160, 3840]);
  const built = buildReelTimeline(reel, {
    videoTrackId: 'v',
    audioTrackId: 'a',
    captionTrackId: 'c',
    voiceUrl: null,
  });
  assert.deepEqual(
    built.captions.map((c) => [c.track_id, c.clip_type, c.start_ms, c.end_ms, c.metadata.text]),
    [
      ['c', 'caption', 0, 3334, words[0]],
      ['c', 'caption', 6667, 10000, words[2]],
    ]
  );
  const ass = segmentsToAss(
    built.captions.map((c) => ({
      start_sec: c.start_ms / 1000,
      end_sec: c.end_ms / 1000,
      text: c.metadata.text,
      style: c.metadata.style,
    })),
    'standard',
    ...parseResolution(reel.resolution)
  );
  for (const line of ['PlayResX: 2160', 'PlayResY: 3840', words[0], words[2]])
    assert.ok(ass.includes(line), line);
  assert.equal(plan({}).captions, false);
  assert.equal(plan({ words: ['', ' ', '', ''] }).captions, false);
});
test('rejects mismatched or invalid lettering', () => {
  assert.equal(plan({ words: ['', '', ''] }), null);
  for (const value of [1, null, 'x'.repeat(41), 'a b c d e f g'])
    assert.equal(plan({ words: ['', value, '', ''] }), null);
});

test('all film lengths and formats keep captions aligned through the last frame', () => {
  assert.equal(plan({}).aspectRatio, '9:16');
  for (const seconds of [15, 30, 45, 60]) {
    const durationsMs = Array(seconds / 15)
      .fill(input.durationsMs)
      .flat();
    const clips = durationsMs.map((_, i) => prefix + i + '.mp4');
    const words = clips.map((_, i) => 'Shot ' + (i + 1));
    for (const [aspectRatio, width, height] of [
      ['9:16', 1080, 1920],
      ['9:16', 2160, 3840],
      ['16:9', 1920, 1080],
      ['16:9', 3840, 2160],
    ]) {
      const resolution = width + 'x' + height;
      const reel = plan({ urls: clips, durationsMs, words, aspectRatio, resolution });
      assert.equal(reel.aspectRatio, aspectRatio);
      assert.deepEqual(parseResolution(reel.resolution), [width, height]);
      const { video, captions, durationMs } = buildReelTimeline(reel, {
        videoTrackId: 'v',
        audioTrackId: 'a',
        captionTrackId: 'c',
        voiceUrl: null,
      });
      assert.equal(durationMs, seconds * 1000);
      assert.equal(durationMs, reel.durationMs);
      assert.equal(captions.at(-1).end_ms, durationMs);
      assert.deepEqual(
        captions.map((c) => [c.start_ms, c.end_ms, c.metadata.text]),
        video.map((v, i) => [v.start_ms, v.end_ms, words[i]])
      );
    }
  }
});

test('rejects incompatible ratios, unsupported lengths and excess rounding drift', () => {
  for (const patch of [
    { aspectRatio: '1:1' },
    { aspectRatio: '16:9' },
    { resolution: '3840x2160' },
    { aspectRatio: '9:16', resolution: '1920x1080' },
    { durationsMs: [5000, 5000, 5000, 5000] },
    { durationsMs: [3332, 3332, 3333, 5000] },
    { durationsMs: [3334, 3334, 3335, 5000] },
    { durationsMs: [999, 4500, 4501, 5000] },
    { durationMs: 15000 },
  ])
    assert.equal(plan(patch), null);
});

test('enforces the story shot limit for the inferred length', () => {
  const shots = (n, ms) => plan({ urls: Array(n).fill(urls[0]), durationsMs: Array(n).fill(ms) });
  assert.equal(shots(24, 2500).durationMs, 60000);
  assert.equal(shots(25, 2400), null);
  assert.equal(shots(10, 1500), null);
});
