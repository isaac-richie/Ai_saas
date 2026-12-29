/**
 * Music Video (first version): the fixed rules a video is built to. Pure values and helpers, shared by
 * the engine, the server actions and the page, so the price shown is always the price charged.
 */
import { fastTrackUnitsForDuration } from "@/core/config/kie-video-models"

/** Quick lengths. Any length from MIN_SONG_SECONDS to MAX_SONG_SECONDS can be trimmed; one past the maximum is never offered. */
export const MUSIC_LENGTHS = [12, 15, 20, 30, 60, 120, 240] as const
export const lengthLabel = (n: number) => (n === 60 ? "1 minute" : n === 120 ? "2 minutes" : n === MAX_SONG_SECONDS ? "Full song" : `${n} seconds`)
/** A song shorter than this has too little to cut into shots. */
export const MIN_SONG_SECONDS = 12
export const MAX_SONG_SECONDS = 240
/** How much of a longer song is picked to begin with. */
export const START_SONG_SECONDS = 30
/** The database and the export both stop here. */
export const MAX_MUSIC_SHOTS = 60
/** The file the creator picks. Only the chosen part is uploaded, as a WAV of about 10 MB a minute. */
export const MAX_SONG_FILE_BYTES = 50 * 1024 * 1024
export const MAX_SONG_WAV_BYTES = 45 * 1024 * 1024
export const MAX_PICTURE_BYTES = 12 * 1024 * 1024
export const MAX_SCENE_PICTURES = 5
export const MAX_IDEA_CHARS = 600
export const MAX_CAST_PEOPLE = 8
/** Picture models lose count of more people than this. */
export const MAX_IN_SCENE = 4
/** The clothes in the photo, and three more. */
export const MAX_OUTFITS = 4
export const MAX_NAME_CHARS = 24
export const MAX_OUTFIT_CHARS = 120
export const MAX_PLACE_CHARS = 160
/** After this many changes to one picture, starting fresh usually looks better. */
export const MANY_CHANGES = 5
export const MUSIC_ROLES = [
  { id: "lead", label: "Lead singer" }, { id: "second", label: "Second singer" }, { id: "dancer", label: "Dancer" }, { id: "extra", label: "Extra" }, { id: "group", label: "Group" },
] as const
export type MusicRole = (typeof MUSIC_ROLES)[number]["id"]
export const MUSIC_ROLE_IDS = MUSIC_ROLES.map((r) => r.id) as [MusicRole, ...MusicRole[]]
/** How close the camera is. `sings`: the mouth is still easy to see. */
export const MUSIC_SIZES = [
  { id: "close", label: "Close-up", sings: true, scene: "Close-up.", sing: "Tight close-up" },
  { id: "medium", label: "Medium", sings: true, scene: "Medium shot, from the waist up.", sing: "Medium shot from the waist up" },
  { id: "wide", label: "Wide", sings: false, scene: "Wide shot: whole bodies and the place around them.", sing: "" },
  { id: "push", label: "Push in", sings: false, scene: "Medium-wide shot with room for the camera to move closer.", sing: "" },
] as const
export type MusicSize = (typeof MUSIC_SIZES)[number]["id"]
export const MUSIC_SIZE_IDS = MUSIC_SIZES.map((s) => s.id) as [MusicSize, ...MusicSize[]]

/** Shots start and end on tenths of a second, so every cut is a whole frame at 30 fps. */
export const MIN_SHOT_S = 4
export const MAX_SHOT_S = 10
/** The shortest clip the video model makes: a very wordy song, or a cut made by hand. */
export const MIN_CUT_S = 3
/** Extra singing filmed past the cut, so a clip is never a frame short of its place. */
export const SING_TAIL_S = 0.4
/** A cheap first look: whole shots, until about ten seconds are covered. */
export const OPENING_S = 8.5

/**
 * Where the video is filmed and who is there, which is how artists choose one. `look` is the camera, light and
 * colour of every picture; `world` is the places, people and movement the director builds the shots from.
 */
export const MUSIC_STYLES = [
  { id: "block", label: "Block Party", suits: "Afrobeats, dancehall, Latin", look: "Live-action film still, warm late-afternoon sun, saturated orange, cobalt and yellow, natural skin, crisp detail.",
    world: "A lively neighbourhood street party: painted houses, string lights, parked vintage cars, a rooftop, a courtyard. Groups of dancers in bold patterned fashion moving together, neighbours, food stalls. Wide dance shots between closer ones." },
  { id: "club", label: "Club", suits: "Amapiano, house, EDM", look: "Live-action film still inside a dark club, deep red and cobalt blue light, thin haze, light beams, realistic skin with highlights.",
    world: "A packed night venue: the dance floor, a DJ booth, a mirrored corridor, the queue outside, the walk home at dawn. Dancers with footwork, raised hands, silhouettes against the lights." },
  { id: "street", label: "Street", suits: "Hip-hop, rap, drill", look: "Live-action film still, night, hard white headlights and sodium street light, wet reflections, high contrast, low camera angle, wide lens, realistic skin.",
    world: "City blocks at night: a corner shop, a car park, a rooftop, a stairwell, an underpass. Parked cars, a crew standing together, steam and wet asphalt. Low angles and slow walks towards the camera. Never weapons, drugs or violence." },
  { id: "night", label: "Late Night", suits: "R&B, soul, slow songs", look: "Live-action film still, one warm amber lamp against a cool blue night, shallow depth of field, navy, amber and burgundy, soft realistic skin.",
    world: "Intimate late-night places: a lamp-lit flat, a rain-dotted window over the city, a parked car with passing lights, an empty bar, a quiet balcony. One or two people, small gestures, stillness. Tasteful, never explicit." },
  { id: "studio", label: "Colour Studio", suits: "Pop, K-pop, dance-pop", look: "Live-action editorial still in a seamless studio, one bold flat backdrop colour, bright even light, crisp shadows, clean graphic composition, realistic skin.",
    world: "A photo studio with one flat backdrop colour per place: two to four bold colours, simple geometric props, stairs or blocks. Dancers in matching outfits, sharp poses, symmetrical formations." },
  { id: "stage", label: "Live Stage", suits: "Rock, metal, live bands", look: "Live-action film still, hard white backlight through smoke, a warm lamp on the face, film grain, handheld energy, realistic skin.",
    world: "A band playing live: a small stage, a crowded floor, a cramped rehearsal room, backstage, the empty venue. Drummer, guitarist, amps, cables, hands of the crowd, close details of instruments being played." },
  { id: "choir", label: "Choir", suits: "Gospel, worship", look: "Live-action film still, broad shafts of soft morning light through tall windows, light haze, pale stone, wood and deep plum, realistic skin.",
    world: "A church and the life around it: the choir on its risers in matching robes, tall windows, wooden pews, a congregation clapping, an open field at sunrise, hands and faces lifted. Joy, comfort and dignity." },
  { id: "golden", label: "Golden Hour", suits: "Love songs, country, folk", look: "Live-action 35mm film still, low golden sun behind the subject, gentle lens flare, earthy gold and cream, shallow depth of field, realistic skin.",
    world: "Open air near sunset: tall grass, a beach, a country road, a porch, an old pickup truck. Two people in love, family or friends, hands, wind in the grass, simple everyday clothes." },
  { id: "home", label: "Home Video", suits: "Indie, lo-fi, throwbacks", look: "Looks like a late-1990s home camcorder tape: on-camera light, slightly washed warm colour, soft colour bleed, faint scan lines and tape grain, faces still clear, live-action.",
    world: "Ordinary life filmed by a friend: a living-room party, a bedroom, a car ride, a back garden, a corner shop, a playground. Friends laughing and playing up to the camera, imperfect handheld framing. Never a date stamp." },
  { id: "anime", label: "Anime", suits: "Any song", look: "Hand-drawn Japanese 2D animation, clean ink lines, two-tone cel shading, painted backgrounds, expressive light. No 3D rendering, no photographic texture.",
    world: "A drawn world that fits the song: city rooftops, trains, a seaside town, a festival at night, huge skies. Original characters, wind, moving clouds and light." },
] as const
export type MusicStyle = (typeof MUSIC_STYLES)[number]["id"]

/** The first list of looks. Nobody can pick these now, but videos already started keep the look they began with. */
const OLD_LOOKS: Record<string, { look: string; now: MusicStyle }> = {
  cinematic: { look: "Cinematic live-action film still, natural skin, soft directional light, shallow depth of field, rich but realistic colour.", now: "night" },
  neon: { look: "Night scene lit by neon signs and wet reflections, magenta and teal light, live-action film still, realistic skin.", now: "club" },
  dreamy: { look: "Soft hazy light, pastel colour, gentle film grain, floating particles, live-action film still.", now: "golden" },
  seventies: { look: "1970s film still, warm faded colour, orange and brown tones, soft lens glow, visible film grain, live-action, realistic skin.", now: "home" },
  noir: { look: "Black and white film still, hard side light, deep shadows, rich contrast, fine grain, live-action, realistic skin. No colour at all.", now: "stage" },
  underwater: { look: "Underwater scene, deep blue water, drifting light rays, slow floating hair and fabric, small bubbles, live-action film still, realistic skin.", now: "night" },
  wasteland: { look: "Vast desert wasteland, dust haze, abandoned structures, harsh low sun, muted sand and rust colour, live-action film still, realistic skin.", now: "golden" },
}
/** Everything a request may name: a tab left open since before the change still sends an old one. */
export const MUSIC_STYLE_IDS = [...MUSIC_STYLES.map((s) => s.id), ...Object.keys(OLD_LOOKS)] as [string, ...string[]]
/** The style shown on screen, so an old video still has a picture to wait behind. */
export const musicStyle = (style: string) => { const id = OLD_LOOKS[style]?.now ?? style; return MUSIC_STYLES.find((s) => s.id === id) ?? MUSIC_STYLES[0] }
export const musicLook = (style: string) => OLD_LOOKS[style]?.look ?? musicStyle(style).look
/** Null for the old looks, which never had places of their own. */
export const musicWorld = (style: string): string | null => (OLD_LOOKS[style] ? null : musicStyle(style).world)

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
