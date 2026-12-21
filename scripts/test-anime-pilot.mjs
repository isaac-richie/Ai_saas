// Offline acceptance test for both exported files. Run after anime-pilot.mjs with and without --minute.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import sharp from 'sharp';
import ffmpeg from 'ffmpeg-static';
import { frame } from './anime-scene.mjs';

for (const seconds of [15, 60])
  test(`Platform Seven ${seconds}s delivery`, async () => {
    const long = seconds === 60;
    const file = 'reports/anime/Platform-Seven-' + seconds + 's.mp4';
    const w = long ? 2160 : 1080;
    const samples = new Set(
      (long
        ? [0, 5, 9, 15, 19, 25, 30, 33, 36, 40, 43, 46, 49, 51, 53, 55, 60]
        : [0, 3, 6, 9, 12, 15]
      ).flatMap((t) => [t * 24 - 1, t * 24, t * 24 + 12])
    );
    const proc = spawn(ffmpeg, [
      '-hide_banner',
      '-xerror',
      '-i',
      file,
      '-vf',
      'scale=135:240:flags=area',
      '-fps_mode',
      'passthrough',
      '-pix_fmt',
      'rgb24',
      '-f',
      'rawvideo',
      'pipe:1',
      '-map',
      '0:a',
      '-f',
      'null',
      '-',
    ]);
    const closed = once(proc, 'close');
    let info = '',
      n = 0,
      buf = Buffer.alloc(0),
      previous,
      duplicate = 0;
    proc.stderr.on('data', (chunk) => (info += chunk));
    const size = 135 * 240 * 3;
    for await (const data of proc.stdout) {
      buf = Buffer.concat([buf, data]);
      while (buf.length >= size) {
        const current = buf.subarray(0, size);
        buf = buf.subarray(size);
        if (previous?.equals(current)) duplicate++;
        if (samples.has(n)) {
          const target = await sharp(frame(n, long))
            .resize(135, 240)
            .removeAlpha()
            .raw()
            .toBuffer();
          let error = 0;
          for (let j = 0; j < size; j++) error += Math.abs(target[j] - current[j]);
          assert.ok(
            error / size < 7,
            `Frame ${n} differs from approved drawing by ${error / size}`
          );
        }
        previous = current;
        n++;
      }
    }
    assert.equal((await closed)[0], 0, info.slice(-500));
    assert.equal(n, 24 * seconds);
    assert.equal(buf.length, 0);
    assert.match(info, new RegExp('Video: h264.*' + w + 'x' + (w * 16) / 9 + '.*24 fps'));
    assert.match(info, /Audio: aac.*48000 Hz/);
    assert.match(info, long ? /Duration: 00:01:00\.00/ : /Duration: 00:00:15\.00/);
    assert.equal(duplicate, 0);
  });
