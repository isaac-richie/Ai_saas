/**
 * A creator's own anime story: who and what is in it, what changes, and what each shot shows.
 * The Director only fills in a draft that uses names. Everything exact (IDs, frames, limits) is
 * worked out here, and checkStory compares what each shot claims with what earlier shots left behind.
 */
import { cueSchema, validCue } from './direction';
import { z } from 'zod';
import { enforcePromptCompliance } from '@/core/utils/ai/prompt-compliance';
import { FPS, animePlanSchema } from './preflight';

/** Where a browser keeps the story being written, before the owner's id. */
export const STORY_STORE = 'visiowave.anime.story.v1';
export const STORY_SECONDS = 15;
export const STORY_ASPECT = '9:16';
export const storyFormatSchema = z.object({
  seconds: animePlanSchema.shape.seconds.optional(),
  aspectRatio: animePlanSchema.shape.aspectRatio,
});
export type StoryFormat = z.infer<typeof storyFormatSchema>;
export function shotLimits({ seconds = STORY_SECONDS }: StoryFormat) {
  return { min: seconds / 5, max: seconds / 2.5 };
}
export const storyFrames = ({ seconds = STORY_SECONDS }: StoryFormat) => seconds * FPS;
export const STORY_FRAMES = STORY_SECONDS * FPS;
export const MIN_SHOT_FRAMES = 36;
export const MAX_SHOT_FRAMES = 5 * FPS;
/** Readable words stay up for at least two seconds. */
export const READ_FRAMES = 2 * FPS;
export const MIN_STORY_SHOTS = 3;
export const MAX_STORY_SHOTS = shotLimits({ seconds: 60 }).max;
export const MAX_IDEA_CHARS = 2000;
export const MAX_WORDS = 6;
/** Characters in one film. */
export const MAX_CAST = 5;
/** More than this in one shot still works, but is harder to keep steady. */
export const STEADY_CAST = 4;
/** Characters, objects and the place together: the most one drawing can hold. */
export const MAX_IN_SHOT = 8;
const SPOKEN_WORDS_PER_SECOND = 2.6;

const name = z.string().trim().min(1).max(32);
const look = z.string().trim().min(10).max(300);
const value = z.string().trim().min(1).max(40);
const action = z.string().trim().min(5).max(300);
const camera = z.string().trim().min(3).max(120);
const words = z.string().trim().max(40);
const style = z.string().trim().min(5).max(150);
const factKind = z.enum(['object', 'knowledge', 'condition']);

/** What the Director returns. Names only: no IDs, frames, prices or models. */
export const storyDraftSchema = z.strictObject({
  title: z.string().trim().min(2).max(60),
  look: style,
  cast: z.array(z.strictObject({ name, look })).min(1).max(MAX_CAST),
  places: z.array(z.strictObject({ name, look })).min(1).max(4),
  props: z.array(z.strictObject({ name, look })).max(4),
  facts: z
    .array(
      z.strictObject({ name, about: name, kind: factKind, start: value, permanent: z.boolean() })
    )
    .max(8),
  shots: z
    .array(
      z.strictObject({
        seconds: z.number().min(0.5).max(15),
        action,
        camera,
        place: name,
        cast: z.array(name).max(MAX_CAST),
        props: z.array(name).max(4),
        opens: z.array(z.strictObject({ fact: name, value })).max(8),
        changes: z
          .array(
            z.strictObject({
              fact: name,
              value,
              how: z.string().trim().min(3).max(120),
              needs: z.array(z.strictObject({ fact: name, value })).max(2),
            })
          )
          .max(4),
        words,
        line: z.strictObject({ speaker: name, text: z.string().trim().min(1).max(120) }).nullable(),
      })
    )
    .min(MIN_STORY_SHOTS)
    .max(MAX_STORY_SHOTS),
  notes: z.array(z.string().trim().max(200)).max(5),
});
export function draftSchemaFor(format: StoryFormat, directed = false) {
  const { min, max } = shotLimits(format);
  return storyDraftSchema.extend({
    shots: z
      .array(
        directed
          ? storyDraftSchema.shape.shots.element.extend({
              openingPose: z.string().trim().min(4).max(180),
              closingPose: z.string().trim().min(4).max(180),
            })
          : storyDraftSchema.shape.shots.element
      )
      .min(min)
      .max(max),
  });
}
export type StoryDraft = z.infer<typeof storyDraftSchema>;

const id = z.string().regex(/^[a-z][a-z0-9_]{0,40}$/);
// A saved story may hold a half-typed field. checkStory asks for it; loading never throws it away.
const typed = (max: number) => z.string().trim().max(max);
const design = z.strictObject({ id, name: typed(32), look: typed(300) });
/** A cast member who is one of the creator's saved characters, held to one version of them. */
const pin = z.strictObject({ character: z.uuid(), version: z.uuid(), number: z.int().positive() });
const member = design.extend({ pin: pin.optional() });
export const storySchema = z
  .strictObject({
    ...storyFormatSchema.shape,
    title: typed(60),
    look: typed(150),
    cast: z.array(member).max(MAX_CAST),
    places: z.array(design).min(1).max(4),
    props: z.array(design).max(4),
    facts: z
      .array(
        z.strictObject({
          id,
          name,
          about: id,
          kind: factKind,
          start: value,
          permanent: z.boolean(),
        })
      )
      .max(8),
    shots: z
      .array(
        z.strictObject({
          id,
          frames: z.int().min(MIN_SHOT_FRAMES).max(MAX_SHOT_FRAMES),
          action: typed(300),
          openingPose: typed(180).optional(),
          closingPose: typed(180).optional(),
          cue: cueSchema.optional(),
          camera: typed(120),
          place: id,
          cast: z.array(id).max(MAX_CAST),
          props: z.array(id).max(4),
          opens: z.array(z.strictObject({ fact: id, value })).max(8),
          changes: z
            .array(
              z.strictObject({
                fact: id,
                value,
                how: z.string().trim().min(3).max(120),
                needs: z.array(z.strictObject({ fact: id, value })).max(2),
              })
            )
            .max(4),
          words,
          line: z.strictObject({ speaker: id, text: typed(120) }).nullable(),
        })
      )
      .min(MIN_STORY_SHOTS)
      .max(MAX_STORY_SHOTS),
    notes: z.array(z.string().max(200)).max(12),
  })
  .superRefine((s, ctx) => {
    const bad = (message: string) => ctx.addIssue({ code: 'custom', message });
    const { min, max } = shotLimits(s);
    if (s.shots.length < min || s.shots.length > max) bad(`Use ${min} to ${max} shots.`);
    const unique = (list: string[]) => new Set(list).size === list.length;
    const all = [...s.cast, ...s.places, ...s.props].map((d) => d.id);
    const facts = s.facts.map((f) => f.id);
    const pins = s.cast.flatMap((c) => (c.pin ? [c.pin.character] : []));
    if (!unique(pins)) bad('One saved character plays two roles.');
    if (!unique(all) || !unique(facts) || !unique(s.shots.map((x) => x.id))) bad('Duplicate IDs.');
    const cast = new Set(s.cast.map((c) => c.id));
    const props = new Set(s.props.map((c) => c.id));
    const places = new Set(s.places.map((c) => c.id));
    if (s.facts.some((f) => !cast.has(f.about) && !props.has(f.about) && !places.has(f.about)))
      bad('A fact is about something missing.');
    for (const x of s.shots) {
      if (
        !places.has(x.place) ||
        x.cast.some((c) => !cast.has(c)) ||
        x.props.some((c) => !props.has(c)) ||
        (x.line && !cast.has(x.line.speaker)) ||
        [...x.opens, ...x.changes, ...x.changes.flatMap((c) => c.needs)].some(
          (f) => !facts.includes(f.fact)
        ) ||
        ![x.cast, x.props, x.opens.map((f) => f.fact), x.changes.map((f) => f.fact)].every(unique)
      )
        bad('A shot uses something missing or listed twice.');
    }
  });
export type Story = z.infer<typeof storySchema>;
export type StoryShot = Story['shots'][number];
export type StoryIssue = {
  key: string;
  message: string;
  shot?: string;
  /** One suggested repair. */
  fix?: { label: string; story: Story };
};

export const same = (a: string, b: string) => tidy(a) === tidy(b);
const tidy = (s: string) => s.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');

function slug(prefix: string, text: string, taken: Set<string>) {
  const base = text
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 28);
  let out = prefix + (base ? '_' + base : '');
  for (let n = 2; taken.has(out) || out === prefix; n++)
    out = `${prefix}_${base ? base + '_' : ''}${n}`;
  taken.add(out);
  return out;
}

function spokenFrames(text: string) {
  // Languages written without spaces: about two characters to a spoken word.
  const dense = (text.match(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g) ?? []).length;
  const spaced =
    text.replace(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g, ' ').match(/[\p{L}\p{N}’']+/gu) ??
    [];
  return Math.ceil(((spaced.length + dense / 2) / SPOKEN_WORDS_PER_SECOND) * FPS) + 6;
}

/** The shortest a shot can be and still fit its words and dialogue. */
export function neededFrames(shot: Pick<StoryShot, 'words' | 'line'>) {
  return Math.max(
    MIN_SHOT_FRAMES,
    shot.words ? READ_FRAMES : 0,
    shot.line ? spokenFrames(shot.line.text) : 0
  );
}

/** Whole frames that add up to the chosen runtime. Null when these shots can't fit. */
export function fitFrames(
  wanted: number[],
  needed: number[],
  target = STORY_FRAMES
): number[] | null {
  if (!Number.isInteger(target) || wanted.length !== needed.length) return null;
  const low = needed.map((n) => Math.max(MIN_SHOT_FRAMES, n));
  if (
    low.some((n) => n > MAX_SHOT_FRAMES) ||
    low.reduce((a, b) => a + b, 0) > target ||
    wanted.length * MAX_SHOT_FRAMES < target
  )
    return null;
  const total = wanted.reduce((a, b) => a + b, 0) || 1;
  const out = wanted.map((w, i) =>
    Math.min(MAX_SHOT_FRAMES, Math.max(low[i], Math.round((w * target) / total)))
  );
  for (let gap = target - out.reduce((a, b) => a + b, 0); gap !== 0; gap -= Math.sign(gap)) {
    // One frame at a time from (or to) whichever shot has the most room.
    const room = out.map((n, i) => (gap > 0 ? MAX_SHOT_FRAMES - n : n - low[i]));
    out[room.indexOf(Math.max(...room))] += Math.sign(gap);
  }
  return out;
}

/** Turns names into IDs and seconds into frames. Names nobody described are reported and left out. */
export function toStory(
  draft: StoryDraft,
  format: StoryFormat = {}
): { story: Story; problems: string[] } {
  const { seconds = STORY_SECONDS, aspectRatio = STORY_ASPECT } = format;
  const { min, max } = shotLimits(format);
  if (draft.shots.length < min || draft.shots.length > max)
    throw new RangeError(`Use ${min} to ${max} shots.`);
  const problems: string[] = [];
  const taken = new Set<string>();
  const design = (prefix: string, list: StoryDraft['cast'], what: string) => {
    const seen: string[] = [];
    return list
      .filter((d) => {
        if (seen.includes(tidy(d.name))) {
          problems.push(`Two ${what} are called "${d.name}". Give each a different name.`);
          return false;
        }
        seen.push(tidy(d.name));
        return true;
      })
      .map((d) => ({ ...d, id: slug(prefix, d.name, taken) }));
  };
  const cast = design('c', draft.cast, 'characters');
  const places = design('l', draft.places, 'places');
  const props = design('p', draft.props, 'props');
  const find = <T extends { name: string }>(list: T[], n: string) =>
    list.find((d) => same(d.name, n));
  const facts: Story['facts'] = [];
  for (const f of draft.facts) {
    const about = find([...cast, ...props, ...places], f.about);
    if (!about)
      problems.push(`The story fact "${f.name}" is about "${f.about}", who isn't in the story.`);
    else if (find(facts, f.name)) problems.push(`The story fact "${f.name}" is listed twice.`);
    else facts.push({ ...f, about: about.id, id: slug('f', f.name, taken) });
  }
  const shots = draft.shots.map((s, i): StoryShot => {
    const at = `Shot ${i + 1}`;
    const ids = (list: string[], from: { id: string; name: string }[], what: string) => [
      ...new Set(
        list.flatMap((n) => {
          const hit = find(from, n);
          if (!hit) problems.push(`${at} shows "${n}", but no ${what} by that name was described.`);
          return hit ? [hit.id] : [];
        })
      ),
    ];
    const known = <T extends { fact: string }>(list: T[]) => {
      const used = new Set<string>();
      return list.flatMap((f) => {
        const hit = find(facts, f.fact);
        if (!hit)
          problems.push(`${at} uses the story fact "${f.fact}", which isn't in the list of facts.`);
        else if (used.has(hit.id)) problems.push(`${at} lists "${f.fact}" twice.`);
        else {
          used.add(hit.id);
          return [{ ...f, fact: hit.id }];
        }
        return [];
      });
    };
    const place = find(places, s.place);
    if (!place) problems.push(`${at} is set in "${s.place}", but that place wasn't described.`);
    const speaker = s.line && find(cast, s.line.speaker);
    if (s.line && !speaker)
      problems.push(`${at} has a line for "${s.line.speaker}", who isn't in the cast.`);
    return {
      id: 's' + (i + 1),
      frames: Math.min(MAX_SHOT_FRAMES, Math.max(MIN_SHOT_FRAMES, Math.round(s.seconds * FPS))),
      action: s.action,
      camera: s.camera,
      place: place?.id ?? places[0].id,
      cast: ids(s.cast, cast, 'character'),
      props: ids(s.props, props, 'prop'),
      opens: known(s.opens),
      changes: known(s.changes).map((c) => ({ ...c, needs: known(c.needs) })),
      words: s.words,
      line: s.line && speaker ? { speaker: speaker.id, text: s.line.text } : null,
    };
  });
  const wanted = draft.shots.map((s) => s.seconds * FPS);
  // Dialogue that can't fit is reported by checkStory, so fall back to the plain minimum here.
  const frames =
    fitFrames(wanted, shots.map(neededFrames), seconds * FPS) ??
    fitFrames(
      wanted,
      shots.map(() => 0),
      seconds * FPS
    )!;
  return {
    story: {
      seconds,
      aspectRatio,
      title: draft.title,
      look: draft.look,
      cast,
      places,
      props,
      facts,
      shots: shots.map((s, i) => ({ ...s, frames: frames[i] })),
      notes: draft.notes.filter(Boolean),
    },
    problems,
  };
}

/** Real people and other studios' characters. Only distinctive names, so ordinary words pass. */
const NOT_OURS =
  /\b(taylor swift|elon musk|mr\.? ?beast|kim kardashian|cristiano ronaldo|lionel messi|beyonc[eé]|barack obama|donald trump|joe biden|oprah|rihanna|kanye|dwayne johnson|zendaya|billie eilish|lebron|naruto|sasuke|son goku|goku|vegeta|dragon ball|pikachu|pok[eé]mon|monkey d\.? luffy|luffy|one piece anime|sailor moon|totoro|doraemon|hello kitty|gojo satoru|tanjiro|nezuko|demon slayer|attack on titan|eren yeager|jujutsu kaisen|my hero academia|evangelion|spider-?man|batman|superman|mickey mouse|harry potter|darth vader|mario kart|super mario|studio ghibli|ghibli|miyazaki|makoto shinkai|toei|kyoto animation|ufotable)\b/i;
export function contentProblem(text: string) {
  const m = text.match(NOT_OURS);
  if (m)
    return `Anime Studio makes original stories, so it can't use "${m[0]}". Describe your own character or look instead.`;
  const check = enforcePromptCompliance({ prompt: text, outputType: 'video' });
  return check.blocked
    ? 'This story can’t be made here. Keep it non-sexual and safe, then try again.'
    : null;
}
export function storyText(s: Story) {
  return [
    s.title,
    s.look,
    ...[...s.cast, ...s.places, ...s.props].flatMap((d) => [d.name, d.look]),
    ...s.facts.flatMap((f) => [f.name, f.start]),
    ...s.shots.flatMap((x) => [
      x.action,
      x.openingPose ?? '',
      x.closingPose ?? '',
      x.camera,
      x.words,
      x.line?.text ?? '',
      ...x.changes.map((c) => c.value + ' ' + c.how),
    ]),
  ].join('\n');
}

const patchShot = (s: Story, shot: string, patch: Partial<StoryShot>): Story => ({
  ...s,
  shots: s.shots.map((x) => (x.id === shot ? { ...x, ...patch } : x)),
});
/** Takes something out of the story along with every fact about it. */
export function removeDesign(s: Story, gone: string): Story {
  const lost = new Set(s.facts.filter((f) => f.about === gone).map((f) => f.id));
  const keep = <T extends { fact: string }>(list: T[]) => list.filter((f) => !lost.has(f.fact));
  return {
    ...s,
    cast: s.cast.filter((d) => d.id !== gone),
    props: s.props.filter((d) => d.id !== gone),
    places: s.places.filter((d) => d.id !== gone),
    facts: s.facts.filter((f) => f.about !== gone),
    shots: s.shots.map((x) => ({
      ...x,
      cast: x.cast.filter((c) => c !== gone),
      props: x.props.filter((c) => c !== gone),
      opens: keep(x.opens),
      changes: keep(x.changes).map((c) => ({ ...c, needs: keep(c.needs) })),
      line: x.line?.speaker === gone ? null : x.line,
    })),
  };
}
/** Shot lengths that match the runtime and fit every line, or null. */
export function refit(s: Story): Story | null {
  const frames = fitFrames(
    s.shots.map((x) => x.frames),
    s.shots.map(neededFrames),
    storyFrames(s)
  );
  return frames && { ...s, shots: s.shots.map((x, i) => ({ ...x, frames: frames[i] })) };
}
/** Moves the cut after shot i by giving frames from one neighbour to the other. */
export function cutRange(s: Story, i: number) {
  const a = s.shots[i],
    b = s.shots[i + 1];
  const both = a.frames + b.frames;
  return {
    min: Math.max(Math.min(neededFrames(a), a.frames), both - MAX_SHOT_FRAMES),
    max: Math.min(MAX_SHOT_FRAMES, both - Math.min(neededFrames(b), b.frames)),
  };
}
export function setLength(s: Story, i: number, frames: number): Story {
  const { min, max } = cutRange(s, i);
  if (!Number.isInteger(frames) || frames < min || frames > max) return s;
  const both = s.shots[i].frames + s.shots[i + 1].frames;
  return {
    ...s,
    shots: s.shots.map((x, j) =>
      j === i ? { ...x, frames } : j === i + 1 ? { ...x, frames: both - frames } : x
    ),
  };
}
export function moveShot(s: Story, i: number, by: -1 | 1): Story {
  if (!s.shots[i] || !s.shots[i + by]) return s;
  const shots = [...s.shots];
  [shots[i], shots[i + by]] = [shots[i + by], shots[i]];
  return { ...s, shots };
}
export function removeShot(s: Story, i: number): Story {
  if (s.shots.length <= shotLimits(s).min || !s.shots[i]) return s;
  const next = { ...s, shots: s.shots.filter((_, j) => j !== i) };
  const frames =
    fitFrames(
      next.shots.map((x) => x.frames),
      next.shots.map(neededFrames),
      storyFrames(s)
    ) ??
    fitFrames(
      next.shots.map((x) => x.frames),
      next.shots.map(() => 0),
      storyFrames(s)
    )!;
  return { ...next, shots: next.shots.map((x, j) => ({ ...x, frames: frames[j] })) };
}
export function factValues(s: Story, fact: string) {
  const out: string[] = [];
  const add = (v: string) => {
    if (!out.some((o) => same(o, v))) out.push(v);
  };
  add(s.facts.find((f) => f.id === fact)?.start ?? '');
  s.shots.forEach((x) =>
    [...x.opens, ...x.changes, ...x.changes.flatMap((c) => c.needs)].forEach(
      (f) => f.fact === fact && add(f.value)
    )
  );
  return out.filter(Boolean);
}

const COMMON = new Set(
  'the a an and or of to in at on is it for by no not you i my your we be with from this that go'.split(
    ' '
  )
);
/** Does a line give away words that are only read later? Looks for two words in a row. */
function givesAway(line: string, secret: string) {
  const list = (t: string) => tidy(t).match(/[\p{L}\p{N}]+/gu) ?? [];
  const said = ' ' + list(line).join(' ') + ' ';
  const hidden = list(secret);
  if (hidden.length === 1) return hidden[0].length > 4 && said.includes(` ${hidden[0]} `);
  return hidden.some(
    (w, i) =>
      i + 1 < hidden.length &&
      !(COMMON.has(w) && COMMON.has(hidden[i + 1])) &&
      said.includes(` ${w} ${hidden[i + 1]} `)
  );
}

/** Every story problem in plain words. An empty list means the plan can be approved. */
export function checkStory(s: Story): StoryIssue[] {
  const issues: StoryIssue[] = [];
  const label = (id: string) =>
    [...s.cast, ...s.places, ...s.props].find((d) => d.id === id)?.name ?? id;
  const factName = (id: string) => s.facts.find((f) => f.id === id)?.name ?? id;
  const content = contentProblem(storyText(s));
  if (content) issues.push({ key: 'content', message: content });
  if (s.title.trim().length < 2) issues.push({ key: 'title', message: 'Give your story a title.' });
  if (s.look.trim().length < 5)
    issues.push({ key: 'look', message: 'Describe the drawing style in a few words.' });
  const designs = [...s.cast, ...s.places, ...s.props];
  designs.forEach((d, i) => {
    if (!d.name.trim())
      issues.push({
        key: 'name:' + d.id,
        message: 'Give every character, place and object a name.',
      });
    else if (designs.some((o, j) => j < i && same(o.name, d.name)))
      issues.push({
        key: 'twin:' + d.id,
        message: `Two things are called “${d.name}”. Give each its own name.`,
      });
    if (d.look.trim().length < 10)
      issues.push({
        key: 'design:' + d.id,
        message: `Describe how ${d.name || 'it'} looks in a little more detail.`,
      });
  });

  const state = new Map(s.facts.map((f) => [f.id, { value: f.start, since: 0 }]));
  const past = new Map(s.facts.map((f) => [f.id, [] as string[]]));
  s.shots.forEach((x, i) => {
    const at = `Shot ${i + 1}`;
    const push = (key: string, message: string, fix?: { label: string; story: Story }) =>
      issues.push({ key: x.id + ':' + key, message, shot: x.id, fix });
    if (x.cue && !validCue(x.cue, x.frames))
      push('action', 'Move the impact or sound inside shot ' + (i + 1) + '.');
    if (x.action.trim().length < 5) push('action', `Say what happens in shot ${i + 1}.`);
    if (x.camera.trim().length < 3) push('camera', `Describe the camera in shot ${i + 1}.`);
    const crowd = x.cast.length + x.props.length + 1;
    if (crowd > MAX_IN_SHOT)
      push(
        'crowd',
        `${at} shows too much at once. Take out ${crowd - MAX_IN_SHOT} of its characters or objects.`
      );
    if (x.line && !x.line.text.trim())
      push('line', `${at} has a speaker but no line.`, {
        label: 'No one speaks',
        story: patchShot(s, x.id, { line: null }),
      });
    // What has to be true first: a letter is opened before it is read.
    for (const c of x.changes)
      for (const need of c.needs) {
        const together = x.changes.find((o) => o !== c && o.fact === need.fact);
        const now = state.get(need.fact)!.value;
        if (same(together?.value ?? now, need.value)) continue;
        const later = s.shots.findIndex(
          (o, j) =>
            j > i && o.changes.some((q) => q.fact === need.fact && same(q.value, need.value))
        );
        const rest = s.shots.filter((o) => o !== x);
        push(
          'needs:' + c.fact + ':' + need.fact,
          `In shot ${i + 1}, ${factName(c.fact)} can only become “${c.value}” once ${factName(need.fact)} is “${need.value}”. It is still “${now}”.`,
          later > 0
            ? {
                label: `Move it after shot ${later + 1}`,
                story: { ...s, shots: [...rest.slice(0, later), x, ...rest.slice(later)] },
              }
            : undefined
        );
      }
    for (const f of s.facts) {
      const now = state.get(f.id)!;
      const open = x.opens.find((o) => o.fact === f.id);
      const change = x.changes.find((c) => c.fact === f.id);
      const visible = x.cast.includes(f.about) || x.props.includes(f.about);
      const when = now.since ? `after shot ${now.since}` : 'at the start';
      const set = (v: string) =>
        patchShot(s, x.id, {
          opens: [...x.opens.filter((o) => o.fact !== f.id), { fact: f.id, value: v }],
        });
      if (open && !same(open.value, now.value))
        push(
          'open:' + f.id,
          `${at} begins with ${f.name} as “${open.value}”, but ${when} it is “${now.value}”.`,
          {
            label: `Begin with “${now.value}”`,
            story: set(now.value),
          }
        );
      else if (!open && (visible || change))
        push(
          'open:' + f.id,
          `${at} doesn’t say how ${f.name} looks at its start. It should be “${now.value}”.`,
          {
            label: `Begin with “${now.value}”`,
            story: set(now.value),
          }
        );
      if (!change) continue;
      const undo = patchShot(s, x.id, { changes: x.changes.filter((c) => c !== change) });
      if (!visible && f.about !== x.place) {
        const inCast = s.cast.some((c) => c.id === f.about);
        push(
          'absent:' + f.id,
          `${at} changes ${f.name}, but ${label(f.about)} isn’t in the shot.`,
          {
            label: s.places.some((p) => p.id === f.about)
              ? 'Remove the change'
              : `Add ${label(f.about)}`,
            story: s.places.some((p) => p.id === f.about)
              ? undo
              : patchShot(
                  s,
                  x.id,
                  inCast ? { cast: [...x.cast, f.about] } : { props: [...x.props, f.about] }
                ),
          }
        );
      }
      if (same(change.value, now.value))
        push('same:' + f.id, `${at} changes ${f.name} to “${change.value}”, but it already is.`, {
          label: 'Remove the change',
          story: undo,
        });
      else if (f.permanent && past.get(f.id)!.some((v) => same(v, change.value)))
        push(
          'back:' + f.id,
          `${at} turns ${f.name} back to “${change.value}”. That can’t be undone in this story.`,
          {
            label: 'Keep it “' + now.value + '”',
            story: undo,
          }
        );
      else {
        past.get(f.id)!.push(now.value);
        state.set(f.id, { value: change.value, since: i + 1 });
      }
    }
    if (x.words && (x.words.match(/\S+/g) ?? []).length > MAX_WORDS)
      push('words', `${at} has too many words to read. Use ${MAX_WORDS} or fewer.`);
    const need = neededFrames(x);
    if (need > x.frames) {
      const fitted = refit(s);
      push(
        'time',
        `${at} is too short for its ${x.line ? 'line' : 'words'}. It needs ${(need / FPS).toFixed(1)} s.` +
          (fitted ? '' : ' Shorten the text.'),
        fitted ? { label: 'Adjust the lengths', story: fitted } : undefined
      );
    }
    // Words that teach someone something can't be spoken before they are read.
    if (
      x.words &&
      x.changes.some((c) => s.facts.find((f) => f.id === c.fact)?.kind === 'knowledge')
    )
      s.shots.slice(0, i).forEach((early, j) => {
        if (early.line && givesAway(early.line.text, x.words))
          issues.push({
            key: early.id + ':early:' + x.id,
            shot: early.id,
            message: `In shot ${j + 1}, ${label(early.line.speaker)} says something only revealed in shot ${i + 1} (“${x.words}”).`,
            fix: { label: 'Remove that line', story: patchShot(s, early.id, { line: null }) },
          });
      });
  });
  const total = s.shots.reduce((a, x) => a + x.frames, 0);
  if (total !== storyFrames(s)) {
    const fitted = refit(s);
    issues.push({
      key: 'total',
      message: `The shots add up to ${(total / FPS).toFixed(1)} s, not ${s.seconds ?? STORY_SECONDS} s.`,
      fix: fitted ? { label: 'Adjust the lengths', story: fitted } : undefined,
    });
  }
  for (const d of [...s.cast, ...s.props])
    if (
      !s.shots.some(
        (x) => x.cast.includes(d.id) || x.props.includes(d.id) || x.line?.speaker === d.id
      )
    )
      issues.push({
        key: 'unused:' + d.id,
        message: `${d.name} never appears in a shot.`,
        fix: { label: `Leave out ${d.name}`, story: removeDesign(s, d.id) },
      });
  return issues;
}
