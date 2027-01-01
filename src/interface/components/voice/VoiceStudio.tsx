'use client';
import { SIMPLE_STUDIO } from '@/core/config/studio-navigation';
import { StudioOptions } from '@/interface/components/layout/StudioOptions';
import { useVisioDraft } from "@/interface/components/visio/handoff"
import { WorkspaceHeading } from '../layout/WorkspaceHeading';
import { useEffect, useRef, useState } from 'react';
import { useStoredValue } from '@/interface/hooks/use-stored-value';
import { DEFAULT_DRAFT, readVoiceDraft, SAMPLE_SCRIPT } from './voice-draft';
import { STUDIO_VOICES } from '@/core/config/voices';
import { useStepBack } from '@/interface/components/layout/step-back';
import ScenesPanel, { type CastApi } from './ScenesPanel';
import { SavedTakes } from './SavedTakes';
import { useTakes, type TakeApi } from './take-store';
import { MyVoiceTools, VoiceMaker } from './VoiceMaker';
import { useMyVoices, type VoiceId } from './use-my-voices';
import { previewLine } from '@/core/services/speech/voice-studio';

const action =
  'rounded-xl border border-white/20 px-3 py-3 text-sm text-white motion-safe:transition-colors hover:border-amber-200 disabled:opacity-40';
type Take = { key: string; url: string; label: string };
export function Audition({
  voice,
  label: name,
  text,
  speed = 1,
  allowFull = false,
  onFull,
}: {
  voice: VoiceId;
  label: string;
  text: string;
  speed?: number;
  allowFull?: boolean;
  /** Keeps a finished take. Answers with what went wrong, or null. */
  onFull?: (take: { key: string; label: string; text: string; bytes: ArrayBuffer }) => Promise<string | null>;
}) {
  const [takes, setTakes] = useState<Take[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState<Record<string, string>>({});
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
        name +
        ' · ' +
        (speed < 0.97 ? 'slower · ' : speed > 1.03 ? 'faster · ' : '') +
        (mode === 'full' ? 'Full take' : 'Preview');
      const next = [{ key, url, label }, ...takes.filter((take) => take.key !== key)];
      for (const item of next.slice(4)) {
        URL.revokeObjectURL(item.url);
        urls.current.delete(item.url);
      }
      setTakes(next.slice(0, 4));
      if (mode === 'full' && onFull) {
        setSaved((all) => ({ ...all, [key]: 'Saving to your account…' }));
        void onFull({ key: JSON.stringify([voice, speed, '', script]), label: name, text: script, bytes: await blob.arrayBuffer() }).then((problem) =>
          setSaved((all) => ({ ...all, [key]: problem ?? 'Saved to your account.' }))
        );
      }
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
            className="rounded-xl bg-gold-400 px-3 py-3 text-sm font-semibold text-black disabled:opacity-40"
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
          {saved[takes[0].key] && (
            <p role="status" className="text-sm text-white/65">
              {saved[takes[0].key]}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
const TABS = [
  { id: 'choose', label: 'One voice' },
  { id: 'scenes', label: 'Scenes' },
  { id: 'saved', label: 'Saved' },
  { id: 'create', label: 'Create a voice' },
] as const;
type Tab = (typeof TABS)[number]['id'];

export function VoiceStudio({ owner, start = 'choose', cast, takes }: { owner?: string; start?: Tab; cast?: CastApi; takes?: TakeApi }) {
  const [raw, save] = useStoredValue(`visiowave.voice.single.v1:${owner ?? 'demo'}`, '', value => value);
  const draft = readVoiceDraft(raw) ?? DEFAULT_DRAFT;
  const { voice, text, speed } = draft;
  const setText = (text: string) => save(JSON.stringify({ ...draft, text }));
  const setVoice = (voice: VoiceId) => save(JSON.stringify({ ...draft, voice }));
  const setSpeed = (speed: number) => save(JSON.stringify({ ...draft, speed }));
  const [choosing, setChoosing] = useState(false);
  const changeVoice = useRef<HTMLButtonElement>(null);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<Tab>(start);
  // Scenes read what this browser remembered, so they are only drawn once asked for, then kept.
  const [scenes, setScenes] = useState(false);
  const show = (id: Tab) => {
    setOpen(id);
    if (id === 'scenes') setScenes(true);
  };
  // A tab opened by its own link is where they came in, so Back leaves from there.
  useStepBack(open === 'choose' || open === start ? null : { to: 'One voice', go: () => show('choose') });
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (start === 'scenes') setScenes(true);
  }, [start]);
  useVisioDraft("voice", script => {
    if (text.trim() && text !== SAMPLE_SCRIPT) return false
    show("choose")
    setText(script)
    return true
  })
  const [notice, setNotice] = useState('');
  const mine = useMyVoices();
  const account = useTakes(takes);
  const wanted = query.trim().toLowerCase();
  const own = mine.voices.filter((v) => `${v.name} ${v.description}`.toLowerCase().includes(wanted));
  const ready = STUDIO_VOICES.filter((v) => `${v.label} ${v.hint}`.toLowerCase().includes(wanted));
  const chosen = mine.voices.find((v) => v.id === voice);
  const label = chosen?.name ?? STUDIO_VOICES.find((v) => v.id === voice)?.label ?? 'Voice';
  const pick = (id: VoiceId) => {
    setVoice(id);
    setNotice('');
  };
  const option = (id: VoiceId, title: string, hint: string) => (
    <button
      key={id}
      type="button"
      aria-pressed={voice === id}
      onClick={() => {
        pick(id);
        if (choosing) {
          setChoosing(false);
          changeVoice.current?.focus();
        }
      }}
      className="block min-h-14 w-full min-w-0 rounded-xl border border-white/10 px-3 py-2 text-left text-sm hover:border-white/35 aria-pressed:border-gold-300 aria-pressed:bg-gold-300/10 motion-safe:transition-colors md:p-4 md:text-base"
    >
      <span className="block break-words">{title}</span>
      <span className="line-clamp-2 text-xs text-white/60 md:mt-1 md:text-sm">{hint}</span>
    </button>
  );
  return (
    <main className="workspace-page !pb-28 text-white">
      <WorkspaceHeading
        label="Voice Studio"
        title="Voice Studio"
        description={
          'Read a script in one voice, give every scene its own, or create a voice.' +
          (account.on === false ? ' Download takes before leaving.' : '')
        }
      />
      <div role="tablist" aria-label="Voice Studio" className="studio-steps">
        {TABS.map((t, i) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={'tab-' + t.id}
            aria-controls={'panel-' + t.id}
            aria-selected={open === t.id}
            tabIndex={open === t.id ? 0 : -1}
            className="studio-step"
            onClick={() => show(t.id)}
            onKeyDown={(e) => {
              const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
              if (!by) return;
              e.preventDefault();
              const next = TABS[(i + by + TABS.length) % TABS.length].id;
              show(next);
              document.getElementById('tab-' + next)?.focus();
            }}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div
        role="tabpanel"
        id="panel-choose"
        aria-labelledby="tab-choose"
        hidden={open !== 'choose'}
        className="grid gap-4 md:grid-cols-[minmax(230px,320px)_minmax(0,860px)] md:gap-10 [&[hidden]]:hidden"
      >
        {SIMPLE_STUDIO && (
          <button ref={changeVoice} type="button" className="flex min-h-12 items-center justify-between gap-3 rounded-xl bg-ground-1 px-4 text-left md:hidden"
            aria-controls="voice-list" aria-expanded={choosing} onClick={() => setChoosing(!choosing)}>
            <span className="truncate">{label}</span>
            <span className="shrink-0 text-sm text-gold-200">{choosing ? "Close list" : "Change voice"}</span>
          </button>
        )}
        <aside id="voice-list" className={`grid grid-cols-2 content-start gap-2 md:grid-cols-1 ${SIMPLE_STUDIO && !choosing ? 'max-md:hidden' : ''}`}>
          <input
            className="col-span-full w-full rounded-xl border border-white/15 bg-transparent p-3"
            aria-label="Search voices"
            placeholder="Search by name or tone"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {mine.error && (
            <p role="alert" className="col-span-full text-sm text-rose-200">
              {mine.error}{' '}
              <button type="button" className="underline" onClick={mine.reload}>
                Try again
              </button>
            </p>
          )}
          {own.length > 0 && <h2 className="col-span-full mt-1 text-sm text-white/65">My voices</h2>}
          {own.map((v) => option(v.id, v.name, v.description))}
          {own.length > 0 && ready.length > 0 && (
            <h2 className="col-span-full mt-2 text-sm text-white/65">Ready voices</h2>
          )}
          {ready.map((v) => option(v.id, v.label, v.hint))}
          {!own.length && !ready.length && (
            <p className="col-span-full">No matching voices. Try “warm” or “deep”.</p>
          )}
        </aside>
        <section className="studio-panel min-w-0 self-start">
          {notice && (
            <p role="status" className="mb-3 text-sm text-amber-200">
              {notice}
            </p>
          )}
          <label htmlFor="voice-script">Script · {label}</label>
          <textarea
            id="voice-script"
            className="mt-2 min-h-24 w-full rounded-xl bg-black/20 p-3 text-base leading-relaxed md:min-h-40 md:text-lg"
            value={text}
            maxLength={1500}
            onChange={(e) => setText(e.target.value)}
          />
          <p className="mb-2 text-right text-xs text-white/60">{text.length} / 1500</p>
          <StudioOptions title="Voice speed" summary={speed === 1 ? 'Normal' : `${speed}×`}>
          <label className="flex items-center gap-4">
            Pace{' '}
            <input
              className="min-w-0 flex-1 accent-amber-200"
              type="range"
              min=".7"
              max="1.2"
              step=".05"
              value={speed}
              onChange={(e) => setSpeed(Number(e.target.value))}
            />
            {speed < 0.97 ? 'Slower' : speed > 1.03 ? 'Faster' : 'Normal'}
          </label>
          </StudioOptions>
          <p className="mt-3 text-sm break-words text-white/65">Preview · {previewLine(text)}</p>
          {!chosen && !STUDIO_VOICES.some(v => v.id === voice) ? (
            <p role="status">{mine.canCreate === null && !mine.error ? 'Loading your voice…' : 'That voice is unavailable. Choose another voice to read your script.'}</p>
          ) : <Audition voice={voice} label={label} text={text} speed={speed} allowFull onFull={account.on ? (t) => account.keep(t.key, t.label, t.text, t.bytes) : undefined} />}
          {chosen && (
            <MyVoiceTools
              key={chosen.id}
              voice={chosen}
              onRenamed={mine.keep}
              onDeleted={(id) => {
                mine.drop(id);
                pick('stefanie');
                setNotice(`${chosen.name} was deleted. Audio you already made is not affected.`);
              }}
            />
          )}
        </section>
      </div>
      <div role="tabpanel" id="panel-scenes" aria-labelledby="tab-scenes" hidden={open !== 'scenes'}>
        {scenes && <ScenesPanel mine={mine.voices} loaded={mine.canCreate !== null} owner={owner} cast={cast} store={account} />}
      </div>
      <div role="tabpanel" id="panel-saved" aria-labelledby="tab-saved" hidden={open !== 'saved'}>
        <SavedTakes store={account} />
      </div>
      <div role="tabpanel" id="panel-create" aria-labelledby="tab-create" hidden={open !== 'create'}>
        <VoiceMaker
          script={text}
          ready={mine.canCreate}
          saved={mine.voices}
          onSaved={mine.keep}
          onUse={(v) => {
            setQuery('');
            setVoice(v.id);
            setNotice(`${v.name} is ready to read your script.`);
            setOpen('choose');
            document.getElementById('tab-choose')?.focus();
          }}
        />
      </div>
    </main>
  );
}
