import { z } from 'zod';
import { animePlanSchema, FPS, type AnimePlan } from './preflight';
import { platformSeven, pilotDesigns } from './platform-seven';
import { STUDIO_VOICE_IDS } from '@/core/config/voices';

export const animeDraft = z
  .strictObject({
    story: z.string().max(1500),
    voice: z.enum(STUDIO_VOICE_IDS),
    dialogue: z.string().max(400),
    plan: animePlanSchema,
    designs: z.array(z.string().max(500)).length(pilotDesigns.length),
  })
  .refine(
    (d) =>
      d.plan.seconds === 15 &&
      d.plan.shots.map((s) => s.id).join('/') ===
        platformSeven()
          .shots.map((s) => s.id)
          .join('/')
  );
export type Draft = z.infer<typeof animeDraft>;
export function initialDraft(): Draft {
  return {
    story:
      'Maya finds a sealed note under her cup. The letter sends her racing through the rain toward the last train.',
    voice: 'stefanie',
    dialogue: 'Platform seven. Midnight. I can still make it.',
    plan: platformSeven(),
    designs: pilotDesigns.map((d) => d.description),
  };
}
// A cut moves both neighbours together. Preserve source limits, one second of motion,
// and a full-shot overlay for the letter insert.
export function cutBounds(plan: AnimePlan, i: number) {
  const a = plan.shots[i],
    b = plan.shots[i + 1];
  return {
    min: Math.max(a.start + (a.overlay ? 48 : FPS), b.end - b.video.seconds * FPS),
    max: Math.min(a.start + a.video.seconds * FPS, b.end - (b.overlay ? 48 : FPS)),
  };
}
export function moveCut(plan: AnimePlan, i: number, frame: number): AnimePlan {
  const { min, max } = cutBounds(plan, i);
  if (!Number.isInteger(frame) || frame < min || frame > max) return plan;
  return {
    ...plan,
    shots: plan.shots.map((shot, j) => {
      if (j !== i && j !== i + 1) return shot;
      const range = j === i ? { start: shot.start, end: frame } : { start: frame, end: shot.end };
      return {
        ...shot,
        ...range,
        overlay: shot.overlay ? { ...shot.overlay, ...range } : undefined,
      };
    }),
  };
}
