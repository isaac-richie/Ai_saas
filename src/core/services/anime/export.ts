import { cueSchema, validCue } from './direction';
import { z } from 'zod';
import { ownsReelClipUrl } from '@/core/services/reels/assemble';

import { isOwnVoiceFile } from '@/core/services/speech/takes';
import { STORY_LENGTHS } from './preflight';
import { MAX_STORY_SHOTS, MAX_WORDS, shotLimits, STORY_ASPECT } from './story';

const lettering = z
  .string()
  .trim()
  .max(40)
  .refine((s) => (s.match(/\S+/g) ?? []).length <= MAX_WORDS);

export const animeResolutions = {
  '9:16': ['1080x1920', '2160x3840'],
  '16:9': ['1920x1080', '3840x2160'],
} as const;

const durations = z.array(z.number().min(1000).max(5000)).min(3).max(MAX_STORY_SHOTS);

export function animeExportTiming(input: unknown) {
  const parsed = durations.safeParse(input);
  if (!parsed.success) return null;
  // Allow up to half a millisecond per independently rounded shot.
  const lengths = parsed.data.map(Math.round);
  const total = lengths.reduce((sum, ms) => sum + ms, 0);
  const seconds = STORY_LENGTHS.find((s) => Math.abs(s * 1000 - total) <= lengths.length / 2);
  if (!seconds) return null;
  const { min, max } = shotLimits({ seconds });
  if (lengths.length < min || lengths.length > max) return null;
  let gap = seconds * 1000 - total;
  for (let i = 0; gap && i < lengths.length; i++) {
    const adjusted = Math.max(1000, Math.min(5000, lengths[i] + gap));
    gap -= adjusted - lengths[i];
    lengths[i] = adjusted;
  }
  return gap ? null : { seconds, lengths };
}

const request = z.strictObject({
  title: z.string().trim().min(1).max(200),
  words: z.array(lettering).min(3).max(MAX_STORY_SHOTS).optional(),
  urls: z.array(z.string().max(2048)).min(3).max(MAX_STORY_SHOTS),
  durationsMs: durations,
  direction: z
    .array(z.strictObject({ paired: z.boolean(), cue: cueSchema.optional() }))
    .max(MAX_STORY_SHOTS)
    .optional(),
  voices: z
    .array(
      z.strictObject({
        shot: z.int().min(0),
        name: z.string().trim().min(1).max(80),
        path: z.string().max(200),
        seconds: z.number().positive().max(60),
        start: z.number().min(0).max(5),
        own: z.boolean(),
      })
    )
    .max(MAX_STORY_SHOTS)
    .optional(),
  aspectRatio: z.enum(['9:16', '16:9']).default(STORY_ASPECT),
  resolution: z.enum([...animeResolutions['9:16'], ...animeResolutions['16:9']]),
});

export function animeExportPlan(
  input: unknown,
  userId: string,
  base = process.env.NEXT_PUBLIC_SUPABASE_URL
) {
  const parsed = request.safeParse(input);
  if (!parsed.success) return null;
  const { urls, words, durationsMs, title, resolution, aspectRatio } = parsed.data;
  if (urls.length !== durationsMs.length || (words && words.length !== urls.length)) return null;
  const prefix = base && new URL(base).origin + '/storage/v1/object/public/renders/' + userId + '/';
  if (
    !prefix ||
    urls.some(
      (url) =>
        !ownsReelClipUrl(url, userId, base) ||
        !url.startsWith(prefix) ||
        !/^(?:[\w-]+\/)*[\w-]+\.mp4$/i.test(url.slice(prefix.length))
    )
  )
    return null;
  if (!animeResolutions[aspectRatio].some((value) => value === resolution)) return null;
  const timing = animeExportTiming(durationsMs);
  if (!timing) return null;
  const direction = parsed.data.direction;
  if (
    direction &&
    (direction.length !== urls.length ||
      direction.some(
        (d, i) =>
          (d.paired && timing.lengths[i] < 1250) ||
          (d.cue && !validCue(d.cue, Math.round((timing.lengths[i] * 24) / 1000)))
      ))
  )
    return null;
  const asked = [...(parsed.data.voices ?? [])].sort((a, b) => a.shot - b.shot);
  if (
    asked.some(
      (v, i) => v.shot >= urls.length || v.shot === asked[i - 1]?.shot || !isOwnVoiceFile(v.path, userId) || v.start * 1000 >= timing.lengths[v.shot]
    )
  )
    return null;
  const at = asked.map((v) => timing.lengths.slice(0, v.shot).reduce((sum, ms) => sum + ms, Math.round(v.start * 1000)));
  // A line may carry into the next shot, but never over the next person speaking.
  const voices = asked.map((v, i) => ({
    ...v,
    startMs: at[i],
    endMs: Math.min(at[i] + Math.round(v.seconds * 1000), at[i + 1] ?? Infinity, timing.seconds * 1000),
  }));
  return {
    ...(voices.length ? { voices } : {}),
    ...(direction ? { direction } : {}),
    aspectRatio,
    durationMs: timing.seconds * 1000,
    resolution,
    title,
    hook: '',
    captions: words?.some(Boolean) ?? false,
    shots: urls.map((clipUrl, i) => ({
      clipUrl,
      durationS: timing.lengths[i] / 1000,
      onScreen: words?.[i] ?? '',
    })),
  };
}
