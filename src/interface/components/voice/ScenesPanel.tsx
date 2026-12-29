'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash } from '@phosphor-icons/react';
import { changeCharacter, listCharacters } from '@/core/actions/anime-characters';
import { STUDIO_VOICES } from '@/core/config/voices';
import { savedCharacters, type Character } from '@/core/services/anime/characters';
import { STORY_STORE } from '@/core/services/anime/story';
import { tagOf } from '@/core/services/anime/tags';
import {
  DIRECTIONS,
  dropLine,
  joinMp3,
  joinTurns,
  linesOf,
  MAX_DIRECTION,
  MAX_LINES,
  MAX_SCENES,
  MAX_SCRIPT,
  newLine,
  newScene,
  restoreScenes,
  sceneKey,
  sceneLength,
  scenesFromStory,
  sceneText,
  sceneTurns,
  startTalk,
  tooShort,
  type Line,
  type Part,
  type Scene,
  type Speaker,
} from '@/core/services/speech/scenes';
import { takeRecipe } from '@/core/services/speech/takes';
import type { MyVoice } from '@/core/services/speech/voice-design';
import type { TakeStore } from './take-store';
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

/** `saved` is "saving", "yes", or why it couldn't be kept on the account. */
type Take = { key: string; preview: boolean; bytes: ArrayBuffer; url: string; saved?: string; /** Opened from the account, so its lines aren't at hand one by one. */ restored?: true };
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
  store: account,
}: {
  mine: MyVoice[];
  /** Whether the creator's own voices have arrived, so a missing one is really missing. */
  loaded: boolean;
  owner?: string;
  cast?: CastApi;
  store: TakeStore;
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

  const { takes: kept, open: openKept } = account;
  const now = useRef({ scenes, takes });
  useEffect(() => {
    now.current = { scenes, takes };
  });
  // Scenes made before, here or on another device, get their sound back.
  useEffect(() => {
    if (!kept.length) return;
    let on = true;
    void (async () => {
      for (const s of now.current.scenes) {
        if (!sceneText(s) || now.current.takes[s.id]) continue;
        const key = sceneKey(s);
        const recipe = await takeRecipe(key);
        const found = kept.find((t) => t.recipe === recipe);
        const bytes = found && (await openKept(found.path).catch(() => null));
        if (!on) return;
        if (!bytes || now.current.takes[s.id]) continue;
        const url = URL.createObjectURL(new Blob([bytes], { type: 'audio/mpeg' }));
        urls.current.add(url);
        setTakes((all) => (all[s.id] ? all : { ...all, [s.id]: { key, preview: false, bytes, url, saved: 'yes', restored: true } }));
      }
    })();
    return () => {
      on = false;
    };
  }, [kept, openKept]);

  const total = scenes.reduce((n, s) => n + sceneLength(s), 0);
  const gone = (l: Line) => loaded && !STUDIO_VOICES.some((v) => v.id === l.voice) && !mine.some((v) => v.id === l.voice);
  const written = scenes.filter(sceneText);
  const fresh = (s: Scene) => {
    const t = takes[s.id];
    return t && !t.preview && t.key === sceneKey(s) ? t : null;
  };
  const left = written.filter((s) => !fresh(s));
  const done = written.length > 0 && !left.length;

  const swap = (id: string, change: (s: Scene) => Scene) => {
    setError(null);
    setNotice('');
    setScenes((all) => all.map((s) => (s.id === id ? change(s) : s)));
  };
  const patch = (id: string, change: Partial<Scene>) => swap(id, (s) => ({ ...s, ...change }));
  /** Changes the scene itself, or one turn of its conversation. */
  const patchLine = (s: Scene, line: Line, change: Partial<Line>) =>
    swap(s.id, (now) => (now.talk.length ? { ...now, talk: now.talk.map((l) => (l.id === line.id ? { ...l, ...change } : l)) } : { ...now, ...change }));
  function speaker(s: Scene, line: Line, id: string) {
    const who = speakers.find((c) => c.id === id);
    patchLine(s, line, { character: who?.id ?? null, speaker: '', ...(who?.voice ? { voice: who.voice } : {}) });
  }
  /** Somebody who isn't already talking: another character with a voice, or another ready voice. */
  function answers(s: Scene): Partial<Line> {
    const heard = linesOf(s);
    const who = speakers.find((c) => c.voice && !heard.some((l) => l.character === c.id || l.voice === c.voice));
    if (who) return { character: who.id, voice: who.voice! };
    return { voice: STUDIO_VOICES.find((v) => !heard.some((l) => l.voice === v.id))?.id ?? STUDIO_VOICES[0].id };
  }
  /** The next turn goes back to whoever spoke before the last one. */
  function addTurn(s: Scene) {
    const { voice, character, speaker } = s.talk.at(-2)!;
    patch(s.id, { talk: [...s.talk, newLine({ voice, character, speaker })] });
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
  async function link(s: Scene, line: Line, who: Speaker) {
    setError(null);
    try {
      const r = await api.change({ op: 'voice', character: who.id, voice: line.voice });
      if ('error' in r) return setError({ scene: s.id, text: r.error });
      setCharacters(r.characters);
      const same = <T extends Line>(l: T): T => (l.character === who.id ? { ...l, voice: line.voice } : l);
      setScenes((all) => all.map((x) => ({ ...same(x), talk: x.talk.map(same) })));
      setNotice(`${who.name} now speaks with this voice in every scene.`);
    } catch {
      setError({ scene: s.id, text: 'Couldn’t reach your cast. Try again.' });
    }
  }
  function bringIn() {
    const got = scenesFromStory(read(story), speakers);
    const kept = scenes.filter(sceneText);
    // Pressing it twice doesn't double the script.
    const extra = got.filter((g) => !kept.some((k) => linesOf(k).some((l) => l.text === g.text && l.character === g.character)));
    const room = extra.slice(0, MAX_SCENES - kept.length);
    if (!room.length) return setNotice(extra.length ? `A script can have ${MAX_SCENES} scenes.` : 'Your anime lines are already here.');
    if (room.reduce((n, s) => n + s.text.length, 0) + total > MAX_SCRIPT) return setNotice('There isn’t room for those lines. Shorten your script first.');
    setScenes([...kept, ...room]);
    setNotice(`${room.length} line${room.length > 1 ? 's' : ''} added${room.length < extra.length ? `. The rest don’t fit; a script can have ${MAX_SCENES} scenes` : ''}.`);
  }

  async function fetchPart(s: Scene, part: Part, mode: 'preview' | 'full', signal: AbortSignal) {
    for (let tries = 0; ; tries++) {
      const res = await fetch('/api/voice-studio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ voice: part.voice, text: part.text, speed: s.speed, mode, direction: part.direction }),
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
    const key = sceneKey(s);
    const saving = !preview && account.on;
    setTakes((all) => {
      const old = all[s.id];
      if (old) setTimeout(() => (URL.revokeObjectURL(old.url), urls.current.delete(old.url)));
      return { ...all, [s.id]: { key, preview, bytes, url, ...(saving ? { saved: 'saving' } : {}) } };
    });
    if (!saving) return;
    void account.keep(key, takeName(s), sceneText(s), bytes).then((problem) =>
      setTakes((all) => (all[s.id]?.url === url ? { ...all, [s.id]: { ...all[s.id], saved: problem ?? 'yes' } } : all))
    );
  }
  const nameOf = (l: Line) => {
    const who = speakers.find((c) => c.id === l.character);
    return who ? (tagOf(who.name) ?? who.name) : l.speaker;
  };
  const castOf = (s: Scene) => [...new Set(linesOf(s).map(nameOf).filter(Boolean))].join(' & ');
  const takeName = (s: Scene) => [`Scene ${scenes.findIndex((x) => x.id === s.id) + 1}`, castOf(s)].filter(Boolean).join(' · ');
  /** Makes the given scenes in order. Whatever finishes is kept, even if a later one fails. */
  async function make(list: Scene[], mode: 'preview' | 'full', only?: string) {
    if (run.current) return;
    const lost = list.find((s) => linesOf(s).some((l) => l.text.trim() && gone(l)));
    if (lost) return setError({ scene: lost.id, text: 'That voice was deleted. Choose another.' });
    const short = list.find(tooShort);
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
          keep(s, await fetchPart(s, sceneTurns(s)[0][0], 'preview', control.signal), true);
          continue;
        }
        const turns = sceneTurns(s);
        const all = turns.flat();
        // Asked again with nothing changed, or for one line: read that anew.
        if (fresh(s)) all.forEach((p) => (!only || p.line === only) && parts.current.delete(p.key));
        const got: ArrayBuffer[][] = [];
        let n = 0;
        for (const turn of turns) {
          const said: ArrayBuffer[] = [];
          for (const part of turn) {
            n++;
            setBusy({ scene: s.id, note: all.length > 1 ? `Reading ${s.talk.length ? 'line' : 'part'} ${n} of ${all.length}…` : 'Reading this scene…' });
            const bytes = parts.current.get(part.key) ?? (await fetchPart(s, part, 'full', control.signal));
            parts.current.set(part.key, bytes);
            said.push(bytes);
          }
          got.push(said);
        }
        const whole = await joinTurns(got);
        // A conversation keeps its lines, so changing one doesn't read the rest again. Parts that can't be joined are never reused.
        if (!s.talk.length || !whole) all.forEach((p) => parts.current.delete(p.key));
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

  const pace = (s: Scene) => (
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
  );

  return (
    <div className="max-w-3xl">
      <p className="text-sm text-white/65 sm:text-base">
        Give each scene its own voice and tell it how to speak. {account.on ? 'Finished audio is saved to your account; your script stays in this browser.' : 'Your script stays in this browser; download audio before leaving.'}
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
          const talking = s.talk.length > 0;
          const names = castOf(s);
          const take = takes[s.id];
          const current = take && take.key === sceneKey(s);
          const working = busy?.scene === s.id;
          return (
            <li key={s.id} data-testid="scene" className="py-6">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-medium">
                  Scene {i + 1}
                  {names && <span className="text-white/60"> · {names}</span>}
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
                {linesOf(s).map((line, n) => {
                  const who = speakers.find((c) => c.id === line.character);
                  const where = talking ? `line ${n + 1} of scene ${i + 1}` : `scene ${i + 1}`;
                  return (
                    <div key={line.id} data-testid={talking ? 'line' : undefined} className={talking ? 'mt-4 border-l border-white/20 pl-3 sm:pl-4' : ''}>
                      {talking && (
                        <div className="flex min-h-11 items-center justify-between gap-2 text-sm">
                          <h3>
                            Line {n + 1}
                            {nameOf(line) && <span className="text-white/60"> · {nameOf(line)}</span>}
                          </h3>
                          <span className="flex items-center gap-2">
                            {current && !take.preview && !take.restored && line.text.trim() && (
                              <button type="button" className="min-h-11 text-amber-200 underline" aria-label={`Say ${where} again`} onClick={() => void make([s], 'full', line.id)}>
                                Say it again
                              </button>
                            )}
                            <button type="button" className={icon} aria-label={`Remove ${where}`} onClick={() => swap(s.id, (x) => dropLine(x, line.id))}>
                              <Trash size={16} aria-hidden />
                            </button>
                          </span>
                        </div>
                      )}
                      <textarea
                        aria-label={`Words in ${where}`}
                        className={field + (talking ? ' min-h-16' : ' min-h-24') + ' leading-relaxed'}
                        placeholder={talking ? 'What they say…' : 'What is said in this scene…'}
                        maxLength={Math.max(line.text.length, MAX_SCRIPT - total + line.text.length)}
                        value={line.text}
                        onChange={(e) => patchLine(s, line, { text: e.target.value })}
                      />
                      <div className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
                        {speakers.length > 0 && (
                          <label className="min-w-0">
                            Who speaks
                            <select className={field} value={who?.id ?? ''} onChange={(e) => speaker(s, line, e.target.value)}>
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
                          <VoicePicker className={field} value={line.voice} mine={mine} onChange={(voice) => patchLine(s, line, { voice })} />
                        </label>
                        <label className="min-w-0">
                          How to say it <span className="text-white/50">(optional)</span>
                          <input
                            className={field}
                            list="voice-directions"
                            maxLength={MAX_DIRECTION}
                            placeholder="Whispering, a little sad"
                            value={line.direction}
                            onChange={(e) => patchLine(s, line, { direction: e.target.value })}
                          />
                        </label>
                        {!talking && pace(s)}
                      </div>
                      {gone(line) && <p className="mt-2 text-sm text-amber-100">That voice was deleted. Choose another.</p>}
                      {who && who.voice !== line.voice && !gone(line) && (
                        <button type="button" className="mt-1 min-h-11 text-sm text-amber-200 underline" onClick={() => void link(s, line, who)}>
                          Always use this voice for {tagOf(who.name) ?? who.name}
                        </button>
                      )}
                    </div>
                  );
                })}
                {talking ? (
                  <div className="mt-4 grid items-end gap-3 text-sm sm:grid-cols-2">
                    <button type="button" className={quiet + ' justify-self-start'} disabled={s.talk.length >= MAX_LINES || total >= MAX_SCRIPT} onClick={() => addTurn(s)}>
                      <Plus size={16} aria-hidden />
                      {s.talk.length >= MAX_LINES ? `${MAX_LINES} lines is the most` : 'Add a line'}
                    </button>
                    {pace(s)}
                  </div>
                ) : (
                  <button type="button" className="mt-1 min-h-11 text-sm text-amber-200 underline" onClick={() => swap(s.id, (x) => startTalk(x, answers(x)))}>
                    Add someone who answers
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
                    <button type="button" className={quiet} disabled={Boolean(busy) || !sceneText(s)} onClick={() => void make([s], 'preview')}>
                      Try first line
                    </button>
                    <button type="button" className={quiet} disabled={Boolean(busy) || !sceneText(s)} onClick={() => void make([s], 'full')}>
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
                    {current && take.saved === 'saving' && 'Saving to your account… '}
                    {current && take.saved === 'yes' && 'Saved to your account. '}
                    {!take.preview && (
                      <a className="text-amber-200 underline" download={`visiowave-scene-${i + 1}.mp3`} href={take.url}>
                        Download scene {i + 1}
                      </a>
                    )}
                  </p>
                  {take.saved && !['saving', 'yes'].includes(take.saved) && (
                    <p role="alert" className="text-sm text-rose-200">
                      {take.saved}
                    </p>
                  )}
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
          setScenes([...scenes, newScene({ voice: linesOf(last)[0].voice })]);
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
