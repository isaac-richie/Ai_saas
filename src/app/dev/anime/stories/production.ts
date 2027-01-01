import { z } from 'zod';
import { markersForShot, type Rhythm } from '@/core/services/anime/direction';
import { FPS } from '@/core/services/anime/preflight';
import { drawingStyle, lookOf, sameLook } from '@/core/services/anime/looks';
import type { Character } from '@/core/services/anime/characters';
import { MAX_CAST, type Story } from '@/core/services/anime/story';
import { enabledVideoModels, type KieVideoModelFamily, type VideoModelChoice } from '@/core/config/kie-video-models';
import { currentVoice, lineVoiceSchema, spokenLine } from '@/core/services/anime/line-voice';

/** Pictures one drawing can take. One place is kept for the shot's own opening image. */
const MAX_REFERENCES = 8;

export function productionShots(story: Story, mine: Character[]) {
  const state = new Map(story.facts.map((f) => [f.id, f.start]));
  return story.shots.map((shot, index) => {
    const ids = [...shot.cast, shot.place, ...shot.props];
    const designs = ids.map(
      (id) => [...story.cast, ...story.places, ...story.props].find((d) => d.id === id)!
    );
    const refs: string[] = [];
    const labels: string[] = [];
    const versions: string[] = [];
    const drawn: { name: string; face: string; body: string; extra: string | null }[] = [];
    let blocked = '';
    for (const id of shot.cast) {
      const c = story.cast.find((d) => d.id === id)!;
      if (!c.pin) continue;
      versions.push(c.pin.version);
      const v = mine
        .find((m) => m.id === c.pin?.character)
        ?.versions.find((x) => x.id === c.pin?.version);
      if (!v?.approved || !v.face || !v.body || !sameLook(v.style, story.look)) {
        blocked = 'Check the saved pictures and drawing style for ' + c.name + ' in Cast & world.';
        continue;
      }
      drawn.push({ name: c.name, face: v.face, body: v.body, extra: v.extra ?? null });
    }
    // Everyone's face comes first, then full bodies, then third pictures, until the artist's limit.
    const room = MAX_REFERENCES - 1 - (shot.cast.length - versions.length);
    const sent = new Set(
      [...drawn.map((d) => d.face), ...drawn.map((d) => d.body), ...drawn.map((d) => d.extra)]
        .filter((url, i, all): url is string => Boolean(url) && all.indexOf(url) === i)
        .slice(0, room)
    );
    for (const d of drawn) {
      const both = d.face === d.body;
      const views = [
        [d.face, both ? 'face and outfit' : 'face'],
        [both ? null : d.body, 'full body'],
        [d.extra, 'another view'],
      ].filter(([url]) => url && sent.has(url));
      refs.push(...views.map(([url]) => url!));
      labels.push(d.name + ' (' + views.map(([, label]) => label).join(', ') + ')');
    }
    const facts = story.facts.filter(
      (f) => ids.includes(f.about) || shot.opens.some((o) => o.fact === f.id)
    );
    const opening = facts.map((f) => f.name + ' = ' + state.get(f.id)).join('; ');
    const changes = shot.changes
      .map((c) => {
        state.set(c.fact, c.value);
        return (
          story.facts.find((f) => f.id === c.fact)?.name + ' becomes ' + c.value + ' via ' + c.how
        );
      })
      .join('; ');
    const style = drawingStyle(story.look);
    const look = lookOf(story.look);
    const scene = designs.map((d) => d.name + ': ' + d.look).join('\n');
    const openingPrompt = (pose: string) =>
      [
        (story.aspectRatio === '16:9' ? 'Widescreen 16:9' : 'Portrait 9:16') +
          ' Japanese 2D anime film, one full-bleed opening keyframe. ' +
          style,
        'Draw the instant BEFORE the action. Precise anatomy, structured hair locks, expressive eye lines and consistent facial landmarks. No panels or lettering.',
        look
          ? 'Paint the established location with ' +
            look.background +
            '. Preserve the scripted location and time.'
          : '',
        shot.camera,
        pose,
        scene,
        'Start with: ' + opening,
        labels.length ? 'Match references in order: ' + labels.join(', ') : '',
        shot.words
          ? 'Frame the message clearly. Show ink strokes, no legible letters. Exact text is overlaid in editing.'
          : 'No lettering or captions.',
      ].join('\n');
    const legacyPrompt = openingPrompt(shot.action);
    // Keep old take keys so a prompt upgrade cannot strand paid images.
    const prompt = openingPrompt(
      shot.openingPose || 'Show the starting posture and current state only. Hold before movement.'
    );
    const endPrompt = [
      'Use the final reference as this exact shot’s opening image. Draw ONE closing keyframe, same camera axis, location, anatomy, hair, wardrobe and lighting. No text or panels.',
      style,
      scene,
      shot.camera,
      'Ending pose: ' + (shot.closingPose || shot.action),
      'Final state: ' + facts.map((f) => f.name + ' = ' + state.get(f.id)).join('; '),
      labels.length ? 'Identity references first: ' + labels.join(', ') : '',
    ].join('\n');
    const seconds = +(shot.frames / FPS).toFixed(3);
    // With a voice of their own, the character is filmed without speech and the voice is laid on top.
    const mouthed = Boolean(spokenLine(story, index, mine)?.voice);
    const motionPrompt = (paired: boolean, silent = mouthed) =>
      [
        'Animate from the supplied keyframe. Keep face landmarks, hair silhouette, costume details, props, light and screen direction fixed across the cut. No morphing or camera-axis reversal.',
        look
          ? 'Motion: ' + look.motion + '.'
          : 'Natural weight transfer, anticipation and follow-through.',
        shot.camera,
        paired ? retimeAction(shot.action, shot.frames) : shot.action,
        paired ? retimeAction(changes, shot.frames) : changes,
        'Sound: sync natural movement, footsteps and contact sounds precisely to the action. Keep ambient sound consistent. No music.',
        shot.line?.text
          ? story.cast.find((c) => c.id === shot.line?.speaker)?.name +
            (silent ? ' mouths the words: “' : ' says: “') +
            shot.line.text +
            '”' +
            (silent ? '. Lips move with the words, but no voice, speech or vocal sound is heard.' : '')
          : '',
        shot.words ? 'Keep the message steady for two seconds. No generated text.' : 'No captions.',
        paired
          ? 'Use all five seconds to travel from the exact approved first frame to the supplied last frame. Land on ' +
            (shot.closingPose || 'the final pose') +
            '.'
          : 'Complete action by ' + seconds + ' seconds, then hold.',
      ].join('\n');
    const motion = motionPrompt(false);
    // Choosing a voice must not strand paid takes either, so the key never mentions it.
    const spoken = motionPrompt(false, false);
    return {
      key: JSON.stringify([
        shot.id,
        legacyPrompt,
        spoken,
        versions,
        ...(shot.openingPose || shot.closingPose ? [shot.openingPose, shot.closingPose] : []),
      ]),
      endPrompt,
      pairedMotion: motionPrompt(true),
      prompt,
      motion,
      mouthed,
      refs,
      blocked,
      seconds,
    };
  });
}

const media = z.string().url().startsWith('https://');
export const takeSchema = z.object({
  anchors: z.array(media).max(MAX_CAST).optional(),
  still: media.optional(),
  stillApproved: z.boolean().optional(),
  end: media.optional(),
  endApproved: z.boolean().optional(),
  linkedFrom: media.optional(),
  clip: media.optional(),
  resolution: z.enum(['480p', '720p', '1080p']).optional(),
  approved: z.boolean().optional(),
  /** The clip was filmed without speech. */
  mouthed: z.boolean().optional(),
  voice: lineVoiceSchema.optional().catch(undefined),
  job: z
    .discriminatedUnion('kind', [
      z.object({
        kind: z.literal('still'),
        keepEnd: z.boolean().optional(),
        anchors: z.array(media).max(MAX_CAST).optional(),
        taskId: z.string(),
        ticket: z.string(),
      }),
      z.object({ kind: z.literal('end'), taskId: z.string(), ticket: z.string() }),
      z.object({
        kind: z.literal('clip'),
        resolution: z.enum(['480p', '720p', '1080p']).optional(),
        mouthed: z.boolean().optional(),
        taskId: z.string(),
      }),
    ])
    .optional(),
  error: z.string().optional(),
});
export type Take = z.infer<typeof takeSchema>;
export function finish(t: Take, kind: 'still' | 'end' | 'clip', url: string): Take {
  const anchors =
    kind === 'still' ? (t.job?.kind === 'still' ? t.job.anchors : undefined) : t.anchors;
  const refs = anchors?.length ? { anchors } : {};
  // The line is the same whatever is drawn, so its voice stays.
  const voice = t.voice ? { voice: t.voice } : {};
  if (kind === 'still') {
    const keepEnd = t.job?.kind === 'still' && t.job.keepEnd && t.end;
    return { ...refs, ...voice, still: url, ...(keepEnd ? {end:t.end,endApproved:false} : {}) };
  }
  const base = { ...refs, ...voice, still: t.still, stillApproved: true, linkedFrom: t.linkedFrom };
  if (kind === 'end') return { ...base, end: url, endApproved: false };
  const mouthed = t.job?.kind === 'clip' && t.job.mouthed === true;
  return {
    ...base,
    ...(mouthed ? { mouthed } : {}),
    // A clip that speaks by itself is silenced under the voice; one filmed without speech keeps its sounds.
    ...(t.voice ? { voice: { ...t.voice, own: mouthed } } : {}),
    end: t.end,
    endApproved: t.endApproved,
    clip: url,
    resolution: t.job?.kind === 'clip' ? t.job.resolution : undefined,
  };
}
export function exportProps(story: Story, takes: Take[], mine: Character[] = []) {
  if (
    takes.some(
      (t, i) =>
        (t.end && !t.endApproved) ||
        (t.linkedFrom && (takes[i - 1]?.end !== t.linkedFrom || !takes[i - 1]?.endApproved))
    ) ||
    takes.length !== story.shots.length ||
    !takes.every((t) => t.still && t.stillApproved && t.clip && t.approved && !t.job)
  )
    return null;
  let frames = 0;
  const durationsMs = story.shots.map((s) => {
    const start = Math.round((frames * 1000) / FPS);
    frames += s.frames;
    return Math.round((frames * 1000) / FPS) - start;
  });
  const voices = takes.flatMap((t, shot) => {
    const line = spokenLine(story, shot, mine);
    const v = currentVoice(line, t.voice);
    return v ? [{ shot, name: line!.name, path: v.path, seconds: v.seconds, start: v.start, own: v.own }] : [];
  });
  return {
    ...(voices.length ? { voices } : {}),
    aspectRatio: story.aspectRatio ?? '9:16',
    title: story.title,
    urls: takes.map((t) => t.clip!),
    durationsMs,
    direction: story.shots.map((s, i) => ({ cue: s.cue, paired: !!takes[i].end })),
  };
}

// A recurring character without a saved portrait must have an approved visual anchor.
export function shotAnchors(story: Story, takes: Take[], index: number) {
  const refs = new Map<string, string[]>();
  for (const id of story.shots[index].cast) {
    const design = story.cast.find((c) => c.id === id);
    if (!design || design.pin) continue;
    const first = story.shots.findIndex((s) => s.cast.includes(id));
    if (first === index) continue;
    const take = takes[first];
    if (!take?.stillApproved || !take.still || take.job?.kind === 'still') {
      return {
        blocked:
          'Approve the opening image for ' + design.name + ' in shot ' + (first + 1) + ' first.',
        urls: [],
        instruction: '',
      };
    }
    refs.set(take.still, [...(refs.get(take.still) ?? []), design.name]);
  }
  return {
    blocked: '',
    urls: [...refs.keys()],
    instruction: refs.size
      ? 'Use the last ' +
        refs.size +
        ' reference image(s) for identity and outfit only, in order: ' +
        [...refs.values()].map((names) => names.join(' and ')).join('; ') +
        '. Follow the current action and prop state.'
      : '',
  };
}

export function referenceChanged(take: Take, urls: string[]) {
  return Boolean(take.still && JSON.stringify(take.anchors ?? []) !== JSON.stringify(urls));
}

// Only apply direction to newly requested motion. Editorial timing changes must
// leave paid takes and their approved source drawings available for review.
export function takeMotion(
  story: Story,
  index: number,
  shotPrompt: { motion: string; pairedMotion: string },
  paired: boolean,
  rhythm?: Rhythm
) {
  const shot = story.shots[index];
  const beats = markersForShot(rhythm, story.shots, index);
  const cue = shot.cue;
  if (cue && (cue.impact === 'ink' || cue.impact === 'flare' || cue.sound === 'strike')) {
    // A manually placed hit replaces reference contacts in this cut.
    for (let i = beats.length - 1; i >= 0; i--) if (beats[i].beat === 'contact') beats.splice(i, 1);
    beats.push({ beat: 'contact', frame: cue.frame, at: 0 });
  }
  const timing = beats
    .filter((b) => b.beat !== 'cut')
    .sort((a, b) => a.frame - b.frame)
    .map((b) => {
      const time = paired ? (5 * b.frame) / shot.frames : b.frame / FPS;
      return b.beat + ' at ' + time.toFixed(3) + 's';
    });
  const motion = paired ? shotPrompt.pairedMotion : shotPrompt.motion;
  return [
    'One continuous hand-drawn anime shot. Preserve scale, handedness, weapon ownership and screen sides through movement. No extra cuts.',
    timing.length ? 'Motion timing within this take: ' + timing.join(', ') + '.' : '',
    !paired && shot.closingPose ? 'Finish in this pose before the hold: ' + shot.closingPose : '',
    motion,
  ]
    .filter(Boolean)
    .join('\n');
}

function retimeAction(text: string, frames: number) {
  // A paired clip is played in full. Script timestamps are in the shorter edit.
  return text.replace(
    /\b(\d+(?:\.\d+)?|one|two|three|four|five)\s*(?:seconds?|secs?|s)\b/gi,
    (original, token: string) => {
      const seconds = Number.isNaN(Number(token))
        ? ['one', 'two', 'three', 'four', 'five'].indexOf(token.toLowerCase()) + 1
        : Number(token);
      return seconds <= frames / FPS ? ((seconds * 5 * FPS) / frames).toFixed(3) + 's' : original;
    }
  );
}

export function continuityNotes(story: Story, index: number) {
  const s = story.shots[index];
  return [
    ...story.cast.filter((c) => s.cast.includes(c.id)),
    ...story.props.filter((p) => s.props.includes(p.id)),
  ]
    .map((d) => d.name + ' — ' + d.look)
    .join('\n');
}
export function reviewTimes(frames: number, paired: boolean, hit?: number) {
  const duration = paired ? 5 : frames / FPS;
  const mid = hit === undefined ? duration / 2 : (hit * duration) / frames;
  return [
    ...new Set(
      [0, duration * 0.25, mid, duration * 0.75, duration - 1 / FPS].map(
        (t) => Math.round(t * 1000) / 1000
      )
    ),
  ].sort((a, b) => a - b);
}

export const modes = ['Economy', 'Balanced', 'Cinematic'] as const;
export type Mode = (typeof modes)[number];
export const imageCost = 18;
// Kling 4.5 Preview bills the five generated seconds, even for a shorter edit.
export const clipCost = { '480p': 59, '1080p': 221 };
/** Five seconds with sound on each of the other models, from kie.ai's price pages on 2026-12-29. */
const otherClips: Record<KieVideoModelFamily['id'], { cost: number; resolution?: '720p' | '1080p' }> = {
  kling: { cost: 151, resolution: '1080p' },
  // Kie lists no price for it, so it counts as the dearest clip here and a budget is never passed unseen.
  seedance: { cost: 221 },
  happywan: { cost: 100, resolution: '720p' },
  muse: { cost: 30, resolution: '720p' },
  magi: { cost: 88, resolution: '1080p' },
};
/** What one clip will be made with: Kling 4.5 Preview at the chosen quality, or the model picked instead. */
export function clipPlan(choice: VideoModelChoice, mode: Mode, high: boolean) {
  const family = enabledVideoModels().find((f) => f.id === choice);
  if (family)
    return { model: family.i2vModel, label: family.label, priced: family.id !== 'seedance', quality: undefined, ...otherClips[family.id] };
  const resolution = resolutionFor(mode, high);
  return {
    model: 'kling-4.5-preview/image-to-video',
    label: 'Kling 4.5 Preview',
    priced: true,
    cost: clipCost[resolution],
    quality: resolution,
    resolution,
  };
}
export function resolutionFor(mode: Mode, high: boolean): keyof typeof clipCost {
  return mode === 'Cinematic' || (mode === 'Balanced' && high) ? '1080p' : '480p';
}
export function initialHighlights(story: Story) {
  const weights: number[] = story.shots.map(({ cue }) =>
    cue?.impact === 'flare' || cue?.impact === 'ink'
      ? 3
      : cue?.sound === 'strike'
        ? 2
        : cue?.impact === 'smear'
          ? 1
          : 0
  );
  const max = Math.max(...weights);
  return [max ? weights.indexOf(max) : Math.floor(weights.length / 2)];
}
export function estimateTakes(
  takes: Take[],
  mode: Mode = 'Cinematic',
  high: number[] = [],
  choice: VideoModelChoice = 'auto'
) {
  return takes.reduce(
    (n, t, i) =>
      n +
      (!t.still && t.job?.kind !== 'still' ? imageCost : 0) +
      (!t.clip && t.job?.kind !== 'clip' ? clipPlan(choice, mode, high.includes(i)).cost : 0),
    0
  );
}
