import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import ffmpeg from 'ffmpeg-static';
import { loadTs } from './load-ts.mjs';
import { zodTextFormat } from 'openai/helpers/zod';
const D = await loadTs('core/services/anime/direction.ts');
const S = await loadTs('core/services/anime/story.ts');
const { directStory } = await loadTs('core/services/anime/director.ts');
const { sampleStory, platformSevenDraft } = await loadTs('core/services/anime/sample-story.ts');
const P = await loadTs('app/dev/anime/stories/production.ts');
const { buildNormalizeArgs } = await loadTs('core/services/timeline-render.ts');
const { animeExportPlan } = await loadTs('core/services/anime/export.ts');
test('movement measures screen travel and ignores static and ambiguous patches', () => {
  const a = Uint8Array.from({ length: 576 }, (_, i) => (i * i * 47 + i * 101) % 251);
  const b = Uint8Array.from(a, (_, i) => a[i - 2] ?? 0);
  assert.equal(D.movement(a, b).direction, 'right');
  assert.deepEqual(D.movement(a, a), { energy: 0, direction: 'mixed' });
});
test('director receives rhythm without video bytes and returns separate poses', async () => {
  const rhythm = { seconds: 1, beats: [{ at: 0, motion: 'burst', direction: 'left' }] };
  assert.ok(!D.rhythmSchema.safeParse({ ...rhythm, url: 'bad' }).success);
  assert.ok(
    !D.rhythmSchema.safeParse({ ...rhythm, beats: [...rhythm.beats, ...rhythm.beats] }).success
  );
  const draft = structuredClone(platformSevenDraft);
  for (const s of draft.shots) {
    s.openingPose = 'Open hand above table';
    s.closingPose = 'Closed hand below table';
  }
  assert.equal(zodTextFormat(S.draftSchemaFor({}, true), 'directed').strict, true);
  const r = await directStory(
    async (_, input, images) => {
      assert.deepEqual(JSON.parse(input).motion_reference, rhythm);
      assert.deepEqual(images, []);
      return draft;
    },
    { idea: 'A courier finds a letter.', rhythm }
  );
  assert.equal(r.ok, true);
  const first = P.productionShots(r.story, [])[0];
  assert.match(first.prompt, /Open hand above/);
  assert.ok(!first.prompt.includes(draft.shots[0].action));
  assert.ok(!first.prompt.includes(draft.shots[0].closingPose));
  assert.match(first.endPrompt, /Closed hand below/);
  assert.match(first.pairedMotion, /all five seconds/);
});
test('paired takes keep approved endings, invalidate stale links, and cue edits reuse media', () => {
  const story = sampleStory(),
    before = P.productionShots(story, [])[0].key;
  story.shots[0].cue = { ...D.noCue, impact: 'flare', sound: 'drum' };
  assert.equal(P.productionShots(story, [])[0].key, before);
  const takes = story.shots.map(() => ({
    still: 'https://example.org/a',
    stillApproved: true,
    clip: 'https://example.org/b',
    approved: true,
  }));
  const t = P.finish(takes[0], 'end', 'https://example.org/z');
  assert.ok(!t.clip && !t.approved && !t.endApproved);
  takes[0] = {
    ...P.finish({ ...t, endApproved: true }, 'clip', 'https://example.org/video'),
    approved: true,
  };
  takes[1].linkedFrom = t.end;
  assert.equal(P.exportProps(story, takes).direction[0].paired, true);
  takes[0].end = 'https://example.org/new';
  assert.equal(P.exportProps(story, takes), null);
  assert.ok(!P.finish(takes[0], 'still', 'https://example.org/replaced').end);
});
test('reject arbitrary effects, invalid offset and mismatched cue counts', () => {
  const base = 'https://studio.supabase.co',
    input = {
      title: 'Test',
      resolution: '1080x1920',
      urls: [1, 2, 3].map((i) => base + '/storage/v1/object/public/renders/me/' + i + '.mp4'),
      durationsMs: [5000, 5000, 5000],
    };
  const plan = (cue, n = 3) =>
    animeExportPlan({ ...input, direction: Array(n).fill({ paired: true, cue }) }, 'me', base);
  assert.ok(plan(D.noCue));
  assert.equal(plan({ ...D.noCue, impact: 'untrusted' }), null);
  assert.equal(plan({ ...D.noCue, sound: 'strike', delay: 2, frame: 119 }), null);
  assert.equal(plan(D.noCue, 1), null);
});
test('real export places an ink frame and a delayed sound without duration drift', () => {
  const dir = mkdtempSync(join(tmpdir(), 'anime-fixture-'));
  const run = (args) =>
    execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', ...args], { maxBuffer: 5e6 });
  try {
    const input = join(dir, 'src.mov'),
      output = join(dir, 'out.mov'),
      cueFile = join(dir, 'hit.pcm');
    run(['-f', 'lavfi', '-i', 'color=c=blue:s=64x64:r=24:d=5', '-c:v', 'libx264', input]);
    for (const impact of ['flare', 'smear', 'ink']) {
      const cue = { ...D.noCue, impact, sound: 'strike', frame: 6, delay: 2 };
      writeFileSync(cueFile, Buffer.from(D.cueSamples(cue, 48).buffer));
      run(
        buildNormalizeArgs({
          input,
          output,
          cueFile,
          animeCue: cue,
          width: 64,
          height: 64,
          trimStartSec: 0,
          hasAudio: false,
          volume: 1,
          durationSec: 2,
          speed: 2.5,
          colorFilter: '',
          fps: 24,
        })
      );
      const bytes = run(['-i', output, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
      const blue = (n) => bytes[n * 64 * 64 * 3 + 2];
      assert.equal(bytes.length, 48 * 64 * 64 * 3);
      if (impact !== 'smear') {
        assert.ok(blue(5) > 200);
        assert.ok(blue(6) < 30);
        assert.ok(blue(10) > 200);
      }
      const audio = run(['-i', output, '-f', 's16le', '-ac', '1', '-']);
      assert.equal(audio.length, 192000);
      assert.ok(audio.subarray(0, 31500).every((x) => !x));
      assert.ok(audio.subarray(32000, 33000).some((x) => x));
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test('reference contacts follow the cut, including a boundary and last frame', () => {
  const ref = {
    seconds: 30,
    beats: [{ at: 0, motion: 'hold', direction: 'mixed' }],
    markers: [
      { at: 6, beat: 'contact' },
      { at: 29.999, beat: 'cut' },
    ],
  };
  const shots = Array.from({ length: 5 }, () => ({ frames: 72 }));
  assert.equal(D.markersForShot(ref, shots, 0).length, 0);
  assert.equal(D.markersForShot(ref, shots, 1)[0].frame, 0);
  assert.equal(D.markersForShot(ref, shots, 4)[0].frame, 71);
  assert.equal(
    D.rhythmSchema.safeParse({ ...ref, markers: [{ at: 31, beat: 'contact' }] }).success,
    false
  );
});
test('director poses and cue approvals survive a browser reload', async () => {
  const { storyKey } = await loadTs('core/services/anime/compile.ts');
  const story = sampleStory();
  const shot = story.shots[0];
  shot.closingPose = 'Cup raised';
  shot.openingPose = 'Cup on saucer';
  shot.cue = { ...D.noCue, frame: 7, sound: 'strike' };
  const loaded = S.storySchema.parse(JSON.parse(JSON.stringify(story)));
  assert.equal(storyKey(story), storyKey(loaded));
  assert.equal(P.productionShots(story, [])[0].key, P.productionShots(loaded, [])[0].key);
  loaded.shots[0].cue.frame++;
  assert.notEqual(storyKey(story), storyKey(loaded));
  assert.equal(P.productionShots(story, [])[0].key, P.productionShots(loaded, [])[0].key);
});
