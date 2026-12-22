'use client';
import { useEffect, useRef, useState } from 'react';
import { classifyMotion, movement, type Rhythm } from '@/core/services/anime/direction';

async function study(video: HTMLVideoElement, signal: AbortSignal, progress: (n: number) => void) {
  const seconds = video.duration;
  if (!Number.isFinite(seconds) || seconds < 1 || seconds > 60)
    throw Error('Choose a clip between 1 and 60 seconds.');
  const canvas = document.createElement('canvas');
  canvas.width = 32;
  canvas.height = 18;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const samples: Parameters<typeof classifyMotion>[0] = [];
  let prev: Uint8Array | undefined;
  const windows = Math.ceil(seconds * 2);
  for (let i = 0; i < windows; i++) {
    const energies: number[] = [];
    let peak = 0,
      dir: Rhythm['beats'][number]['direction'] = 'mixed';
    for (let j = 0; j < 3; j++) {
      const at = Math.min(seconds - 0.01, i / 2 + j / 6);
      signal.throwIfAborted();
      await new Promise<void>((resolve, reject) => {
        const done = (ok: boolean) => {
          clearTimeout(timer);
          signal.removeEventListener('abort', fail);
          video.onseeked = null;
          video.onerror = null;
          if (ok) resolve();
          else reject(Error('Cannot decode this video. Try an H.264 MP4.'));
        };
        const fail = () => done(false);
        const timer = setTimeout(fail, 8000);
        signal.addEventListener('abort', fail, { once: true });
        video.onerror = fail;
        video.onseeked = () => done(true);
        video.currentTime = at;
      });
      ctx.drawImage(video, 0, 0, 32, 18);
      const data = ctx.getImageData(0, 0, 32, 18).data;
      const now = Uint8Array.from(
        { length: 576 },
        (_, k) => (data[k * 4] + 2 * data[k * 4 + 1] + data[k * 4 + 2]) / 4
      );
      if (prev) {
        const m = movement(prev, now);
        energies.push(m.energy);
        if (m.energy > peak) {
          peak = m.energy;
          dir = m.direction;
        }
      }
      prev = now;
    }
    samples.push({
      at: i / 2,
      energy: energies.sort((a, b) => a - b)[1] ?? peak,
      direction: dir,
    });
    progress(Math.round((100 * (i + 1)) / windows));
  }
  return { seconds, beats: classifyMotion(samples) };
}

export default function ReferenceStudy({
  value,
  change,
  busy,
  reading,
}: {
  value?: Rhythm;
  change: (r?: Rhythm) => void;
  busy: boolean;
  reading: (v: boolean) => void;
}) {
  const [url, setUrl] = useState('');
  const [status, setStatus] = useState('');
  const player = useRef<HTMLVideoElement>(null);
  const job = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      job.current?.abort();
      reading(false);
    },
    [reading]
  );
  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url]
  );
  async function load(file: File) {
    job.current?.abort();
    reading(false);
    if (file.size > 250 * 1024 * 1024) return setStatus('Choose a file under 250 MB.');
    reading(true);
    const controller = new AbortController();
    job.current = controller;
    const helper = document.createElement('video');
    helper.muted = true;
    helper.playsInline = true;
    helper.preload = 'auto';
    const src = URL.createObjectURL(file);
    setStatus('Reading video…');
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(Error('Video took too long to open.')), 12000);
        helper.onloadeddata = () => {
          clearTimeout(timer);
          resolve();
        };
        helper.onerror = () => {
          clearTimeout(timer);
          reject(Error('Try an H.264 MP4.'));
        };
        helper.src = src;
      });
      const result = await study(helper, controller.signal, (n) =>
        setStatus('Measuring movement · ' + n + '%')
      );
      if (!controller.signal.aborted) {
        setUrl(src);
        change(result);
        setStatus('');
      } else URL.revokeObjectURL(src);
    } catch (e) {
      URL.revokeObjectURL(src);
      if (!controller.signal.aborted) setStatus((e as Error).message);
    } finally {
      if (!controller.signal.aborted) reading(false);
      helper.removeAttribute('src');
      helper.load();
    }
  }
  return (
    <details className="rounded-xl border border-white/10 p-3 text-sm">
      <summary className="cursor-pointer font-medium">
        Motion reference {value ? '· ' + value.seconds.toFixed(1) + ' s attached' : '· optional'}
      </summary>
      <p className="my-2 text-xs text-white/65">
        Up to 60 s. Only timing and estimated screen movement go to the Director. Video and audio
        stay on this device. Cuts and camera moves can register as bursts.
      </p>
      <input
        disabled={busy}
        aria-label="Motion reference video"
        className="w-full file:mr-2 file:rounded-lg file:bg-white/10 file:p-2"
        type="file"
        accept="video/*"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void load(file);
        }}
      />
      <p role="status">{status}</p>
      {url && (
        <video ref={player} muted controls playsInline src={url} className="my-2 max-h-44 w-full" />
      )}
      {value && (
        <>
          <div className="flex h-10 items-end gap-px">
            {value.beats.map((b) => (
              <button
                key={b.at}
                disabled={!url}
                type="button"
                title={b.at + 's · ' + b.motion + ' · ' + b.direction}
                onClick={() => {
                  if (player.current) player.current.currentTime = b.at;
                }}
                className={
                  'flex-1 ' +
                  (b.motion === 'hold'
                    ? 'h-2 bg-white/40'
                    : b.motion === 'move'
                      ? 'h-5 bg-sky-300'
                      : 'h-9 bg-amber-300')
                }
              />
            ))}
          </div>
          <p className="mt-1 text-xs text-white/65">
            Grey holds · Blue moves · Gold bursts {url ? '· Tap to seek' : '· Timing saved'}
          </p>
          {url && (
            <div className="mt-3 text-xs">
              <p>Pause at a key moment to mark the choreography.</p>
              <div className="mt-2 flex flex-wrap gap-1">
                {(['anticipation', 'contact', 'recoil', 'recovery', 'cut'] as const).map((beat) => (
                  <button
                    key={beat}
                    disabled={busy || (value.markers?.length ?? 0) >= 16}
                    className="rounded-lg border border-white/20 px-2 py-2 capitalize disabled:opacity-40"
                    onClick={() => {
                      const v = player.current;
                      if (!v) return;
                      v.pause();
                      const at = Math.min(
                        Math.floor(v.currentTime * 100) / 100,
                        value.seconds - 0.001
                      );
                      const markers = [
                        ...(value.markers ?? []).filter((m) => m.at !== at),
                        { at, beat },
                      ].sort((a, b) => a.at - b.at);
                      change({ ...value, markers });
                    }}
                  >
                    + {beat}
                  </button>
                ))}
              </div>
            </div>
          )}
          {value.markers?.map((m, i) => (
            <div key={i} className="mt-1 flex justify-between text-xs">
              <button
                disabled={!url}
                onClick={() => {
                  if (player.current) player.current.currentTime = m.at;
                }}
              >
                {m.at.toFixed(2)} s · {m.beat}
              </button>
              <button
                disabled={busy}
                aria-label={'Remove ' + m.beat + ' at ' + m.at}
                onClick={() =>
                  change({ ...value, markers: value.markers?.filter((_, n) => n !== i) })
                }
              >
                Remove
              </button>
            </div>
          ))}
          <button
            disabled={busy}
            className="mt-2 text-amber-200"
            onClick={() => {
              job.current?.abort();
              reading(false);
              setUrl('');
              change();
              setStatus('');
            }}
          >
            Remove reference
          </button>
        </>
      )}
    </details>
  );
}
