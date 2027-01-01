'use client';
import { useState, useRef } from 'react';
import { VisualReview } from '../visio/VisualReview';
import type { Finding } from '../visio/auto-review';
import type { ShotRun } from './reel-flow';

type Props = {
  results: Finding[];
  runs: ShotRun[];
  durations: number[];
  units: number;
  disabled: boolean;
  onFix: (index: number, url: string, note: string) => void;
};

export function ClipCheck({ results, runs, durations, units, disabled, onFix }: Props) {
  const [index, setIndex] = useState(0);
  const clip = runs[index]?.clip;
  return (
    <details className="mt-4 rounded-xl border border-white/10 p-3 text-sm">
      <summary className="cursor-pointer">
        Inspect a cut or correct one clip{' '}
        {results.length
          ? '· ' + results.reduce((n, f) => n + f.report.findings.length, 0) + ' possible issues'
          : ''}
      </summary>
      {results.map((f) => (
        <button
          type="button"
          key={f.index}
          onClick={() => setIndex(f.index)}
          className="my-2 mr-2 rounded-lg bg-white/10 px-2 py-1"
        >
          Shot {f.index + 1} · {f.report.findings.length} flagged
        </button>
      ))}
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
          result={results.find((f) => f.index === index)}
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
  result,
  trim,
  url,
  previous,
  disabled,
  approve,
  shot,
  units,
}: {
  result?: Finding;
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
      {result && (
        <div className="my-2 space-y-2">
          {result.report.findings.map((f, i) => (
            <section key={i}>
              <b>
                {f.category} · {f.confidence}
              </b>
              <p>{f.evidence}</p>
              <p>{f.correction}</p>
              <button
                className="text-gold-200 underline"
                disabled={!!note}
                type="button"
                onClick={() => setNote(f.correction)}
              >
                Use suggested fix
              </button>
            </section>
          ))}
          <p>{result.report.limitations}</p>
        </div>
      )}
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
