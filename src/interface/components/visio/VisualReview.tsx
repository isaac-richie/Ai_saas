'use client';

import { PortraitPicker } from './PortraitPicker';
import type { Cut } from '@/core/services/visio/cuts';
import { VISIO_ENABLED } from '@/core/config/feature-flags';
import { useEffect, useRef, useState } from 'react';
import { sampleReference, sampleVideo } from '../fast-video/clip-frames';
import {
  inspection,
  sampleTimes,
  validateReport,
  type Samples,
  type VisualReport,
} from '@/core/services/visio/vision';

type Props = {
  url: string;
  previous?: string | null;
  trim?: { current: number; previous?: number };
  onNote?: (text: string, correction: string) => boolean;
};
type Result = { cuts?: Cut[]; samples: Samples; report: VisualReport };
const media = (url: string) =>
  url.startsWith('/') || url.startsWith('blob:')
    ? url
    : '/api/media/proxy?url=' + encodeURIComponent(url);

export function VisualReview(props: Props) {
  if (!VISIO_ENABLED) return null;
  return <Review key={JSON.stringify([props.url, props.previous, props.trim])} {...props} />;
}

function Review({ url, previous, trim, onNote }: Props) {
  const [detailed,setDetailed]=useState(false)
  const [portraits, setPortraits] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [prepared, setPrepared] = useState<{
    frames: Samples['frames'];
    previous: string | null;
    cuts: Cut[];
  } | null>(null);
  const active = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [result, setResult] = useState<Result | null>(null);
  const [copied, setCopied] = useState('');
  useEffect(() => () => active.current?.abort(), []);
  async function inspect() {
    if (active.current || loading) return;
    const controller = new AbortController();
    active.current = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(95000)]);
    setError('');
    setBusy(prepared ? 'Comparing frames…' : 'Scanning for cuts…');
    let sent = false;
    try {
      if (!prepared) {
        let cuts: Cut[] = [];
        const frames = await sampleVideo(
          media(url),
          (seconds) => sampleTimes(Math.min(seconds, trim?.current ?? seconds),detailed),
          signal,
          (found) => {
            cuts = found;
            setBusy('Reading frames…');
          }
        );
        let anchor: string | null = null;
        if (previous && trim?.previous) {
          const end = trim.previous;
          const last = await sampleVideo(
            media(previous),
            (seconds) => [sampleTimes(Math.min(seconds, end)).at(-1)!],
            signal
          ).catch(() => null);
          anchor = last?.[0]?.image ?? null;
        } else if (previous)
          anchor = await sampleReference(media(previous), signal).catch(() => null);
        signal.throwIfAborted();
        setPrepared({ frames, previous: anchor, cuts });
        return;
      }
      const { cuts, frames, previous: anchor } = prepared;
      const samples = inspection.parse({ previous: anchor, frames, portraits });
      setBusy('Comparing frames…');
      sent = true;
      const response = await fetch('/api/visio/inspect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(samples),
        signal,
      });
      const body = await response.json();
      signal.throwIfAborted();
      if (!response.ok) {
        setError(typeof body.error === 'string' ? body.error : 'Review unavailable.');
        return;
      }
      const checked = validateReport(body.report, samples);
      if (!checked.success) throw new Error();
      setResult({ report: checked.data, samples, cuts });
    } catch {
      if (!controller.signal.aborted)
        setError(
          sent
            ? 'Review interrupted. No new take was requested.'
            : 'Couldn’t read the frames. Check that the video plays and try again.'
        );
    } finally {
      active.current = null;
      setBusy('');
    }
  }
  return (
    <ReviewDetails
      {...{ result, busy, error, inspect, onNote, previous, copied, setCopied }}
      picker={
        !busy && (<>
          {!prepared && <label className="my-2 flex items-center gap-2"><input type="checkbox" checked={detailed} onChange={e=>setDetailed(e.target.checked)} />Detailed review · up to 20 frames, higher AI usage</label>}
          <PortraitPicker
            images={portraits}
            change={setPortraits}
            loading={loading}
            setLoading={setLoading}
          /></>
        )
      }
      loading={loading}
      prepared={prepared}
      reset={() => {
        setResult(null);
        setError('');
        setCopied('');
      }}
      cancel={() => active.current?.abort()}
    />
  );
}

export function ReviewDetails({
  prepared,
  reset,
  picker,
  loading,
  result,
  busy,
  error,
  inspect,
  onNote,
  previous,
  copied,
  setCopied,
  cancel,
}: Omit<Props, 'url'> & {
  prepared?: Pick<Samples, 'previous' | 'frames'> | null;
  reset?: () => void;
  picker?: React.ReactNode;
  loading?: boolean;
  result: Result | null;
  busy: string;
  error: string;
  inspect: () => void;
  copied: string;
  setCopied: (s: string) => void;
  cancel: () => void;
}) {
  const button =
    'rounded-full border border-gold-300/40 px-3 py-2 text-gold-200 disabled:opacity-60';
  return (
    <details className="my-3 min-w-0 rounded-xl border border-white/15 p-3 text-xs leading-5 text-white/80">
      <summary className="text-gold-200 cursor-pointer font-medium">
        Visio · Check continuity
      </summary>
      {!result ? (
        <>
          {picker}
          {prepared ? (
            <>
              <details className="my-2">
                <summary className="cursor-pointer">
                  Preview {prepared.frames.length} frames
                  {prepared.previous ? ' + previous ending' : ''}
                </summary>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  {[
                    ...(prepared.previous ? [{ image: prepared.previous, ms: -1 }] : []),
                    ...prepared.frames,
                  ].map(({ image, ms }) => (
                    <figure key={ms}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        className="h-24 w-full rounded bg-black object-contain"
                        src={image}
                        alt=""
                      />
                      <figcaption>
                        {ms < 0 ? 'Previous ending' : (ms / 1000).toFixed(2) + 's'}
                      </figcaption>
                    </figure>
                  ))}
                </div>
              </details>
              {previous && !prepared.previous && (
                <p className="text-amber-200">
                  Previous ending unavailable. Only this clip and selected portraits will be
                  checked.
                </p>
              )}
              <p className="my-2">
                Inspect video sends these frames and selected portraits to OpenAI. AI usage applies.
                No video generation.
              </p>
            </>
          ) : (
            <p className="my-2">
              Find frames on this device. Preview them before sending anything for AI
              review.
            </p>
          )}
          {error && (
            <p role="alert" className="mb-2 text-amber-200">
              {error}
            </p>
          )}
          <button type="button" className={button} disabled={!!busy || loading} onClick={inspect}>
            {busy || (prepared ? 'Inspect video' : 'Find frames')}
          </button>
          {busy && (
            <button type="button" className="ml-3 underline" onClick={cancel}>
              Cancel
            </button>
          )}
        </>
      ) : (
        <>
          <p role="status" className="mt-2">
            {result.samples.frames.length} samples
            {result.samples.previous ? ' + previous ending' : ''} ·{' '}
            {result.report.findings.length
              ? 'Check these moments before a retake.'
              : 'No clear issues found in these samples.'}
          </p>
          {!!result.samples.portraits?.length && (
            <p>Compared with {result.samples.portraits.length} selected character references.</p>
          )}
          {result.cuts && (
            <p>
              {result.cuts.length
                ? 'Sampled around visual changes near ' +
                  result.cuts.map((c) => (c.after / 1000).toFixed(2) + 's').join(', ')
                : 'Used evenly spaced samples.'}
            </p>
          )}
          {previous && !result.samples.previous && (
            <p className="text-amber-200">Previous ending unavailable. Checked this clip only.</p>
          )}
          <p className="text-white/60">
            Brief glitches between samples may be missed. {result.report.limitations}
          </p>
          {result.report.findings.map((finding, i) => {
            const pair = [finding.first, finding.second].map((n) =>
              n < 0
                ? { image: result.samples.portraits![-n - 1], label: 'Design ' + -n }
                : n === 0
                  ? { image: result.samples.previous!, label: 'Previous ending' }
                  : {
                      image: result.samples.frames[n - 1].image,
                      label: (result.samples.frames[n - 1].ms / 1000).toFixed(2) + 's',
                    }
            );
            const note =
              pair.map((f) => f.label).join(' → ') +
              ' · ' +
              finding.evidence +
              ' ' +
              finding.correction;
            return (
              <section key={i} className="mt-3 space-y-2 border-t border-white/10 pt-3">
                <strong>
                  {finding.category} · {finding.confidence}
                </strong>
                <div className="grid grid-cols-2 gap-2">
                  {pair.map(({ image, label }) => (
                    <figure key={label}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={image}
                        alt={'Evidence at ' + label}
                        className="h-32 w-full rounded-md bg-black object-contain"
                      />
                      <figcaption>{label}</figcaption>
                    </figure>
                  ))}
                </div>
                <p>{finding.evidence}</p>
                <p className="select-text">
                  <strong>Suggested fix</strong> · {finding.correction}
                </p>
                <button
                  type="button"
                  className={button}
                  disabled={copied === note}
                  onClick={async () => {
                    if (onNote) {
                      if (!onNote(note, finding.correction)) {
                        setCopied('full');
                        return;
                      }
                    } else
                      try {
                        await navigator.clipboard.writeText(note);
                      } catch {
                        setCopied('manual');
                        return;
                      }
                    setCopied(note);
                  }}
                >
                  {copied === note
                    ? onNote
                      ? 'Added to notes'
                      : 'Copied'
                    : onNote
                      ? 'Add to correction notes'
                      : 'Copy correction'}
                </button>
              </section>
            );
          })}
          {reset && (
            <button type="button" onClick={reset} className="mt-3 underline">
              Change references and review again
            </button>
          )}
          {copied === 'full' && (
            <p role="alert">Shorten your correction notes to fit this suggestion.</p>
          )}
          {copied === 'manual' && (
            <p role="status">Select the suggested fix and copy it manually.</p>
          )}
        </>
      )}
    </details>
  );
}

/** The video stays in this tab. Only an explicit inspection sends sampled frames. */
export function LocalVideoReview() {
  const [clip, setClip] = useState<{ url: string; name: string } | null>(null);
  useEffect(
    () => () => {
      if (clip) URL.revokeObjectURL(clip.url);
    },
    [clip]
  );
  if (!VISIO_ENABLED) return null;
  return (
    <details className="border-line bg-ground-1 text-ink-1 my-4 rounded-xl border p-4 text-sm">
      <summary className="text-gold-200 cursor-pointer">
        Visio · Review a video from this device
      </summary>
      <p className="text-quiet my-2">
        Choose a video to preview locally. Inspecting sends sampled frames to OpenAI. The video
        won’t be added to your library.
      </p>
      <label className="border-line inline-flex cursor-pointer rounded-full border px-4 py-2 focus-within:ring">
        {clip ? 'Choose another video' : 'Choose video'}
        <input
          type="file"
          accept="video/*"
          className="sr-only"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) setClip({ url: URL.createObjectURL(file), name: file.name });
            e.target.value = '';
          }}
        />
      </label>
      {clip && (
        <div className="max-w-2xl">
          <div className="my-2 flex items-center justify-between gap-4">
            <span className="truncate">{clip.name}</span>
            <button type="button" className="underline" onClick={() => setClip(null)}>
              Remove
            </button>
          </div>
          <video
            src={clip.url}
            controls
            playsInline
            preload="metadata"
            className="max-h-72 w-full rounded-lg bg-black"
          />
          <VisualReview url={clip.url} />
        </div>
      )}
    </details>
  );
}
