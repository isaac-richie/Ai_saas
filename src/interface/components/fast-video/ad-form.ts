import { enabledVideoModels, maxVideoSeconds, modelForChoice, type KieVideoModelFamilyId } from "@/core/config/kie-video-models"
import { MAX_FILM_SHOTS, MIN_FILM_SHOTS } from "@/core/config/film"
import { DEFAULT_FILM_ASPECT_RATIO, filmAspectRatio, isFilmAspectRatio, type FilmAspectRatio } from "@/core/validation/production-settings"

/** The rules that turn "20 seconds, vertical, with Muse" into what each form can really do. */
export type AdSettings = { aspectRatio: string; durationSeconds: number; modelOverride: KieVideoModelFamilyId | null }
export type Wanted = { seconds?: number; ratio?: string; model?: string }

export const MIN_AD_SECONDS = 5
/** Reference photos go to Seedance unless another model is picked, so its limit applies. */
export const longestAd = (model: string | null) => enabledVideoModels().find((family) => family.id === model)?.maxSeconds ?? maxVideoSeconds()

/** The lengths offered for an ad, always including the one already set. */
export function adLengths(model: string | null, current: number): number[] {
  const max = longestAd(model)
  return [...new Set([5, 8, 10, 15, 20, 25, 30, 45].filter((n) => n <= max).concat(current))].sort((a, b) => a - b)
}

export function fitAdSettings(current: AdSettings, wanted: Wanted, usedModel: (override: KieVideoModelFamilyId | null) => string | null): { settings: AdSettings; note: string } {
  const named = wanted.model === "auto" ? null : enabledVideoModels().find((family) => family.id === wanted.model)?.id
  const modelOverride = named === undefined ? current.modelOverride : named
  const model = usedModel(modelOverride)
  const max = longestAd(model)
  const asked = wanted.seconds ?? current.durationSeconds
  const durationSeconds = Math.max(MIN_AD_SECONDS, Math.min(max, asked))
  const label = enabledVideoModels().find((family) => family.id === model)?.label
  const note = [
    wanted.model && named === undefined ? "That model isn’t switched on, so I kept the one on the page." : "",
    durationSeconds !== asked ? `${label ? `${label} makes` : "One ad can be"} ${MIN_AD_SECONDS} to ${max} seconds, so this is ${durationSeconds}.` : "",
  ].filter(Boolean).join(" ")
  return { settings: { aspectRatio: wanted.ratio ?? current.aspectRatio, durationSeconds, modelOverride }, note }
}

export function planAdsAction(count: number, settings: AdSettings, photos: number, picture: boolean): string {
  const model = enabledVideoModels().find((family) => family.id === settings.modelOverride)?.label
  return `Plan ${count === 1 ? "one UGC ad" : `${count} UGC ads`}, ${settings.durationSeconds} seconds${count === 1 ? "" : " each"}, ${settings.aspectRatio}${model ? `, with ${model}` : ""}${photos ? `, using your ${photos === 1 ? "reference" : `${photos} references`}` : ""}${picture ? ", opening on your Create picture" : ""}`
}

const MOTION_LENGTHS = [10, 15, 20] as const
export type MotionSettings = { lengthS: (typeof MOTION_LENGTHS)[number]; aspect: "16:9" | "9:16" }
const nearest = <T extends number>(options: readonly T[], wanted: number) => options.reduce((best, n) => (Math.abs(n - wanted) < Math.abs(best - wanted) ? n : best), options[0])

export function fitMotionSettings(current: MotionSettings, wanted: Wanted): { settings: MotionSettings; note: string } {
  const lengthS = wanted.seconds ? nearest(MOTION_LENGTHS, wanted.seconds) : current.lengthS
  const aspect = wanted.ratio === "16:9" || wanted.ratio === "9:16" ? wanted.ratio : current.aspect
  return { settings: { lengthS, aspect }, note: [
    wanted.seconds && lengthS !== wanted.seconds ? `Motion ads are 10, 15 or 20 seconds, so this is ${lengthS}.` : "",
    wanted.ratio && wanted.ratio !== aspect ? `Motion ads can’t be ${wanted.ratio}, so this is ${aspect}.` : "",
  ].filter(Boolean).join(" ") }
}

type FilmShot = { model: string; auto?: boolean; durationSeconds: number; lighting?: string; aspectRatio?: FilmAspectRatio }

/** Splits a film length into shots of about ten seconds, in the shape asked for. */
export function fitFilmSettings(current: FilmShot[], wanted: Wanted): { settings: FilmShot[]; note: string } {
  const frame = isFilmAspectRatio(wanted.ratio) ? wanted.ratio : filmAspectRatio(current)
  const framed = (shot: FilmShot): FilmShot => wanted.ratio || shot.aspectRatio ? { ...shot, aspectRatio: frame ?? DEFAULT_FILM_ASPECT_RATIO } : shot
  if (!wanted.seconds) return { settings: current.map(framed), note: "" }
  const total = Math.max(MIN_FILM_SHOTS * 5, Math.min(MAX_FILM_SHOTS * 10, wanted.seconds))
  const count = Math.max(MIN_FILM_SHOTS, Math.min(MAX_FILM_SHOTS, Math.ceil(total / 10)))
  const settings = Array.from({ length: count }, (_, i) => {
    const durationSeconds = Math.floor(total / count) + (i < total % count ? 1 : 0)
    const lighting = (current[i] ?? current[0])?.lighting
    return framed({ model: modelForChoice("auto", { seconds: durationSeconds, exactFrame: true }).id, auto: true, durationSeconds, ...(lighting ? { lighting } : {}), aspectRatio: frame })
  })
  return { settings, note: total !== wanted.seconds ? `A film here runs ${MIN_FILM_SHOTS * 5} seconds to ${MAX_FILM_SHOTS * 10 / 60} minutes, so this is ${total} seconds.` : "" }
}
