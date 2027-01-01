import { z } from 'zod';
import { collaboration } from './director';

const progress = z.strictObject({
  id: z.uuid(),
  brief: z.string().regex(/^[a-f0-9]{64}$/),
  done: z.array(z.enum(['reels', 'ugc', 'anime', 'voice', 'editor'])).max(5),
});
export const directorChange = z.union([
  z.strictObject({ lessons: collaboration.shape.lessons.unwrap() }),
  z.strictObject({ progress }),
  z.strictObject({ premium: z.boolean() }),
  z.strictObject({ id: z.uuid().nullable() }),
  z.strictObject({ discuss: z.boolean() }),
]);
export type DirectorChange = z.infer<typeof directorChange>;
const cloud = z.strictObject({
  lessons: collaboration.shape.lessons,
  progress: z.array(progress).max(6).optional(),
  premium: z.boolean().optional(),
  id: z.uuid().nullable().optional(),
  discuss: z.boolean().optional(),
});
export type DirectorCloud = z.infer<typeof cloud>;
export function mergeDirector(raw: unknown, change?: DirectorChange): DirectorCloud {
  const previous = cloud.safeParse(raw).data ?? {};
  if (!change) return previous;
  if (!('progress' in change)) return { ...previous, ...change };
  return {
    ...previous,
    progress: [
      change.progress,
      ...(previous.progress ?? []).filter((p) => p.id !== change.progress.id),
    ].slice(0, 6),
  };
}
