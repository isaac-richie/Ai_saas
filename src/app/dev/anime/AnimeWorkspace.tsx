'use client';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { STUDIO_VOICES } from '@/core/config/voices';
import { Audition } from '@/interface/components/voice/VoiceStudio';
import {
  animeDraft,
  initialDraft,
  moveCut,
  cutBounds,
  type Draft,
} from '@/core/services/anime/workspace';
import { reviewAnime, FPS } from '@/core/services/anime/preflight';
import { pilotPolicy, pilotDesigns } from '@/core/services/anime/platform-seven';
import SavedPilot from './SavedPilot';

const steps = ['Story', 'Cast & world', 'Shots', 'Watch'];
const slots = ['Courier', 'Coat', 'Sealed letter', 'Open letter'];
const field =
  'mt-2 w-full rounded-xl border border-white/15 bg-[#12141b] px-4 py-3 text-base text-white focus:border-amber-200';
const button =
  'rounded-xl border border-white/20 px-4 py-2.5 text-sm hover:border-amber-100 aria-pressed:border-amber-200 aria-pressed:text-amber-200';
const small = 'text-xs uppercase tracking-[.17em] text-[#e5bb80]';
export default function AnimeWorkspace({ stills }: { stills: string[] }) {
  const [draft, setDraft] = useState(initialDraft);
  const [step, setStep] = useState(0),
    [index, pick] = useState(0),
    [slot, select] = useState(0);
  const [error, setError] = useState('');
  const [refs, setRefs] = useState<Record<string, string>>({});
  const storage = useRef(new Map<string, string>());
  const [minute, setMinute] = useState(false);
  const player = useRef<HTMLVideoElement>(null);
  const [loop, setLoop] = useState<number | null>(null);
  const [missing, setMissing] = useState(false);
  const { plan } = draft;
  const shot = plan.shots[index];
  const bounds = index < plan.shots.length - 1 ? cutBounds(plan, index) : null;
  const check = reviewAnime(plan, pilotPolicy);
  useEffect(() => {
    const urls = storage.current;
    return () => {
      urls.forEach((url) => URL.revokeObjectURL(url));
      urls.clear();
    };
  }, []);
  function setRef(file?: File) {
    if (
      file &&
      (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 8000000)
    ) {
      setError('Choose a PNG, JPEG or WebP up to 8 MB.');
      return;
    }
    const key = slots[slot],
      prior = storage.current.get(key);
    if (prior) URL.revokeObjectURL(prior);
    const url = file ? URL.createObjectURL(file) : '';
    storage.current.set(key, url);
    setRefs({ ...refs, [key]: url });
    setError('');
  }
  function update(patch: Partial<Draft>) {
    setDraft({ ...draft, ...patch });
  }
  function changeShot(patch: Partial<typeof shot>) {
    update({
      plan: { ...plan, shots: plan.shots.map((s, i) => (i === index ? { ...s, ...patch } : s)) },
    });
  }
  function download() {
    if (!animeDraft.safeParse(draft).success) {
      setError('Fill in the action and letter text before saving your draft.');
      return;
    }
    setError('');
    const link = document.createElement('a');
    link.href = URL.createObjectURL(
      new Blob([JSON.stringify(draft, null, 2)], { type: 'application/json' })
    );
    link.download = 'platform-seven-draft.json';
    link.click();
    const url = link.href;
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function restore(file: File) {
    try {
      if (file.size > 100000) throw Error();
      const next = animeDraft.parse(JSON.parse(await file.text()));
      setDraft(next);
      setError('');
      setStep(0);
      pick(0);
      storage.current.forEach((url) => URL.revokeObjectURL(url));
      storage.current.clear();
      setRefs({});
    } catch {
      setError('Choose a Platform Seven draft. Your current edits are still here.');
    }
  }
  function jump(seconds: number) {
    const el = player.current;
    if (!el) return;
    el.pause();
    setLoop(null);
    el.currentTime = Math.max(0, Math.min((minute ? 60 : 15) - 1 / FPS, seconds));
  }
  const cuts = minute ? [5, 15, 25, 30, 40, 55] : [3, 6, 9, 12];
  return (
    <main className="mx-auto max-w-6xl px-1 pt-3 pb-28 text-[#f7f4eb] sm:px-8 sm:pt-8">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className={small}>Anime Studio · Pilot 01</p>
          <h1 className="mt-1 font-serif text-3xl sm:text-5xl">Platform Seven</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <label className={button + ' cursor-pointer focus-within:ring'}>
            Open draft
            <input
              className="sr-only"
              type="file"
              accept=".json"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void restore(f);
                e.target.value = '';
              }}
            />
          </label>
          <button className={button} onClick={download}>
            Save draft
          </button>
        </div>
      </header>
      <p className="mt-2 text-xs text-white/60 sm:text-sm">
        Save before leaving. Images stay in this tab only.
      </p>
      {error && (
        <p role="alert" className="text-rose-200">
          {error}
        </p>
      )}
      <nav className="my-4 flex gap-1 overflow-x-auto rounded-xl bg-white/5 p-1">
        {steps.map((name, i) => (
          <button
            key={name}
            aria-current={step === i ? 'step' : undefined}
            className={
              'min-h-11 flex-1 rounded-lg px-1 text-xs whitespace-nowrap motion-safe:transition-colors sm:px-2 sm:text-sm ' +
              (step === i ? 'bg-[#e8c78f] text-black' : 'text-white/70')
            }
            onClick={() => {
              setStep(i);
              setLoop(null);
            }}
          >
            {name}
          </button>
        ))}
      </nav>
      <div className="grid gap-4 md:grid-cols-[minmax(240px,34%)_minmax(0,1fr)] md:gap-7">
        <div
          className={
            'relative mx-auto aspect-[9/16] w-full overflow-hidden rounded-2xl bg-[#15172a] md:max-w-[330px] ' +
            (step === 3 ? 'max-w-[196px]' : 'max-w-[132px]')
          }
        >
          {step === 3 ? (
            <video
              key={String(minute)}
              controls
              playsInline
              preload="metadata"
              poster={stills[0]}
              aria-label="Original animated pilot"
              ref={player}
              onError={() => setMissing(true)}
              className="size-full"
              src={'/dev/anime/movie?length=' + (minute ? 60 : 15)}
              onTimeUpdate={(e) => {
                if (loop !== null && e.currentTarget.currentTime >= loop + 1)
                  e.currentTarget.currentTime = loop - 1;
              }}
            />
          ) : (
            <Image
              src={
                step === 1 && refs[slots[slot]]
                  ? refs[slots[slot]]
                  : stills[step === 1 ? [3, 0, 1, 2][slot] : index]
              }
              alt="Selected storyboard reference"
              fill
              unoptimized
              className="object-contain"
            />
          )}
        </div>
        <section className="min-w-0 space-y-4">
          {step === 0 && (
            <>
              <p className={small}>15 seconds · 24 fps · 9:16</p>
              <label className="block">
                Scene brief
                <textarea
                  className={field}
                  rows={4}
                  maxLength={1500}
                  value={draft.story}
                  onChange={(e) => update({ story: e.target.value })}
                />
              </label>
              <details open className="rounded-2xl border border-white/10 p-4">
                <summary className="cursor-pointer">Story Bible</summary>
                <ul className="mt-3 ml-5 list-disc space-y-2 text-sm text-white/70">
                  <li>Keep Maya’s brass pin on her left and the same teal coat throughout.</li>
                  <li>Break the seal once. Maya learns the platform only after reading.</li>
                  <li>Hold the message for at least 48 frames.</li>
                </ul>
              </details>
              <p className="text-sm text-white/60">
                Use this fixed story to test the cut. Your notes guide revisions. The sample footage
                stays unchanged.
              </p>
            </>
          )}
          {step === 1 && (
            <>
              <div className="flex flex-wrap gap-2">
                {slots.map((name, i) => (
                  <button
                    className={button}
                    key={name}
                    aria-pressed={i === slot}
                    onClick={() => select(i)}
                  >
                    {name}
                  </button>
                ))}
              </div>
              <label className="block">
                Design notes
                <textarea
                  rows={3}
                  className={field}
                  value={draft.designs[slot]}
                  maxLength={500}
                  onChange={(e) =>
                    update({
                      designs: draft.designs.map((d, i) => (i === slot ? e.target.value : d)),
                    })
                  }
                />
              </label>
              <p className="text-sm text-white/60">
                Approved reference · {pilotDesigns[slot].description}
              </p>
              <label className="block text-sm">
                Compare a reference image
                <input
                  className={field}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(e) => {
                    if (e.target.files?.[0]) setRef(e.target.files[0]);
                    e.target.value = '';
                  }}
                />
              </label>
              {refs[slots[slot]] && (
                <button className={button} onClick={() => setRef()}>
                  Remove reference
                </button>
              )}
              {slot === 0 && (
                <details>
                  <summary className="cursor-pointer">Maya’s voice · {draft.voice}</summary>
                  <select
                    className={field}
                    aria-label="Character voice"
                    value={draft.voice}
                    onChange={(e) => {
                      const v = STUDIO_VOICES.find((v) => v.id === e.target.value);
                      if (v) update({ voice: v.id });
                    }}
                  >
                    {STUDIO_VOICES.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label} · {v.hint}
                      </option>
                    ))}
                  </select>
                  <textarea
                    className={field}
                    maxLength={400}
                    aria-label="Dialogue"
                    rows={2}
                    value={draft.dialogue}
                    onChange={(e) => update({ dialogue: e.target.value })}
                  />
                  <Audition voice={draft.voice} label={STUDIO_VOICES.find((v) => v.id === draft.voice)?.label ?? ""} text={draft.dialogue} />
                </details>
              )}
            </>
          )}
          {step === 2 && (
            <>
              <div className="grid grid-cols-5 gap-2">
                {stills.map((src, i) => (
                  <button
                    key={i}
                    onClick={() => pick(i)}
                    aria-pressed={index === i}
                    aria-label={'Shot ' + (i + 1)}
                    className="overflow-hidden rounded-xl border-2 border-transparent aria-pressed:border-amber-200"
                  >
                    <Image
                      unoptimized
                      src={src}
                      width={140}
                      height={200}
                      className="aspect-[3/4] object-cover"
                      alt=""
                    />
                    <span className="block py-1 text-xs">
                      {(plan.shots[i].start / FPS).toFixed(1)}s
                    </span>
                  </button>
                ))}
              </div>
              <label className="block">
                Shot {index + 1} · Action
                <input
                  className={field}
                  maxLength={160}
                  value={shot.description}
                  onChange={(e) => changeShot({ description: e.target.value })}
                />
              </label>
              {bounds && (
                <label className="block">
                  Cut at frame {shot.end}
                  <input
                    className="mt-2 w-full accent-amber-200"
                    type="range"
                    min={bounds.min}
                    max={bounds.max}
                    value={shot.end}
                    onChange={(e) => update({ plan: moveCut(plan, index, Number(e.target.value)) })}
                  />
                </label>
              )}
              {shot.overlay && (
                <label className="block">
                  Letter text
                  <input
                    className={field}
                    value={shot.overlay.text}
                    maxLength={160}
                    onChange={(e) =>
                      changeShot({ overlay: { ...shot.overlay!, text: e.target.value } })
                    }
                  />
                </label>
              )}
              <p className="text-sm text-white/60">
                Pinned · {shot.references.map((r) => r.version).join(' · ')}
              </p>
              <div role="status" className="text-sm text-amber-100">
                {check.ready
                  ? 'Continuity checks passed · ' + check.quote?.units + ' simulated units'
                  : check.issues.map((issue, i) => <p key={i}>{issue.message}</p>)}
              </div>
            </>
          )}
          {step === 3 && (
            <>
              <p className={small}>Original pilot · Reference playback</p>
              <p className="text-sm text-white/70">
                These are pre-rendered vector tests. Draft changes and voice auditions are separate.
              </p>
              <div className="flex gap-2">
                {['15s · HD', '60s · 4K'].map((name, i) => (
                  <button
                    key={name}
                    className={button}
                    aria-pressed={minute === !!i}
                    onClick={() => {
                      if (minute !== !!i) {
                        setMinute(!!i);
                        setMissing(false);
                        setLoop(null);
                      }
                    }}
                  >
                    {name}
                  </button>
                ))}
              </div>
              {missing ? (
                <p role="alert">The local sample is unavailable. Render the pilot files first.</p>
              ) : (
                <>
                  <p>Loop a transition</p>
                  <div className="flex flex-wrap gap-2">
                    {cuts.map((t) => (
                      <button
                        key={t}
                        className={button}
                        aria-pressed={loop === t}
                        onClick={() => {
                          const v = player.current;
                          if (!v) return;
                          if (loop === t) {
                            setLoop(null);
                            return;
                          }
                          v.currentTime = t - 1;
                          setLoop(t);
                          void v.play().catch(() => setLoop(null));
                        }}
                      >
                        {t}s
                      </button>
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {[-1, 1].map((d) => (
                      <button
                        key={d}
                        className={button}
                        onClick={() =>
                          jump(
                            (Math.floor((player.current?.currentTime ?? 0) * FPS + 0.001) +
                              d +
                              0.05) /
                              FPS
                          )
                        }
                      >
                        {d < 0 ? 'Previous' : 'Next'} frame
                      </button>
                    ))}
                    <button className={button} onClick={() => setLoop(null)}>
                      Clear loop
                    </button>
                  </div>
                  <a
                    className="block text-amber-200 underline"
                    download="Platform-Seven.mp4"
                    href={'/dev/anime/movie?length=' + (minute ? 60 : 15)}
                  >
                    Download sample
                  </a>
                </>
              )}
            </>
          )}
          {step < 3 && (
            <button
              className="rounded-xl bg-[#e8c78f] px-5 py-3 font-medium text-black"
              onClick={() => setStep(step + 1)}
            >
              Next · {steps[step + 1]} →
            </button>
          )}
        </section>
      </div>
      <details className="mt-8 border-t border-white/10 pt-5">
        <summary className="cursor-pointer">Test saved shot jobs · Beta</summary>
        <p className="mt-3 text-sm text-white/60">
          Only the shot plan and original design library go to the test database. Save your local
          draft separately.
        </p>
        <SavedPilot command={{ op: 'save', plan }} ready={check.ready} />
      </details>
      <Link className="mt-6 block text-sm text-white/60 underline" href="/dev/anime/stories">
        Make your own story
      </Link>
      <Link className="mt-3 block text-sm text-white/60 underline" href="/dev/anime/checks">
        Open continuity test cases
      </Link>
    </main>
  );
}
