/**
 * Turns a checked story into the exact plan and rules that reviewAnime already enforces.
 * Plain code: the Director never sets IDs, timing, prices or limits. The plan repeats what each shot
 * claims, while the rules use the state earlier shots really left, so a contradiction still fails here.
 */
import type { AnimePlan, AnimePolicy } from './preflight';
import { drawingStyle } from './looks';
import type { Design } from './projects';
import { storySchema, shotLimits, STORY_ASPECT, READ_FRAMES, STORY_SECONDS, type Story } from './story';

const CLIP_SECONDS = 5;
const RATE = 2;

/** Same text, same version; any edit makes a new one, so a saved design never changes meaning. */
function fingerprint(text: string) {
  const run = (seed: number) => {
    let h = seed;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
    return h.toString(36);
  };
  return run(0x811c9dc5) + run(0x1b873593);
}
const token = (v: string) =>
  'v' + fingerprint(v.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' '));

/** One stable key for a whole story, used to notice edits after approval. */
export function storyKey(s: Story) {
  // Pose and cue edits append keys in a different order than the saved story parser.
  // Use the same order across a reload without changing legacy approval keys.
  const directed = s.shots.some((x) => x.cue || x.openingPose !== undefined || x.closingPose !== undefined);
  const ordered = directed ? storySchema.safeParse(s).data ?? s : s;
  return fingerprint(JSON.stringify({ ...ordered, notes: [] }));
}

export function compileStory(s: Story): {
  plan: AnimePlan;
  policy: AnimePolicy;
  designs: Design[];
} {
  const designs = new Map<string, Design>();
  const assets = new Map<string, AnimePolicy['bible']['assets'][number]>();
  const state = new Map(s.facts.map((f) => [f.id, f.start]));
  const facts = (m: Map<string, string>) => [...m].map(([key, v]) => ({ key, value: token(v) }));
  const initial = facts(state);
  const reference = (id: string, view: Map<string, string>) => {
    const d = [...s.cast, ...s.places, ...s.props].find((x) => x.id === id)!;
    // An object that changes (sealed, then open) needs a separate reference for each state.
    const now = s.facts
      .filter((f) => f.about === id && f.kind !== 'knowledge')
      .map((f) => `${f.name}: ${view.get(f.id)}.`)
      .join(' ');
    const text = `${d.name}. ${d.look} ${now} Style: ${drawingStyle(s.look)}`;
    // New pictures are a new design, even when the words are the same.
    const pinned = s.cast.find((c) => c.id === id)?.pin?.version ?? '';
    const version = `${id}-${fingerprint(text + pinned)}`;
    designs.set(version, { version, description: text.slice(0, 500).trim() });
    assets.set(version, { role: id, version, approved: true });
    return { role: id, version };
  };
  const laws: AnimePolicy['bible']['laws'] = [];
  const beats: AnimePolicy['bible']['beats'] = [];
  let start = 0;
  const shots = s.shots.map((x): AnimePlan['shots'][number] => {
    const ids = [...x.cast, ...x.props, x.place];
    const required = ids.map((id) => reference(id, state));
    const claimed = new Map([...state, ...x.opens.map((o) => [o.fact, o.value] as const)]);
    const references = ids.map((id) => reference(id, claimed));
    const event = x.changes.length || x.words ? 'e_' + x.id : undefined;
    // Each change starts from the real state, and anything it depends on must already be true.
    const must = new Map(x.changes.map((c) => [c.fact, state.get(c.fact)!]));
    for (const need of x.changes.flatMap((c) => c.needs))
      if (!must.has(need.fact)) must.set(need.fact, need.value);
    if (event)
      laws.push({
        event,
        requires: facts(must),
        sets: x.changes.map((c) => ({ key: c.fact, value: token(c.value) })),
        ...(x.words ? { reveal: { text: x.words, minFrames: READ_FRAMES } } : {}),
      });
    beats.push({ shot: x.id, required, event });
    const before = facts(claimed);
    for (const c of x.changes) {
      claimed.set(c.fact, c.value);
      state.set(c.fact, c.value);
    }
    const first = x.id + '-start';
    // Stage 1 has no pictures. This reserves the slot for the still approved later.
    assets.set(first, { role: 'first_' + x.id, version: first, approved: true });
    const end = start + x.frames;
    const shot = {
      id: x.id,
      description: x.action.slice(0, 160).trim(),
      start,
      end,
      before,
      after: facts(claimed),
      event,
      references,
      overlay: x.words ? { text: x.words, start, end } : undefined,
      video: { model: 'simulation', seconds: CLIP_SECONDS, first, references: [] },
    };
    start = end;
    return shot;
  });
  return {
    plan: {
      seconds: s.seconds ?? STORY_SECONDS,
      aspectRatio: s.aspectRatio ?? STORY_ASPECT,
      shots,
    },
    policy: {
      cap: shotLimits(s).max * CLIP_SECONDS * RATE,
      models: [
        {
          id: 'simulation',
          durations: [CLIP_SECONDS],
          rate: RATE,
          endFrame: true,
          maxReferences: 8,
        },
      ],
      bible: { initial, ending: facts(state), laws, assets: [...assets.values()], beats },
    },
    designs: [...designs.values()],
  };
}
