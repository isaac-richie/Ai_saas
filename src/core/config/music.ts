/**
 * Music Video (first version): the fixed rules a video is built to. Pure values and helpers, shared by
 * the engine, the server actions and the page, so the price shown is always the price charged.
 */
import { fastTrackUnitsForDuration } from "@/core/config/kie-video-models"

export const MUSIC_LENGTHS = [30, 60, 120, 240] as const
/** The longest is offered as "Full song": the whole song, up to four minutes of it. */
export const lengthLabel = (n: number) => (n === 60 ? "1 minute" : n === 120 ? "2 minutes" : n === MAX_SONG_SECONDS ? "Full song" : `${n} seconds`)
export type MusicLength = (typeof MUSIC_LENGTHS)[number]
/** A song shorter than this has too little to cut into shots. */
export const MIN_SONG_SECONDS = 12
export const MAX_SONG_SECONDS = 240
/** The database and the export both stop here. */
export const MAX_MUSIC_SHOTS = 60
/** The file the creator picks. Only the chosen part is uploaded, as a WAV of about 10 MB a minute. */
export const MAX_SONG_FILE_BYTES = 50 * 1024 * 1024
export const MAX_SONG_WAV_BYTES = 45 * 1024 * 1024
export const MAX_PICTURE_BYTES = 12 * 1024 * 1024
export const MAX_SCENE_PICTURES = 5
export const MAX_IDEA_CHARS = 600

/** Shots start and end on tenths of a second, so every cut is a whole frame at 30 fps. */
export const MIN_SHOT_S = 4
export const MAX_SHOT_S = 10
/** Extra singing filmed past the cut, so a clip is never a frame short of its place. */
export const SING_TAIL_S = 0.4

export const MUSIC_STYLES = [
  { id: "cinematic", label: "Cinematic", look: "Cinematic live-action film still, natural skin, soft directional light, shallow depth of field, rich but realistic colour." },
  { id: "neon", label: "Neon night", look: "Night scene lit by neon signs and wet reflections, magenta and teal light, live-action film still, realistic skin." },
  { id: "anime", label: "Anime", look: "Hand-drawn anime illustration, clean ink lines, painted backgrounds, expressive light." },
  { id: "dreamy", label: "Dreamy", look: "Soft hazy light, pastel colour, gentle film grain, floating particles, live-action film still." },
  { id: "seventies", label: "Seventies", look: "1970s film still, warm faded colour, orange and brown tones, soft lens glow, visible film grain, live-action, realistic skin." },
  { id: "noir", label: "Black and white", look: "Black and white film still, hard side light, deep shadows, rich contrast, fine grain, live-action, realistic skin. No colour at all." },
  { id: "underwater", label: "Underwater", look: "Underwater scene, deep blue water, drifting light rays, slow floating hair and fabric, small bubbles, live-action film still, realistic skin." },
  { id: "wasteland", label: "Wasteland", look: "Vast desert wasteland, dust haze, abandoned structures, harsh low sun, muted sand and rust colour, live-action film still, realistic skin." },
] as const
export type MusicStyle = (typeof MUSIC_STYLES)[number]["id"]
export const MUSIC_STYLE_IDS = MUSIC_STYLES.map((s) => s.id) as [MusicStyle, ...MusicStyle[]]
export const musicLook = (style: string) => (MUSIC_STYLES.find((s) => s.id === style) ?? MUSIC_STYLES[0]).look

/** The shape of the whole video. Every video saved before there was a choice is vertical. */
export const MUSIC_SHAPES = [
  { id: "9:16", label: "Vertical", hint: "TikTok, Reels, Shorts", resolution: "1080x1920", words: "Vertical 9:16 frame." },
  { id: "16:9", label: "Widescreen", hint: "YouTube", resolution: "1920x1080", words: "Widescreen 16:9 frame." },
  { id: "1:1", label: "Square", hint: "Feeds", resolution: "1080x1080", words: "Square 1:1 frame." },
] as const
export type MusicShape = (typeof MUSIC_SHAPES)[number]["id"]
export const MUSIC_SHAPE_IDS = MUSIC_SHAPES.map((s) => s.id) as [MusicShape, ...MusicShape[]]
export const musicShape = (shape?: string | null) => MUSIC_SHAPES.find((s) => s.id === shape) ?? MUSIC_SHAPES[0]

/** What the singer does. */
export const MUSIC_MODES = [
  { id: "mix", label: "Both", hint: "Singing to camera, with scenes between" },
  { id: "performance", label: "Performance", hint: "Sings to camera whenever there are words" },
  { id: "story", label: "Story", hint: "Plays the lead and never sings" },
] as const
export type MusicMode = (typeof MUSIC_MODES)[number]["id"]
export const MUSIC_MODE_IDS = MUSIC_MODES.map((m) => m.id) as [MusicMode, ...MusicMode[]]
export const musicMode = (mode?: string | null): MusicMode => MUSIC_MODES.find((m) => m.id === mode)?.id ?? "mix"

/** A fair guess before anything is planned: shots average six seconds, and each is one picture. */
export function musicEstimate(seconds: number) {
  const shots = Math.max(1, Math.round(seconds / 6))
  return { shots, units: shots * clipUnits(6) }
}

/** Models that sing to real audio. The singing test picks the winner; MUSIC_SING_MODEL switches it without a rebuild. */
export const SING_MODELS = ["kling/ai-avatar-pro", "kling/ai-avatar-standard", "infinitalk/from-audio"] as const
export function singModel(env: Record<string, string | undefined> = process.env): (typeof SING_MODELS)[number] {
  return SING_MODELS.find((m) => m === env.MUSIC_SING_MODEL?.trim()) ?? SING_MODELS[0]
}

/** On outside production; the live site needs NEXT_PUBLIC_MUSIC_VIDEO=true. */
export function musicVideoOn(env: Record<string, string | undefined> = process.env) {
  if (env.NEXT_PUBLIC_MUSIC_VIDEO === "true") return true
  if (env.NEXT_PUBLIC_MUSIC_VIDEO === "false") return false
  return env.VERCEL_ENV ? env.VERCEL_ENV !== "production" : env.NODE_ENV !== "production"
}

const KEEP_DAYS = 30
/** Days a music video is kept after it was last opened. MUSIC_KEEP_DAYS changes it (7 to 365); "off" keeps them. */
export function musicKeepDays(env: Record<string, string | undefined> = process.env): number | null {
  const set = env.MUSIC_KEEP_DAYS?.trim().toLowerCase()
  if (set === "off") return null
  return set && /^\d+$/.test(set) && Number(set) >= 7 && Number(set) <= 365 ? Number(set) : KEEP_DAYS
}
export const DAY_MS = 24 * 60 * 60_000

export const clipUnits = (seconds: number) => fastTrackUnitsForDuration(seconds)

/** Everything the creator uploads: `{userId}/{uuid}.wav|jpg` in the private references bucket. */
export function isOwnMusicFile(path: unknown, userId: string, ext: "wav" | "jpg"): path is string {
  return typeof path === "string" && path.startsWith(`${userId}/`) && new RegExp(`^[0-9a-f-]{36}/[0-9a-f-]{36}\\.${ext}$`).test(path)
}
