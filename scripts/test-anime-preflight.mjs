import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './load-ts.mjs';
const { reviewAnime } = await loadTs('core/services/anime/preflight.ts');
const { platformSeven, pilotPolicy } = await loadTs('core/services/anime/platform-seven.ts');
const review = (mutate = () => {}) => {
  const plan = platformSeven(),
    policy = structuredClone(pilotPolicy);
  mutate(plan.shots, policy, plan);
  return reviewAnime(plan, policy);
};
test('pilot prices 25 source seconds for a 15 second edit', () => {
  assert.deepEqual(review(), { ready: true, issues: [], quote: { sourceSeconds: 25, units: 50 } });
});
for (const [code, reason, change] of [
  ['invalid', 'fractional frame', (s) => (s[0].start = 0.1)],
  ['invalid', 'unknown property', (s) => (s[0].override = true)],
  ['order', 'missing insert', (s) => s.splice(2, 1)],
  ['lock', 'approved but wrong costume', (s) => (s[3].references[1].version = 'red-v1')],
  ['lock', 'missing prop', (s) => s[2].references.shift()],
  ['asset', 'unapproved design', (_, p) => (p.bible.assets[0].approved = false)],
  [
    'conflict',
    'contradictory seal rules',
    (_, p) => p.bible.laws[0].sets.push({ key: 'seal', value: 'intact' }),
  ],
  ['before', 'seal repairs itself', (s) => (s[3].before[0].value = 'intact')],
  ['after', 'learns too early', (s) => (s[0].after[1].value = 'informed')],
  ['condition', 'leaves before reading', (s) => (s[0].event = 'leave')],
  ['event', 'skips reveal', (s) => delete s[2].event],
  ['reveal', 'blank message', (s) => delete s[2].overlay],
  ['reveal', 'too short', (s) => (s[2].overlay.end = 191)],
  ['overlay', 'spills over cut', (s) => (s[2].overlay.end = 217)],
  ['mode', 'mixed input modes', (s) => (s[1].video.references = ['sealed-v1'])],
  ['frame', 'another shot’s keyframe', (s) => (s[0].video.first = 'run-start')],
  ['unsupported', 'end frame unavailable', (_, p) => (p.models[0].endFrame = false)],
  [
    'guidance',
    'missing guidance',
    (s) => {
      delete s[0].video.first;
      s[0].video.references = ['maya-v1'];
    },
  ],
  ['timing', 'gap', (s) => s[1].start++],
  ['timing', 'overlap', (s) => s[1].start--],
  ['timing', 'short source', (s) => (s[0].end = 121)],
  ['runtime', 'wrong duration', (_, p, plan) => (plan.seconds = 60)],
  ['budget', 'one unit over', (_, p) => (p.cap = 49)],
  ['rate', 'unpriced model', (s) => (s[0].video.model = 'missing')],
])
  test('blocks ' + reason, () => {
    const result = review(change);
    assert.equal(result.ready, false);
    assert.ok(
      result.issues.some((i) => i.code === code),
      JSON.stringify(result)
    );
    if (code === 'rate') assert.equal(result.quote, null);
  });
test('exact two-second reveal and reference-only guidance pass', () => {
  assert.equal(
    review((s) => {
      s[2].overlay.end = 192;
      delete s[0].video.first;
      s[0].video.references = s[0].references.map((r) => r.version);
    }).ready,
    true
  );
});
