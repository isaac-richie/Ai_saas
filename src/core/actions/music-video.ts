"use server"

import { KIE_VIDEO_MODEL_FAMILIES, type VideoModelChoice } from "@/core/config/kie-video-models"
import { randomUUID } from "crypto"
import { z } from "zod"
import { createClient } from "@/infrastructure/supabase/server"
import { getOrCreateTimeline } from "@/core/actions/timeline"
import { DAY_MS, MAX_CAST_PEOPLE, MAX_IDEA_CHARS, MAX_MUSIC_SHOTS, MAX_SCENE_PICTURES, MUSIC_MODE_IDS, MUSIC_ROLE_IDS, MUSIC_SHAPE_IDS, MUSIC_SIZE_IDS, MUSIC_STYLES, MUSIC_STYLE_IDS, isOwnMusicFile, musicKeepDays, musicShape, musicVideoOn, type MusicStyle } from "@/core/config/music"
import { BETA_LOCKED_MESSAGE, hasBetaAccess } from "@/core/services/beta-access"
import { canCreateProject } from "@/core/services/billing"
import { kieCallbackUrl } from "@/core/services/kie-callback"
import { buildMusicTimeline } from "@/core/services/music/assemble"
import type { Voice } from "@/core/services/music/phrases"
import type { SceneCommand } from "@/core/services/music/cast"
import { cutsOf, type ShotEdit } from "@/core/services/music/edit"
import { KEEP } from "@/core/services/music/revise"
import { MusicError, currentClip, musicView, type MusicEngine, type MusicView } from "@/core/services/music/engine"
import { FACE_INSTRUCTIONS, FACE_PHOTO, MAX_FACE_PHOTO_CHARS, faceProblem, faceSchema, type FaceProblem } from "@/core/services/music/face"
import { liveMusicEngine, musicReady } from "@/core/services/music/live"
import { realPersonProblem } from "@/core/services/reels/director"
import { openAiDirectorModel } from "@/core/services/reels/openai-model"
import { checkRateLimit } from "@/core/utils/security/rate-limit"

/** Music Video's server actions. The rules live in the engine; these check who is asking and what they sent. */

export type MusicReply = { view: MusicView; error?: string } | { view?: undefined; error: string }
type Db = Awaited<ReturnType<typeof createClient>>
type Ctx = { db: Db; userId: string; engine: MusicEngine }

async function open(): Promise<Ctx | { error: string }> {
  if (!musicVideoOn()) return { error: "Music Video isn't open yet." }
  const db = await createClient()
  const { data: { user } } = await db.auth.getUser()
  if (!user) return { error: "Please sign in again." }
  if (!(await hasBetaAccess(user.email))) return { error: BETA_LOCKED_MESSAGE }
  if (!musicReady()) return { error: "Music Video isn't set up on this server yet." }
  return { db, userId: user.id, engine: liveMusicEngine({ db, userId: user.id }, await kieCallbackUrl()) }
}

const said = (e: unknown) => {
  if (e instanceof MusicError) return e.message
  console.error("[music]", e instanceof Error ? e.message : e)
  return "Something went wrong. Try again."
}

/** Does one thing, then always answers with the video as it now stands. */
async function change(id: unknown, limit: [string, number] | null, work: (c: Ctx, id: string) => Promise<unknown>): Promise<MusicReply> {
  const parsed = z.string().uuid().safeParse(id)
  if (!parsed.success) return { error: "That music video wasn't found." }
  let ctx: Ctx | { error: string }
  try { ctx = await open() } catch (e) { return { error: said(e) } }
  if ("error" in ctx) return ctx
  const c = ctx
  let error: string | undefined
  if (limit && !checkRateLimit(`music-${limit[0]}:${c.userId}`, { max: limit[1], windowMs: 60_000 }).allowed) error = "Please wait a moment and try again."
  else try { await work(c, parsed.data) } catch (e) { error = said(e) }
  try { return { view: await musicView(await c.engine.load(c.userId, parsed.data), c.engine.link), ...(error ? { error } : {}) } } catch (e) { return { error: error ?? said(e) } }
}

const createSchema = z.object({
  songPath: z.string(), singer: z.string().nullable(), scenes: z.array(z.string()).max(MAX_SCENE_PICTURES),
  style: z.enum(MUSIC_STYLE_IDS), shape: z.enum(MUSIC_SHAPE_IDS).default("9:16"), mode: z.enum(MUSIC_MODE_IDS).default("mix"), idea: z.string().trim().max(MAX_IDEA_CHARS),
  section: z.object({ start: z.number().min(0).max(36_000), end: z.number().min(0).max(36_000) }).optional(),
  model: z.enum(["auto", ...KIE_VIDEO_MODEL_FAMILIES.map((family) => family.id)] as [VideoModelChoice, ...VideoModelChoice[]]).default("auto"),
  songRights: z.literal(true), photoRights: z.boolean(),
})

export async function createMusicVideo(input: unknown): Promise<MusicReply> {
  const parsed = createSchema.safeParse(input)
  if (!parsed.success) return { error: "Check your song and pictures, and confirm you may use the song." }
  const b = parsed.data
  if ((b.singer || b.scenes.length) && !b.photoRights) return { error: "Confirm you may use these pictures first." }
  const person = realPersonProblem(b.idea)
  if (person) return { error: "Music videos can't show real or famous people. Describe an original idea instead." }
  try {
    const c = await open()
    if ("error" in c) return c
    if (!isOwnMusicFile(b.songPath, c.userId, "wav")) return { error: "Your song couldn't be verified. Choose it again." }
    if ([b.singer, ...b.scenes].some((p) => p !== null && !isOwnMusicFile(p, c.userId, "jpg"))) return { error: "One of your pictures couldn't be verified. Add it again." }
    if (!checkRateLimit(`music-create:${c.userId}`, { max: 3, windowMs: 60_000 }).allowed) return { error: "Please wait a moment before starting another." }
    const id = await c.engine.create(c.userId, { songPath: b.songPath, brief: { style: b.style, shape: b.shape, mode: b.mode, model: b.model, idea: b.idea, singer: b.singer, scenes: b.scenes, ...(b.section ? { section: b.section } : {}) } })
    return { view: await musicView(await c.engine.load(c.userId, id), c.engine.link) }
  } catch (e) { return { error: said(e) } }
}

const reviseSchema = z.object({
  song: z.object({ path: z.string(), section: createSchema.shape.section }).optional(), singer: z.string().nullable(), scenes: z.array(z.union([z.string(), z.number().int().min(0).max(MAX_SCENE_PICTURES)])).max(MAX_SCENE_PICTURES),
  style: z.enum(MUSIC_STYLE_IDS), shape: z.enum(MUSIC_SHAPE_IDS), mode: z.enum(MUSIC_MODE_IDS), idea: createSchema.shape.idea, model: createSchema.shape.model, songRights: z.boolean(), photoRights: z.boolean(),
})
/** Changes what was chosen at the start of a video. Free. The answer may be a new video, when pictures were already made. */
export async function reviseMusicVideo(id: string, input: unknown): Promise<MusicReply> {
  const video = z.string().uuid().safeParse(id), parsed = reviseSchema.safeParse(input)
  if (!video.success) return { error: "That music video wasn't found." }
  if (!parsed.success) return { error: "Check your song and pictures, then try again." }
  const { songRights, photoRights, ...b } = parsed.data
  const added = [b.singer === KEEP ? null : b.singer, ...b.scenes].filter((p): p is string => typeof p === "string")
  if (b.song && !songRights) return { error: "Confirm you may use this song first." }
  if (added.length && !photoRights) return { error: "Confirm you may use these pictures first." }
  if (realPersonProblem(b.idea)) return { error: "Music videos can't show real or famous people. Describe an original idea instead." }
  try {
    const c = await open()
    if ("error" in c) return c
    if (b.song && !isOwnMusicFile(b.song.path, c.userId, "wav")) return { error: "Your song couldn't be verified. Choose it again." }
    if (added.some((p) => !isOwnMusicFile(p, c.userId, "jpg"))) return { error: "One of your pictures couldn't be verified. Add it again." }
    if (!checkRateLimit(`music-revise:${c.userId}`, { max: 6, windowMs: 60_000 }).allowed) return { error: "Please wait a moment and try again." }
    const shown = await c.engine.revise(c.userId, video.data, { ...b, style: b.style as MusicStyle })
    return { view: await musicView(await c.engine.load(c.userId, shown), c.engine.link) }
  } catch (e) { return { error: said(e) } }
}

/** Whether the singer's photo has one clear face. Free. Any trouble here counts as fine. */
export async function checkSingerPhoto(photo: unknown): Promise<{ problem: FaceProblem | null }> {
  const fine = { problem: null }
  const parsed = z.string().max(MAX_FACE_PHOTO_CHARS).regex(FACE_PHOTO).safeParse(photo)
  if (!parsed.success) return fine
  try {
    const c = await open()
    if ("error" in c || !checkRateLimit(`music-face:${c.userId}`, { max: 10, windowMs: 60_000 }).allowed) return fine
    const look = openAiDirectorModel(undefined, { role: "reel-director", schema: faceSchema, name: "singer_photo" })
    return { problem: faceProblem(await look(FACE_INSTRUCTIONS, "Check this picture.", [parsed.data])) }
  } catch (e) { console.error("[music] photo not checked", e instanceof Error ? e.message : e); return fine }
}

/** Checks on everything being made. The page calls this every few seconds while something is. */
export async function checkMusicVideo(id: string) { return change(id, null, (c, v) => c.engine.advance(c.userId, v)) }
export async function retryMusicSong(id: string) { return change(id, ["song", 4], (c, v) => c.engine.retrySong(c.userId, v)) }
export async function musicScenesOnly(id: string) { return change(id, ["song", 4], (c, v) => c.engine.scenesOnly(c.userId, v)) }

export async function planMusicVideo(id: string, lines: string[] | null, voices?: Voice[] | null) {
  const parsed = z.array(z.string().max(300)).max(200).nullable().safeParse(lines), sings = z.array(z.union([z.literal(1), z.literal(2)])).max(200).nullish().safeParse(voices)
  return change(id, ["plan", 6], async (c, v) => {
    if (!parsed.success || !sings.success) throw new MusicError("Those lyrics are too long.")
    await c.engine.plan(c.userId, v, parsed.data, sings.data)
  })
}

/** Corrected words once the shots are planned. Free, and nothing is filmed again. */
export async function fixMusicWords(id: string, lines: string[]) {
  return change(id, ["edit", 40], async (c, v) => {
    const parsed = z.array(z.string().max(300)).max(200).safeParse(lines)
    if (!parsed.success) throw new MusicError("Those lyrics are too long.")
    await c.engine.fixWords(c.userId, v, parsed.data)
  })
}

/** A shot's key, which is not always its place in the video. */
const shotNumber = z.number().int().min(1).max(MAX_MUSIC_SHOTS)
export async function makeMusicPictures(id: string, only?: number | null, opening?: boolean) {
  return change(id, ["pictures", 20], (c, v) => c.engine.makePictures(c.userId, v, only == null ? undefined : shotNumber.parse(only), opening === true))
}
export async function changeMusicPicture(id: string, shot: number, note: string) {
  return change(id, ["pictures", 20], async (c, v) => {
    const text = z.string().trim().min(3).max(300).safeParse(note)
    if (!text.success) throw new MusicError("Say what to change, in a few words.")
    if (realPersonProblem(text.data)) throw new MusicError("Pictures can't show real or famous people.")
    await c.engine.changePicture(c.userId, v, shotNumber.parse(shot), text.data)
  })
}
export async function replaceMusicPicture(id: string, shot: number, path: string) {
  return change(id, ["edit", 40], async (c, v) => {
    if (!isOwnMusicFile(path, c.userId, "jpg")) throw new MusicError("That picture couldn't be verified. Add it again.")
    await c.engine.replacePicture(c.userId, v, shotNumber.parse(shot), path)
  })
}
export async function switchMusicShot(id: string, shot: number, sing: boolean) {
  return change(id, ["edit", 40], (c, v) => c.engine.switchShot(c.userId, v, shotNumber.parse(shot), sing === true))
}
const editSchema = z.discriminatedUnion("do", [
  z.object({ do: z.literal("trim"), edge: z.enum(["start", "end"]), to: z.number().finite() }),
  z.object({ do: z.literal("split"), at: z.number().finite() }),
  z.object({ do: z.literal("join") }),
  z.object({ do: z.literal("move"), by: z.union([z.literal(-1), z.literal(1)]) }),
  z.object({ do: z.literal("swap"), with: shotNumber }),
  z.object({ do: z.literal("remove") }),
])
export async function editMusicShot(id: string, shot: number, edit: ShotEdit) {
  return change(id, ["edit", 40], (c, v) => c.engine.editShot(c.userId, v, shotNumber.parse(shot), editSchema.parse(edit)))
}
export async function undoMusicEdit(id: string) { return change(id, ["edit", 40], (c, v) => c.engine.undoEdit(c.userId, v)) }

const number = z.number().int().min(1).max(500), name = z.string().max(100)
const castSchema = z.discriminatedUnion("do", [
  z.object({ do: z.literal("add"), name, role: z.enum(MUSIC_ROLE_IDS), photo: z.string(), rights: z.literal(true) }),
  z.object({ do: z.literal("change"), person: number, name: name.optional(), role: z.enum(MUSIC_ROLE_IDS).optional() }),
  z.object({ do: z.literal("remove"), person: number }),
  z.object({ do: z.literal("outfit"), person: number, words: z.string().max(500) }),
  z.object({ do: z.literal("drop"), look: number }),
  z.object({ do: z.literal("voice"), voice: z.union([z.literal(1), z.literal(2)]), person: number }),
])
/** Adding, changing and removing people and outfits. Free. `rights` is their word that they may use the photo. */
export async function changeMusicCast(id: string, command: z.input<typeof castSchema>) {
  return change(id, ["edit", 40], async (c, v) => {
    const parsed = castSchema.safeParse(command)
    if (!parsed.success) throw new MusicError(command?.do === "add" && command.rights !== true ? "Confirm you may use this photo first." : "That couldn't be changed. Check it and try again.")
    if (parsed.data.do !== "add") return c.engine.changeCast(c.userId, v, parsed.data)
    const { rights, ...person } = parsed.data
    if (!rights || !isOwnMusicFile(person.photo, c.userId, "jpg")) throw new MusicError("That photo couldn't be verified. Add it again.")
    await c.engine.changeCast(c.userId, v, { ...person, at: new Date().toISOString() })
  })
}
/** A full-length picture of somebody in an outfit: one picture generation. */
export async function makeMusicLook(id: string, look: number) { return change(id, ["pictures", 20], (c, v) => c.engine.makeLook(c.userId, v, number.parse(look))) }
export async function replanMusicShots(id: string) { return change(id, ["plan", 6], (c, v) => c.engine.replan(c.userId, v)) }

const styleId = z.enum(MUSIC_STYLES.map((s) => s.id) as [MusicStyle, ...MusicStyle[]])
const sceneSchema = z.discriminatedUnion("do", [
  z.object({ do: z.literal("who"), who: z.array(number).max(MAX_CAST_PEOPLE) }),
  z.object({ do: z.literal("size"), size: z.enum(MUSIC_SIZE_IDS).nullable() }),
  z.object({ do: z.literal("place"), place: z.string().max(1000) }),
  z.object({ do: z.literal("look"), look: styleId.nullable() }),
  z.object({ do: z.literal("same") }),
])
export async function changeMusicScene(id: string, shot: number, command: SceneCommand) {
  return change(id, ["edit", 40], (c, v) => c.engine.changeScene(c.userId, v, shotNumber.parse(shot), sceneSchema.parse(command)))
}
export async function setMusicStyle(id: string, style: MusicStyle) { return change(id, ["edit", 40], (c, v) => c.engine.setStyle(c.userId, v, styleId.parse(style))) }
export async function freshMusicPicture(id: string, shot: number) { return change(id, ["edit", 40], (c, v) => c.engine.freshPicture(c.userId, v, shotNumber.parse(shot))) }
export async function approveMusicPictures(id: string, stills: string[]) {
  return change(id, ["edit", 40], (c, v) => c.engine.approve(c.userId, v, z.array(z.string().uuid()).max(MAX_MUSIC_SHOTS).parse(stills)))
}
export async function makeMusicClips(id: string, expectedUnits: number, opening?: boolean) {
  return change(id, ["clips", 6], (c, v) => c.engine.makeClips(c.userId, v, z.number().int().min(0).parse(expectedUnits), opening === true))
}
export async function redoMusicClip(id: string, shot: number, expectedUnits: number) {
  return change(id, ["clips", 12], (c, v) => c.engine.redoClip(c.userId, v, shotNumber.parse(shot), z.number().int().min(0).parse(expectedUnits)))
}

/** Joins the clips under the original song as a normal edit, ready to export and to open in the Editor. */
export async function assembleMusicVideo(id: string, captions: boolean) {
  return change(id, ["assemble", 6], async ({ db, userId, engine }, v) => {
    const { video, tasks } = await engine.load(userId, v)
    const clips = video.shots.map((_, i) => currentClip(video.shots, tasks, i))
    if (!video.shots.length || clips.some((c) => !c)) throw new MusicError("Some shots aren't ready yet.")
    const ids = clips.map((c) => c!.id)
    const done = await engine.alone(video, async () => {
      const last = (await engine.load(userId, v)).video.finished
      if (last && last.captions === captions && last.clips.join() === ids.join() && (last.cuts ?? cutsOf(video.shots)) === cutsOf(video.shots)) return true
      const limit = await canCreateProject(db, userId)
      if (!limit.allowed) throw new MusicError(limit.message || "You've reached your project limit.")
      const { data: project, error } = await db.from("projects")
        .insert({ user_id: userId, name: `Music video · ${video.title}`.slice(0, 100), description: "Made in Music Video", aspect_ratio: video.brief.shape ?? "9:16" }).select("id").single()
      if (error || !project) throw new Error(error?.message ?? "No project")
      try {
        const opened = await getOrCreateTimeline(project.id)
        if ("error" in opened || !opened.timeline) throw new Error("No timeline")
        const timeline = opened.timeline.id
        // The Editor plays songs from its own storage, so the edit gets a copy there.
        const songPath = `${userId}/music/${randomUUID()}.wav`
        const keep = async (path: string, from: string) => {
          const { error: copied } = await db.storage.from("elements").upload(path, await engine.read(from), { contentType: "audio/wav", upsert: false })
          if (copied) throw new Error(copied.message)
          return { path, url: db.storage.from("elements").getPublicUrl(path).data.publicUrl }
        }
        const song = await keep(songPath, video.song.path)
        const { data: tracks } = await db.from("timeline_tracks").select("id, track_type").eq("timeline_id", timeline).order("order_index")
        const picture = tracks?.find((t) => t.track_type === "video"), sound = tracks?.find((t) => t.track_type === "audio")
        if (!picture || !sound) throw new Error("No tracks")
        // The singing alone is there to use, but silent. Without it the video is still complete.
        const vocals = video.song.vocals ? await keep(`${userId}/music/${randomUUID()}.wav`, video.song.vocals).catch((e) => { console.error("[music] vocals not added to the edit", e instanceof Error ? e.message : e); return null }) : null
        const { data: alone } = vocals
          ? await db.from("timeline_tracks").insert({ timeline_id: timeline, name: "Vocals", track_type: "audio", order_index: tracks!.length, muted: true }).select("id").single()
          : { data: null }
        const wantCaptions = captions && video.words.length > 0
        const { data: caption } = wantCaptions
          ? await db.from("timeline_tracks").insert({ timeline_id: timeline, name: "Lyrics", track_type: "caption", order_index: tracks!.length + (alone ? 1 : 0) }).select("id").single()
          : { data: null }
        if (wantCaptions && !caption) throw new Error("No caption track")
        const built = buildMusicTimeline({
          shots: video.shots, clipUrls: clips.map((c) => c!.result!), seconds: video.song.seconds, words: video.words, captions: wantCaptions, shape: video.brief.shape,
          vocals, song: { ...song, beats: video.song.beats, name: video.title },
        }, { video: picture.id, audio: sound.id, caption: caption?.id ?? null, vocals: alone?.id ?? null })
        const { error: placed } = await db.from("timeline_clips").insert([...built.video, ...built.audio, ...built.captions], { defaultToNull: false })
        if (placed) throw new Error(placed.message)
        // Clips stay silent: the only sound is the song itself.
        const { error: muted } = await db.from("timeline_tracks").update({ muted: true }).eq("id", picture.id)
        const { error: sized } = await db.from("timeline_projects").update({ duration_ms: built.durationMs, resolution: musicShape(video.brief.shape).resolution, frame_fit: "fill", updated_at: new Date().toISOString() }).eq("id", timeline)
        if (muted || sized) throw new Error((muted ?? sized)!.message)
        await engine.save(video, { finished: { project: project.id, timeline, clips: ids, captions, cuts: cutsOf(video.shots) } })
      } catch (e) {
        // Nothing half-made is left in their projects.
        await db.from("projects").delete().eq("id", project.id).eq("user_id", userId)
        throw e
      }
      return true
    })
    if (!done) throw new MusicError("It's already being put together.")
  })
}

export type MusicVideoCard = { id: string; title: string; stage: string; createdAt: string; done: boolean; daysLeft: number | null }
export async function listMusicVideos(): Promise<{ videos: MusicVideoCard[]; keepDays: number | null; error?: string }> {
  const keepDays = musicKeepDays()
  try {
    const c = await open()
    if ("error" in c) return { videos: [], keepDays, error: c.error }
    const { data, error } = await c.db.from("music_videos").select("id,title,stage,created_at,finished,used_at").eq("user_id", c.userId).not("used_at", "is", null).order("created_at", { ascending: false }).limit(12)
    if (error) return { videos: [], keepDays, error: "Music Video needs its database update before it can be used." }
    return { keepDays, videos: (data ?? []).map((v) => ({ id: v.id, title: v.title, stage: v.stage, createdAt: v.created_at, done: Boolean(v.finished),
      daysLeft: keepDays === null ? null : Math.max(1, Math.ceil((Date.parse(v.used_at) + keepDays * DAY_MS - Date.now()) / DAY_MS)) })) }
  } catch (e) { return { videos: [], keepDays, error: said(e) } }
}

export async function deleteMusicVideo(id: string): Promise<{ error?: string }> {
  try {
    const c = await open()
    if ("error" in c) return c
    await c.engine.remove(c.userId, z.string().uuid().parse(id))
    return {}
  } catch (e) { return { error: said(e) } }
}
