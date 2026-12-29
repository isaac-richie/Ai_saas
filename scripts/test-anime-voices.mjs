// A character's chosen voice on their lines: filming, timing and the exported sound.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ffmpeg from 'ffmpeg-static';
import { loadTs } from './load-ts.mjs';
const { sampleStory } = await loadTs('core/services/anime/sample-story.ts');
const { productionShots, exportProps, finish, takeSchema } = await loadTs('app/dev/anime/stories/production.ts');
const { spokenLine, currentVoice, lineVoiceKey } = await loadTs('core/services/anime/line-voice.ts');
const { animeExportPlan } = await loadTs('core/services/anime/export.ts');
const { buildMusicMixArgs } = await loadTs('core/services/timeline-render.ts');
const me = '11111111-2222-3333-4444-555555555555';
const file = (n = 'a', who = me) => `${who}/voice/${n.repeat(8)}-bbbb-cccc-dddd-eeeeeeeeeeee.mp3`;
function film() {
  const story = sampleStory();
  story.cast[0].pin = { character: 'c', version: 'v', number: 1 };
  story.shots.forEach((s, i) => (s.line = i < 2 ? { speaker: story.cast[0].id, text: 'Line ' + i } : null));
  story.shots.slice(0, 2).forEach((s) => s.cast.includes(story.cast[0].id) || s.cast.push(story.cast[0].id));
  const mine = (voice) => [{ id: 'c', voice, versions: [{ id: 'v', style: story.look, approved: true, face: 'https://e.org/f', body: 'https://e.org/b' }] }];
  return { story, mine };
}

test('choosing a voice films the line without speech and never strands a paid take', () => {
  const { story, mine } = film();
  const plain = productionShots(story, mine(null)), voiced = productionShots(story, mine('kevin'));
  assert.deepEqual(voiced.map((s) => s.key), plain.map((s) => s.key));
  assert.match(plain[0].motion, / says: “Line 0”/);
  for (const text of [voiced[0].motion, voiced[0].pairedMotion]) assert.match(text, /mouths the words: “Line 0”.*no voice, speech or vocal sound/);
  assert.deepEqual(voiced.map((s) => s.mouthed), story.shots.map((_, i) => i < 2));
  assert.ok(plain.every((s) => !s.mouthed));
  delete story.cast[0].pin;
  assert.equal(spokenLine(story, 0, mine('kevin')).voice, null, 'only saved characters have a chosen voice');
  assert.equal(spokenLine(story, 2, mine('kevin')), null);
});
test('a voice take survives redrawing, and stops counting when the voice or words change', () => {
  const { story, mine } = film();
  const voice = { path: file(), seconds: 1.5, key: lineVoiceKey('kevin', 'Line 0'), start: 0.3, own: true };
  assert.equal(currentVoice(spokenLine(story, 0, mine('kevin')), voice), voice);
  assert.equal(currentVoice(spokenLine(story, 0, mine('luana')), voice), null);
  assert.equal(currentVoice(spokenLine(story, 0, mine(null)), voice), null);
  story.shots[0].line.text = 'New words';
  assert.equal(currentVoice(spokenLine(story, 0, mine('kevin')), voice), null);
  const job = (mouthed) => ({ still: 'https://e.org/s', stillApproved: true, voice, job: { kind: 'clip', taskId: 'task12', mouthed } });
  assert.deepEqual([finish(job(true), 'clip', 'https://e.org/c')].map((t) => [t.mouthed, t.voice.own])[0], [true, true]);
  assert.deepEqual([finish(job(false), 'clip', 'https://e.org/c')].map((t) => [t.mouthed, t.voice.own])[0], [undefined, false]);
  assert.equal(finish(job(true), 'still', 'https://e.org/n').voice, voice);
  const saved = takeSchema.parse(JSON.parse(JSON.stringify(finish(job(true), 'clip', 'https://e.org/c'))));
  assert.deepEqual([saved.voice, saved.mouthed], [voice, true]);
  assert.equal(takeSchema.parse({ clip: 'https://e.org/c', voice: { path: 4 } }).clip, 'https://e.org/c', 'a damaged voice never loses a paid clip');
});
test('voices land on their shots, stay in the film and never talk over the next line', () => {
  const { story, mine } = film();
  const takes = story.shots.map((_, i) => ({ still: 'https://e.org/s', stillApproved: true, approved: true, clip: `https://s.supabase.co/storage/v1/object/public/renders/${me}/${i}.mp4`,
    ...(i < 2 ? { voice: { path: file('ab'[i]), seconds: 9, key: lineVoiceKey('kevin', 'Line ' + i), start: i ? 0 : 0.5, own: Boolean(i) } } : {}) }));
  const props = { ...exportProps(story, takes, mine('kevin')), resolution: '1080x1920' };
  assert.equal(props.voices.length, 2);
  assert.equal(exportProps(story, takes, mine('luana')).voices, undefined);
  const plan = (patch = {}) => animeExportPlan({ ...props, ...patch }, me, 'https://s.supabase.co');
  const got = plan();
  const second = Math.round(got.shots[0].durationS * 1000);
  assert.deepEqual(got.voices.map((v) => [v.startMs, v.endMs, v.own]), [[500, second, false], [second, second + 9000, true]]);
  const last = plan({ voices: [{ ...props.voices[0], shot: story.shots.length - 1, start: 0, seconds: 30 }] });
  assert.equal(last.voices[0].endMs, 15000);
  assert.equal(plan({ voices: undefined }).voices, undefined);
  const v = props.voices[0];
  for (const voices of [[{ ...v, path: file('a', '9' + me.slice(1)) }], [{ ...v, shot: 40 }], [v, v], [{ ...v, start: 5 }], [{ ...v, path: 'x' }], [{ ...v, seconds: -1 }]]) assert.equal(plan({ voices }), null, JSON.stringify(voices[0]));
});
test('in the real mix the line is on top, the clip sound dips under it and comes back', () => {
  const dir = mkdtempSync(join(tmpdir(), 'anime-voice-'));
  const run = (...a) => execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', ...a], { maxBuffer: 1e8 });
  try {
    const at = (n) => join(dir, n);
    run('-f', 'lavfi', '-i', 'color=black:s=64x64:r=24:d=6', '-f', 'lavfi', '-i', 'sine=300:d=6', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', at('v.mp4'));
    run('-f', 'lavfi', '-i', 'sine=2000:d=2', '-af', 'volume=4', at('say.mp3'));
    run('-f', 'lavfi', '-i', 'sine=900:d=6', at('song.mp3'));
    const cue = (path, startSec, durationSec, lead) => ({ path: at(path), startSec, trimSec: 0, durationSec, volume: 1, fadeInSec: 0, fadeOutSec: 0.05, lead });
    const level = (name, hz, from) => {
      const pcm = run('-ss', String(from), '-t', '0.6', '-i', at(name), '-af', `bandpass=f=${hz}:w=60,bandpass=f=${hz}:w=60`, '-f', 's16le', '-ac', '1', '-');
      let sum = 0;
      for (let i = 4000; i + 1 < pcm.length; i += 2) sum += pcm.readInt16LE(i) ** 2;
      return Math.sqrt(sum / ((pcm.length - 4000) / 2));
    };
    const seconds = (name) => run('-i', at(name), '-map', '0:a', '-f', 's16le', '-ac', '1', '-ar', '8000', '-').length / 16000;
    const mix = (name, keepVideoAudio, ...music) => run(...buildMusicMixArgs({ video: at('v.mp4'), output: at(name), totalSec: 6, keepVideoAudio, music }).slice(1));
    mix('one.mp4', true, cue('say.mp3', 2, 2, true));
    assert.ok(Math.abs(seconds('one.mp4') - 6) < 0.15, 'the film keeps its length');
    assert.ok(level('one.mp4', 2000, 2.8) > 1000 && level('one.mp4', 2000, 0.8) < 60, 'heard only in its place');
    assert.ok(level('one.mp4', 300, 2.8) < 0.7 * level('one.mp4', 300, 0.8), 'the clip dips');
    assert.ok(level('one.mp4', 300, 5) > 0.9 * level('one.mp4', 300, 0.8), 'and comes back');
    // A line at the very end isn't faded away with the music.
    mix('end.mp4', true, cue('say.mp3', 4, 2, true));
    assert.ok(level('end.mp4', 2000, 5) > 0.85 * level('end.mp4', 2000, 4.2));
    mix('both.mp4', true, cue('say.mp3', 2, 2, true), cue('song.mp3', 0, 6));
    assert.ok(level('both.mp4', 2000, 2.8) > 1000 && level('both.mp4', 900, 0.8) > 30 && Math.abs(seconds('both.mp4') - 6) < 0.15);
    mix('mute.mp4', false, cue('say.mp3', 2, 2, true), cue('song.mp3', 0, 6));
    assert.ok(level('mute.mp4', 2000, 2.8) > 1000 && level('mute.mp4', 900, 0.8) > 100 && level('mute.mp4', 300, 0.8) < 60);
  } finally {
    rmSync(dir, { recursive: true });
  }
});
test('export copies each voice for the Editor, silences doubled speech and cleans up', () => {
  const src = readFileSync(new URL('../src/core/actions/anime-export.ts', import.meta.url), 'utf8');
  assert.match(src, /!v\.own\) \? \{ volume: 0 \}/);
  assert.match(src, /lead: true/);
  assert.match(src, /remove\(copies\)/);
});
