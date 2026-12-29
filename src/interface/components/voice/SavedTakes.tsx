'use client';
import { useEffect, useRef, useState } from 'react';
import { clock, MAX_TAKES } from '@/core/services/speech/takes';
import type { TakeStore } from './take-store';

const link = 'min-h-11 text-sm text-amber-200 underline disabled:opacity-50';
const day = (iso: string) => new Date(iso).toLocaleString('en', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

export function SavedTakes({ store }: { store: TakeStore }) {
  const { takes, on, error, reload } = store;
  const [open, setOpen] = useState<{ id: string; url: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const [problem, setProblem] = useState<{ id: string; text: string } | null>(null);
  const url = useRef<string | null>(null);
  useEffect(
    () => () => {
      if (url.current) URL.revokeObjectURL(url.current);
    },
    []
  );
  function show(next: { id: string; url: string } | null) {
    if (url.current) URL.revokeObjectURL(url.current);
    url.current = next?.url ?? null;
    setOpen(next);
  }
  async function listen(id: string, path: string) {
    setProblem(null);
    setBusy(id);
    try {
      show({ id, url: URL.createObjectURL(new Blob([await store.open(path)], { type: 'audio/mpeg' })) });
    } catch (e) {
      setProblem({ id, text: (e as Error).message });
    }
    setBusy(null);
  }
  async function drop(id: string) {
    setProblem(null);
    setBusy(id);
    const failed = await store.remove(id);
    setBusy(null);
    setAsking(null);
    if (failed) return setProblem({ id, text: failed });
    if (open?.id === id) show(null);
  }
  if (error)
    return (
      <p role="alert" className="text-sm text-rose-200">
        {error}{' '}
        <button type="button" className="min-h-11 underline" onClick={reload}>
          Try again
        </button>
      </p>
    );
  if (on === null) return <p role="status">Opening your saved takes…</p>;
  if (!on) return <p className="text-sm text-white/65">Saving takes isn’t available right now. Download audio before leaving.</p>;
  if (!takes.length)
    return <p className="max-w-prose text-sm text-white/65 sm:text-base">Nothing saved yet. Every finished take and scene is kept here, on any device you sign in on.</p>;
  return (
    <div className="max-w-3xl">
      <p className="text-sm text-white/65 tabular-nums">
        {takes.length} of {MAX_TAKES} takes · only you can open them
      </p>
      <ul className="mt-2 divide-y divide-white/10">
        {takes.map((t) => (
          <li key={t.id} data-testid="saved-take" className="py-4">
            <div className="flex items-baseline justify-between gap-3">
              <h3 className="min-w-0 font-medium break-words">{t.label}</h3>
              <span className="shrink-0 text-xs text-white/60 tabular-nums">
                {clock(t.seconds)} · {day(t.created_at)}
              </span>
            </div>
            <p className="mt-1 line-clamp-2 text-sm break-words text-white/65">{t.excerpt}</p>
            {open?.id === t.id && <audio controls autoPlay className="mt-3 w-full" aria-label={t.label} src={open.url} />}
            <div className="flex flex-wrap items-center gap-x-5">
              {open?.id === t.id ? (
                <a className={link + ' inline-flex items-center'} download="visiowave-voice.mp3" href={open.url}>
                  Download
                </a>
              ) : (
                <button type="button" className={link} disabled={busy !== null} onClick={() => void listen(t.id, t.path)}>
                  {busy === t.id ? 'Opening…' : 'Listen'}
                </button>
              )}
              {asking === t.id ? (
                <span className="flex flex-wrap items-center gap-x-4 text-sm">
                  Delete for good?
                  <button type="button" className={link} disabled={busy !== null} onClick={() => void drop(t.id)}>
                    Delete
                  </button>
                  <button type="button" className={link} onClick={() => setAsking(null)}>
                    Keep it
                  </button>
                </span>
              ) : (
                <button type="button" className="min-h-11 text-sm text-white/60 underline hover:text-white" aria-label={'Delete ' + t.label} disabled={busy !== null} onClick={() => setAsking(t.id)}>
                  Delete
                </button>
              )}
            </div>
            {problem?.id === t.id && (
              <p role="alert" className="text-sm text-rose-200">
                {problem.text}
              </p>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
