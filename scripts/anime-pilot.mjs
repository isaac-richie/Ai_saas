import sharp from 'sharp';
import ffmpeg from 'ffmpeg-static';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, rename } from 'node:fs/promises';
import { frame } from './anime-scene.mjs';
const long = process.argv.includes('--minute');
const seconds = long ? 60 : 15,
  width = long ? 2160 : 1080,
  height = (width * 16) / 9;
const base = 'reports/anime/Platform-Seven-' + seconds + 's';
await mkdir('reports/anime', { recursive: true });
// Synthesize an original clock pulse, rain bed and pitched bell motif.
const rate = 48000,
  pcm = Buffer.alloc(rate * seconds * 2);
let seed = 72;
for (let i = 0; i < pcm.length / 2; i++) {
  const t = i / rate,
    u = t % 2,
    w = t % 1;
  const freq = [293.66, 440, 349.23, 329.63, 261.63, 220, 246.94, 329.63][Math.floor(t / 2) % 8];
  const tone = (f) => Math.sin(2 * Math.PI * f * t);
  const noise = (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2147483648 - 1;
  const bell =
    (tone(freq) + 0.35 * tone(freq * 2.01) + 0.16 * tone(freq * 3.02)) *
    Math.exp(-1.75 * u) *
    Math.min(1, u * 70);
  const rain = noise * (0.035 + 0.24 * Math.exp(-95 * w));
  const tick = tone(1120) * 0.16 * Math.exp(-85 * w);
  const pad = 0.055 * (tone(110) + tone(146.83) + tone(220.2));
  pcm.writeInt16LE(
    Math.round(28000 * (bell * 0.23 + rain + pad + tick) * Math.min(1, t * 5, seconds - t)),
    2 * i
  );
}
const job = spawn(
  ffmpeg,
  [
    '-v',
    'error',
    '-y',
    '-f',
    'rawvideo',
    '-pix_fmt',
    'rgb24',
    '-s',
    width + 'x' + height,
    '-r',
    '24',
    '-i',
    'pipe:0',
    '-f',
    's16le',
    '-ar',
    String(rate),
    '-ac',
    '1',
    '-i',
    'pipe:3',
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '16',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '160k',
    '-movflags',
    '+faststart',
    base + '.partial.mp4',
  ],
  { stdio: ['pipe', 'ignore', 'inherit', 'pipe'] }
);
const done = once(job, 'close');
job.stdio[3].end(pcm);
for (let i = 0; i < seconds * 24; i++) {
  const pixels = await sharp(frame(i, long), { density: (72 * width) / 540 })
    .removeAlpha()
    .raw()
    .toBuffer();
  if (pixels.length !== width * height * 3) throw Error('Invalid stage');
  if (!job.stdin.write(pixels)) await once(job.stdin, 'drain');
  if (i % 120 === 0) console.log(i / 24, 'seconds rendered');
}
job.stdin.end();
if ((await done)[0] !== 0) throw Error('Encode failed');
await rename(base + '.partial.mp4', base + '.mp4');
