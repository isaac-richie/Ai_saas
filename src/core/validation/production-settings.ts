import { z } from "zod"
import { MAX_FILM_SHOTS, MIN_FILM_SHOTS } from "@/core/config/film"
import { KIE_VIDEO_MODEL_FAMILIES, getKieVideoModelFamily, type KieVideoModelFamilyId } from "@/core/config/kie-video-models"
import { findLightingPreset } from "@/core/config/lighting-presets"

/**
 * Frames a longer film can be made in: the shapes Kling 3.0 and Seedance 2.5 both render natively
 * and the editor can export without bars. 4:5 and 21:9 are left out: Kling has neither and the
 * editor has no 21:9 export.
 */
export const FILM_ASPECT_RATIOS = ["16:9", "9:16", "1:1"] as const
export type FilmAspectRatio = (typeof FILM_ASPECT_RATIOS)[number]
export const DEFAULT_FILM_ASPECT_RATIO: FilmAspectRatio = "16:9"

export function isFilmAspectRatio(value: unknown): value is FilmAspectRatio {
  return FILM_ASPECT_RATIOS.includes(value as FilmAspectRatio)
}

export const productionShotSettingsSchema = z.array(z.object({
  model: z.enum(KIE_VIDEO_MODEL_FAMILIES.map((family) => family.id) as [KieVideoModelFamilyId, ...KieVideoModelFamilyId[]]),
  /** The app chose the model for the shot's length, and chooses again when the length changes. */
  auto: z.boolean().optional(),
  durationSeconds: z.number().int(),
  /** The film's frame. Every shot carries the same one; films saved before it existed are 16:9. */
  aspectRatio: z.enum(FILM_ASPECT_RATIOS).optional(),
  /** Optional lighting setup for this shot, from the lighting library. */
  lighting: z.string().max(64).refine(id => Boolean(findLightingPreset(id)), { message: "Choose a lighting setup from the list." }).optional(),
}).refine(shot => {
  const family = getKieVideoModelFamily(shot.model)
  return shot.durationSeconds >= family.minSeconds && shot.durationSeconds <= family.maxSeconds
}, { message: "A shot is longer or shorter than its model can make. Change its length, or choose Auto." })).min(MIN_FILM_SHOTS).max(MAX_FILM_SHOTS)
  .refine(shots => new Set(shots.map(shot => shot.aspectRatio ?? DEFAULT_FILM_ASPECT_RATIO)).size === 1, { message: "Every shot in a film uses the same aspect ratio." })

export type ProductionShotSettings = z.infer<typeof productionShotSettingsSchema>

/**
 * Shot settings as the planning crew reads them: a lighting id becomes the setup written out in
 * words, so the crew can design and write each shot around it.
 */
export function crewShotSettings(settings: ProductionShotSettings | undefined | null) {
  if (!settings) return null
  return settings.map(({ model, durationSeconds, lighting, aspectRatio }) => {
    const preset = findLightingPreset(lighting)
    return { model, durationSeconds, aspectRatio: aspectRatio ?? DEFAULT_FILM_ASPECT_RATIO, ...(preset ? { lightingSetup: `${preset.name}: ${preset.promptTokens}` } : {}) }
  })
}

/** The film's frame from its shot settings: 16:9 for films planned before the choice existed. */
export function filmAspectRatio(settings: { aspectRatio?: string }[] | undefined | null): FilmAspectRatio {
  const first = settings?.[0]?.aspectRatio
  return isFilmAspectRatio(first) ? first : DEFAULT_FILM_ASPECT_RATIO
}
