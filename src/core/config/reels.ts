/**
 * Reels (Phase 1): the fixed rules a reel is built to. Pure values and helpers, shared by the
 * Reel Director, the server actions and the Reels page, so the page shows exactly what is built.
 */

export const REEL_FORMATS = [
  { id: "auto", label: "Auto", hint: "The Director picks the best fit for your brief" },
  { id: "faceless_story", label: "Faceless story", hint: "Hook, B-roll under voiceover, payoff" },
  { id: "top_n", label: "Top N", hint: "Numbered beats, best one last" },
  { id: "product_demo", label: "Product demo", hint: "Problem, product in use, benefits, call to action" },
  { id: "slideshow", label: "Slideshow", hint: "Your photos, cut to the rhythm" },
] as const
export type ReelFormat = (typeof REEL_FORMATS)[number]["id"]
export const REEL_FORMAT_IDS = REEL_FORMATS.map((f) => f.id) as [ReelFormat, ...ReelFormat[]]

export const REEL_LENGTHS = [15, 30, 60] as const
export type ReelLength = (typeof REEL_LENGTHS)[number]

export const REEL_VIBES = ["Bold", "Funny", "Calm", "Luxury", "Hype", "Wholesome"] as const

/** Every reel is vertical 1080×1920. */
export const REEL_ASPECT = "9:16" as const
export const REEL_WIDTH = 1080
export const REEL_HEIGHT = 1920

/**
 * Where text can sit without TikTok, Shorts or Reels covering it: the strictest edge of the three
 * (290 px top, 670 px bottom, 190 px right, 65 px left on 1080×1920).
 */
export const SAFE_ZONE = { left: 65, right: 890, top: 290, bottom: 1250 } as const

export const MAX_REEL_IMAGES = 8
export const MAX_IMAGE_BYTES = 12 * 1024 * 1024
export const IMAGE_EXTS = ["jpg", "jpeg", "png", "webp"] as const
/** A voice note drives the reel's length, so it is capped at the longest reel plus a little room. */
export const MAX_VOICE_SEC = 75
/** The speech model takes files up to 25 MB. */
export const MAX_VOICE_BYTES = 24 * 1024 * 1024
export const VOICE_EXTS = ["mp3", "m4a", "wav", "webm", "ogg", "aac", "mp4"] as const
export const MAX_BRIEF_CHARS = 2000

/** Each shot animates as a 5 s clip and is cut to its own length, so a shot lasts at most 5 s. */
export const CLIP_SECONDS = 5
export const MIN_SHOT_S = 1.5
export const MAX_SHOT_S = CLIP_SECONDS
export const MIN_SHOTS = 3
export const MAX_SHOTS = 16
export const MAX_ON_SCREEN_CHARS = 60

/** How many shots a reel of this length should have: a change about every 3–4 s, within the limits. */
export function shotRange(totalS: number) {
  const min = Math.max(MIN_SHOTS, Math.ceil(totalS / MAX_SHOT_S))
  const max = Math.min(MAX_SHOTS, Math.max(min, Math.floor(totalS / 2.5)))
  return { min, max }
}

/**
 * Scales shot lengths so they add up to exactly `totalS` (the voice note's length, or the chosen
 * length) while each stays within MIN_SHOT_S..MAX_SHOT_S. Rounded to 0.1 s; the last shot absorbs
 * the rounding. Returns null when it can't be done with this many shots.
 */
export function fitShotDurations(durations: number[], totalS: number): number[] | null {
  const n = durations.length
  if (!n || !(totalS > 0)) return null
  if (totalS < n * MIN_SHOT_S - 1e-9 || totalS > n * MAX_SHOT_S + 1e-9) return null
  let out = durations.map((d) => (Number.isFinite(d) && d > 0 ? d : totalS / n))
  // Scale, clamp, and spread what clamping took away over the shots that still have room.
  for (let round = 0; round < 8; round++) {
    const sum = out.reduce((a, b) => a + b, 0)
    out = out.map((d) => Math.min(MAX_SHOT_S, Math.max(MIN_SHOT_S, (d * totalS) / sum)))
    if (Math.abs(out.reduce((a, b) => a + b, 0) - totalS) < 0.001) break
  }
  const rounded = out.map((d) => Math.round(d * 10) / 10)
  const head = rounded.slice(0, -1).reduce((a, b) => a + b, 0)
  const last = Math.round((totalS - head) * 1000) / 1000
  if (last < MIN_SHOT_S - 0.05 || last > MAX_SHOT_S + 0.05) return null
  rounded[n - 1] = Math.min(MAX_SHOT_S, Math.max(MIN_SHOT_S, last))
  return rounded
}

/** Start times (s) for consecutive shots. */
export function shotStarts(durations: number[]) {
  const starts: number[] = []
  let t = 0
  for (const d of durations) { starts.push(Math.round(t * 1000) / 1000); t += d }
  return starts
}

/** What one reel uses up: one image generation per still, and one 5 s clip per shot. */
export function reelUsage(shots: number, videoUnitsPerClip: number) {
  return { images: shots, videoUnits: shots * videoUnitsPerClip }
}

export function fileExt(name: string) {
  return (name.split(".").pop() ?? "").toLowerCase()
}

/** Uploads for reels live in the creator's own folder: {userId}/reels/{uuid}.{ext}. */
export function reelUploadPath(userId: string, ext: string) {
  return `${userId}/reels/${crypto.randomUUID()}.${ext}`
}

export function isOwnReelUpload(path: unknown, userId: string, exts: readonly string[]): path is string {
  if (typeof path !== "string") return false
  const m = path.match(/^([a-f0-9-]{36})\/reels\/[a-f0-9-]{36}\.([a-z0-9]{2,4})$/)
  return Boolean(m && m[1] === userId && exts.includes(m[2]))
}
