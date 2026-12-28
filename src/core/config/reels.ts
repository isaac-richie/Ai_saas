/**
 * Reels (Phase 1): the fixed rules a reel is built to. Pure values and helpers, shared by the
 * Reel Director, the server actions and the Reels page, so the page shows exactly what is built.
 */

/**
 * Genres. `rule` tells the Director how this genre is paced and shot; `look` is added to every still
 * prompt so all frames share the genre's visual style. Ids are stable (saved reels refer to them).
 */
export const REEL_FORMATS = [
  { id: "auto", label: "Auto", hint: "The Director picks the best genre for your brief", rule: "", look: "" },
  { id: "toy_world", label: "3D toy world", hint: "Blocky game-style characters in a tiny town",
    rule: "toy_world: a fast, funny or spooky narrated story starring original blocky 3D game-avatar characters in a miniature toy town. Cut every 0.8 to 1.5 seconds with whip pans, snap zooms, swoops from the sky and scale tricks (a giant character over the tiny town). Short punchy narration with a hook in the first second and a twist at the end. Never use a real game's characters, logos or names.",
    look: "Stylised 3D game render: original blocky toy-like avatar characters built from simple cubes with painted faces, glossy plastic materials, bright saturated colours, a miniature diorama town, soft bright daylight. Not photorealistic." },
  { id: "cartoon", label: "Cartoon", hint: "Animated-film characters, big feelings",
    rule: "cartoon: a short animated story with expressive original characters. Big emotions and clear reactions, a simple setup, a funny or heartwarming turn, 2 to 3 second shots with playful camera moves, ending on a payoff.",
    look: "Stylised 3D animated feature-film still: expressive original cartoon characters with big eyes and soft rounded shapes, warm vibrant colours, soft global illumination. Not photorealistic." },
  { id: "anime", label: "Anime", hint: "Dramatic 2D anime moments",
    rule: "anime: a dramatic 2D anime moment with original characters. Wind in the hair, close-ups on eyes, speed lines and sweeping skies; 1.5 to 3 second cuts building to one powerful final frame with a short line on screen.",
    look: "2D anime key-frame illustration: clean line art, cel shading, vivid painted sky, dramatic lighting, original characters. Not photorealistic." },
  { id: "micro_drama", label: "Micro drama", hint: "A tense moment, a twist, a cliffhanger",
    rule: "micro_drama: an original two-to-three character scene. Open mid-conflict, cut between tight close-ups and reactions every 1.5 to 2.5 seconds, escalate, and end on a twist or cliffhanger line. On-screen text reads like subtitles or an inner thought.",
    look: "Cinematic drama still, moody contrast, shallow depth of field, close framing on faces and hands." },
  { id: "short_film", label: "Trailer", hint: "Wide worlds, rising tension, a title card",
    rule: "short_film: a trailer for an original story. Start with a wide establishing shot, build tension with faster cuts, show the stakes, and end on a title-card shot (empty frame for the title) with the title as on-screen text.",
    look: "Anamorphic film still, epic composition, dramatic lighting, film grain." },
  { id: "product_demo", label: "Product ad", hint: "Hero shots, benefits, a call to action",
    rule: "product_demo: the problem in the first shot, then the product as the hero in clean shots and in use, one benefit per shot, and a call to action last. Keep the product identical in every shot.",
    look: "Premium commercial product photography, clean set, soft studio light, crisp detail." },
  { id: "brand_film", label: "Brand film", hint: "Slow, emotional, mood first",
    rule: "brand_film: a mood piece about what the brand stands for. Longer, slower shots of 3 to 5 seconds, people and textures over product, few words on screen, ending on one line that sums up the feeling.",
    look: "Warm documentary-style film still, natural light, candid moments, soft colour grade." },
  { id: "explainer", label: "Explainer", hint: "Problem, three steps, the result",
    rule: "explainer: state the problem, explain the idea in clear numbered steps with one visual metaphor per step, and finish with the result. On-screen text carries each step.",
    look: "Clean, bright illustrative frame with simple shapes and a clear single subject." },
  { id: "real_estate", label: "Real estate", hint: "Room by room, with the key features",
    rule: "real_estate: a property tour. Exterior or best view first, then room by room with smooth gliding camera moves, one feature per shot on screen, and a closing shot for the call to action. Never invent a price or address.",
    look: "Architectural interior photography, wide angle, bright natural light, styled and tidy." },
  { id: "travel", label: "Travel", hint: "Places, moments, the feeling of being there",
    rule: "travel: a sense-of-place montage. Mix wide landscapes, close details (food, hands, textures) and moving POV shots, with quick 1.5 to 3 second cuts and place names or tips on screen.",
    look: "Vivid travel photography, golden-hour light, rich colour, sense of scale." },
  { id: "top_n", label: "Top N", hint: "Numbered beats, best one last",
    rule: "top_n: numbered beats counting toward the best item last; each number gets its own visual.", look: "" },
  { id: "faceless_story", label: "Faceless story", hint: "Hook, B-roll under voiceover, payoff",
    rule: "faceless_story: B-roll that illustrates a narrated story, with no presenter; hook, build-up, payoff.", look: "" },
  { id: "slideshow", label: "Slideshow", hint: "Your photos, cut to the rhythm",
    rule: "slideshow: the creator's photos in a sensible order.", look: "" },
] as const
export type ReelFormat = (typeof REEL_FORMATS)[number]["id"]
export function reelGenre(id: string | null | undefined) {
  return REEL_FORMATS.find((f) => f.id === id) ?? REEL_FORMATS[0]
}
export const REEL_FORMAT_IDS = REEL_FORMATS.map((f) => f.id) as [ReelFormat, ...ReelFormat[]]

export const REEL_LENGTHS = [15, 30, 60] as const
export type ReelLength = (typeof REEL_LENGTHS)[number]

export const REEL_VIBES = ["Bold", "Funny", "Calm", "Luxury", "Hype", "Wholesome"] as const

/** Average narration pace at normal speed, used to set the speaking speed so the voice fits the reel. */
export const NARRATION_WORDS_PER_S = 2.6
export function narrationSpeed(script: string, targetS: number) {
  const words = script.trim().split(/\s+/).filter(Boolean).length
  if (!words || !(targetS > 0)) return 1
  const speed = words / NARRATION_WORDS_PER_S / targetS
  return Math.round(Math.min(1.2, Math.max(0.85, speed)) * 100) / 100
}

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
/** The largest photo that can be picked. Anything over 10 MB is made smaller before it is sent. */
export const MAX_IMAGE_BYTES = 50 * 1024 * 1024
export const IMAGE_EXTS = ["jpg", "jpeg", "png", "webp"] as const
/** A reel to copy the format of: its hook, pacing, captions and look (never its words or people). */
export const REFERENCE_VIDEO_EXTS = ["mp4", "mov", "webm", "m4v"] as const
export const MAX_REFERENCE_VIDEO_BYTES = 60 * 1024 * 1024
/** Only the first minute is studied: that's where a reel's format shows. */
export const REFERENCE_STUDY_S = 60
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

const TYPE_EXT: Record<string, string> = {
  "audio/mpeg": "mp3", "audio/mp3": "mp3", "audio/mp4": "m4a", "audio/x-m4a": "m4a", "audio/aac": "aac", "audio/wav": "wav", "audio/x-wav": "wav",
  "audio/webm": "webm", "audio/ogg": "ogg", "video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm", "video/x-m4v": "m4v",
}
/** The allowed extension for a sound or video file, from its name or else its type; null if we can't take it. */
export function allowedExt(file: { name: string; type: string }, exts: readonly string[]): string | null {
  const named = fileExt(file.name)
  if (exts.includes(named)) return named
  const typed = TYPE_EXT[file.type.split(";")[0].trim().toLowerCase()]
  return typed && exts.includes(typed) ? typed : null
}

// ── Pictures named in the brief: @Image1 is the first picture, @Image2 the second ──
const IMAGE_TAG = /@image\s?(\d+)(?![\p{L}\p{N}])/giu
export const imageTag = (index: number) => `@Image${index + 1}`

/** Why the brief's tags can't be used, or null. */
export function imageTagProblem(brief: string, count: number): string | null {
  for (const m of brief.matchAll(IMAGE_TAG)) {
    if (Number(m[1]) < 1 || Number(m[1]) > count) return `@Image${m[1]} doesn't match a picture you added. Add it, or change the tag.`
  }
  return null
}
/** The brief as the Director reads it. */
export function withoutImageTags(brief: string) {
  return brief.replace(IMAGE_TAG, (_, n) => `image ${n}`)
}
/** Keeps every tag on its own picture after picture `removed` (from 0) is taken away. */
export function retagBrief(brief: string, removed: number) {
  let dropped = false
  const text = brief.replace(IMAGE_TAG, (tag, d) => {
    const n = Number(d)
    if (n === removed + 1) { dropped = true; return "" }
    return n > removed + 1 ? imageTag(n - 2) : tag
  })
  return { brief: dropped ? text.replace(/ {2,}/g, " ").replace(/ +([.,!?])/g, "$1").trim() : text, dropped }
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
