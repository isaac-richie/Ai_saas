'use client';
import { useEffect, useRef, useState } from 'react';
import { STUDIO_VOICES } from '@/core/config/voices';
import { currentVoice, lineVoiceKey, type LineVoice, type spokenLine } from '@/core/services/anime/line-voice';
import { DIRECTIONS, MAX_DIRECTION, newScene, sceneTurns } from '@/core/services/speech/scenes';
import { audioSeconds, openVoice, uploadVoice } from '@/interface/components/voice/take-store';

const button = 'min-h-11 rounded-xl border border-white/20 px-3 text-sm hover:border-amber-200 disabled:opacity-50';
const live = { upload: uploadVoice, open: openVoice };

/** Speaks a shot's line in the character's chosen voice, laid over the clip when the film is exported. */
export default function ShotVoice({
  line,
  shot,
  seconds,
  paired,
  mouthed,
  value,
  video,
  onChange,
  files = live,
}: {
  line: NonNullable<ReturnType<typeof spokenLine>>;
  shot: number;
  seconds: number;
  /** The whole five-second clip is fitted to the shot. */
  paired: boolean;
  /** The clip was filmed without speech. */
  mouthed: boolean;
  value?: LineVoice;
  video: () => HTMLVideoElement | null;
  onChange: (voice: LineVoice) => void;
  files?: typeof live;
}) {
  const [direction, setDirection] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const sound = useRef<{ path: string; bytes: ArrayBuffer } | null>(null);
  const context = useRef<AudioContext | null>(null);
  const run = useRef<AbortController | null>(null);
  const stop = useRef<(() => void) | null>(null);
  const latest = useRef(onChange);
  useEffect(() => {
    latest.current = onChange;
  });
  useEffect(
    () => () => {
      run.current?.abort();
      stop.current?.();
      void context.current?.close();
    },
    []
  );
  if (!line.voice)
    return line.saved ? (
      <p className="text-xs text-white/65">{line.name} has no voice of their own yet. Choose one in My cast to use it on this line.</p>
    ) : null;
  const voice = line.voice;
  const take = currentVoice(line, value);
  const label = STUDIO_VOICES.find((v) => v.id === voice)?.label ?? 'their own voice';
  const over = take ? take.start + take.seconds - seconds : 0;

  async function make() {
    if (run.current) return;
    const control = new AbortController();
    run.current = control;
    setError('');
    setBusy('Reading the line…');
    try {
      const [part] = sceneTurns(newScene({ text: line.text, voice, direction }))[0];
      const res = await fetch('/api/voice-studio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ voice, text: part.text, speed: 1, mode: 'full', direction: part.direction }),
        signal: AbortSignal.any([control.signal, AbortSignal.timeout(195_000)]),
      });
      if (!res.ok || !res.headers.get('content-type')?.startsWith('audio/'))
        throw new Error((await res.json().catch(() => null))?.error || 'Voice service is unavailable. Try again.');
      const bytes = await res.arrayBuffer();
      const length = await audioSeconds(bytes);
      const path = await files.upload(bytes);
      if (control.signal.aborted) return;
      sound.current = { path, bytes };
      latest.current({
        path,
        seconds: length,
        key: lineVoiceKey(voice, line.text),
        start: take?.start ?? Math.max(0, Math.min(0.3, Math.round((seconds - length) * 10) / 10)),
        own: take?.own ?? mouthed,
      });
    } catch (e) {
      if (!control.signal.aborted)
        setError(e instanceof TypeError || e instanceof DOMException ? 'Could not reach the voice service. Try again.' : (e as Error).message);
    } finally {
      run.current = null;
      if (!control.signal.aborted) setBusy('');
    }
  }
  /** The shot as it will be cut, with the voice where it will sit. */
  async function play() {
    if (!take) return;
    stop.current?.();
    setError('');
    setBusy('Playing…');
    const ctx = (context.current ??= new AudioContext());
    const clip = video();
    try {
      void ctx.resume();
      if (sound.current?.path !== take.path) sound.current = { path: take.path, bytes: await files.open(take.path) };
      const buffer = await ctx.decodeAudioData(sound.current.bytes.slice(0));
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      if (clip) {
        clip.pause();
        clip.currentTime = 0;
        clip.muted = !take.own;
        clip.playbackRate = paired ? 5 / seconds : 1;
        await clip.play();
      }
      source.start(ctx.currentTime + take.start);
      const timer = setTimeout(() => stop.current?.(), Math.max(seconds, take.start + take.seconds) * 1000);
      const still = clip && setTimeout(() => clip.pause(), seconds * 1000);
      stop.current = () => {
        stop.current = null;
        clearTimeout(timer);
        if (still) clearTimeout(still);
        source.stop();
        if (clip) {
          clip.pause();
          clip.muted = false;
          clip.playbackRate = 1;
        }
        setBusy('');
      };
    } catch {
      if (clip) {
        clip.muted = false;
        clip.playbackRate = 1;
      }
      setBusy('');
      setError('This couldn’t be played. Try again.');
    }
  }
  return (
    <div className="space-y-2 border-t border-white/10 pt-3" data-testid="shot-voice">
      <p className="break-words">
        <span className="text-amber-100">{line.name}</span> <span className="text-white/60">· {label}</span>
        <br />“{line.text}”
      </p>
      {value && !take && <p className="text-xs text-amber-200">The line or the voice changed. Make it again.</p>}
      {mouthed && !take && <p className="text-xs text-white/65">This clip was filmed without speech, so the line needs its voice.</p>}
      <label className="block text-xs text-white/75">
        How to say it (optional)
        <input
          className="mt-1 w-full min-w-0 rounded-xl border border-white/15 bg-black/30 px-3 py-2 text-base text-white placeholder:text-white/40 focus:border-amber-200 focus:outline-none"
          list={'line-directions-' + shot}
          maxLength={MAX_DIRECTION}
          placeholder="Whispering"
          value={direction}
          onChange={(e) => setDirection(e.target.value)}
        />
        <datalist id={'line-directions-' + shot}>
          {DIRECTIONS.map((d) => (
            <option key={d} value={d} />
          ))}
        </datalist>
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={button} disabled={Boolean(busy)} onClick={() => void make()}>
          {take ? 'Say it again' : `Add ${line.name}’s voice`}
        </button>
        {take && (
          <button type="button" className={button} disabled={Boolean(busy) && !busy.startsWith('Playing')} onClick={() => (busy ? stop.current?.() : void play())}>
            {busy.startsWith('Playing') ? 'Stop' : 'Play with the shot'}
          </button>
        )}
        {busy && !busy.startsWith('Playing') && <span role="status">{busy}</span>}
      </div>
      {take && (
        <>
          <label className="block text-xs text-white/75 tabular-nums">
            Starts at {take.start.toFixed(1)} s · runs {take.seconds.toFixed(1)} s
            <input
              type="range"
              className="h-8 w-full accent-amber-200"
              min={0}
              max={Math.max(0, Math.floor((seconds - 0.2) * 10) / 10)}
              step={0.1}
              value={take.start}
              onChange={(e) => onChange({ ...take, start: Number(e.target.value) })}
            />
          </label>
          {over > 0.05 && (
            <p className="text-xs text-amber-200">
              It runs {over.toFixed(1)} s past this shot. It carries on into the next one unless somebody speaks there. Start it earlier, or ask for “quickly”.
            </p>
          )}
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" className="size-5 accent-amber-200" checked={take.own} onChange={(e) => onChange({ ...take, own: e.target.checked })} />
            Keep the clip’s own sound
          </label>
          {!take.own && <p className="text-xs text-white/65">The clip is silent under this voice, so nobody speaks twice.</p>}
        </>
      )}
      {error && (
        <p role="alert" className="text-sm text-rose-200">
          {error}
        </p>
      )}
    </div>
  );
}
