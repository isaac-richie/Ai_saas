import { z } from 'zod';

export const FPS = 24;
const id = z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/);
const frame = z.int().min(0).max(1440);
const binding = z.strictObject({ role: id, version: id });
const bindings = z.array(binding).max(32);
const text = z.string().trim().min(1).max(160);
const fact = z.strictObject({ key: id, value: id });
const facts = z.array(fact).max(32);
const law = z.strictObject({
  event: id,
  requires: facts,
  sets: facts,
  reveal: z.strictObject({ text, minFrames: frame.positive() }).optional(),
});
const bible = z.strictObject({
  initial: facts,
  ending: facts,
  laws: z.array(law).max(64),
  assets: z.array(z.strictObject({ role: id, version: id, approved: z.boolean() })).max(128),
  // The approved breakdown, separate from the Director's proposed shot list.
  beats: z
    .array(
      z.strictObject({
        shot: id,
        required: bindings,
        event: id.optional(),
      })
    )
    .min(1)
    .max(60),
});
const shot = z.strictObject({
  id,
  description: text,
  start: frame,
  end: frame,
  before: facts,
  after: facts,
  event: id.optional(),
  references: bindings,
  overlay: z.strictObject({ text, start: frame, end: frame }).optional(),
  video: z.strictObject({
    model: id,
    seconds: z.int().positive().max(60),
    first: id.optional(),
    last: id.optional(),
    references: z.array(id).max(32),
  }),
});
export const STORY_LENGTHS = [15, 30, 45, 60] as const;
export const animePlanSchema = z.strictObject({
  seconds: z.literal(STORY_LENGTHS),
  aspectRatio: z.enum(['16:9', '9:16']).optional(),
  shots: z.array(shot).min(1).max(60),
});
const policy = z.strictObject({
  bible,
  cap: z.int().nonnegative(),
  // Integer units only. Rates are supplied by the caller, never inferred from prompts.
  models: z
    .array(
      z.strictObject({
        id,
        durations: z.array(z.int().positive().max(60)).min(1).max(60),
        rate: z.int().positive().max(1000000),
        endFrame: z.boolean(),
        maxReferences: z.int().min(0).max(32),
      })
    )
    .min(1)
    .max(32),
});
export type AnimePlan = z.infer<typeof animePlanSchema>;
export type AnimePolicy = z.infer<typeof policy>;
type Issue = { code: string; message: string; shot?: string };
type Quote = { sourceSeconds: number; units: number };
export type Review = { ready: boolean; issues: Issue[]; quote: Quote | null };

function repeats(keys: string[]) {
  return new Set(keys).size !== keys.length;
}
type Facts = z.infer<typeof facts>;
function mapFacts(values: Facts) {
  return new Map(values.map((f) => [f.key, f.value]));
}
function matches(state: Map<string, string>, values: Facts) {
  return !repeats(values.map((f) => f.key)) && values.every((f) => state.get(f.key) === f.value);
}

// Pure offline check. Re-run with server-owned rules and rates before any future reservation.
export function reviewAnime(input: unknown, approved: unknown): Review {
  const parsed = animePlanSchema.safeParse(input),
    config = policy.safeParse(approved);
  if (!parsed.success || !config.success) {
    const problem = (!parsed.success ? parsed : config).error?.issues[0];
    return {
      ready: false,
      quote: null,
      issues: [
        {
          code: 'invalid',
          message: 'Check ' + (problem?.path.join('.') || 'input') + '. ' + problem?.message,
        },
      ],
    };
  }
  const { shots, seconds } = parsed.data;
  const { bible: b, models, cap } = config.data;
  const issues: Issue[] = [];
  const flag = (code: string, message: string, shot?: string) =>
    issues.push({ code, message, shot });
  const state = mapFacts(b.initial);
  const assets = new Map(b.assets.map((a) => [a.version, a]));
  if (
    repeats(b.initial.map((f) => f.key)) ||
    repeats(b.ending.map((f) => f.key)) ||
    repeats(b.laws.map((l) => l.event)) ||
    repeats(b.assets.map((a) => a.version)) ||
    repeats(b.beats.map((a) => a.shot)) ||
    repeats(models.map((m) => m.id)) ||
    b.laws.some((l) =>
      [l.requires, l.sets].some(
        (list) => repeats(list.map((f) => f.key)) || list.some((f) => !state.has(f.key))
      )
    ) ||
    b.beats.some((beat) => repeats(beat.required.map((r) => r.role)))
  )
    flag('conflict', 'Resolve duplicate or conflicting rules, assets or model definitions.');
  if (shots.length !== b.beats.length || shots.some((s, i) => s.id !== b.beats[i]?.shot))
    flag('order', 'Restore the approved shot order or approve a new breakdown.');
  let next = 0,
    sourceSeconds = 0,
    units = 0,
    priced = true;
  for (const s of shots) {
    const error = (code: string, message: string) => flag(code, message, s.id);
    const beat = b.beats.find((item) => item.shot === s.id);
    const v = s.video;
    if (s.start !== next || s.end <= s.start || s.end - s.start > v.seconds * FPS)
      error('timing', 'Check for a gap, overlap or a cut longer than the source.');
    next = s.end;
    if (
      repeats(s.references.map((r) => r.role)) ||
      s.references.some((r) => {
        const asset = assets.get(r.version);
        return !asset?.approved || asset.role !== r.role;
      })
    )
      error('asset', 'Use an approved version for each reference role.');
    if (s.references.length > 8)
      error('capacity', 'Split the composition. A still accepts up to eight references.');
    for (const required of beat?.required ?? []) {
      if (!s.references.some((r) => r.role === required.role && r.version === required.version))
        error('lock', 'Restore ' + required.role + ' to ' + required.version + '.');
    }
    if (state.size !== s.before.length || !matches(state, s.before))
      error('before', 'The opening state does not match the preceding story beat.');
    const rule = b.laws.find((l) => l.event === s.event);
    if (s.event !== beat?.event || (s.event && !rule))
      error('event', 'Use the approved story event.');
    if (rule) {
      if (!matches(state, rule.requires))
        error('condition', 'The story does not yet allow ' + rule.event + '.');
      else for (const f of rule.sets) state.set(f.key, f.value);
      if (
        rule.reveal &&
        (!s.overlay ||
          s.overlay.text !== rule.reveal.text ||
          s.overlay.end - s.overlay.start < rule.reveal.minFrames)
      )
        error(
          'reveal',
          'Show “' + rule.reveal.text + '” for at least ' + rule.reveal.minFrames + ' frames.'
        );
    }
    if (
      s.overlay &&
      (s.overlay.start < s.start || s.overlay.end > s.end || s.overlay.end <= s.overlay.start)
    )
      error('overlay', 'Keep the full message inside this shot.');
    if (state.size !== s.after.length || !matches(state, s.after))
      error('after', 'The closing state contradicts the story rules.');
    const m = models.find((model) => model.id === v.model);
    if (!m || !m.durations.includes(v.seconds)) {
      error('rate', 'No approved rate for this model and duration.');
      priced = false;
    } else {
      sourceSeconds += v.seconds;
      units += m.rate * v.seconds;
      if (v.references.length > m.maxReferences || (!m.endFrame && v.last))
        error('unsupported', 'The model cannot accept these inputs.');
    }
    if (v.first ? v.references.length > 0 : v.last || !v.references.length)
      error(
        'mode',
        'Choose a starting frame or reference guidance. Use an end frame only with a start.'
      );
    for (const [version, role] of [
      [v.first, 'first'],
      [v.last, 'last'],
    ] as const) {
      if (!version) continue;
      const asset = assets.get(version);
      if (!asset?.approved || asset.role !== role + '_' + s.id)
        error('frame', 'Select an approved ' + role + ' frame for this shot.');
    }
    if (
      !v.first &&
      (repeats(v.references) ||
        v.references.length !== s.references.length ||
        s.references.some((r) => !v.references.includes(r.version)))
    )
      error('guidance', 'Video references must match the approved shot references.');
  }
  if (next !== seconds * FPS) flag('runtime', 'The edit must end at frame ' + seconds * FPS + '.');
  if (!matches(state, b.ending)) flag('ending', 'The episode ends in the wrong story state.');
  if (priced && units > cap)
    flag(
      'budget',
      'The source footage exceeds the approved video budget by ' + (units - cap) + ' units.'
    );
  return { ready: issues.length === 0, issues, quote: priced ? { sourceSeconds, units } : null };
}
