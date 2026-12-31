'use client';
import { useState, useRef } from 'react';
import { VisualReview } from '../visio/VisualReview';
import type { ShotRun } from './reel-flow';

type Props = {
  runs: ShotRun[];
  durations: number[];
  units: number;
  disabled: boolean;
  onFix: (index: number, url: string, note: string) => void;
};

export function ClipCheck({ runs, durations, units, disabled, onFix }: Props) {
  const [index, setIndex] = useState(0);
  const clip = runs[index]?.clip;
  return (
    <details className="mt-4 rounded-xl border border-white/10 p-3 text-sm">
      <summary className="cursor-pointer">Inspect a cut or correct one clip</summary>
      <select
        className="my-3 rounded bg-neutral-900 p-2"
        aria-label="Clip to check"
        value={index}
        onChange={(e) => setIndex(Number(e.target.value))}
      >
        {runs.map((run, i) => (
          <option key={i} value={i}>
            Shot {i + 1}
            {run.clip.error ? ' · Check result' : ''}
          </option>
        ))}
      </select>
      {runs.map(
        (r, i) =>
          r.clip.error && (
            <p key={i} role="alert">
              Shot {i + 1} · {r.clip.error}
            </p>
          )
      )}
      {clip?.url && (
        <Correction
          key={index + ':' + clip.url}
          trim={{ current: durations[index], previous: durations[index - 1] }}
          url={clip.url}
          previous={runs[index - 1]?.clip.url}
          disabled={disabled}
          approve={(note) => onFix(index, clip.url!, note)}
          shot={index + 1}
          units={units}
        />
      )}
    </details>
  );
}
function Correction({
  trim,
  url,
  previous,
  disabled,
  approve,
  shot,
  units,
}: {
  trim: { current: number; previous?: number };
  url: string;
  previous?: string | null;
  disabled: boolean;
  approve: (note: string) => void;
  shot: number;
  units: number;
}) {
  const [note, setNote] = useState('');
  const sent = useRef(false);
  return (
    <>
      <video
        className="mx-auto max-h-60 rounded"
        controls
        playsInline
        preload="none"
        aria-label={'Full take for shot ' + shot}
        src={url}
      />
      <p>Review covers the first {trim.current.toFixed(2)}s used in the edit.</p>
      <VisualReview
        trim={trim}
        url={url}
        previous={previous}
        onNote={(_, text) => {
          const next = [note, text].filter(Boolean).join(' ');
          if (next.length > 400) return false;
          setNote(next);
          return true;
        }}
      />
      <label className="mt-2 block">
        Change only shot {shot}
        <textarea
          className="mt-1 block w-full rounded bg-white/10 p-2"
          rows={3}
          placeholder="Keep the original jacket throughout the turn."
          value={note}
          maxLength={400}
          onChange={(e) => setNote(e.target.value)}
        />
      </label>
      <p className="my-2 text-white/70">
        One new take from the same still. Replaces this clip on success. No automatic retry.
      </p>
      <button
        type="button"
        disabled={disabled || !note.trim()}
        className="rounded bg-white px-3 py-2 text-black disabled:opacity-40"
        onClick={() => {
          if (sent.current) return;
          sent.current = true;
          approve(note);
        }}
      >
        Approve redo of shot {shot} · {units} video {units === 1 ? 'unit' : 'units'}
      </button>
    </>
  );
}
