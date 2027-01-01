'use client';
import { SIMPLE_STUDIO } from "@/core/config/studio-navigation"
import { StudioOptions } from "@/interface/components/layout/StudioOptions"
import { useVisioDraft } from '@/interface/components/visio/handoff';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useStepBack } from '@/interface/components/layout/step-back';
import ReferenceStudy from './ReferenceStudy';
import DirectionControls from './DirectionControls';
import { markersForShot, rhythmSchema, type Rhythm } from '@/core/services/anime/direction';
import Link from 'next/link';
import { WorkspaceHeading } from '@/interface/components/layout/WorkspaceHeading';
import { UsersThree, ArrowRight, Check, PlayCircle } from '@phosphor-icons/react';
import { planAnimeStory } from '@/core/actions/anime-story';
import { FPS, reviewAnime, STORY_LENGTHS } from '@/core/services/anime/preflight';
import { checkpoint, readVersions } from '@/core/services/anime/reliability';
import { compileStory, storyKey } from '@/core/services/anime/compile';
import { sampleStory } from '@/core/services/anime/sample-story';
import {
  checkStory,
  cutRange,
  factValues,
  moveShot,
  removeShot,
  setLength,
  storySchema,
  MAX_IDEA_CHARS,
  shotLimits,
  storyFormatSchema,
  STEADY_CAST,
  STORY_ASPECT,
  STORY_STORE,
  type StoryFormat,
  STORY_SECONDS,
  type Story,
  type StoryShot,
} from '@/core/services/anime/story';
import {
  approvedOf,
  castSaved,
  savedCharacters,
  shotsWith,
  unpin,
  type Character,
} from '@/core/services/anime/characters';
import { castApi } from '../cast/api';
import { readTags, retag, tagOf, unnamed } from '@/core/services/anime/tags';
import {
  MentionTextarea,
  type MentionReference,
} from '@/interface/components/fast-video/MentionTextarea';
import FilmCast, { MAX_FILM_CAST } from './FilmCast';
import { lookName, sameLook } from '@/core/services/anime/looks';
import LookPicker from '../LookPicker';
import { tagColour } from '../cast/CharacterDetails';
import SavedPilot from '../SavedPilot';
import AnimeProduction from './AnimeProduction';
import { StoryboardReview, ShotFrame } from './StoryPreview';

const steps = ['Story', 'Cast & world', 'Shots', 'Watch'];
/** The same steps, as the Back button says them. */
const STEP_NAMES = ['the story', 'the cast', 'the shots'];
const field =
  'mt-2 w-full rounded-xl border border-white/15 bg-black/30 px-4 py-3 text-base text-white placeholder:text-white/40 focus:border-gold-200 focus:outline-none focus:ring-2 focus:ring-gold-200/15';
const button =
  'min-h-11 rounded-xl border border-white/20 px-4 py-2 text-sm hover:border-gold-100 disabled:opacity-40 disabled:hover:border-white/20';
const primary =
  'min-h-11 rounded-xl bg-gold-400 px-5 py-3 font-semibold text-on-gold enabled:hover:bg-gold-300 disabled:opacity-50';
const small = 'text-[15px] font-medium text-ink-1';

type Saved = StoryFormat & {
  rhythm?: Rhythm;
  idea: string;
  cast: string;
  /** Saved characters chosen for this film, in order. */
  chosen: string[];
  look: string;
  story: Story | null;
  approved: string | null;
};
const blank: Saved = { idea: '', cast: '', chosen: [], look: '', story: null, approved: null };
function restore(store: string): Saved {
  try {
    const raw = JSON.parse(localStorage.getItem(store) ?? 'null');
    if (!raw || typeof raw !== 'object') return blank;
    const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
    const story = storySchema.safeParse(raw.story);
    const format = storyFormatSchema.safeParse(raw);
    return {
      ...(format.success ? format.data : {}),
      rhythm: rhythmSchema.safeParse(raw.rhythm).data,
      idea: text(raw.idea, MAX_IDEA_CHARS),
      cast: text(raw.cast, 600),
      chosen: Array.isArray(raw.chosen)
        ? raw.chosen.filter((x: unknown) => typeof x === 'string').slice(0, MAX_FILM_CAST)
        : [],
      look: text(raw.look, 150),
      story: story.success ? story.data : null,
      approved: text(raw.approved, 40) || null,
    };
  } catch {
    return blank;
  }
}
const seconds = (frames: number) => (frames / FPS).toFixed(1).replace('.0', '') + ' s';

export type StoryApi = {
  plan: typeof planAnimeStory;
  cast: typeof castApi.list;
  change: typeof castApi.change;
  upload: typeof castApi.upload;
};
const live: StoryApi = {
  plan: planAnimeStory,
  cast: castApi.list,
  change: castApi.change,
  upload: castApi.upload,
};

export default function StoryStudio({
  savedJobs,
  api = live,
  owner,
}: {
  savedJobs: boolean;
  api?: StoryApi;
  owner?: string;
}) {
  const store = owner ? STORY_STORE + '.' + owner : STORY_STORE;
  const [saved, setSaved] = useState(() => restore(store));
  const { seconds: length = STORY_SECONDS, aspectRatio = STORY_ASPECT } = saved;
  const limits = shotLimits(saved);
  const [step, setStep] = useState(0);
  useStepBack(step > 0 ? { to: STEP_NAMES[step - 1], go: () => setStep(step - 1) } : null);
  const studio = useRef<HTMLElement>(null);
  const previousStep = useRef(step);
  useEffect(() => {
    if (previousStep.current !== step) studio.current?.scrollIntoView({ block: 'start' });
    previousStep.current = step;
  }, [step]);
  const [index, setIndex] = useState(0);
  const historyKey = store + '.versions.v1';
  const [versions, setVersions] = useState(() => {
    try {
      return readVersions(localStorage.getItem(historyKey));
    } catch {
      return [];
    }
  });
  const [versionNote, setVersionNote] = useState('');
  function remember(current: Story) {
    const list = checkpoint(versions, current, Date.now());
    setVersions(list);
    try {
      localStorage.setItem(historyKey, JSON.stringify(list));
      setVersionNote('Version saved on this browser.');
    } catch {
      setVersionNote('Version kept in this tab only. Browser storage is full or unavailable.');
    }
  }
  const [past, setPast] = useState<Story[]>([]);
  const [reading, setReading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [unsaved, setUnsaved] = useState(false);
  const planning = useRef(0);
  const [mine, setMine] = useState<Character[]>([]);
  useVisioDraft('anime', (idea) => {
    if (busy || reading || saved.story || saved.idea.trim() || idea.length > MAX_IDEA_CHARS)
      return false;
    setStep(0);
    setSaved((s) => ({ ...s, idea }));
    return true;
  });
  const [castNote, setCastNote] = useState('');
  const usable = savedCharacters(mine);
  const picked = saved.chosen.flatMap((id) => usable.find((c) => c.character === id) ?? []);
  /** The same colour as on their card; anyone else takes the colours after those. */
  const colourOf = (c: Story['cast'][number], n: number) => {
    const at = c.pin ? saved.chosen.indexOf(c.pin.character) : -1;
    return at >= 0 ? at : saved.chosen.length + n;
  };
  const missing = unnamed(saved.idea, picked, usable);
  const addTag = (tag: string) =>
    setSaved((s) => ({
      ...s,
      idea: `${s.idea.trimEnd()}${s.idea.trim() ? ' ' : ''}${tag} `.slice(0, MAX_IDEA_CHARS),
    }));
  useEffect(() => {
    let on = true;
    // Signed out or not set up yet: the story still works without saved characters.
    void api
      .cast()
      .then((r) => on && 'characters' in r && setMine(r.characters))
      .catch(() => {});
    return () => {
      on = false;
    };
  }, [api]);
  const mentions = useMemo<MentionReference[]>(() => {
    const cast = savedCharacters(mine);
    const first = saved.chosen.flatMap((id) => cast.find((c) => c.character === id) ?? []);
    return [...first, ...cast.filter((c) => !first.includes(c))].flatMap((c) => {
      const label = tagOf(c.name);
      return label
        ? [
            {
              id: c.character,
              name: c.name,
              mediaType: 'image' as const,
              role: '',
              label,
              title: c.name,
              detail: c.role || c.look,
              previewUrl:
                mine.find((m) => m.id === c.character)?.versions.find((v) => v.id === c.version)
                  ?.face ?? undefined,
            },
          ]
        : [];
    });
  }, [mine, saved.chosen]);
  const { story } = saved;

  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        localStorage.setItem(store, JSON.stringify(saved));
        setUnsaved(false);
      } catch {
        setUnsaved(true);
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [saved, store]);
  useEffect(() => {
    // The last quarter second of typing is kept when the page closes.
    const flush = () => {
      try {
        localStorage.setItem(store, JSON.stringify(saved));
      } catch {}
    };
    window.addEventListener('pagehide', flush);
    return () => window.removeEventListener('pagehide', flush);
  }, [saved, store]);

  const issues = useMemo(() => (story ? checkStory(story) : []), [story]);
  const compiled = useMemo(
    () => (story && !issues.length ? compileStory(story) : null),
    [story, issues]
  );
  const review = useMemo(() => compiled && reviewAnime(compiled.plan, compiled.policy), [compiled]);
  const ready = Boolean(review?.ready);
  const approved = Boolean(story && ready && saved.approved === storyKey(story));
  const at = story ? Math.min(index, story.shots.length - 1) : 0;
  const shot = story?.shots[at];
  const pinned = (id: string) => Boolean(story?.cast.find((c) => c.id === id)?.pin);

  /** Typing changes the story in place; structural changes can also be undone. */
  function edit(next: Story, undoable = false) {
    if (undoable && story) setPast([...past.slice(-19), story]);
    setSaved((s) => ({ ...s, story: next }));
  }
  function open(next: Story) {
    if (story) remember(story);
    if (story) setPast([...past.slice(-19), story]);
    setSaved((s) => ({ ...s, story: next, approved: null }));
    setIndex(0);
    setStep(1);
    setError('');
  }
  function undo() {
    const last = past.at(-1);
    if (!last) return;
    setPast(past.slice(0, -1));
    setSaved((s) => ({ ...s, story: last }));
  }
  async function plan() {
    const { text: idea, used, problem } = readTags(saved.idea, picked, usable);
    const film = [...picked, ...used.filter((c) => !picked.includes(c))];
    if (problem) return setError(problem);
    if (film.length > MAX_FILM_CAST)
      return setError(`A film can have ${MAX_FILM_CAST} characters. Take one out of your idea.`);
    if (film.length > picked.length)
      setSaved((s) => ({ ...s, chosen: film.map((c) => c.character) }));
    const run = ++planning.current;
    setBusy(true);
    setError('');
    try {
      const result = await api.plan({
        seconds: length,
        aspectRatio,
        idea: idea.slice(0, MAX_IDEA_CHARS),
        rhythm: saved.rhythm,
        cast: saved.cast,
        look: saved.look,
        saved: film.map((c) => c.version),
      });
      if (run !== planning.current) return;
      if ('error' in result) setError(result.error);
      else open(result.story);
    } catch {
      if (run === planning.current)
        setError('Couldn’t reach the Director. Your idea is still here; try again.');
    } finally {
      if (run === planning.current) setBusy(false);
    }
  }
  function stopPlanning() {
    planning.current++;
    setBusy(false);
  }
  // Returning to a saved plan never calls the Director. Ignore any late replacement.
  function resumePlan(target: number) {
    if (busy) stopPlanning();
    setError('');
    setStep(target);
  }
  function patchShot(patch: Partial<StoryShot>, undoable = false) {
    if (!story) return;
    edit(
      { ...story, shots: story.shots.map((s, i) => (i === at ? { ...s, ...patch } : s)) },
      undoable
    );
  }
  function patchDesign(
    kind: 'cast' | 'places' | 'props',
    id: string,
    patch: { name?: string; look?: string }
  ) {
    if (!story) return;
    edit({ ...story, [kind]: story[kind].map((d) => (d.id === id ? { ...d, ...patch } : d)) });
  }

  function castAs(id: string, character: string) {
    const who = usable.find((c) => c.character === character);
    if (!story || !who) return;
    const next = castSaved(story, id, who);
    setCastNote(typeof next === 'string' ? next : '');
    if (typeof next !== 'string') edit(next, true);
  }
  /** Opens a draft of a saved character in this film's look. Drawing it is a separate, priced step. */
  async function restyle(id: string) {
    const pin = story?.cast.find((c) => c.id === id)?.pin;
    if (!story || !pin) return;
    setCastNote('');
    try {
      const opened = await api.change({ op: 'draft', character: pin.character });
      if ('error' in opened) return setCastNote(opened.error);
      const draft = opened.characters
        .find((c) => c.id === pin.character)
        ?.versions.find((v) => !v.approved);
      if (!draft) return setCastNote('That character changed. Try again.');
      const r = await api.change({
        op: 'edit',
        character: pin.character,
        version: draft.id,
        text: { name: draft.name, look: draft.look, style: story.look },
      });
      if ('error' in r) return setCastNote(r.error);
      setMine(r.characters);
      setCastNote(
        `${draft.name} has a draft in ${lookName(story.look)}. Draw the pictures in My cast, approve, then switch here.`
      );
    } catch {
      setCastNote('Couldn’t reach your cast. Try again.');
    }
  }
  async function keepInCast(d: { name: string; look: string }) {
    setCastNote('');
    try {
      const r = await api.change({
        op: 'create',
        text: { name: d.name, look: d.look, style: story?.look ?? '' },
      });
      if ('error' in r) return setCastNote(r.error);
      setMine(r.characters);
      setCastNote(`${d.name} is in My cast as a draft. Add pictures there, then choose them here.`);
    } catch {
      setCastNote('Couldn’t reach your cast. Try again.');
    }
  }

  return (
    <main ref={studio} className="workspace-page text-ink-1 @container scroll-mt-24 !pb-24">
      <WorkspaceHeading
        label="Anime Studio"
        title={story?.title || 'Create your anime'}
        description="Tell the story, pick a look and approve every shot."
        actions={
          <>
            {!unsaved && (
              <span className="mr-3 hidden items-center gap-1.5 text-xs text-white/60 @2xl:flex">
                <Check aria-hidden size={14} />
                Saved in this browser
              </span>
            )}
            <Link
              className={button + ' inline-flex items-center gap-2'}
              href={owner ? '/dashboard/anime/cast' : '/dev/anime/cast'}
            >
              <UsersThree size={18} aria-hidden />
              My cast
            </Link>
          </>
        }
      />
      {unsaved && (
        <p role="alert" className="mb-4 text-sm text-rose-200">
          This browser couldn’t save your story. Keep this tab open.
        </p>
      )}
      {(story || versions.length > 0) && (
        <details className="mb-4 rounded-xl border border-white/10 px-4 py-3 text-sm">
          <summary className="cursor-pointer">Plan history · {versions.length} saved</summary>
          <p className="my-2 text-white/70">
            Keep up to 10 plans in this browser. Restoring keeps your brief and requires approval
            again. Media links may expire.
          </p>
          {story && (
            <button className={button} disabled={busy} onClick={() => remember(story)}>
              Save version
            </button>
          )}
          <p role="status">{versionNote}</p>
          {versions.map((v) => (
            <div
              className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 py-2"
              key={storyKey(v.story)}
            >
              <span>
                {v.story.title} · {new Date(v.at).toLocaleString()}
              </span>
              <button
                className={button}
                disabled={busy || reading || (!!story && storyKey(story) === storyKey(v.story))}
                onClick={() => {
                  open(v.story);
                  setVersionNote('Restored. Check your cast and shots before approval.');
                }}
              >
                Restore plan
              </button>
            </div>
          ))}
        </details>
      )}
      <nav aria-label="Steps" className="studio-steps">
        {steps.map((name, i) => (
          <button
            key={name}
            disabled={i > 0 && !story}
            aria-current={step === i ? 'step' : undefined}
            className="studio-step"
            onClick={() => resumePlan(i)}
          >
            {name}
          </button>
        ))}
      </nav>
      {step === 0 && (
        <section className="grid items-start gap-x-14 gap-y-8 @3xl:grid-cols-[minmax(0,0.95fr)_minmax(0,1.25fr)]">
          <div className="min-w-0 space-y-6">
            <div>
              <label htmlFor="anime-idea" className="font-semibold">
                What happens?
              </label>
              <MentionTextarea
                id="anime-idea"
                references={mentions}
                emptyHint="Add a character below, then type @ to name them here."
                className={field + ' md:text-base'}
                rows={SIMPLE_STUDIO ? 4 : 6}
                maxLength={MAX_IDEA_CHARS}
                placeholder="A baker finds a tiny dragon asleep in her oven the morning of the harvest festival…"
                value={saved.idea}
                onChange={(idea) => {
                  if (busy) stopPlanning();
                  setSaved((s) => ({ ...s, idea }));
                }}
              />
              <span className="mt-1 block text-xs text-white/50">
                <span>
                  {saved.idea.trim().length < 10
                    ? 'Enter at least 10 characters'
                    : 'Story or script'}
                </span>
                <span className="float-right tabular-nums">
                  {saved.idea.length} / {MAX_IDEA_CHARS}
                </span>
              </span>
              {missing.length > 0 && saved.idea.trim().length >= 10 && (
                <p role="status" className="mt-2 text-xs text-white/60">
                  {missing.map((c) => tagOf(c.name) ?? c.name).join(' and ')}{' '}
                  {missing.length > 1 ? 'aren’t' : 'isn’t'} in your idea yet. You can still plan;
                  the Director will find them a part.
                </p>
              )}
            </div>
            <StudioOptions title="Cast & motion reference" attention={reading || (usable.length > 0 && picked.length > 0) || Boolean(saved.cast || saved.rhythm)}>
            <ReferenceStudy
              reading={setReading}
              busy={busy}
              value={saved.rhythm}
              change={(rhythm) => setSaved((prev) => ({ ...prev, rhythm }))}
            />
            <FilmCast
              mine={mine}
              usable={usable}
              picked={picked}
              look={saved.look}
              disabled={busy}
              api={api}
              onChoose={(chosen) => setSaved((s) => ({ ...s, chosen }))}
              onTag={addTag}
              onChanged={setMine}
              onRenamed={(from, to) =>
                setSaved((s) => ({ ...s, idea: retag(s.idea, from, to).slice(0, MAX_IDEA_CHARS) }))
              }
              onAdded={(characters, added) => {
                setMine(characters);
                setSaved((s) => ({ ...s, chosen: [...s.chosen, added].slice(-MAX_FILM_CAST) }));
              }}
            />
            <label className="block">
              Anyone else? <span className="text-white/50">(optional, in words)</span>
              <textarea
                className={field}
                rows={3}
                maxLength={600}
                placeholder="Names, outfits and distinctive details…"
                value={saved.cast}
                onChange={(e) => {
                  if (busy) stopPlanning();
                  setSaved({ ...saved, cast: e.target.value });
                }}
              />
            </label>
            </StudioOptions>
            <fieldset disabled={busy} className="grid grid-cols-2 gap-3 text-sm [&_select]:py-2">
              <label>
                Length
                <select
                  className={field + ' min-w-0 px-2 text-sm'}
                  value={length}
                  onChange={(e) =>
                    setSaved({ ...saved, seconds: STORY_LENGTHS[e.target.selectedIndex] })
                  }
                >
                  {STORY_LENGTHS.map((n) => (
                    <option key={n} value={n}>
                      {n} seconds
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Aspect ratio
                <select
                  className={field + ' min-w-0 px-2 text-sm'}
                  value={aspectRatio}
                  onChange={(e) =>
                    setSaved({ ...saved, aspectRatio: e.target.value === '16:9' ? '16:9' : '9:16' })
                  }
                >
                  <option value="9:16">9:16 · Vertical</option>
                  <option value="16:9">16:9 · Wide</option>
                </select>
              </label>
            </fieldset>
          </div>
          <div className="min-w-0">
            <StudioOptions title="Art direction" summary={saved.look || "Auto"}>
            <LookPicker
              value={saved.look}
              empty="Leave it empty and the Director will choose."
              onChange={(look) => {
                if (busy) stopPlanning();
                setSaved({ ...saved, look });
              }}
            />
          </StudioOptions>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 @3xl:col-span-2">
            <p className="text-sm text-white/65">
              <span className="font-medium text-white">
                {limits.min}–{limits.max} shots
              </span>{' '}
              · Free to plan
            </p>
            <div className="flex flex-wrap items-center gap-3 max-sm:w-full">
              {story && (
                <button
                  className={primary + ' max-sm:w-full sm:order-last'}
                  onClick={() => resumePlan(1)}
                >
                  Edit existing plan
                </button>
              )}
              <button
                className={
                  (story ? button : primary + ' sm:order-last') +
                  ' inline-flex items-center justify-center gap-2 max-sm:w-full'
                }
                disabled={busy || reading || saved.idea.trim().length < 10}
                onClick={() => void plan()}
              >
                {reading
                  ? 'Reading reference…'
                  : busy
                    ? 'Planning your story…'
                    : story
                      ? 'Generate new plan'
                      : 'Plan my story'}{' '}
                <ArrowRight size={17} aria-hidden />
              </button>
              {busy ? (
                <button className={button} onClick={stopPlanning}>
                  Cancel
                </button>
              ) : (
                <button
                  className="inline-flex min-h-11 items-center justify-center gap-2 text-sm text-white/75 hover:text-white max-sm:w-full"
                  onClick={() => open(sampleStory())}
                >
                  <PlayCircle size={18} aria-hidden />
                  Open sample · 15s
                </button>
              )}
            </div>
          </div>
          {error && (
            <p role="alert" className="text-rose-200 @3xl:col-span-2">
              {error}
            </p>
          )}
          <p role="status" className="text-sm text-white/60 empty:hidden @3xl:col-span-2">
            {busy
              ? 'This can take up to a minute or two.'
              : story
                ? 'Edit your current cast and shots without AI. Changes to this brief apply only when you generate a new plan, which replaces the current one.'
                : ''}
          </p>
        </section>
      )}

      {step > 0 && story && shot && (
        <>
          <div
            className="mb-5 flex flex-wrap items-center justify-between gap-2 text-sm text-white/75"
            role="status"
          >
            <p className="text-sm">
              {story.seconds ?? STORY_SECONDS} s · {story.aspectRatio ?? STORY_ASPECT} ·{' '}
              {story.shots.length} shots
            </p>
            {issues.length ? (
              <>
                <p className="text-gold-200">
                  {issues.length === 1 ? 'One thing to fix' : issues.length + ' things to fix'}
                </p>
                <ul className="mt-2 space-y-3">
                  {issues.slice(0, 4).map((issue) => (
                    <li
                      key={issue.key}
                      className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm"
                    >
                      <span className="min-w-0 flex-1 basis-64">{issue.message}</span>
                      {issue.fix && (
                        <button className={button} onClick={() => edit(issue.fix!.story, true)}>
                          {issue.fix.label}
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
                {issues.length > 4 && (
                  <p className="mt-2 text-sm text-white/60">
                    And {issues.length - 4} more after these.
                  </p>
                )}
              </>
            ) : ready ? (
              <p className="text-sm text-teal-200">
                Story checks passed.{' '}
                <span hidden={approved} className="text-white/60">
                  A first pass takes {story.shots.length} stills and {story.shots.length} video
                  units.
                </span>
              </p>
            ) : (
              <p className="text-gold-200 text-sm">{review?.issues[0]?.message}</p>
            )}
            {past.length > 0 && (
              <button className="mt-2 min-h-11 text-sm text-white/70 underline" onClick={undo}>
                Undo last change
              </button>
            )}
          </div>

          {step === 1 && (
            <section className="grid items-start gap-8 @3xl:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
              <div className="studio-panel min-w-0 space-y-6">
                {story.notes.length > 0 && (
                  <div className="text-sm text-white/70">
                    <h2 className={small}>From the Director</h2>
                    <ul className="mt-2 space-y-1">
                      {story.notes.map((n, i) => (
                        <li key={i}>{n}</li>
                      ))}
                    </ul>
                  </div>
                )}
                <label className="block">
                  Title
                  <input
                    className={field}
                    maxLength={60}
                    value={story.title}
                    onChange={(e) => edit({ ...story, title: e.target.value })}
                  />
                </label>
                <LookPicker
                  value={story.look}
                  empty="Describe the style in a few words."
                  onChange={(look, chosen) => edit({ ...story, look }, chosen)}
                />
              </div>
              <div className="min-w-0 space-y-8">
                {(['cast', 'places', 'props'] as const).map(
                  (kind) =>
                    story[kind].length > 0 && (
                      <div key={kind}>
                        <h2 className={small}>
                          {{ cast: 'Characters', places: 'Places', props: 'Objects' }[kind]}
                        </h2>
                        {story[kind].map((d) => (
                          <div key={d.id} className="grid border-b border-white/10 pb-4">
                            <input
                              className={field}
                              aria-label="Name"
                              maxLength={32}
                              readOnly={kind === 'cast' && pinned(d.id)}
                              value={d.name}
                              onChange={(e) => patchDesign(kind, d.id, { name: e.target.value })}
                            />
                            <textarea
                              className={field}
                              aria-label={'How ' + (d.name || 'it') + ' looks'}
                              rows={2}
                              maxLength={300}
                              readOnly={kind === 'cast' && pinned(d.id)}
                              value={d.look}
                              onChange={(e) => patchDesign(kind, d.id, { look: e.target.value })}
                            />
                            {kind === 'cast' && (
                              <CastTools
                                member={story.cast.find((c) => c.id === d.id)!}
                                mine={mine}
                                look={story.look}
                                onRestyle={() => void restyle(d.id)}
                                shots={shotsWith(story, d.id)}
                                onCast={(who) => castAs(d.id, who)}
                                onUnpin={() => edit(unpin(story, d.id), true)}
                                onKeep={() => void keepInCast(d)}
                              />
                            )}
                          </div>
                        ))}
                      </div>
                    )
                )}
                <p role="status" className="text-gold-100 text-sm empty:hidden">
                  {castNote}
                </p>
                {story.facts.length > 0 && (
                  <div>
                    <h2 className={small}>What must stay true</h2>
                    <ul className="mt-2 divide-y divide-white/10 text-sm">
                      {story.facts.map((f) => (
                        <li key={f.id} className="py-3">
                          <span className="first-letter:uppercase">{f.name}</span>{' '}
                          <span className="text-white/70">
                            starts as “{f.start}”
                            {story.shots.flatMap((s, i) =>
                              s.changes
                                .filter((c) => c.fact === f.id)
                                .map((c) => `, becomes “${c.value}” in shot ${i + 1}`)
                            )}
                            {f.permanent ? '. It can’t be undone.' : '.'}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </section>
          )}

          {step === 2 && (
            <section className="grid gap-6 md:grid-cols-[220px_minmax(0,1fr)]">
              <div className="hidden md:block">
                <ShotFrame story={story} index={at} />
              </div>
              <div className="min-w-0 space-y-5">
                <div className="flex flex-wrap gap-1" role="group" aria-label="Shots">
                  {story.shots.map((s, i) => (
                    <button
                      key={s.id}
                      aria-pressed={i === at}
                      aria-label={`Shot ${i + 1}, ${seconds(s.frames)}`}
                      onClick={() => setIndex(i)}
                      style={{ flexGrow: s.frames }}
                      className={
                        'min-h-12 min-w-14 basis-0 border-b-2 px-1 text-sm ' +
                        (i === at
                          ? 'border-gold-200 text-gold-200'
                          : 'border-white/20 text-white/70') +
                        (issues.some((x) => x.shot === s.id) ? ' bg-gold-200/10' : '')
                      }
                    >
                      {i + 1}
                      <span className="block text-xs text-white/50">{seconds(s.frames)}</span>
                    </button>
                  ))}
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    className={button}
                    disabled={at === 0}
                    onClick={() => {
                      edit(moveShot(story, at, -1), true);
                      setIndex(at - 1);
                    }}
                  >
                    Move earlier
                  </button>
                  <button
                    className={button}
                    disabled={at === story.shots.length - 1}
                    onClick={() => {
                      edit(moveShot(story, at, 1), true);
                      setIndex(at + 1);
                    }}
                  >
                    Move later
                  </button>
                  <button
                    className={button}
                    disabled={story.shots.length <= shotLimits(story).min}
                    onClick={() => edit(removeShot(story, at), true)}
                  >
                    Remove shot
                  </button>
                </div>
                <label className="block">
                  What happens in shot {at + 1}
                  <span className="block text-xs text-white/60">
                    Edit this shot directly. Unchanged shots keep their takes. Check linked
                    references again after changes.
                  </span>
                  <textarea
                    className={field}
                    rows={3}
                    maxLength={300}
                    value={shot.action}
                    onChange={(e) => patchShot({ action: e.target.value })}
                  />
                </label>
                {story.cast.length > 0 && (
                  <fieldset data-testid="who">
                    <legend>Who is in it</legend>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {story.cast.map((c, n) => {
                        const on = shot.cast.includes(c.id);
                        return (
                          <button
                            key={c.id}
                            type="button"
                            aria-pressed={on}
                            className={
                              button +
                              ' inline-flex items-center gap-2 ' +
                              (on ? tagColour(colourOf(c, n)) : 'text-white/60')
                            }
                            onClick={() =>
                              patchShot(
                                {
                                  cast: on
                                    ? shot.cast.filter((x) => x !== c.id)
                                    : [...shot.cast, c.id],
                                },
                                true
                              )
                            }
                          >
                            {on && <Check size={14} aria-hidden />}
                            {tagOf(c.name) ?? (c.name || 'No name')}
                          </button>
                        );
                      })}
                    </div>
                    {shot.cast.length > STEADY_CAST && (
                      <p role="status" className="text-gold-100 mt-2 text-sm">
                        Shots with more than {STEADY_CAST} characters may look less steady.
                      </p>
                    )}
                  </fieldset>
                )}
                <DirectionControls
                  markers={markersForShot(saved.rhythm, story.shots, at)}
                  key={shot.id}
                  shot={shot}
                  patch={patchShot}
                />
                <label className="block">
                  Camera
                  <input
                    className={field}
                    maxLength={120}
                    value={shot.camera}
                    onChange={(e) => patchShot({ camera: e.target.value })}
                  />
                </label>
                {at < story.shots.length - 1 && (
                  <label className="block">
                    Length · {seconds(shot.frames)}
                    <input
                      type="range"
                      className="accent-gold-400 mt-2 h-8 w-full"
                      min={cutRange(story, at).min}
                      max={cutRange(story, at).max}
                      value={shot.frames}
                      onChange={(e) => edit(setLength(story, at, Number(e.target.value)))}
                    />
                    <span className="text-xs text-white/50">
                      Shot {at + 2} makes up the difference.
                    </span>
                  </label>
                )}
                <div className="grid gap-4 sm:grid-cols-[10rem_1fr]">
                  <label className="block">
                    Who speaks
                    <select
                      className={field}
                      value={shot.line?.speaker ?? ''}
                      onChange={(e) =>
                        patchShot(
                          {
                            line: e.target.value
                              ? { speaker: e.target.value, text: shot.line?.text ?? '' }
                              : null,
                          },
                          true
                        )
                      }
                    >
                      <option value="">No one</option>
                      {story.cast.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  {shot.line && (
                    <label className="block">
                      Line
                      <input
                        className={field}
                        maxLength={120}
                        value={shot.line.text}
                        onChange={(e) =>
                          patchShot({ line: { speaker: shot.line!.speaker, text: e.target.value } })
                        }
                      />
                    </label>
                  )}
                </div>
                {story.shots.some((s) => s.line) && (
                  <Link
                    className="inline-flex min-h-11 items-center text-sm text-white/75 underline hover:text-white"
                    href={owner ? '/dashboard/voice?scenes=anime' : '/dev/voice?scenes=anime'}
                  >
                    Hear every line in Voice Studio
                  </Link>
                )}
                <label className="block">
                  Words to read on screen <span className="text-white/50">(optional)</span>
                  <input
                    className={field}
                    maxLength={40}
                    value={shot.words}
                    onChange={(e) => patchShot({ words: e.target.value })}
                  />
                </label>
                {story.facts.length > 0 && (
                  <details className="border-t border-white/10 pt-4">
                    <summary className="min-h-11 cursor-pointer">Story rules in this shot</summary>
                    {story.facts.map((f) => {
                      const values = factValues(story, f.id);
                      const opens = shot.opens.find((o) => o.fact === f.id)?.value ?? '';
                      const becomes = shot.changes.find((c) => c.fact === f.id);
                      return (
                        <fieldset key={f.id} className="grid gap-x-4 py-3 sm:grid-cols-2">
                          <legend className="text-sm text-white/70 first-letter:uppercase">
                            {f.name}
                          </legend>
                          <label className="block text-sm">
                            Begins as
                            <select
                              className={field}
                              value={opens}
                              onChange={(e) =>
                                patchShot(
                                  {
                                    opens: [
                                      ...shot.opens.filter((o) => o.fact !== f.id),
                                      ...(e.target.value
                                        ? [{ fact: f.id, value: e.target.value }]
                                        : []),
                                    ],
                                  },
                                  true
                                )
                              }
                            >
                              <option value="">Not shown</option>
                              {values.map((v) => (
                                <option key={v}>{v}</option>
                              ))}
                            </select>
                          </label>
                          <label className="mt-3 block text-sm sm:mt-0">
                            Changes to
                            <select
                              className={field}
                              value={becomes?.value ?? ''}
                              onChange={(e) =>
                                patchShot(
                                  {
                                    changes: [
                                      ...shot.changes.filter((c) => c.fact !== f.id),
                                      ...(e.target.value
                                        ? [
                                            {
                                              fact: f.id,
                                              value: e.target.value,
                                              how: becomes?.how ?? 'It happens on screen.',
                                              needs: becomes?.needs ?? [],
                                            },
                                          ]
                                        : []),
                                    ].slice(0, 4),
                                  },
                                  true
                                )
                              }
                            >
                              <option value="">No change</option>
                              {values.map((v) => (
                                <option key={v}>{v}</option>
                              ))}
                            </select>
                          </label>
                        </fieldset>
                      );
                    })}
                  </details>
                )}
              </div>
            </section>
          )}

          {step === 3 && (
            <section>
              {approved ? (
                <AnimeProduction
                  key={storyKey(story)}
                  story={story}
                  mine={mine}
                  rhythm={saved.rhythm}
                />
              ) : (
                <StoryboardReview key={storyKey(story)} story={story} />
              )}
              <div className="mx-auto mt-5 max-w-xl text-center">
                {story.cast.some((c) => {
                  const v = mine
                    .find((m) => m.id === c.pin?.character)
                    ?.versions.find((x) => x.id === c.pin?.version);
                  return v && !sameLook(v.style, story.look);
                }) && (
                  <p className="text-gold-100 mb-4 text-sm">
                    A character was drawn in a different look. Cast & world shows who. You can still
                    approve the story.
                  </p>
                )}
                <button
                  className={primary}
                  disabled={!ready || approved}
                  onClick={() => {
                    remember(story);
                    setSaved({ ...saved, approved: storyKey(story) });
                  }}
                >
                  {approved ? 'Plan approved' : 'Approve this plan'}
                </button>
                <p className="mt-3 text-sm text-white/60">
                  {approved
                    ? 'Any edit asks for your approval again. Unchanged shots are kept in this browser.'
                    : ready
                      ? 'Approving spends nothing.'
                      : 'Fix the story notes above first.'}
                </p>
              </div>
            </section>
          )}

          <div className="mt-8 flex flex-wrap items-center justify-between gap-3">
            <button className={button} onClick={() => resumePlan(step - 1)}>
              Back to {steps[step - 1]}
            </button>
            {step < 3 && (
              <button className={primary} onClick={() => setStep(step + 1)}>
                Next: {steps[step + 1]}
              </button>
            )}
          </div>
          {savedJobs && (
            <details className="mt-12 border-t border-white/10 pt-5">
              <summary className="cursor-pointer text-sm">
                Save to a project · development only
              </summary>
              {!approved && (
                <p className="mt-3 text-sm text-white/60">
                  Approve the plan in Watch before saving.
                </p>
              )}
              <SavedPilot command={{ op: 'save-story', story }} ready={approved} onOpen={open} />
            </details>
          )}
        </>
      )}
      {savedJobs && (
        <Link className="mt-1 block py-2.5 text-sm text-white/60 underline" href="/dev/anime">
          See the animated sample
        </Link>
      )}
    </main>
  );
}

/** Links one role in the story to a character the creator keeps. */
function CastTools({
  member,
  mine,
  look,
  shots,
  onRestyle,
  onCast,
  onUnpin,
  onKeep,
}: {
  member: Story['cast'][number];
  mine: Character[];
  look: string;
  shots: number[];
  onRestyle: () => void;
  onCast: (character: string) => void;
  onUnpin: () => void;
  onKeep: () => void;
}) {
  const from = mine.find((c) => c.id === member.pin?.character);
  const newest = from && approvedOf(from);
  const drawn = from?.versions.find((v) => v.id === member.pin?.version);
  const clash = Boolean(drawn && !sameLook(drawn.style, look));
  // A newer version may already be drawn in this film's look; then switching is enough.
  const waiting = Boolean(
    newest && drawn && newest.number > drawn.number && sameLook(newest.style, look)
  );
  const others = savedCharacters(mine).filter((c) => c.character !== member.pin?.character);
  return (
    <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
      {member.pin ? (
        <>
          <span className="text-teal-200">From my cast · version {member.pin.number}</span>
          {newest && newest.number > member.pin.number && (
            <button className={button} onClick={() => onCast(from.id)}>
              Use version {newest.number}
              {shots.length > 0 &&
                ` · changes shot${shots.length > 1 ? 's' : ''} ${shots.join(', ')}`}
            </button>
          )}
          {clash && !waiting && (
            <p className="text-gold-100 w-full">
              {member.name} was drawn in {lookName(drawn!.style)}, but this film is in{' '}
              {lookName(look)}. They need new pictures to match.{' '}
              <button className="min-h-11 underline" onClick={onRestyle}>
                Start a version in this look
              </button>
            </p>
          )}
          <button className={button} onClick={onUnpin}>
            Edit only in this story
          </button>
        </>
      ) : (
        <button className={button} disabled={!member.name.trim()} onClick={onKeep}>
          Keep in my cast
        </button>
      )}
      {others.length > 0 && (
        <label>
          <span className="sr-only">Play {member.name} with a saved character</span>
          <select
            className="min-h-11 rounded-xl border border-white/20 bg-black/30 px-3"
            value=""
            onChange={(e) => e.target.value && onCast(e.target.value)}
          >
            <option value="">Play this role with…</option>
            {others.map((c) => (
              <option key={c.character} value={c.character}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  );
}
