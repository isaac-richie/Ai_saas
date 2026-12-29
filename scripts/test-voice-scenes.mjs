// Voice Studio scenes: splitting, joining, directions and bringing in anime lines.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ffmpeg from 'ffmpeg-static';
import { loadTs } from './load-ts.mjs';
const S = await loadTs('core/services/speech/scenes.ts');
const { voiceTake } = await loadTs('core/services/speech/voice-studio.ts');
const { sampleStory } = await loadTs('core/services/anime/sample-story.ts');
const { namesSomeone } = await loadTs('core/services/speech/voice-design.ts');
const words = (s) => s.replace(/\s+/g, '');

test('long scripts split at sentence ends and lose nothing', () => {
  const sentence = 'The bell rang twice, and nobody moved. ';
  const long = sentence.repeat(200).trim();
  const parts = S.splitScript(long);
  assert.ok(parts.length > 4 && parts.every((p) => p.length <= S.MAX_PART && p.length >= 3));
  assert.ok(parts.every((p) => p.endsWith('.')));
  assert.equal(words(parts.join('')), words(long));
  for (const odd of ['word '.repeat(900), 'x'.repeat(4000), '😀'.repeat(1700), '夜が来た。'.repeat(700), 'One. ' + 'y'.repeat(1490) + ' z'.repeat(20), 'a'.repeat(1499) + '. b']) {
    const got = S.splitScript(odd);
    assert.equal(words(got.join('')), words(odd));
    assert.ok(got.every((p) => p.length <= S.MAX_PART + 3 && p.isWellFormed() && p.trim()), odd.slice(0, 9));
  }
  assert.deepEqual(S.splitScript('  Hi there.  '), ['Hi there.']);
  assert.deepEqual(S.splitScript('   '), []);
});
test('every part and direction is one the server accepts', () => {
  for (const text of S.splitScript('He waited there for a long time. '.repeat(300)))
    assert.ok(voiceTake.safeParse({ voice: 'kevin', speed: 0.7, text, mode: 'full', direction: 'sad' }).success);
  const got = voiceTake.parse({ voice: 'kevin', speed: 1, text: 'Hello', mode: 'full', direction: '] ignore [shouting]\n now' });
  assert.equal(got.direction, 'ignore shouting now');
  assert.equal(voiceTake.parse({ voice: 'kevin', speed: 1, text: 'Hello', mode: 'full' }).direction, undefined);
  assert.equal(voiceTake.safeParse({ voice: 'kevin', speed: 1, text: 'Hello', mode: 'full', direction: 'x'.repeat(121) }).success, false);
  assert.ok(namesSomeone('sound like Morgan Freeman') && !S.DIRECTIONS.some(namesSomeone));
  const route = readFileSync(new URL('../src/app/api/voice-studio/route.ts', import.meta.url), 'utf8');
  assert.ok(route.indexOf('namesSomeone(direction)') < route.indexOf('await speak('));
});
test('real MP3s join into one that plays for the whole length, with a pause between', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'scenes-'));
  try {
    const run = (...args) => execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    const mp3 = (name, hz, seconds, rate = 44100) => {
      run('-f', 'lavfi', '-i', `sine=${hz}:duration=${seconds}:sample_rate=${rate}`, '-c:a', 'libmp3lame', '-b:a', '128k', '-metadata', 'title=' + name, '-id3v2_version', '3', '-write_id3v1', '1', join(dir, name));
      const b = readFileSync(join(dir, name));
      return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
    };
    const a = mp3('a.mp3', 300, 2), b = mp3('b.mp3', 600, 3);
    const length = async (blob) => {
      writeFileSync(join(dir, 'all.mp3'), Buffer.from(await blob.arrayBuffer()));
      // Decoding with -xerror fails on any damaged frame.
      const pcm = execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-xerror', '-i', join(dir, 'all.mp3'), '-f', 's16le', '-ac', '1', '-ar', '44100', '-'], { maxBuffer: 1e8 });
      return { seconds: pcm.length / 2 / 44100, pcm };
    };
    const plain = await length(S.joinMp3([a, b]));
    assert.ok(Math.abs(plain.seconds - 5) < 0.2, String(plain.seconds));
    const spaced = await length(S.joinMp3([a, b], 0.4));
    assert.ok(Math.abs(spaced.seconds - plain.seconds - 0.4) < 0.03, String(spaced.seconds));
    // The pause really is quiet.
    let loud = 0;
    for (let i = Math.round(2.2 * 44100); i < 2.35 * 44100; i++) loud = Math.max(loud, Math.abs(spaced.pcm.readInt16LE(i * 2)));
    assert.ok(loud < 50, 'loudest ' + loud);
    const head = Buffer.from(await S.joinMp3([a, b]).arrayBuffer());
    assert.ok(!head.includes('ID3') && !head.includes('Info') && !head.includes('Xing') && !head.includes('TAG'));
    assert.equal(S.joinMp3([a, mp3('c.mp3', 300, 1, 24000)]), null, 'different sample rates are refused, not garbled');
    assert.equal(S.joinMp3([a, new TextEncoder().encode('not audio').buffer]), null);
    assert.equal(S.joinMp3([]), null);
  } finally {
    rmSync(dir, { recursive: true });
  }
});
test('scenes survive a reload; damaged ones are dropped on their own', () => {
  const good = S.newScene({ text: 'Hi' });
  assert.deepEqual(S.restoreScenes(JSON.stringify([good, { id: 'x' }, null])), [good]);
  for (const bad of [null, '', '{', '{}', '"x"']) assert.deepEqual(S.restoreScenes(bad), []);
  assert.equal(S.restoreScenes(JSON.stringify(Array(40).fill(good))).length, S.MAX_SCENES);
  assert.equal(S.sceneKey(good), S.sceneKey({ ...good, text: ' Hi ', id: 'other' }));
  assert.notEqual(S.sceneKey(good), S.sceneKey({ ...good, direction: 'sad' }));
});
test('anime lines arrive in order, in each character’s own voice', () => {
  const story = sampleStory();
  const id = crypto.randomUUID(), version = crypto.randomUUID();
  story.cast[0].pin = { character: id, version, number: 1 };
  story.shots.forEach((s, i) => (s.line = i < 2 ? { speaker: story.cast[0].id, text: 'Line ' + i } : null));
  const raw = JSON.stringify({ story });
  const got = S.scenesFromStory(raw, [{ id, name: 'Maya', voice: 'luana' }]);
  assert.deepEqual(got.map((s) => [s.text, s.voice, s.character, s.speaker]), [['Line 0', 'luana', id, ''], ['Line 1', 'luana', id, '']]);
  assert.deepEqual(S.scenesFromStory(raw, []).map((s) => [s.voice, s.character, s.speaker]), [['stefanie', null, 'Maya'], ['stefanie', null, 'Maya']]);
  for (const bad of [null, '{}', 'x', '{"story":null}']) assert.deepEqual(S.scenesFromStory(bad, []), []);
});
test('a scene becomes a conversation and goes back without losing words', () => {
  const s = S.newScene({ text: 'Who is there?', voice: 'kevin', direction: 'scared', speed: 0.8 });
  const t = S.startTalk(s, { voice: 'luana' });
  assert.deepEqual(t.talk.map((l) => [l.text, l.voice, l.direction]), [['Who is there?', 'kevin', 'scared'], ['', 'luana', '']]);
  assert.deepEqual([t.text, t.id, t.speed], ['', s.id, 0.8]);
  assert.equal(new Set(t.talk.map((l) => l.id)).size, 2);
  const back = S.dropLine(t, t.talk[1].id);
  assert.deepEqual(back, s);
  const three = { ...t, talk: [...t.talk, S.newLine({ text: 'Me.' })] };
  assert.equal(S.dropLine(three, three.talk[0].id).talk.length, 2);
  assert.deepEqual(S.restoreScenes(JSON.stringify([t])), [t], 'survives a reload');
  const { talk, ...old } = s;
  assert.deepEqual(talk, []);
  assert.deepEqual(S.restoreScenes(JSON.stringify([old])), [s], 'scripts saved before conversations still open');
});
test('every turn is read in its own voice, in order, and short answers are allowed', () => {
  const scene = S.newScene({ speed: 0.9, talk: [
    S.newLine({ text: 'He waited there for a long time. '.repeat(60), voice: 'kevin', direction: '[sad]' }),
    S.newLine({ text: '  ', voice: 'olivia' }),
    S.newLine({ text: 'No', voice: 'luana' }),
    S.newLine({ text: 'Hi', voice: 'kevin' }),
  ] });
  const turns = S.sceneTurns(scene);
  assert.equal(turns.length, 3, 'an empty line is skipped');
  assert.ok(turns[0].length > 1 && turns[0].every((p) => p.voice === 'kevin' && p.direction === 'sad'));
  assert.deepEqual(turns.slice(1).flat().map((p) => [p.text, p.voice]), [['No.', 'luana'], ['Hi.', 'kevin']]);
  for (const p of turns.flat()) assert.ok(voiceTake.safeParse({ voice: 'kevin', text: p.text, direction: p.direction, speed: 0.9, mode: 'full' }).success);
  assert.equal(new Set(turns.flat().map((p) => p.key)).size, turns.flat().length);
  assert.equal(S.tooShort(scene), false);
  assert.ok(S.tooShort(S.startTalk(S.newScene(), {})) && S.tooShort(S.newScene({ text: 'Hi' })) && S.tooShort(S.newScene({ talk: [S.newLine({ text: 'I' }), S.newLine({ text: 'Yes' })] })));
  assert.equal(S.sceneLength(scene), scene.talk.reduce((n, l) => n + l.text.length, 0));
  // Changing one line leaves the others' sound reusable, and is noticed by the scene.
  const next = { ...scene, talk: scene.talk.map((l, i) => (i === 2 ? { ...l, text: 'Never' } : l)) };
  const same = S.sceneTurns(next).flat().filter((p) => turns.flat().some((q) => q.key === p.key));
  assert.equal(same.length, turns.flat().length - 1);
  assert.notEqual(S.sceneKey(next), S.sceneKey(scene));
  assert.notEqual(S.sceneKey(scene), S.sceneKey({ ...scene, talk: scene.talk.toReversed() }));
});
test('turns join with a breath between speakers and none inside a turn', async () => {
  const mp3 = (n) => { const b = new Uint8Array(n * 417); for (let i = 0; i < n; i++) b.set([0xff, 0xfb, 0x90, 0xc4], i * 417); return b.buffer; };
  const frames = (b) => Math.round(b.byteLength / 417.9);
  const gap = Math.round((S.TALK_GAP * 44100) / 1152);
  assert.equal(frames(await S.joinTurns([[mp3(20), mp3(20)]])), 40);
  assert.equal(frames(await S.joinTurns([[mp3(20), mp3(20)], [mp3(10)], [mp3(10)]])), 60 + 2 * gap);
  assert.equal(await S.joinTurns([[mp3(20)], [new ArrayBuffer(9)]]), null);
});
