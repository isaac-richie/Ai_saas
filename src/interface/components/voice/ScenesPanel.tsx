'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash } from '@phosphor-icons/react';
import { changeCharacter, listCharacters } from '@/core/actions/anime-characters';
import { STUDIO_VOICES } from '@/core/config/voices';
import { savedCharacters, type Character } from '@/core/services/anime/characters';
import { STORY_STORE } from '@/core/services/anime/story';
import { tagOf } from '@/core/services/anime/tags';
import {
  cleanDirection,
  DIRECTIONS,
  joinMp3,
  MAX_DIRECTION,
  MAX_SCENES,
  MAX_SCRIPT,
  newScene,
  restoreScenes,
  sceneKey,
  scenesFromStory,
  splitScript,
  type Scene,
  type Speaker,
} from '@/core/services/speech/scenes';
import type { MyVoice } from '@/core/services/speech/voice-design';
import { VoicePicker } from './VoicePicker';

export type CastApi = { list: typeof listCharacters; change: typeof changeCharacter };
const live: CastApi = { list: listCharacters, change: changeCharacter };
const STORE = 'visiowave.voice.scenes.v1';
const GAP_SECONDS = 0.4;

const field =
  'mt-1.5 w-full min-w-0 rounded-xl border border-white/15 bg-black/30 px-3 py-2.5 text-base text-white placeholder:text-white/40 focus:border-amber-200 focus:outline-none focus:ring-2 focus:ring-amber-200/15 disabled:opacity-60';
const quiet =
  'inline-flex min-h-11 items-center gap-2 rounded-xl border border-white/20 px-4 py-2 text-sm hover:border-amber-200 disabled:opacity-40 motion-safe:transition-colors';
const primary =
  'min-h-11 rounded-xl bg-[#e9c682] px-4 py-2 text-sm font-semibold text-black enabled:hover:bg-[#f5d9a0] disabled:opacity-40 motion-safe:transition-colors';
const icon = 'grid size-11 place-items-center text-white/60 hover:text-white disabled:opacity-30';

type Take = { key: string; preview: boolean; bytes: ArrayBuffer; url: string };
class Stopped extends Error {}

const read = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};

export default function ScenesPanel({
  mine,
  loaded,
  owner,
  cast: api = live,
}: {
  mine: MyVoice[];
  /** Whether the creator's own voices have arrived, so a missing one is really missing. */
  loaded: boolean;
  owner?: string;
  cast?: CastApi;
}) {
  const store = owner ? STORE + '.' + owner : STORE;
  const story = owner ? STORY_STORE + '.' + owner : STORY_STORE;
  const [scenes, setScenes] = useState<Scene[]>(() => {
    const saved = restoreScenes(read(store));
    return saved.length ? saved : [newScene()];
  });
  const [characters, setCharacters] = useState<Character[]>([]);
  const [takes, setTakes] = useState<Record<string, Take>>({});
  const [busy, setBusy] = useState<{ scene: string; note: string } | null>(null);
  const [error, setError] = useState<{ scene: string | null; text: string } | null>(null);
  const [notice, setNotice] = useState('');
  const [unsaved, setUnsaved] = useState(false);
  const run = useRef<AbortController | null>(null);
  /** Finished parts of a scene that then failed, so trying again only makes the rest. */
  const parts = useRef(new Map<string, ArrayBuffer>());
  const urls = useRef(new Set<string>());

  useEffect(() => {
    let on = true;
    // Without a cast the scenes still work; there is just nobody to choose.
    void api.list().then((r) => on && 'characters' in r && setCharacters(r.characters)).catch(() => {});
    return () => {
      on = false;
    };
  }, [api]);
  useEffect(() => {
    try {
      localStorage.setItem(store, JSON.stringify(scenes));
      setUnsaved(false);
    } catch {
      setUnsaved(true);
    }
  }, [scenes, store]);
  useEffect(() => {
    const made = urls.current;
    return () => {
      run.current?.abort();
      made.forEach((u) => URL.revokeObjectURL(u));
      made.clear();
    };
  }, []);

  const speakers = useMemo<Speaker[]>(
    () =>
      savedCharacters(characters).map((c) => ({
        id: c.character,
        name: c.name,
        voice: characters.find((x) => x.id === c.character)?.voice ?? null,
      })),
    [characters]
  );
  const [lines, setLines] = useState(0);
  useEffect(() => {
    setLines(scenesFromStory(read(story), []).length);
  }, [story]);

  const total = scenes.reduce((n, s) => n + s.text.length, 0);
  const gone = (s: Scene) => loaded && !STUDIO_VOICES.some((v) => v.id === s.voice) && !mine.some((v) => v.id === s.voice);
  const written = scenes.filter((s) => s.text.trim());
  const fresh = (s: Scene) => {
    const t = takes[s.id];
    return t && !t.preview && t.key === sceneKey(s) ? t : null;
  };
  const left = written.filter((s) => !fresh(s));
  const done = written.length > 0 && !left.length;

  const patch = (id: string, change: Partial<Scene>) => {
    setError(null);
    setNotice('');
    setScenes((all) => all.map((s) => (s.id === id ? { ...s, ...change } : s)));
  };
  function speaker(s: Scene, id: string) {
    const who = speakers.find((c) => c.id === id);
    patch(s.id, { character: who?.id ?? null, speaker: '', ...(who?.voice ? { voice: who.voice } : {}) });
  }
  function move(i: number, by: -1 | 1) {
    setScenes((all) => {
      const next = [...all];
      [next[i], next[i + by]] = [next[i + by], next[i]];
      return next;
    });
  }
  function drop(id: string) {
    const t = takes[id];
    if (t) {
      URL.revokeObjectURL(t.url);
      urls.current.delete(t.url);
      setTakes((all) => Object.fromEntries(Object.entries(all).filter(([k]) => k !== id)));
    }
    setScenes((all) => (all.length > 1 ? all.filter((s) => s.id !== id) : [newScene()]));
  }
  async function link(s: Scene, who: Speaker) {
    setError(null);
    try {
      const r = await api.change({ op: 'voice', character: who.id, voice: s.voice });
      if ('error' in r) return setError({ scene: s.id, text: r.error });
      setCharacters(r.characters);
      setScenes((all) => all.map((x) => (x.character === who.id ? { ...x, voice: s.voice } : x)));
      setNotice(`${who.name} now speaks with this voice in every scene.`);
    } catch {
      setError({ scene: s.id, text: 'Couldn’t reach your cast. Try again.' });
    }
  }
  function bringIn() {
    const got = scenesFromStory(read(story), speakers);
    const kept = scenes.filter((s) => s.text.trim());
    // Pressing it twice doesn't double the script.
    const extra = got.filter((g) => !kept.some((k) => k.text === g.text && k.character === g.character));
    const room = extra.slice(0, MAX_SCENES - kept.length);
    if (!room.length) return setNotice(extra.length ? `A script can have ${MAX_SCENES} scenes.` : 'Your anime lines are already here.');
    if (room.reduce((n, s) => n + s.text.length, 0) + total > MAX_SCRIPT) return setNotice('There isn’t room for those lines. Shorten your script first.');
    setScenes([...kept, ...room]);
    setNotice(`${room.length} line${room.length > 1 ? 's' : ''} added${room.length < extra.length ? `. The rest don’t fit; a script can have ${MAX_SCENES} scenes` : ''}.`);
  }

  async function fetchPart(s: Scene, text: string, mode: 'preview' | 'full', signal: AbortSignal) {
    for (let tries = 0; ; tries++) {
      const res = await fetch('/api/voice-studio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ voice: s.voice, text, speed: s.speed, mode, direction: cleanDirection(s.direction) }),
        signal: AbortSignal.any([signal, AbortSignal.timeout(195_000)]),
      });
      if (res.status === 429 && tries < 6) {
        setBusy({ scene: s.id, note: 'Taking a short break, then carrying on…' });
        await new Promise<void>((r) => {
          const timer = setTimeout(r, 12_000);
          signal.addEventListener('abort', () => (clearTimeout(timer), r()), { once: true });
        });
        if (signal.aborted) throw new Stopped();
        continue;
      }
      if (!res.ok || !res.headers.get('content-type')?.startsWith('audio/')) {
        const problem = await res.json().catch(() => null);
        throw new Error(problem?.error || 'Voice service is unavailable. Try again.');
      }
      const bytes = await res.arrayBuffer();
      if (!bytes.byteLength) throw new Error('No audio came back. Try again.');
      return bytes;
    }
  }
  function keep(s: Scene, bytes: ArrayBuffer, preview: boolean, type = 'audio/mpeg') {
    if (run.current?.signal.aborted) throw new Stopped();
    const url = URL.createObjectURL(new Blob([bytes], { type }));
    urls.current.add(url);
    setTakes((all) => {
      const old = all[s.id];
      if (old) setTimeout(() => (URL.revokeObjectURL(old.url), urls.current.delete(old.url)));
      return { ...all, [s.id]: { key: sceneKey(s), preview, bytes, url } };
    });
  }
  /** Makes the given scenes in order. Whatever finishes is kept, even if a later one fails. */
  async function make(list: Scene[], mode: 'preview' | 'full') {
    if (run.current) return;
    const lost = list.find(gone);
    if (lost) return setError({ scene: lost.id, text: 'That voice was deleted. Choose another.' });
    const short = list.find((s) => s.text.trim().length < 3);
    if (short) return setError({ scene: short.id, text: 'Write a little more in this scene first.' });
    const control = new AbortController();
    run.current = control;
    setError(null);
    setNotice('');
    let at = list[0];
    try {
      for (const s of list) {
        at = s;
        if (mode === 'preview') {
          setBusy({ scene: s.id, note: 'Reading the first line…' });
          keep(s, await fetchPart(s, splitScript(s.text)[0], 'preview', control.signal), true);
          continue;
        }
        const cut = splitScript(s.text);
        const got: ArrayBuffer[] = [];
        for (const [i, text] of cut.entries()) {
          const key = sceneKey(s) + i;
          setBusy({ scene: s.id, note: cut.length > 1 ? `Reading part ${i + 1} of ${cut.length}…` : 'Reading this scene…' });
          const bytes = parts.current.get(key) ?? (await fetchPart(s, text, 'full', control.signal));
          parts.current.set(key, bytes);
          got.push(bytes);
        }
        const whole = got.length === 1 ? got[0] : await joinMp3(got)?.arrayBuffer();
        // A forgotten part is made again; one that can't be joined must never be reused.
        cut.forEach((_, i) => parts.current.delete(sceneKey(s) + i));
        if (!whole) throw new Error('The parts of this scene didn’t match, so they couldn’t be joined. Try again.');
        keep(s, whole, false);
      }
    } catch (e) {
      if (!control.signal.aborted && !(e instanceof Stopped))
        setError({
          scene: at.id,
          text:
            e instanceof DOMException || e instanceof TypeError
              ? 'Could not reach the voice service. Finished scenes are safe; try again.'
              : (e as Error).message,
        });
    } finally {
      run.current = null;
      if (!control.signal.aborted) setBusy(null);
    }
  }
  function stop() {
    run.current?.abort();
    setBusy(null);
  }
  function saveAll() {
    const all = joinMp3(written.map((s) => fresh(s)!.bytes), GAP_SECONDS);
    if (!all)
      return setError({ scene: null, text: 'These scenes came from different voice services, so they can’t be one file. Download them one by one, or make them again.' });
    const url = URL.createObjectURL(all);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'visiowave-scenes.mp3';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }

  return (
    <div className="max-w-3xl">
      <p className="text-sm text-white/65 sm:text-base">
        Give each scene its own voice and tell it how to speak. Your script stays in this browser; download audio before leaving.
      </p>
      {unsaved && (
        <p role="alert" className="mt-2 text-sm text-rose-200">
          This browser couldn’t save your script. Keep this tab open.
        </p>
      )}
      {lines > 0 && (
        <button type="button" className={quiet + ' mt-4'} disabled={Boolean(busy)} onClick={bringIn}>
          <Plus size={16} aria-hidden />
          Bring in my {lines} anime line{lines > 1 ? 's' : ''}
        </button>
      )}
      <p role="status" className="mt-3 text-sm text-amber-200 empty:hidden">
        {notice}
      </p>
      <ol className="mt-2 divide-y divide-white/10">
        {scenes.map((s, i) => {
          const who = speakers.find((c) => c.id === s.character);
          const take = takes[s.id];
          const current = take && take.key === sceneKey(s);
          const working = busy?.scene === s.id;
          return (
            <li key={s.id} data-testid="scene" className="py-6">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-medium">
                  Scene {i + 1}
                  {(who || s.speaker) && <span className="text-white/60"> · {who ? (tagOf(who.name) ?? who.name) : s.speaker}</span>}
                </h2>
                <span className="flex">
                  <button type="button" className={icon} aria-label={`Move scene ${i + 1} up`} disabled={!i || Boolean(busy)} onClick={() => move(i, -1)}>
                    <ArrowUp size={16} aria-hidden />
                  </button>
                  <button type="button" className={icon} aria-label={`Move scene ${i + 1} down`} disabled={i === scenes.length - 1 || Boolean(busy)} onClick={() => move(i, 1)}>
                    <ArrowDown size={16} aria-hidden />
                  </button>
                  <button type="button" className={icon} aria-label={`Remove scene ${i + 1}`} disabled={Boolean(busy)} onClick={() => drop(s.id)}>
                    <Trash size={16} aria-hidden />
                  </button>
                </span>
              </div>
              <fieldset disabled={Boolean(busy)} className="mt-1 min-w-0">
                <textarea
                  aria-label={`Words in scene ${i + 1}`}
                  className={field + ' min-h-24 leading-relaxed'}
                  placeholder="What is said in this scene…"
                  maxLength={Math.max(s.text.length, MAX_SCRIPT - total + s.text.length)}
                  value={s.text}
                  onChange={(e) => patch(s.id, { text: e.target.value })}
                />
                <div className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
                  {speakers.length > 0 && (
                    <label className="min-w-0">
                      Who speaks
                      <select className={field} value={who?.id ?? ''} onChange={(e) => speaker(s, e.target.value)}>
                        <option value="">Narrator</option>
                        {speakers.map((c) => (
                          <option key={c.id} value={c.id}>
                            {tagOf(c.name) ?? c.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <label className="min-w-0">
                    Voice
                    <VoicePicker className={field} value={s.voice} mine={mine} onChange={(voice) => patch(s.id, { voice })} />
                  </label>
                  <label className="min-w-0">
                    How to say it <span className="text-white/50">(optional)</span>
                    <input
                      className={field}
                      list="voice-directions"
                      maxLength={MAX_DIRECTION}
                      placeholder="Whispering, a little sad"
                      value={s.direction}
                      onChange={(e) => patch(s.id, { direction: e.target.value })}
                    />
                  </label>
                  <label className="min-w-0">
                    Pace · {s.speed < 0.97 ? 'slower' : s.speed > 1.03 ? 'faster' : 'normal'}
                    <input
                      type="range"
                      className="mt-3 h-8 w-full accent-amber-200"
                      min=".7"
                      max="1.2"
                      step=".05"
                      value={s.speed}
                      onChange={(e) => patch(s.id, { speed: Number(e.target.value) })}
                    />
                  </label>
                </div>
                {gone(s) && <p className="mt-2 text-sm text-amber-100">That voice was deleted. Choose another.</p>}
                {who && who.voice !== s.voice && !gone(s) && (
                  <button type="button" className="mt-1 min-h-11 text-sm text-amber-200 underline" onClick={() => void link(s, who)}>
                    Always use this voice for {tagOf(who.name) ?? who.name}
                  </button>
                )}
              </fieldset>
              {error?.scene === s.id && (
                <p role="alert" className="mt-2 text-sm text-rose-200">
                  {error.text}
                </p>
              )}
              <div className="mt-3 flex flex-wrap items-center gap-3">
                {working ? (
                  <>
                    <p role="status" className="text-sm">
                      {busy.note}
                    </p>
                    <button type="button" className={quiet} onClick={stop}>
                      Stop
                    </button>
                  </>
                ) : (
                  <>
                    <button type="button" className={quiet} disabled={Boolean(busy) || !s.text.trim()} onClick={() => void make([s], 'preview')}>
                      Try first line
                    </button>
                    <button type="button" className={quiet} disabled={Boolean(busy) || !s.text.trim()} onClick={() => void make([s], 'full')}>
                      {fresh(s) ? 'Make it again' : 'Make this scene'}
                    </button>
                  </>
                )}
              </div>
              {take && (
                <div className="mt-3 space-y-1">
                  <audio controls className="w-full" aria-label={`Scene ${i + 1} audio`} src={take.url} />
                  <p className="text-xs text-white/60">
                    {take.preview ? 'First line only. ' : ''}
                    {!current ? 'You changed this scene since. Make it again to hear the change. ' : ''}
                    {!take.preview && (
                      <a className="text-amber-200 underline" download={`visiowave-scene-${i + 1}.mp3`} href={take.url}>
                        Download scene {i + 1}
                      </a>
                    )}
                  </p>
                </div>
              )}
            </li>
          );
        })}
      </ol>
      <datalist id="voice-directions">
        {DIRECTIONS.map((d) => (
          <option key={d} value={d} />
        ))}
      </datalist>
      <button
        type="button"
        className={quiet}
        disabled={Boolean(busy) || scenes.length >= MAX_SCENES || total >= MAX_SCRIPT}
        onClick={() => {
          const last = scenes.at(-1)!;
          setScenes([...scenes, newScene({ voice: last.voice })]);
        }}
      >
        <Plus size={16} aria-hidden />
        Add a scene
      </button>
      <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-white/10 pt-5">
        <button type="button" className={primary} disabled={Boolean(busy) || !left.length} onClick={() => void make(left, 'full')}>
          {left.length === written.length ? 'Make every scene' : left.length ? `Make the other ${left.length}` : 'Every scene is ready'}
        </button>
        {done && written.length > 1 && (
          <button type="button" className={quiet} onClick={saveAll}>
            Download as one MP3
          </button>
        )}
        <span className="text-xs text-white/60 tabular-nums">
          {total.toLocaleString('en')} / {MAX_SCRIPT.toLocaleString('en')} characters · {scenes.length} / {MAX_SCENES} scenes
        </span>
        {error && error.scene === null && (
          <p role="alert" className="w-full text-sm text-rose-200">
            {error.text}
          </p>
        )}
        <p className="w-full text-xs text-white/60">These are AI voices. Say so when you publish.</p>
      </div>
    </div>
  );
}
