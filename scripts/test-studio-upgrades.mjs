import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './load-ts.mjs';
const { voiceTake, previewLine } = await loadTs('core/services/speech/voice-studio.ts');
const { animeDraft, initialDraft, moveCut, cutBounds } = await loadTs(
  'core/services/anime/workspace.ts'
);
const { reviewAnime } = await loadTs('core/services/anime/preflight.ts');
const { pilotPolicy } = await loadTs('core/services/anime/platform-seven.ts');
const { parseVisioCommand, VISIO_PLACES } = await loadTs('core/services/visio/command.ts');
test('Visio can open narration without triggering a video', () => {
  const open = parseVisioCommand('Open Voice Studio');
  assert.equal(open.kind, 'open');
  assert.equal(VISIO_PLACES[open.place].path, '/dashboard/voice');
});
test('preview limits the audition to one line or 120 Unicode characters', () => {
  assert.equal(previewLine('One night. Then another.'), 'One night.');
  assert.equal(previewLine('  Take\n  two!  '), 'Take two!');
  assert.equal(Array.from(previewLine('🌊'.repeat(200))).length, 120);
  assert.ok(previewLine('A ' + 'a'.repeat(180)).length >= 3);
});
test('server accepts only a supported voice, range, mode and bounded script', () => {
  const valid = { voice: 'kevin', text: 'Here we go.', speed: 1, mode: 'full' };
  assert.equal(voiceTake.safeParse(valid).success, true);
  for (const patch of [
    { voice: 'missing' },
    { speed: 1.21 },
    { speed: 0.69 },
    { text: '  ' },
    { text: 'a'.repeat(1501) },
    { mode: 'clone' },
    { provider: 'x' },
  ])
    assert.equal(voiceTake.safeParse({ ...valid, ...patch }).success, false);
});
test('draft roundtrip keeps character direction, voice and edits while rejecting foreign plans', () => {
  const draft = initialDraft();
  draft.voice = 'kevin';
  draft.designs[0] = 'Brass hairpin, teal coat';
  assert.deepEqual(
    animeDraft.parse(JSON.parse(JSON.stringify(draft))),
    JSON.parse(JSON.stringify(draft))
  );
  draft.plan.shots.reverse();
  assert.equal(animeDraft.safeParse(draft).success, false);
});
test('every legal pilot cut preserves trim limits, letter readability and full runtime', () => {
  const { plan } = initialDraft();
  for (let i = 0; i < 4; i++) {
    const { min, max } = cutBounds(plan, i);
    assert.strictEqual(moveCut(plan, i, min - 1), plan);
    assert.strictEqual(moveCut(plan, i, max + 1), plan);
    for (let f = min; f <= max; f++) {
      const result = moveCut(plan, i, f);
      assert.equal(result.shots[i].end, f);
      assert.equal(result.shots[i + 1].start, f);
      assert.ok(reviewAnime(result, pilotPolicy).ready);
    }
  }
});
