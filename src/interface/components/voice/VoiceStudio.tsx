'use client';
import { useEffect, useRef, useState } from 'react';
import { STUDIO_VOICES, type StudioVoiceId } from '@/core/config/voices';
import { previewLine } from '@/core/services/speech/voice-studio';

const action =
  'rounded-xl border border-white/20 px-3 py-3 text-sm text-white motion-safe:transition-colors hover:border-amber-200 disabled:opacity-40';
type Take = { key: string; url: string; label: string };
export function Audition({
  voice,
  text,
  speed = 1,
  allowFull = false,
}: {
  voice: StudioVoiceId;
  text: string;
  speed?: number;
  allowFull?: boolean;
}) {
  const [takes, setTakes] = useState<Take[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  const urls = useRef(new Set<string>());
  const player = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const active = urls.current;
    return () => {
      request.current?.abort();
      active.forEach((url) => URL.revokeObjectURL(url));
      active.clear();
    };
  }, []);
  async function generate(mode: 'preview' | 'full') {
    if (request.current) return;
    const script = mode === 'full' ? text.trim() : previewLine(text);
    const key = JSON.stringify([voice, speed, script, mode]);
    setError('');
    const existing = takes.find((t) => t.key === key);
    if (existing) {
      setTakes([existing, ...takes.filter((t) => t !== existing)]);
      if (player.current) {
        player.current.src = existing.url;
        void player.current.play().catch(() => {});
      }
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    try {
      const res = await fetch('/api/voice-studio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ voice, text: script, speed, mode }),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(195000)]),
      });
      if (!res.ok || !res.headers.get('content-type')?.startsWith('audio/')) {
        const problem = await res.json().catch(() => null);
        throw new Error(problem?.error || 'Voice service is unavailable.');
      }
      const blob = await res.blob();
      if (!blob.size) throw new Error('No audio was returned.');
      if (controller.signal.aborted) return;
      const url = URL.createObjectURL(blob);
      urls.current.add(url);
      const label =
        STUDIO_VOICES.find((v) => v.id === voice)?.label +
        ' · ' +
        speed +
        '× · ' +
        (mode === 'full' ? 'Full take' : 'Preview');
      const next = [{ key, url, label }, ...takes.filter((take) => take.key !== key)];
      for (const item of next.slice(4)) {
        URL.revokeObjectURL(item.url);
        urls.current.delete(item.url);
      }
      setTakes(next.slice(0, 4));
    } catch (e) {
      if (!controller.signal.aborted)
        setError(e instanceof Error ? e.message : 'Could not connect to the voice service.');
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return (
    <div className="mt-4 space-y-3">
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy || text.trim().length < 3}
          className={action}
          onClick={() => void generate('preview')}
        >
          Preview line
        </button>
        {allowFull && (
          <button
            type="button"
            disabled={busy || text.trim().length < 3}
            className="rounded-xl bg-[#e9c682] px-3 py-3 text-sm font-semibold text-black disabled:opacity-40"
            onClick={() => void generate('full')}
          >
            Create MP3
          </button>
        )}
      </div>
      <p className="text-xs text-white/60">
        Previews use AI speech. Replay a recent take without generating it again.
      </p>
      {busy && <p role="status">Making your audio…</p>}
      {error && (
        <p role="alert" className="text-sm text-rose-200">
          {error}
        </p>
      )}
      {takes[0] && (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            {takes.map((take, i) => (
              <button
                type="button"
                key={take.url}
                aria-pressed={!i}
                className="rounded-md border border-white/10 px-2 py-1 text-sm aria-pressed:border-amber-200"
                disabled={busy}
                onClick={() => setTakes([take, ...takes.filter((x) => x !== take)])}
              >
                {take.label}
              </button>
            ))}
          </div>
          <audio
            key={takes[0].url}
            ref={player}
            controls
            autoPlay
            className="w-full"
            aria-label="Voice take"
            src={takes[0].url}
          />
          <a
            download="visiowave-voice.mp3"
            className="text-sm text-amber-200 underline"
            href={takes[0].url}
          >
            Download selected take
          </a>
        </div>
      )}
    </div>
  );
}
export function VoiceStudio() {
  const [voice, setVoice] = useState<StudioVoiceId>('stefanie');
  const [text, setText] = useState(
    'The last train had gone. Then the station clock began to run backwards.'
  );
  const [speed, setSpeed] = useState(1);
  const [query, setQuery] = useState('');
  const options = STUDIO_VOICES.filter((v) =>
    (v.label + ' ' + v.hint).toLowerCase().includes(query.trim().toLowerCase())
  );
  return (
    <main className="mx-auto max-w-5xl px-1 pt-4 pb-28 text-white sm:px-5 sm:pt-10">
      <p className="text-xs tracking-[.26em] text-[#e9c682] uppercase">Visiowave · Narration</p>
      <h1 className="my-2 font-serif text-3xl sm:my-4 sm:text-5xl">Voice Studio</h1>
      <p className="mb-4 text-sm text-white/65 sm:mb-8 sm:text-base">
        Compare voices on your opening line. Download takes before leaving.
      </p>
      <div className="grid gap-4 md:grid-cols-[250px_minmax(0,1fr)] md:gap-7">
        <aside className="grid grid-cols-2 content-start gap-2 md:grid-cols-1">
          <input
            className="col-span-full w-full rounded-xl border border-white/15 bg-transparent p-3"
            aria-label="Search voices"
            placeholder="Search by name or tone"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {options.map((v) => (
            <button
              key={v.id}
              aria-pressed={voice === v.id}
              onClick={() => setVoice(v.id)}
              className="block min-h-14 w-full rounded-xl border border-white/10 px-3 py-2 text-left text-sm hover:border-white/35 aria-pressed:border-[#e9c682] aria-pressed:bg-[#e9c682]/10 motion-safe:transition-colors md:p-4 md:text-base"
            >
              {v.label}
              <span className="block text-xs text-white/60 md:mt-1 md:text-sm">{v.hint}</span>
            </button>
          ))}
          {!options.length && <p>No matching voices. Try “warm” or “deep”.</p>}
        </aside>
        <section className="min-w-0 rounded-2xl border border-white/10 bg-white/[.035] p-3 md:p-5">
          <label htmlFor="voice-script">
            Script · {STUDIO_VOICES.find((v) => v.id === voice)?.label}
          </label>
          <textarea
            id="voice-script"
            className="mt-2 min-h-24 w-full rounded-xl bg-black/20 p-3 text-base leading-relaxed md:min-h-40 md:text-lg"
            value={text}
            maxLength={1500}
            onChange={(e) => setText(e.target.value)}
          />
          <p className="mb-2 text-right text-xs text-white/60">{text.length} / 1500</p>
          <label className="flex items-center gap-4">
            Speed{' '}
            <input
              className="min-w-0 flex-1 accent-amber-200"
              type="range"
              min=".7"
              max="1.2"
              step=".05"
              value={speed}
              onChange={(e) => setSpeed(Number(e.target.value))}
            />
            {speed.toFixed(2)}×
          </label>
          <p className="mt-3 text-sm break-words text-white/65">Preview · {previewLine(text)}</p>
          <Audition voice={voice} text={text} speed={speed} allowFull />
        </section>
      </div>
    </main>
  );
}
