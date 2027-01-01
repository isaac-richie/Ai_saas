'use client';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { reviewAnimeFrames } from '@/core/actions/anime-review';
import { reviewTimes } from './production';

function picture(el: HTMLVideoElement | HTMLImageElement) {
  const [w, h] =
    el instanceof HTMLVideoElement
      ? [el.videoWidth, el.videoHeight]
      : [el.naturalWidth, el.naturalHeight];
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, 384 / Math.max(w, h));
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  canvas.getContext('2d')!.drawImage(el, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.74);
}
async function still(url: string) {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = url;
  await img.decode();
  return picture(img);
}
function wait(video: HTMLVideoElement, event: string) {
  return new Promise<void>((resolve, reject) => {
    const done = () => {
      clearTimeout(timeout);
      video.removeEventListener(event, success);
      video.removeEventListener('error', fail);
    };
    const success = () => {
      done();
      resolve();
    };
    const fail = () => {
      done();
      reject(new Error('Media unavailable'));
    };
    const timeout = setTimeout(fail, 12000);
    video.addEventListener(event, success);
    video.addEventListener('error', fail);
  });
}
async function sample(url: string, times: number[]) {
  const video = document.createElement('video');
  video.crossOrigin = 'anonymous';
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  try {
    const loaded = wait(video, 'loadeddata');
    video.src = url;
    await loaded;
    const frames = [];
    for (const t of times) {
      if (t >= video.duration) throw Error('Short clip');
      if (t !== video.currentTime) {
        const ready = wait(video, 'seeked');
        video.currentTime = t;
        await ready;
      }
      frames.push(picture(video));
    }
    return frames;
  } finally {
    video.removeAttribute('src');
    video.load();
  }
}

export default function ContinuityReview({
  automatic,
  onCorrect,
  drawing,
  clip,
  refs,
  notes,
  frames,
  paired,
  hit,
  accept,
}: {
  automatic: boolean;
  onCorrect: (issue: string) => void;
  drawing?: 'opening' | 'ending';
  clip: string;
  refs: string[];
  notes: string;
  frames: number;
  paired: boolean;
  hit?: number;
  accept: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [samples, setSamples] = useState<string[]>([]);
  const [message, setMessage] = useState('');
  const [issues, setIssues] = useState<string[]>([]);
  const [checked, setChecked] = useState(false);
  const times = reviewTimes(frames, paired, hit);
  const ran = useRef(false);
  const run = useEffectEvent(() => {
    void inspect(true);
  });
  useEffect(() => {
    if (!automatic || ran.current) return;
    ran.current = true;
    run();
  }, [automatic]);
  async function inspect(ai: boolean) {
    if (busy) return;
    if (ai) setIssues([]);
    setBusy(true);
    setChecked(false);
    setMessage('');
    try {
      const images = samples.length
        ? samples
        : drawing
          ? [await still(clip)]
          : await sample(clip, times);
      setSamples(images);
      if (ai) {
        const result = await reviewAnimeFrames({
          references: await Promise.all([...new Set(refs)].slice(0, 8).map(still)),
          frames: images,
          notes: notes.slice(0, 3500),
        });
        if ('error' in result) setMessage(result.error);
        else {
          setIssues(result.issues);
          setMessage(
            result.issues.length
              ? 'Review flagged possible changes.'
              : 'No changes flagged in samples. Verify visually.'
          );
        }
      }
    } catch {
      setMessage('Could not read the media. Compare the video and reference pictures manually.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="w-full space-y-2">
      <p className="text-xs">
        Compare the artwork and shot notes above. AI review sends small samples to OpenAI and may
        incur API costs.
      </p>
      {!drawing && (
        <button disabled={busy} className="min-h-11 underline" onClick={() => inspect(false)}>
          View samples · free
        </button>
      )}{' '}
      <button disabled={busy} className="min-h-11 underline" onClick={() => inspect(true)}>
        Check continuity with AI
      </button>
      {busy && <p role="status">Checking frames…</p>}
      <div className="grid grid-cols-2 gap-1">
        {!drawing &&
          samples.map((src, i) => (
            <figure key={times[i]}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={src} alt={'Sample ' + (i + 1)} />
              <figcaption>
                {i + 1} · {times[i]}s
              </figcaption>
            </figure>
          ))}
      </div>
      <p role="status">{message}</p>
      {issues.map((issue, i) => (
        <p className="text-gold-200" key={i}>
          {issue}{' '}
          <button
            type="button"
            className="underline"
            onClick={() => {
              onCorrect(issue);
              setMessage(
                'Added to Repair only this shot. Check the correction before spending credits.'
              );
            }}
          >
            Use correction
          </button>
        </p>
      ))}
      <label className="block">
        <input
          type="checkbox"
          checked={checked}
          disabled={busy}
          onChange={(e) => setChecked(e.target.checked)}
        />{' '}
        I checked faces, costumes, grips and {drawing ? 'pose' : 'contact in playback'}
        {issues.length ? ' and accept the flagged differences' : ''}.
      </label>
      <button
        disabled={!checked || busy}
        className="min-h-11 rounded-xl border px-3 disabled:opacity-40"
        onClick={accept}
      >
        Approve {drawing ?? 'clip'}
      </button>
    </div>
  );
}
