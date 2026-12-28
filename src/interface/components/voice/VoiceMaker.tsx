'use client';
import { useEffect, useRef, useState } from 'react';
import {
  hasWords,
  MAX_DESCRIPTION,
  MAX_MY_VOICES,
  MAX_VOICE_NAME,
  MIN_DESCRIPTION,
  toggleWords,
  VOICE_CHIPS,
  VOICE_SAYS,
  type MyVoice,
  type VoiceDesign,
} from '@/core/services/speech/voice-design';
import { sendVoiceCommand } from './use-my-voices';

const quiet =
  'min-h-11 rounded-xl border border-white/20 px-4 text-sm text-white hover:border-amber-200 disabled:opacity-40 motion-safe:transition-colors';
const main =
  'min-h-11 rounded-xl bg-[#e9c682] px-4 text-sm font-semibold text-black hover:bg-[#f2d59b] disabled:opacity-40 motion-safe:transition-colors';
const field = 'w-full min-w-0 rounded-xl border border-white/15 bg-transparent px-3 text-base';
const says = (e: unknown) => (e instanceof Error ? e.message : VOICE_SAYS.failed);

type Heard = Omit<VoiceDesign, 'voices'> & { voices: { id: string; url: string; seconds: number; kept?: string }[] };

/** The three voices as playable links; base64 stays out of the page's state. */
function playable(made: VoiceDesign): Heard {
  return {
    ...made,
    voices: made.voices.map((v) => ({
      id: v.id,
      seconds: v.seconds,
      url: URL.createObjectURL(new Blob([Uint8Array.from(atob(v.audio), (c) => c.charCodeAt(0))], { type: v.type })),
    })),
  };
}

export function VoiceMaker({
  script,
  ready,
  saved,
  onSaved,
  onUse,
}: {
  script: string;
  /** Null while we find out whether this server can make voices. */
  ready: boolean | null;
  /** What is in My voices now, so a renamed or deleted voice shows as it is. */
  saved: MyVoice[];
  onSaved: (voice: MyVoice) => void;
  onUse: (voice: MyVoice) => void;
}) {
  const [words, setWords] = useState('');
  const [heard, setHeard] = useState<Heard | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const urls = useRef<string[]>([]);
  const list = useRef<HTMLOListElement>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      urls.current.forEach((u) => URL.revokeObjectURL(u));
    };
  }, []);

  const length = words.trim().length;
  const fits = length >= MIN_DESCRIPTION && length <= MAX_DESCRIPTION;
  async function create() {
    if (busy || !fits || !ready) return;
    setBusy(true);
    setError('');
    try {
      const made = await sendVoiceCommand<VoiceDesign>({
        op: 'design',
        description: words.trim(),
        script: script.slice(0, 1500),
      });
      if (!alive.current) return;
      const next = playable(made);
      urls.current.forEach((u) => URL.revokeObjectURL(u));
      urls.current = next.voices.map((v) => v.url);
      setHeard(next);
    } catch (e) {
      setError(says(e));
    } finally {
      setBusy(false);
    }
  }
  /** One voice at a time. */
  const playing = (id: string) =>
    list.current?.querySelectorAll('audio').forEach((a) => {
      if (a.dataset.voice !== id) a.pause();
    });

  return (
    <div className="max-w-3xl">
      <label htmlFor="voice-words" className="text-lg">
        What should your voice sound like?
      </label>
      <textarea
        id="voice-words"
        className={`${field} mt-3 min-h-28 py-3 leading-relaxed`}
        placeholder="A calm British narrator, mid 40s, warm and slightly dry"
        maxLength={MAX_DESCRIPTION}
        value={words}
        aria-describedby="voice-words-help"
        onChange={(e) => setWords(e.target.value)}
      />
      <p id="voice-words-help" className="mt-1 flex justify-between gap-4 text-xs text-white/60">
        <span>
          {length > 0 && length < MIN_DESCRIPTION
            ? `Add a little more: at least ${MIN_DESCRIPTION} characters.`
            : 'Describe the sound, not a real person.'}
        </span>
        <span className="shrink-0">
          {words.length} / {MAX_DESCRIPTION}
        </span>
      </p>

      <h2 className="mt-6 text-sm text-white/65">Help me describe it</h2>
      <div className="mt-2 divide-y divide-white/10 border-y border-white/10">
        {VOICE_CHIPS.map((group) => (
          <div
            key={group.label}
            role="group"
            aria-label={group.label}
            className="flex flex-col gap-1 py-2 sm:flex-row sm:items-baseline sm:gap-4"
          >
            <span className="w-16 shrink-0 text-xs text-white/60">{group.label}</span>
            <div className="flex flex-wrap gap-x-5">
              {group.words.map((w) => (
                <button
                  key={w}
                  type="button"
                  aria-pressed={hasWords(words, w)}
                  className="min-h-11 text-sm text-white/70 underline-offset-8 hover:text-white aria-pressed:text-[#e9c682] aria-pressed:underline sm:min-h-9"
                  onClick={() => setWords((t) => toggleWords(t, w).slice(0, MAX_DESCRIPTION))}
                >
                  {w.charAt(0).toUpperCase() + w.slice(1)}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>

      <div className="mt-6 flex flex-wrap items-center gap-4">
        <button type="button" className={main} disabled={busy || !fits || !ready} onClick={() => void create()}>
          {heard ? 'Create 3 more voices' : 'Create 3 voices'}
        </button>
        <p className="text-sm text-white/60">They will read the start of your script.</p>
      </div>
      {ready === false && (
        <p role="status" className="mt-3 text-sm text-amber-200">
          {VOICE_SAYS.off}
        </p>
      )}
      {busy && (
        <p role="status" className="mt-3 text-sm">
          Making your voices. This can take up to a minute.
        </p>
      )}
      {error && (
        <p role="alert" className="mt-3 text-sm text-rose-200">
          {error}
        </p>
      )}

      {heard && (
        <section className="mt-8" aria-labelledby="new-voices">
          <h2 id="new-voices" className="font-serif text-2xl">
            Your new voices
          </h2>
          <p className="mt-1 text-sm text-white/65">
            AI-made voices. Save the ones you like before you leave or create more.
          </p>
          <p className="mt-3 border-l border-white/20 pl-3 text-sm break-words text-white/65">“{heard.text}”</p>
          <ol ref={list} className="mt-4 divide-y divide-white/10 border-y border-white/10">
            {heard.voices.map((v, i) => {
              const kept = saved.find((s) => s.id === v.kept);
              return (
                <li key={v.id} className="py-4">
                  <p>
                    {kept?.name ?? `Voice ${i + 1}`}{' '}
                    <span className="text-sm text-white/60">· {Math.round(v.seconds)} seconds</span>
                  </p>
                  <audio
                    controls
                    preload="metadata"
                    data-voice={v.id}
                    src={v.url}
                    aria-label={`Play voice ${i + 1}`}
                    className="my-3 w-full"
                    onPlay={() => playing(v.id)}
                  />
                  {kept ? (
                    <div className="flex flex-wrap items-center gap-4">
                      <p role="status" className="text-sm text-amber-200">
                        Saved in My voices
                      </p>
                      <button type="button" className={quiet} onClick={() => onUse(kept)}>
                        Use this voice
                      </button>
                    </div>
                  ) : v.kept ? (
                    <p className="text-sm text-white/60">You deleted this voice.</p>
                  ) : (
                    <SaveVoice
                      design={heard.design}
                      voice={v.id}
                      number={i + 1}
                      room={MAX_MY_VOICES - saved.length}
                      onSaved={(made) => {
                        onSaved(made);
                        setHeard(
                          (h) =>
                            h && { ...h, voices: h.voices.map((x) => (x.id === v.id ? { ...x, kept: made.id } : x)) }
                        );
                      }}
                    />
                  )}
                </li>
              );
            })}
          </ol>
        </section>
      )}
    </div>
  );
}

function SaveVoice({
  design,
  voice,
  number,
  room,
  onSaved,
}: {
  design: string;
  voice: string;
  number: number;
  room: number;
  onSaved: (v: MyVoice) => void;
}) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (room <= 0) return <p className="text-sm text-amber-200">{VOICE_SAYS.limit}</p>;
  return (
    <form
      className="flex flex-wrap gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy || !name.trim()) return;
        setBusy(true);
        setError('');
        try {
          onSaved(await sendVoiceCommand<MyVoice>({ op: 'save', design, voice, name: name.trim() }));
        } catch (x) {
          setError(says(x));
          setBusy(false);
        }
      }}
    >
      <input
        className={`${field} min-h-11 max-w-64 flex-1`}
        aria-label={`Name for voice ${number}`}
        placeholder={`Name, up to ${MAX_VOICE_NAME} letters`}
        maxLength={MAX_VOICE_NAME}
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <button className={quiet} disabled={busy || !name.trim()}>
        {busy ? 'Saving…' : 'Save voice'}
      </button>
      {error && (
        <p role="alert" className="basis-full text-sm text-rose-200">
          {error}
        </p>
      )}
    </form>
  );
}

/** Rename and delete, under the script of a voice the creator made. */
export function MyVoiceTools({
  voice,
  onRenamed,
  onDeleted,
}: {
  voice: MyVoice;
  onRenamed: (v: MyVoice) => void;
  onDeleted: (id: string) => void;
}) {
  const [doing, setDoing] = useState<'rename' | 'delete' | null>(null);
  const [name, setName] = useState(voice.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function run<T>(work: Promise<T>, then: (got: T) => void) {
    setBusy(true);
    setError('');
    try {
      const got = await work;
      setDoing(null);
      then(got);
    } catch (e) {
      setError(says(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="mt-6 border-t border-white/10 pt-4 text-sm">
      <p className="break-words text-white/65">{voice.description}</p>
      {doing === 'rename' ? (
        <form
          className="mt-3 flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!busy && name.trim())
              void run(sendVoiceCommand<MyVoice>({ op: 'rename', id: voice.id, name: name.trim() }), onRenamed);
          }}
        >
          <input
            autoFocus
            className={`${field} min-h-11 max-w-64 flex-1`}
            aria-label="New name"
            maxLength={MAX_VOICE_NAME}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <button className={quiet} disabled={busy || !name.trim()}>
            {busy ? 'Saving…' : 'Save name'}
          </button>
          <button type="button" className={quiet} disabled={busy} onClick={() => setDoing(null)}>
            Cancel
          </button>
        </form>
      ) : doing === 'delete' ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <p className="basis-full">Delete {voice.name}? You can’t get this voice back.</p>
          <button
            type="button"
            className={quiet}
            disabled={busy}
            onClick={() =>
              void run(sendVoiceCommand<{ id: string }>({ op: 'delete', id: voice.id }), () => onDeleted(voice.id))
            }
          >
            {busy ? 'Deleting…' : 'Delete voice'}
          </button>
          <button type="button" autoFocus className={quiet} disabled={busy} onClick={() => setDoing(null)}>
            Keep it
          </button>
        </div>
      ) : (
        <div className="mt-2 flex gap-5">
          <button
            type="button"
            className="min-h-11 underline underline-offset-4 hover:text-amber-200"
            onClick={() => {
              setName(voice.name);
              setDoing('rename');
            }}
          >
            Rename
          </button>
          <button
            type="button"
            className="min-h-11 underline underline-offset-4 hover:text-amber-200"
            onClick={() => setDoing('delete')}
          >
            Delete
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="mt-2 text-rose-200">
          {error}
        </p>
      )}
    </div>
  );
}
