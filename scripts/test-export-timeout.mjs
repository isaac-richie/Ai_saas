// Bug report (9 Dec 2026): long-form exports hung on "Preparing clip 1 of 5" and failed with "The render
// took too long". Production logs: every attempt hit Vercel's 300 s limit mid-encode. Now each ffmpeg step
// stops itself before the limit with a plain message, reports progress as it goes, and encodes faster.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { loadTs } from './load-ts.mjs';

const ffmpeg = createRequire(import.meta.url)('ffmpeg-static');
const { runFfmpeg, parseProgressSeconds, FfmpegTimeoutError, FfmpegFailedError } = await loadTs('core/services/ffmpeg-run.ts');
const { renderTimeline, RenderError, RENDER_TOO_LONG_MESSAGE } = await loadTs('core/services/timeline-render-job.ts');
const { buildNormalizeArgs, INTERMEDIATE_VIDEO, FINAL_VIDEO } = await loadTs('core/services/timeline-render.ts');
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

const dir = await mkdtemp(join(tmpdir(), 'vw-export-timeout-'));
test.after(() => rm(dir, { recursive: true, force: true }));
/** A stand-in ffmpeg: a node script that records its arguments and then behaves as told. */
async function fakeFfmpeg(name, body) {
  const file = join(dir, name);
  await writeFile(file, `#!${process.execPath}\nconst args = process.argv.slice(2);\n${body}\n`);
  await chmod(file, 0o755);
  return file;
}

test('ffmpeg progress lines turn into seconds', () => {
  assert.equal(parseProgressSeconds('frame=10\nout_time_us=1500000\nout_time_ms=2500000\nprogress=continue\n'), 2.5);
  assert.equal(parseProgressSeconds('frame=10\n'), null);
});

test('a step never reads stdin, reports progress, and finishes', async () => {
  const fake = await fakeFfmpeg('ok.js', `
    require('fs').writeFileSync(${JSON.stringify(join(dir, 'ok-args.json'))}, JSON.stringify(args));
    let t = 0; const tick = setInterval(() => { t += 1; process.stdout.write('out_time_us=' + t * 1000000 + '\\nprogress=continue\\n'); if (t === 4) { clearInterval(tick); process.exit(0); } }, 60);`);
  const seen = [];
  await runFfmpeg(fake, ['-y', '-i', 'in.mp4', 'out.mp4'], { expectedSec: 4, onProgress: (f) => { seen.push(f); }, progressEveryMs: 0 });
  const args = JSON.parse(readFileSync(join(dir, 'ok-args.json'), 'utf8'));
  assert.deepEqual(args.slice(0, 5), ['-nostdin', '-hide_banner', '-nostats', '-progress', 'pipe:1']);
  assert.deepEqual(args.slice(-4), ['-y', '-i', 'in.mp4', 'out.mp4']);
  assert.ok(seen.length >= 2 && seen.at(-1) > seen[0] && seen.every((f) => f >= 0 && f <= 1), JSON.stringify(seen));
});

test('a step that hangs is killed at its deadline', async () => {
  const fake = await fakeFfmpeg('hang.js', 'setInterval(() => {}, 1000);');
  const started = Date.now();
  await assert.rejects(runFfmpeg(fake, ['x'], { deadline: Date.now() + 400 }), FfmpegTimeoutError);
  assert.ok(Date.now() - started < 3000, 'stopped promptly');
  await assert.rejects(runFfmpeg(fake, ['x'], { deadline: Date.now() - 1 }), FfmpegTimeoutError, 'no time left: not even started');
});

test('a failing step keeps the end of ffmpeg\'s error for the logs', async () => {
  const fake = await fakeFfmpeg('fail.js', "process.stderr.write('line 1\\nInvalid data found when processing input\\n'); process.exit(1);");
  await assert.rejects(runFfmpeg(fake, ['x']), (error) => error instanceof FfmpegFailedError && /Invalid data found/.test(error.stderrTail));
});

test('real ffmpeg: progress arrives during an encode, and a heavy encode is stopped at the deadline', async () => {
  const seen = [];
  await runFfmpeg(ffmpeg, ['-y', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=24:duration=3', ...INTERMEDIATE_VIDEO, join(dir, 'p.mp4')], { expectedSec: 3, onProgress: (f) => { seen.push(f); }, progressEveryMs: 0 });
  assert.ok(seen.length >= 1 && seen.at(-1) > 0.5, JSON.stringify(seen));
  const started = Date.now();
  await assert.rejects(runFfmpeg(ffmpeg, ['-y', '-f', 'lavfi', '-i', 'testsrc=size=3840x2160:rate=60:duration=600', '-c:v', 'libx264', '-preset', 'veryslow', join(dir, 'slow.mp4')], { deadline: Date.now() + 1500 }), FfmpegTimeoutError);
  assert.ok(Date.now() - started < 5000);
});

// ─── The render job ────────────────────────────────────────────────────────────────────
function scenario({ deadline, fetchClip } = {}) {
  const rows = {
    timeline_projects: [{ id: 'tl', project_id: 'p1', fps: 24, resolution: '640x360' }],
    timeline_tracks: [{ id: 'v', timeline_id: 'tl', track_type: 'video', order_index: 0, muted: false, visible: true }],
    timeline_clips: [1, 2, 3, 4, 5].map((n) => ({ id: `c${n}`, track_id: 'v', asset_url: `https://x/${n}.mp4`, take_id: null, start_ms: (n - 1) * 2000, end_ms: n * 2000, trim_start_ms: 0, volume: 1, metadata: {} })),
  };
  const query = (list) => { let r = [...list]; const q = { select: () => q, order: () => q, eq: (k, v) => { r = r.filter((x) => x[k] === v); return q; }, in: (k, v) => { r = r.filter((x) => v.includes(x[k])); return q; }, maybeSingle: async () => ({ data: r[0] ?? null }), then: (res) => res({ data: r }) }; return q; };
  const progress = [];
  return { progress, ctx: { supabase: { from: (t) => query(rows[t] || []) }, userId: 'u1', timelineId: 'tl', ffmpeg, deadline, fetchClip, onProgress: async (p, s) => { progress.push([p, s]); } } };
}

test('out of time: the export stops with a plain message instead of being cut off', async () => {
  const { ctx } = scenario({ deadline: Date.now() - 1, fetchClip: async () => { throw new Error('should not download'); } });
  await assert.rejects(renderTimeline(ctx), (e) => e instanceof RenderError && e.message === RENDER_TOO_LONG_MESSAGE);
  assert.match(RENDER_TOO_LONG_MESSAGE, /more than the 5 minutes/);
});

test('a clip that can\'t be downloaded is named, with the reason', async () => {
  const timeout = Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
  for (const [error, reason] of [[timeout, 'the download took too long'], [new Error('File is too large'), 'it is over 300 MB'], [new Error('Download failed (HTTP 403)'), "the file couldn't be reached"]]) {
    const { ctx } = scenario({ fetchClip: async () => { throw error; } });
    await assert.rejects(renderTimeline(ctx), (e) => e instanceof RenderError && e.message === `Clip 1's footage couldn't be downloaded (${reason}). Replace the clip or try again.`);
  }
  const { ctx } = scenario({ fetchClip: async () => Buffer.from('not a video') });
  await assert.rejects(renderTimeline(ctx), (e) => e instanceof RenderError && /^Clip 1 (couldn't be read|is not a playable video)/.test(e.message));
});

test('encoder settings: quick intermediates, one real encode; no step without a time limit', () => {
  const base = { input: 'a', output: 'b', trimStartSec: 0, durationSec: 2, width: 640, height: 360, fps: 24, colorFilter: '', hasAudio: true, volume: 1 };
  assert.ok(buildNormalizeArgs(base).join(' ').includes(INTERMEDIATE_VIDEO.join(' ')));
  assert.ok(buildNormalizeArgs({ ...base, final: true }).join(' ').includes(FINAL_VIDEO.join(' ')));
  assert.deepEqual([...INTERMEDIATE_VIDEO.slice(2, 6)], ['-preset', 'ultrafast', '-crf', '16']);
  assert.deepEqual([...FINAL_VIDEO.slice(2, 6)], ['-preset', 'veryfast', '-crf', '19']);
  const job = read('../src/core/services/timeline-render-job.ts');
  assert.ok(!/execFile/.test(job), 'every ffmpeg call goes through runFfmpeg');
  assert.ok(!/'-preset', 'medium'/.test(job) && !/'-preset', 'medium'/.test(read('../src/core/services/captions.ts')));
  assert.match(job, /final: clips\.length === 1/);
  assert.match(read('../src/core/services/media-probe.ts'), /timeout: 30_000, killSignal: 'SIGKILL'/);
  const route = read('../src/app/api/timeline/render/route.ts');
  assert.match(route, /const deadline = startedAt \+ \(maxDuration - DEADLINE_MARGIN_SEC\) \* 1000/);
  assert.match(route, /lockedAudio,\s+deadline,/);
  assert.match(route, /const STALE_MS = 3 \* 60 \* 1000/);
});
