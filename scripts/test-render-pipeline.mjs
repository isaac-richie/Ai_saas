import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { loadTs } from './load-ts.mjs';

const run = promisify(execFile);
const ffmpeg = createRequire(import.meta.url)('ffmpeg-static');
const { renderTimeline, ownStoragePath, planParts } = await loadTs('core/services/timeline-render-job.ts');
const { probeMedia } = await loadTs('core/services/media-probe.ts');
const { decodeMono, ANALYSIS_RATE } = await loadTs('core/services/beat-detect.ts');

/** Just enough of the Supabase client for the render: filtered selects, storage download and upload. */
function fakeSupabase(tables, files, uploads) {
  const query = (rows) => {
    let result = [...rows];
    const q = {
      select: () => q,
      order: (key) => { result.sort((a, b) => (a[key] > b[key] ? 1 : -1)); return q; },
      eq: (key, value) => { result = result.filter((r) => r[key] === value); return q; },
      in: (key, values) => { result = result.filter((r) => values.includes(r[key])); return q; },
      maybeSingle: async () => ({ data: result[0] ?? null }),
      then: (resolve) => resolve({ data: result }),
    };
    return q;
  };
  return {
    from: (table) => query(tables[table] || []),
    storage: {
      from: (bucket) => ({
        download: async (path) => (uploads[`${bucket}/${path}`] ? { data: new Blob([uploads[`${bucket}/${path}`]]) } : files[`${bucket}/${path}`] ? { data: new Blob([files[`${bucket}/${path}`]]) } : { data: null }),
        upload: async (path, bytes) => { uploads[`${bucket}/${path}`] = bytes; return { error: null }; },
        remove: async (paths) => { paths.forEach((p) => delete uploads[`${bucket}/${p}`]); return { error: null }; },
        getPublicUrl: (path) => ({ data: { publicUrl: `https://cdn.test/${bucket}/${path}` } }),
      }),
    },
  };
}

const USER = '11111111-1111-1111-1111-111111111111';
const clip = (id, track_id, start, end, extra = {}) => ({
  id, track_id, take_id: null, asset_url: null, clip_type: 'video', start_ms: start, end_ms: end, trim_start_ms: 0, trim_end_ms: null,
  volume: 1, opacity: 1, transition_in: null, transition_in_ms: 0, transition_out: null, transition_out_ms: 0, color_grade_id: null, metadata: {}, order_index: 0, ...extra,
});
const track = (id, track_type, order_index, extra = {}) => ({ id, timeline_id: 'tl', name: id, track_type, order_index, muted: false, locked: false, visible: true, ...extra });

describe('full timeline render', () => {
  let dir;
  const sources = {};
  before(async () => {
    dir = await mkdtemp(join(tmpdir(), 'vw-pipeline-'));
    const make = async (name, args) => { const f = join(dir, name); await run(ffmpeg, ['-y', ...args, f]); sources[name] = await readFile(f); };
    await make('silent.mp4', ['-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=30:duration=3', '-pix_fmt', 'yuv420p']);
    await make('voiced.mp4', ['-f', 'lavfi', '-i', 'testsrc2=size=480x480:rate=25:duration=3', '-f', 'lavfi', '-i', 'sine=frequency=600:duration=3', '-pix_fmt', 'yuv420p', '-shortest']);
    await make('song.mp3', ['-f', 'lavfi', '-i', 'sine=frequency=220:duration=20', '-c:a', 'libmp3lame']);
  });
  after(async () => { if (dir) await rm(dir, { recursive: true, force: true }); });

  function scenario(overrides = {}) {
    const tables = {
      timeline_projects: [{ id: 'tl', project_id: 'p1', fps: 24, resolution: '640x360', color_grade_id: 'warm-film' }],
      timeline_tracks: [track('v', 'video', 0), track('a', 'audio', 1), track('c', 'caption', 2)],
      timeline_clips: [
        clip('c1', 'v', 0, 2500, { asset_url: 'https://x/silent.mp4', transition_out: 'crossfade', transition_out_ms: 500 }),
        clip('c2', 'v', 2500, 5000, { asset_url: 'https://x/voiced.mp4', color_grade_id: 'cool-noir' }),
        clip('m1', 'a', 0, 20000, { clip_type: 'audio', volume: 0.7, metadata: { storage_path: `${USER}/music/song.mp3` } }),
        clip('t1', 'c', 500, 2000, { clip_type: 'caption', metadata: { text: 'Hello world', style: 'bold_center' } }),
      ],
      ...overrides,
    };
    const uploads = {};
    const supabase = fakeSupabase(tables, { [`elements/${USER}/music/song.mp3`]: sources['song.mp3'] }, uploads);
    const progress = [];
    return {
      uploads, progress,
      ctx: {
        supabase, userId: USER, timelineId: 'tl', ffmpeg,
        onProgress: async (p, stage) => { progress.push([p, stage]); },
        fetchClip: async (url) => sources[url.split('/').pop()],
      },
    };
  }

  it('keeps a 16-cut anime edit at 1080 frames with a single impact and delayed audio', async () => {
    const fixture = join(dir, 'source.mov');
    await run(ffmpeg, ['-y', '-f', 'lavfi', '-i', 'color=c=blue:s=96x64:r=24:d=5', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', '5', '-c:a','pcm_s16le',fixture]);
    sources['source.mov'] = await readFile(fixture);
    let start = 0;
    const lengths = [2,3,2,2,2,5,3,2,3,3,3,2,3,2,3,5];
    const cuts = lengths.map((sec,i) => {
      const at = start;
      start += sec * 1000;
      return clip('cut'+i,'v',at,start,{
        asset_url:'https://x/source.mov',
        metadata:{speed:5/sec,...(i===11?{animeCue:{impact:'flare',sound:'strike',level:65,frame:6,delay:2}}:{})}
      });
    });
    const {ctx, uploads} = scenario({
      timeline_projects:[{id:'tl',project_id:'p1',fps:24,resolution:'192x108'}],
      timeline_clips:cuts
    });
    const result=await renderTimeline(ctx);
    const out=join(dir,'sequence.mp4');
    await writeFile(out,uploads['renders/'+result.storageKey]);
    const decode=async (args)=>(await run(ffmpeg,['-loglevel','error','-i',out,...args,'-'],{encoding:'buffer',maxBuffer:6000000})).stdout;
    const frames=await decode(['-vf','scale=4:4','-pix_fmt','rgb24','-f','rawvideo']);
    assert.equal(frames.length,1080*48);
    const dark=Array.from({length:1080},(_,i)=>i).filter(i=>frames[i*48+2]<40);
    assert.deepEqual(dark,[726]);
    const pcm=await decode(['-ac','1','-ar','48000','-f','s16le']);
    let startSample=0;
    while(startSample*2<pcm.length && Math.abs(pcm.readInt16LE(startSample*2))<500)startSample++;
    assert.ok(Math.abs(startSample-728*2000)<160, 'strike at sample '+startSample);
  });

  it('splits only long, silent, plain-cut edits, into whole shots with none lost', () => {
    const shots = (n, sec, extra = {}) => Array.from({ length: n }, (_, i) => ({ start_ms: i * sec * 1000, end_ms: (i + 1) * sec * 1000, transition_out: null, ...extra }));
    assert.equal(planParts(shots(5, 6), true), null);
    assert.equal(planParts(shots(40, 6), false), null);
    assert.equal(planParts(shots(40, 6, { transition_out: 'crossfade' }), true), null);
    for (const [n, sec] of [[40, 6], [60, 4], [8, 6], [24, 10], [47, 5.1]]) {
      const parts = planParts(shots(n, sec), true);
      assert.equal(parts[0].from, 0); assert.equal(parts.at(-1).to, n);
      parts.forEach((p, i) => { if (i) assert.equal(p.from, parts[i - 1].to); assert.ok(p.to > p.from && (p.to - p.from) * sec <= 31, `${p.from}-${p.to}`); });
    }
  });

  it('a long video made in parts has the same frames, sound and captions as one made in one go', async () => {
    const small = join(dir, 'small.mp4');
    await run(ffmpeg, ['-y', '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=24:duration=6.2', '-pix_fmt', 'yuv420p', small]);
    sources['small.mp4'] = await readFile(small);
    const lengths = [5.3, 4.1, 6, 5.7, 4.9, 6, 4.4, 5.6, 6, 4]; // 52 s, cuts on tenths of a second
    let at = 0;
    const clips = lengths.map((sec, i) => { const start = Math.round(at * 1000); at += sec; return clip(`s${i}`, 'v', start, Math.round(at * 1000), { asset_url: 'https://x/small.mp4' }); });
    const total = Math.round(at * 1000);
    const words = [['one', 14.6], ['two', 15.2], ['three', 15.8]].map(([word, s]) => ({ word, start_sec: s, end_sec: s + 0.5 }));
    const tables = {
      timeline_projects: [{ id: 'tl', project_id: 'p1', fps: 24, resolution: '160x90', frame_fit: 'fill' }],
      timeline_tracks: [track('v', 'video', 0, { muted: true }), track('a', 'audio', 1), track('c', 'caption', 2)],
      timeline_clips: [...clips, clip('m1', 'a', 0, total, { clip_type: 'audio', metadata: { storage_path: `${USER}/music/song.mp3`, fade_in_sec: 0 } }),
        clip('t1', 'c', 14600, 16400, { clip_type: 'caption', metadata: { text: 'one two three', style: 'karaoke', words } }),
        clip('t2', 'c', 40000, 42000, { clip_type: 'caption', metadata: { text: 'later on', style: 'karaoke' } })],
    };
    const whole = scenario(tables), split = scenario(tables), asked = [];
    split.ctx.renderPart = async (part) => { asked.push(part); return (await renderTimeline({ ...split.ctx, renderPart: undefined, part })).storageKey; };
    const [a, b] = await Promise.all([renderTimeline(whole.ctx), renderTimeline(split.ctx)]);
    assert.ok(asked.length >= 3);
    assert.deepEqual(Object.keys(split.uploads), [`renders/${b.storageKey}`], 'the parts are cleaned up');
    const read = async (name, bytes) => {
      const file = join(dir, name); await writeFile(file, bytes);
      const frames = (await run(ffmpeg, ['-v', 'error', '-i', file, '-vf', 'scale=32:18', '-pix_fmt', 'gray', '-f', 'rawvideo', '-'], { encoding: 'buffer', maxBuffer: 5e7 })).stdout;
      return { frames, info: await probeMedia(ffmpeg, file) };
    };
    const [x, y] = await Promise.all([read('whole.mp4', whole.uploads[`renders/${a.storageKey}`]), read('split.mp4', split.uploads[`renders/${b.storageKey}`])]);
    assert.equal(x.frames.length, y.frames.length); assert.equal(y.frames.length / 576, Math.round((total / 1000) * 24));
    assert.ok(y.info.hasAudio && Math.abs(x.info.durationSec - y.info.durationSec) < 0.05);
    let worst = 0;
    for (let f = 0; f < x.frames.length; f += 576) { let sum = 0; for (let i = f; i < f + 576; i++) sum += Math.abs(x.frames[i] - y.frames[i]); worst = Math.max(worst, sum / 576); }
    assert.ok(worst < 4, `the most different frame differs by ${worst.toFixed(1)} of 255`);
  });

  it('a muted vocals track is left out of the export, and is used once it is turned on', async () => {
    // Its file isn't there, so the export only works while nobody asks for it.
    const edit = (muted) => scenario({
      timeline_tracks: [track('v', 'video', 0, { muted: true }), track('a', 'audio', 1), track('a2', 'audio', 2, { muted, name: 'Vocals' })],
      timeline_clips: [clip('s0', 'v', 0, 3000, { asset_url: 'https://x/silent.mp4' }), clip('m1', 'a', 0, 3000, { clip_type: 'audio', metadata: { storage_path: `${USER}/music/song.mp3` } }),
        clip('m2', 'a2', 0, 3000, { clip_type: 'audio', metadata: { storage_path: `${USER}/music/vocals-that-are-missing.wav` } })],
    });
    const quiet = edit(true); await renderTimeline(quiet.ctx); assert.equal(Object.keys(quiet.uploads).length, 1);
    await assert.rejects(renderTimeline(edit(false).ctx), /music file could not be loaded/);
  });

  it('a part that fails stops the export with its reason and leaves no parts behind', async () => {
    const clips = Array.from({ length: 10 }, (_, i) => clip(`s${i}`, 'v', i * 5000, (i + 1) * 5000, { asset_url: 'https://x/silent.mp4' }));
    const { ctx, uploads } = scenario({ timeline_tracks: [track('v', 'video', 0, { muted: true })], timeline_clips: clips });
    ctx.renderPart = async (part) => { if (part.from) throw new Error('Part broke'); uploads['renders/p0'] = Buffer.from('x'); return 'p0'; };
    await assert.rejects(renderTimeline(ctx), /Part broke/);
    assert.deepEqual(Object.keys(uploads), []);
  });

  it('renders picture, transitions, grade, music and captions into one uploaded file', async () => {
    const { ctx, uploads, progress } = scenario();
    const result = await renderTimeline(ctx);
    assert.equal(result.clips, 2);
    assert.match(result.storageKey, new RegExp(`^${USER}/timeline/p1/tl/render-\\d+\\.mp4$`));
    const out = join(dir, 'out.mp4');
    await writeFile(out, uploads[`renders/${result.storageKey}`]);
    const info = await probeMedia(ffmpeg, out);
    assert.deepEqual([info.width, info.height], [640, 360]);
    assert.ok(Math.abs(info.durationSec - 4.5) < 0.2, `duration ${info.durationSec}, expected 2.5 + 2.5 - 0.5`);
    assert.ok(info.hasAudio);
    const audio = await decodeMono(ffmpeg, out);
    const rms = (a, b) => Math.sqrt(audio.slice(a * ANALYSIS_RATE, b * ANALYSIS_RATE).reduce((s, v) => s + v * v, 0) / ((b - a) * ANALYSIS_RATE));
    assert.ok(rms(0.8, 1.6) > 0.02, 'music under the silent first clip');
    for (let i = 1; i < progress.length; i++) assert.ok(progress[i][0] >= progress[i - 1][0], 'progress never goes backwards');
    assert.ok(progress.some(([, s]) => s === 'Adding captions') && progress.some(([, s]) => s === 'Mixing music'));
  });

  it('a long edit of odd-length shots keeps sound and picture in sync and lands where the timeline says', async () => {
    const lengths = [1013, 1527, 1999, 1111, 1733, 1291, 1477, 1055, 1871, 1203, 1349, 1617];
    let t = 0;
    const clips = lengths.map((len, i) => {
      const c = clip(`s${i}`, 'v', t, t + len, { asset_url: 'https://x/voiced.mp4', transition_out: i % 4 === 0 ? 'crossfade' : 'cut', transition_out_ms: 300 });
      t += len;
      return c;
    });
    const { ctx, uploads } = scenario({ timeline_tracks: [track('v', 'video', 0)], timeline_clips: clips });
    const result = await renderTimeline(ctx);
    const out = join(dir, 'long-out.mp4');
    await writeFile(out, uploads[`renders/${result.storageKey}`]);
    const fps = 24;
    const frames = Number([...(await run(ffmpeg, ['-i', out, '-map', '0:v:0', '-c', 'copy', '-f', 'null', '-']).catch((e) => e)).stderr.matchAll(/frame=\s*(\d+)/g)].pop()[1]);
    const pcm = await run(ffmpeg, ['-v', 'error', '-i', out, '-map', '0:a:0', '-f', 's16le', '-ac', '1', '-ar', '48000', '-'], { encoding: 'buffer', maxBuffer: 1e9 });
    const videoSec = frames / fps;
    const audioSec = pcm.stdout.length / 2 / 48000;
    assert.ok(Math.abs(audioSec - videoSec) < 1.5 / fps, `sound ${audioSec}s vs picture ${videoSec}s`);
    // Crossfades on shots 0, 4 and 8 overlap by 7 frames each; cuts do not overlap.
    const expected = t / 1000 - (3 * 7) / fps;
    assert.ok(Math.abs(videoSec - expected) < 1.5 / fps, `picture ${videoSec}s vs timeline ${expected}s`);
  });

  it('a fade to black on the last shot ends the video on black', async () => {
    const { ctx, uploads } = scenario({
      timeline_tracks: [track('v', 'video', 0)],
      timeline_clips: [clip('c1', 'v', 0, 2000, { asset_url: 'https://x/voiced.mp4', transition_out: 'fade_black', transition_out_ms: 800 })],
    });
    const result = await renderTimeline(ctx);
    const out = join(dir, 'ending.mp4');
    await writeFile(out, uploads[`renders/${result.storageKey}`]);
    const brightness = async (at) => {
      const { stdout } = await run(ffmpeg, ['-v', 'error', '-ss', String(at), '-i', out, '-frames:v', '1', '-vf', 'scale=32:18,format=gray', '-f', 'rawvideo', '-'], { encoding: 'buffer' });
      return stdout.reduce((s, v) => s + v, 0) / stdout.length;
    };
    assert.ok((await brightness(0.5)) > 40, 'picture visible early on');
    assert.ok((await brightness(1.95)) < 12, 'black at the very end');
  });

  it('muting the video track and removing music gives a silent file', async () => {
    const { ctx, uploads } = scenario({
      timeline_tracks: [track('v', 'video', 0, { muted: true })],
    });
    const result = await renderTimeline(ctx);
    const out = join(dir, 'silent-out.mp4');
    await writeFile(out, uploads[`renders/${result.storageKey}`]);
    assert.equal((await probeMedia(ffmpeg, out)).hasAudio, false);
  });

  it('ignores music stored in another user\'s folder', async () => {
    const { ctx, uploads } = scenario({
      timeline_clips: [
        clip('c1', 'v', 0, 2000, { asset_url: 'https://x/voiced.mp4' }),
        clip('m1', 'a', 0, 5000, { clip_type: 'audio', metadata: { storage_path: 'someone-else/music/song.mp3' } }),
      ],
    });
    const result = await renderTimeline(ctx);
    const out = join(dir, 'foreign-out.mp4');
    await writeFile(out, uploads[`renders/${result.storageKey}`]);
    assert.equal((await probeMedia(ffmpeg, out)).hasAudio, true, 'the clip keeps its own sound');
  });

  it('explains a clip that is not a video', async () => {
    const { ctx } = scenario({ timeline_clips: [clip('c1', 'v', 0, 2000, { asset_url: 'https://x/song.mp3' })] });
    await assert.rejects(renderTimeline(ctx), /not a playable video/);
  });

  it('explains an empty timeline', async () => {
    const { ctx } = scenario({ timeline_clips: [] });
    await assert.rejects(renderTimeline(ctx), /Add clips/);
  });

  it('only accepts storage paths in the user\'s own folder', () => {
    assert.equal(ownStoragePath(`${USER}/music/a.mp3`, USER), `${USER}/music/a.mp3`);
    for (const bad of ['other/music/a.mp3', `${USER}/../x`, 42, null, `${USER}x/a.mp3`]) assert.equal(ownStoragePath(bad, USER), null, String(bad));
  });
});
