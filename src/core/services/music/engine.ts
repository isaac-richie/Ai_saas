/**
 * Music Video's engine. Every paid step is a saved row before it is sent, so it survives a closed tab, can't
 * be started twice, and gives its units back when it fails. Everything outside the database is injected.
 */
import { randomUUID } from "crypto"
import type { VideoModelChoice } from "@/core/config/kie-video-models"
import type { SupabaseClient } from "@supabase/supabase-js"
import { SECTION_NOTES, TOO_SHORT, lengthOf, type Section } from "@/core/services/music/section"
import { clipUnits, DAY_MS, MAX_MUSIC_SHOTS, MAX_SONG_SECONDS, MAX_SONG_WAV_BYTES, MIN_SONG_SECONDS, OPENING_S, SING_TAIL_S, musicMode, musicShape, type MusicMode, type MusicShape, type MusicSize, type MusicStyle } from "@/core/config/music"
import { castCommand, castOf, hasCast, outdated, plannedWho, quietIn, roleLabel, sceneCommand, settingsOf, singerOf, switched, wearing, whoOf, withVoices, type CastCommand, type Person, type SceneCommand } from "./cast"
import type { MusicBrief, MusicPlan, StillPeople } from "./director"
import { musicChangePrompt, musicClipPrompt, musicOutfitPrompt, musicStillPrompt } from "./director"
import { cutsOf, editShots, keyOf, settled, shotEdits, type ShotEdit } from "./edit"
import { cleanWords, correctLyrics, cutSong, labelVoices, lyricLines, twoVoices, voicesIn, worded, type SungWord, type Voice } from "./phrases"
import { vocalsUrl, type KieTask } from "./kie-tasks"
import { hasMade, reviseVideo, type MusicChange } from "./revise"
import { readWav, sliceWav } from "./wav"

export const PRIVATE_BUCKET = "media-references"

export type MusicShot = {
  start: number; end: number; lyric: string; sing: boolean; visual: string; motion: string
  /** Its own number, kept for life. Its pictures and clips are saved under it. Missing on older videos: its place. */
  key?: number
  /** Where it was before the first change, which is what clips without a `cut` were made for. */
  first?: [number, number]
  /** Chosen by the creator, or the planner. The outfits seen; missing means the description decides. */
  who?: number[]
  size?: MusicSize; /** Where, and the mood, in their own words. */ place?: string; /** A look of its own. */ look?: MusicStyle
  /** The key of the shot whose picture this one continues. */
  like?: number
  /** Which singer is heard here, when the song has two. Follows the words, wherever the cut is. */
  voice?: Voice
}
export type MusicVideo = {
  id: string; user_id: string; title: string; stage: "listening" | "lyrics" | "storyboard"
  song: { path: string; seconds: number; beats?: number[]; vocals?: string | null }
  /** Videos made before there was a choice have no shape or mode: vertical, and both. */
  brief: { style: string; idea: string; singer: string | null; scenes: string[]; shape?: MusicShape; mode?: MusicMode; /** Films the scenes; the singing has its own model. */ model?: VideoModelChoice; /** Where the audio was cut from the creator's song. */ section?: Section; /** The shots before each of the last changes, newest last. */ undo?: MusicShot[][]
    /** Everyone in it, once anybody was added or changed. `singer` is then always the photo of whoever leads. */
    cast?: Person[]; /** The next number for a person or an outfit. */ next?: number; /** Photos of people since removed. */ gone?: string[]
    /** The look it was planned with, when that has changed since. */ began?: string }
  words: SungWord[]; shots: MusicShot[]
  finished: { project: string; timeline: string; clips: string[]; captions: boolean; /** Where its cuts are. */ cuts?: string } | null
  problem: string | null; busy_until: string | null; used_at: string | null; created_at: string; updated_at: string
}
export type MusicTask = {
  id: string; video_id: string; user_id: string; kind: "vocals" | "still" | "clip" | "look"; shot: number; attempt: number // `shot` is the shot's key, or the outfit's number
  status: "held" | "running" | "ready" | "failed" | "cancelled"; free: boolean; approved: boolean
  made_from: {
    sing?: boolean; still?: string; /** The stretch of song a clip was made for. */ cut?: [number, number]
    /** The other singer's parts of it, sent silent. */ quiet?: [number, number][]
    /** For a changed picture: what was asked for, and the picture it was asked of. */
    change?: { note: string; of: string }
    /** What was chosen for the shot when its picture was made. */
    as?: string
    /** When it last failed and was sent once more, still paid for by the same units. */
    again?: string; /** How many times that was. Missing: once. */ tries?: number
  }; task: string | null; result: string | null; error: string | null
  created_at: string; updated_at: string
}

type Sent = { task: string } | { error: string }
export type MusicDeps = {
  /** Server access; every query below also names the owner. */
  db: SupabaseClient
  now?: () => number
  kie: {
    check(task: string): Promise<KieTask>
    separate(audioUrl: string): Promise<Sent>
    still(input: { prompt: string; references: string[]; shape: MusicShape }): Promise<Sent>
    clip(input: { sing: true; prompt: string; image: string; audio: string } | { sing: false; prompt: string; image: string; seconds: number; shape: MusicShape; model?: VideoModelChoice }): Promise<Sent>
  }
  units: {
    reserve(id: string, feature: "studio" | "fast_video", units: number, batch: string): Promise<{ ok: true } | { error: string }>
    attach(userId: string, id: string, task: string): Promise<unknown>
    settle(userId: string, id: string, spent: boolean): Promise<unknown>
    paused(userId: string): Promise<boolean>
  }
  download(url: string, maxBytes: number): Promise<Buffer>
  /** Any audio to 16-bit mono WAV. */
  toWav(bytes: Buffer): Promise<Buffer>
  beats(bytes: Buffer): Promise<number[]>
  /** `voices`: tell two singers apart. */
  transcribe(bytes: Buffer, voices: boolean): Promise<(SungWord & { speaker?: string })[]>
  direct(brief: MusicBrief): Promise<MusicPlan | null>
}

export class MusicError extends Error {}
const stop = (message: string): never => { throw new MusicError(message) }

const HELD_LIMIT_MS = 10 * 60_000
const MISSING_LIMIT_MS = 10 * 60_000
const GIVE_UP_MS = 24 * 60 * 60_000
/** After half an hour the nightly sweep may give the units back by itself, so nothing older is sent again. */
const AGAIN_LIMIT_MS = 25 * 60_000
/** Failures that would only happen again: no credit, a blocked picture, no face, or a file the model can't take. */
const POINTLESS = /insufficient|credit|balance|nsfw|sensitive|safety|policy|prohibit|moderat|copyright|block|violat|inappropriate|flagged|\bfaces?\b|invalid|unsupported|not support|must be|too (large|long|short|small)/i
const BUSY_MS = 5 * 60_000
/** Times a dropped job is sent again, free, before its units are given back. */
const MAX_AGAIN = 2
const MAX_SEPARATIONS = 3
const MAX_UNDO = 5
/** What the picture model takes at once. */
const MAX_REFERENCES = 8

// ── Reading a video's state (pure) ──────────────────────────────────────────────────────────────

const forShot = (tasks: MusicTask[], kind: MusicTask["kind"], shot: number) =>
  tasks.filter((t) => t.kind === kind && t.shot === shot).sort((a, b) => b.attempt - a.attempt)
export const isOpen = (t?: MusicTask) => t?.status === "held" || t?.status === "running"

/** The picture a shot uses now: its newest finished one, as long as it was made for this kind of shot. */
export function currentStill(shots: MusicShot[], tasks: MusicTask[], i: number) {
  return forShot(tasks, "still", keyOf(shots, i)).find((t) => t.status === "ready" && Boolean(t.made_from.sing) === shots[i].sing)
}
/** How many times this picture was changed, and the one it all began with. */
export function changesOf(tasks: MusicTask[], still?: MusicTask) {
  let first = still, changes = 0
  while (first?.made_from.change && changes < 100) { const { of } = first.made_from.change, before = tasks.find((t) => t.id === of); if (!before) break; first = before; changes++ }
  return { first, changes }
}
/** The full-length picture of an outfit, when there is one. */
export const lookOf = (tasks: MusicTask[], look: number) => forShot(tasks, "look", look).find((t) => t.status === "ready")
/**
 * Whether a clip still covers its shot after the cut moved. A shorter shot just stops earlier. A scene fits
 * anywhere it is long enough; singing has to begin on the same word.
 */
function covers(shot: MusicShot, clip: MusicTask) {
  const [start, end] = clip.made_from.cut ?? shot.first ?? [shot.start, shot.end]
  return shot.sing ? Math.abs(start - shot.start) < 0.01 && end > shot.end - 0.01 : end - start > shot.end - shot.start - 0.01
}
/** The clip a shot uses now. A clip made from an earlier picture, or too short for the shot, no longer counts. */
export function currentClip(shots: MusicShot[], tasks: MusicTask[], i: number) {
  const still = currentStill(shots, tasks, i)
  return still && forShot(tasks, "clip", keyOf(shots, i)).find((t) => t.status === "ready" && t.made_from.still === still.id && covers(shots[i], t))
}
export function freeRedoLeft(shots: MusicShot[], tasks: MusicTask[], i: number) {
  return shots[i].sing && Boolean(currentClip(shots, tasks, i)) && !tasks.some((t) => t.kind === "clip" && t.shot === keyOf(shots, i) && t.free && ["held", "running", "ready"].includes(t.status))
}
/** What is left to pay, by shot number. The page shows it and the server charges it. */
export function musicPrice(shots: MusicShot[], tasks: MusicTask[]) {
  const all = shots.map((_, i) => i)
  const pictures = all.filter((i) => !currentStill(shots, tasks, i) && !isOpen(forShot(tasks, "still", keyOf(shots, i))[0])).map((i) => i + 1)
  const clips = all.filter((i) => !currentClip(shots, tasks, i) && !isOpen(forShot(tasks, "clip", keyOf(shots, i))[0])).map((i) => i + 1)
  return { pictures, clips, units: clips.reduce((sum, n) => sum + clipUnits(shots[n - 1].end - shots[n - 1].start), 0) }
}

/** The shots a cheap first look needs. They come first, so their numbers are the same as in the whole video. */
export const openingShots = (shots: MusicShot[]) => shots.filter((s) => s.start < OPENING_S)

/** The bit of singing sent for a clip. Named after its task, so it can be found again to delete it. */
const voicePath = (t: MusicTask) => `${t.user_id}/${t.id}.wav`

// ── The engine ──────────────────────────────────────────────────────────────────────────────────

export function musicEngine(deps: MusicDeps) {
  const { db, kie, units } = deps
  const now = deps.now ?? Date.now
  const iso = (ms = now()) => new Date(ms).toISOString()
  const files = () => db.storage.from(PRIVATE_BUCKET)

  async function load(userId: string, id: string): Promise<{ video: MusicVideo; tasks: MusicTask[] }> {
    const [v, t] = await Promise.all([
      db.from("music_videos").select("*").eq("id", id).eq("user_id", userId).limit(1),
      db.from("music_tasks").select("*").eq("video_id", id).eq("user_id", userId).order("attempt", { ascending: true }),
    ])
    if (v.error || t.error) throw new Error(v.error?.message ?? t.error?.message)
    const video = v.data?.[0] as MusicVideo | undefined
    if (!video?.used_at) return stop("That music video wasn't found.")
    // Opening it keeps it. Once a day is enough; one already being deleted is never brought back.
    if (now() - Date.parse(video.used_at) > DAY_MS) await db.from("music_videos").update({ used_at: iso() }).eq("id", id).eq("used_at", video.used_at)
    return { video, tasks: (t.data ?? []) as MusicTask[] }
  }

  async function save(video: Pick<MusicVideo, "id">, change: Record<string, unknown>) {
    const { error } = await db.from("music_videos").update({ ...change, updated_at: iso() }).eq("id", video.id)
    if (error) throw new Error(error.message)
  }

  /** Runs `work` unless this video is already listening, planning or being put together somewhere else. */
  async function alone<T>(video: MusicVideo, work: () => Promise<T>): Promise<T | null> {
    const until = iso(now() + BUSY_MS)
    const { data, error } = await db.from("music_videos").update({ busy_until: until }).eq("id", video.id)
      .or(`busy_until.is.null,busy_until.lt.${iso()}`).select("id")
    if (error) throw new Error(error.message)
    if (!data?.length) return null
    try { return await work() } finally {
      await db.from("music_videos").update({ busy_until: null }).eq("id", video.id).eq("busy_until", until)
    }
  }

  async function link(path: string) {
    const { data, error } = await files().createSignedUrl(path, 2 * 60 * 60)
    if (error || !data?.signedUrl) return stop("One of your files couldn't be opened. Try again.")
    return data!.signedUrl
  }
  async function read(path: string): Promise<Buffer> {
    const { data } = await files().download(path)
    if (!data) return stop("One of your files is missing. Start again with the song.")
    return Buffer.from(await data!.arrayBuffer())
  }
  async function put(path: string, bytes: Buffer, contentType: string) {
    const { error } = await files().upload(path, bytes, { contentType, upsert: false })
    if (error && !/exist|duplicate/i.test(error.message)) throw new Error(error.message)
    return path
  }

  async function mark(t: MusicTask, from: MusicTask["status"][], change: Partial<MusicTask>) {
    const { data, error } = await db.from("music_tasks").update({ ...change, updated_at: iso() }).eq("id", t.id).in("status", from).select("id")
    if (error) throw new Error(error.message)
    return Boolean(data?.length)
  }
  /** Ends a task without a result and gives back whatever it was holding. */
  async function fail(t: MusicTask, error: string) {
    // Only whoever ends it settles it, so a refund can't race a finished result.
    if (await mark(t, ["held", "running"], { status: "failed", error: error.slice(0, 300) })) await units.settle(t.user_id, t.id, false)
  }

  type Order = { kind: "still" | "clip" | "look"; shot: number; units: number; free?: boolean; made_from: MusicTask["made_from"] }
  /**
   * Saves a set of jobs, holds the units for all of them, then sends them. If the units don't cover the
   * whole set nothing is sent. The database allows one open job per shot, so a second click stops here.
   */
  async function order(video: MusicVideo, tasks: MusicTask[], orders: Order[], start = sender(video, tasks)) {
    if (!orders.length) return
    if (await units.paused(video.user_id)) stop("Generation is paused right now. Try again a little later.")
    const rows = orders.map((o) => ({
      video_id: video.id, user_id: video.user_id, kind: o.kind, shot: o.shot, free: Boolean(o.free), made_from: o.made_from, status: "held",
      attempt: Math.max(0, ...forShot(tasks, o.kind, o.shot).map((t) => t.attempt)) + 1,
    }))
    const { data, error } = await db.from("music_tasks").insert(rows).select("*")
    if (error?.code === "23505") stop("That's already being made.")
    // The database update for outfits (0073) hasn't been run. Nothing was held yet.
    if (error?.code === "23514" && orders.some((o) => o.kind === "look")) stop("Full-length pictures aren't switched on yet. Nothing was charged.")
    if (error || !data) throw new Error(error?.message ?? "Not saved")
    const jobs = orders.map((o) => ({ order: o, task: (data as MusicTask[]).find((t) => t.kind === o.kind && t.shot === o.shot)! }))
    try {
      for (const { order: o, task } of jobs) {
        if (o.free) continue
        const held = await units.reserve(task.id, o.kind === "clip" ? "fast_video" : "studio", o.units, `music-${video.id}`)
        if ("error" in held) stop(held.error)
      }
    } catch (e) {
      for (const { task } of jobs) {
        await mark(task, ["held"], { status: "cancelled" })
        await units.settle(task.user_id, task.id, false)
      }
      throw e
    }
    // A few at a time: quick enough for the page, gentle enough for the provider.
    const queue = [...jobs]
    await Promise.all(Array.from({ length: 5 }, async () => {
      for (let job = queue.shift(); job; job = queue.shift()) { const { task } = job; await send(task, () => start(task)) }
    }))
  }

  async function send(task: MusicTask, start: () => Promise<Sent>) {
    let sent: Sent
    try { sent = await start() } catch (e) { sent = { error: e instanceof Error ? e.message : "It couldn't be started." } }
    if ("error" in sent) return fail(task, sent.error)
    const saved = await mark(task, ["held"], { status: "running", task: sent.task })
    if (saved) await units.attach(task.user_id, task.id, sent.task)
  }

  /** Sends any saved job, using only what was saved with it, so the same job can be sent a second time. */
  function sender(video: MusicVideo, tasks: MusicTask[], ready: { vocals?: ReturnType<typeof readWav> } = {}) {
    const shape = musicShape(video.brief.shape).id, cast = castOf(video.brief)
    /** One link per file, however many shots use it. */
    const links = new Map<string, Promise<string>>()
    const linkOnce = (path: string) => { const l = links.get(path) ?? link(path); links.set(path, l); return l }
    const file = (id?: string) => tasks.find((t) => t.id === id)?.result ?? stop("The picture is missing. Try again.")
    return async (task: MusicTask): Promise<Sent> => {
      if (task.kind === "vocals") return kie.separate(await link(video.song.path))
      if (task.kind === "look") {
        const worn = wearing(cast, task.shot) ?? stop("That outfit isn't there any more.")
        return kie.still({ prompt: musicOutfitPrompt({ group: worn.person.role === "group", words: worn.outfit.words }), references: [await linkOnce(worn.person.photo)], shape: "9:16" })
      }
      const { shot, n } = shotOf(video, task.shot), from = task.made_from
      if (task.kind === "still") {
        const seen = peopleIn(video, tasks, shot)
        if (from.change) return kie.still({ prompt: musicChangePrompt(from.change.note, Boolean(from.sing), video.brief.shape), references: [await link(file(from.change.of)), ...await Promise.all(seen.files.slice(0, MAX_REFERENCES - 1).map(linkOnce))], shape })
        const before = shot.like === undefined ? -1 : video.shots.findIndex((_, k) => keyOf(video.shots, k) === shot.like)
        const like = before >= 0 && before !== n - 1 ? currentStill(video.shots, tasks, before)?.result : undefined
        // Every face comes first, then whole bodies, then the shot before: what matters least is what is left out.
        const files = like ? [...seen.files.slice(0, MAX_REFERENCES - 1), like] : seen.files
        const people = seen.people?.map((p) => (p.body && p.body > files.length - (like ? 1 : 0) ? { ...p, body: null } : p))
        const prompt = musicStillPrompt(shot, shot.look ?? video.brief.style, Boolean(video.brief.singer), { shape: video.brief.shape, mode: video.brief.mode, size: shot.size, place: shot.place, people, ...(like ? { like: files.length } : {}) })
        return kie.still({ prompt, references: await Promise.all(files.map(linkOnce)), shape })
      }
      const [start, end] = from.cut ?? [shot.start, shot.end], seconds = Math.round((end - start) * 10) / 10
      const used = tasks.find((t) => t.id === from.still)
      const image = await link(file(from.still)), prompt = musicClipPrompt(shot, !used || !outdated(used, shot, video.brief))
      if (!shot.sing) return kie.clip({ sing: false, prompt, image, seconds: Math.max(3, Math.ceil(seconds)), shape, model: video.brief.model })
      const vocals = ready.vocals ?? await vocalsFor(video)
      const audio = await put(voicePath(task), sliceWav(vocals, start, seconds + SING_TAIL_S, from.quiet), "audio/wav")
      return kie.clip({ sing: true, prompt, image, audio: await link(audio) })
    }
  }

  /** The pictures of everyone in a shot, faces first, and which picture is whose. */
  function peopleIn(video: MusicVideo, tasks: MusicTask[], shot: MusicShot): { files: string[]; people?: StillPeople[] } {
    const cast = castOf(video.brief), who = whoOf(shot, cast)
    const worn = (who ?? []).map((id) => wearing(cast, id)!), bodies = worn.map((w) => lookOf(tasks, w.outfit.id)?.result ?? null)
    if (!who || (!hasCast(video.brief) && !bodies.some(Boolean))) return { files: video.brief.singer ? [video.brief.singer] : [] }
    const files = worn.map((w) => w.person.photo)
    const people = worn.map((w, i) => { const body = bodies[i]; return { name: w.person.name, group: w.person.role === "group", words: w.outfit.words, face: i + 1, body: body ? files.push(body) : null } })
    return { files: files.slice(0, MAX_REFERENCES), people }
  }

  /**
   * A job the provider dropped is sent again, twice at most, before its units are given back. It stays the same job under the
   * same units, so nothing new is charged. False when it shouldn't be, or somebody else already did.
   */
  async function tryAgain(t: MusicTask, reason: string): Promise<boolean> {
    const tries = t.made_from.again ? (t.made_from.tries ?? 1) : 0
    if (tries >= MAX_AGAIN || now() - Date.parse(t.created_at) > AGAIN_LIMIT_MS || POINTLESS.test(reason)) return false
    const { video, tasks } = await load(t.user_id, t.video_id)
    if (await units.paused(t.user_id)) return false
    const made_from = { ...t.made_from, again: iso(), tries: tries + 1 }
    const { data, error } = await db.from("music_tasks").update({ status: "held", task: null, made_from, updated_at: iso() })
      .eq("id", t.id).eq("status", "running").eq("task", t.task).select("id")
    if (error) throw new Error(error.message)
    // Two checks can see the same failure. Whoever claims it sends it; the other leaves it alone.
    if (!data?.length) return true
    console.warn("[music] trying again", t.kind, reason)
    const job = { ...t, made_from, task: null }
    await send(job, () => sender(video, tasks)(job))
    return true
  }

  // ── Finishing what was sent ──

  /** Asks Kie how a task ended. Safe to call from the page, the callback and the nightly sweep at once. */
  async function finish(t: MusicTask): Promise<boolean> {
    const age = now() - Date.parse(t.made_from.again ?? t.created_at)
    if (t.status === "held") {
      if (age < HELD_LIMIT_MS) return false
      await fail(t, "It couldn't be started. Try again.")
      return true
    }
    if (t.status !== "running" || !t.task) return false
    const seen = await kie.check(t.task)
    if (seen.state === "failed") {
      const sent = await tryAgain(t, seen.error).catch((e) => { console.error("[music] couldn't try again", e instanceof Error ? e.message : e); return false })
      if (!sent) await fail(t, seen.error)
      return true
    }
    if (seen.state !== "done") {
      if (seen.state === "missing" && age > MISSING_LIMIT_MS) { await fail(t, "The provider lost it. Try again."); return true }
      if (age > GIVE_UP_MS) { await fail(t, "It never finished. Try again."); return true }
      return false
    }
    let result: string | null
    try { result = await keep(t, seen.urls) } catch (e) {
      // Finished, but our copy didn't save. The provider keeps files for 14 days, so try again shortly.
      console.error("[music] result not saved", t.kind, e instanceof Error ? e.message : e)
      if (age > GIVE_UP_MS) { await fail(t, "The result couldn't be saved. Try again."); return true }
      return false
    }
    if (!result) { await fail(t, "No singing came back from this song."); return true }
    if (await mark(t, ["running"], { status: "ready", result })) await units.settle(t.user_id, t.id, true)
    return true
  }

  /** Our own copy, under one name per task, so two finishers end up with the same file. */
  async function keep(t: MusicTask, urls: string[]): Promise<string | null> {
    if (t.kind === "vocals") {
      const url = vocalsUrl(urls)
      if (!url) return null
      const wav = await deps.toWav(await deps.download(url, 60 * 1024 * 1024))
      if (!readWav(wav)) throw new Error("Unreadable vocals")
      return put(`${t.user_id}/${t.id}.wav`, wav, "audio/wav")
    }
    if (t.kind === "still" || t.kind === "look") {
      const bytes = await deps.download(urls[0], 24 * 1024 * 1024)
      const png = bytes[0] === 0x89 && bytes[1] === 0x50, jpg = bytes[0] === 0xff && bytes[1] === 0xd8
      if (!png && !jpg) throw new Error("Not a picture")
      return put(`${t.user_id}/${t.id}.${png ? "png" : "jpg"}`, bytes, png ? "image/png" : "image/jpeg")
    }
    const bytes = await deps.download(urls[0], 200 * 1024 * 1024)
    if (bytes.toString("latin1", 4, 8) !== "ftyp") throw new Error("Not a video")
    // Clips go where the Editor keeps its footage, so the finished edit can use them.
    const key = `${t.user_id}/fast-video/${t.id}/video.mp4`
    const { error } = await db.storage.from("renders").upload(key, bytes, { contentType: "video/mp4", upsert: false })
    if (error && !/exist|duplicate/i.test(error.message)) throw new Error(error.message)
    return db.storage.from("renders").getPublicUrl(key).data.publicUrl
  }

  // ── Song ──

  async function create(userId: string, input: { songPath: string; brief: MusicVideo["brief"] }) {
    let video: MusicVideo
    try { video = await accept(userId, input) } catch (e) {
      // It never became a video, so nothing would ever clean these up.
      await files().remove([input.songPath, input.brief.singer, ...input.brief.scenes].filter((p): p is string => Boolean(p)))
      throw e
    }
    // Without a singer nobody's lips move, so the words are heard from the song as it is.
    if (!video.brief.singer) return video.id
    // The video is saved, so a start that fails is shown there with a way to try again.
    await separate(video, []).catch((e) => save(video, { problem: e instanceof MusicError ? e.message : "Listening couldn't start." }))
    return video.id
  }

  async function accept(userId: string, input: { songPath: string; brief: MusicVideo["brief"] }) {
    const wav = readWav(await read(input.songPath))
    if (!wav) return stop("That song couldn't be read. Choose it again.")
    if (wav.data.length > MAX_SONG_WAV_BYTES) stop("That part of the song is too large.")
    const seconds = Math.floor((wav.seconds + 0.01) * 10) / 10
    if (seconds < MIN_SONG_SECONDS) stop(TOO_SHORT)
    if (seconds > MAX_SONG_SECONDS) stop(SECTION_NOTES.max)
    // The audio decides. Times that don't describe it are not kept.
    const { section, ...rest } = input.brief
    const brief = section && Math.abs(lengthOf(section) - seconds) < 0.15 ? { ...rest, section } : rest
    const { data, error } = await db.from("music_videos")
      .insert({ user_id: userId, song: { path: input.songPath, seconds }, brief, rights_at: iso(), used_at: iso() }).select("*")
    if (error || !data?.length) throw new Error(error?.message ?? "Not saved")
    return data[0] as MusicVideo
  }

  async function separate(video: MusicVideo, tasks: MusicTask[]) {
    const tried = tasks.filter((t) => t.kind === "vocals")
    if (tried.some(isOpen)) return
    if (tried.length >= MAX_SEPARATIONS) stop("The singing couldn't be separated from this song. Make it with scenes only, or try another song.")
    if (await units.paused(video.user_id)) stop("Generation is paused right now. Try again a little later.")
    const { data, error } = await db.from("music_tasks")
      .insert({ video_id: video.id, user_id: video.user_id, kind: "vocals", shot: 0, attempt: tried.length + 1, status: "held" }).select("*")
    if (error?.code === "23505") return
    if (error || !data?.length) throw new Error(error?.message ?? "Not saved")
    await save(video, { problem: null })
    await send(data[0] as MusicTask, () => sender(video, tasks)(data[0] as MusicTask))
  }

  /** Once the singing is on its own (or straight from the song when nobody sings to camera): hear the words, find the beat. */
  async function listen(video: MusicVideo, vocals: MusicTask | null) {
    await alone(video, async () => {
      const fresh = (await load(video.user_id, video.id)).video
      if (fresh.stage !== "listening") return
      try {
        const [words, beats] = await Promise.all([
          vocals ? read(vocals.result!).then((b) => deps.transcribe(b, true))
            // The words only guide the scenes here, so not hearing them never stops the video.
            : read(video.song.path).then((b) => deps.toWav(b)).then((b) => deps.transcribe(b, false)).catch((e) => { console.error("[music] words not heard", e instanceof Error ? e.message : e); return [] }),
          read(video.song.path).then((b) => deps.beats(b)).catch(() => []),
        ])
        await save(video, {
          stage: "lyrics", problem: null, words: cleanWords(labelVoices(words), video.song.seconds),
          song: { ...video.song, vocals: vocals?.result ?? null, beats: beats.filter((b) => b < video.song.seconds).map((b) => Math.round(b * 100) / 100).slice(0, 1000) },
        })
      } catch (e) {
        console.error("[music] listening failed", e instanceof Error ? e.message : e)
        await save(video, { problem: "The words couldn't be heard. Try again." })
      }
    })
  }

  /** Try the song again after it couldn't be separated or heard. */
  async function retrySong(userId: string, id: string) {
    const { video, tasks } = await load(userId, id)
    if (video.stage !== "listening") return
    if (!video.brief.singer || tasks.some((t) => t.kind === "vocals" && t.status === "ready")) await save(video, { problem: null })
    else await separate(video, tasks)
  }

  async function scenesOnly(userId: string, id: string) {
    const { video, tasks } = await load(userId, id)
    if (video.stage !== "listening") return
    if (tasks.some((t) => t.kind === "vocals" && isOpen(t))) stop("The song is still being listened to.")
    await save(video, { stage: "lyrics", problem: null, brief: { ...video.brief, singer: null } })
  }

  /**
   * Changes what was chosen at the start of a video that is already under way, and answers with the video to show.
   * Free. Pictures and clips are never lost: when they don't fit the change, a new video is made beside this one.
   */
  async function revise(userId: string, id: string, change: MusicChange): Promise<string> {
    const sent = [change.song?.path, change.singer, ...change.scenes].filter((p): p is string => typeof p === "string" && p.startsWith(`${userId}/`))
    /** Copies made for a new video, which nothing else knows about until it is saved. */
    const copies: string[] = []
    let start: MusicVideo | null = null, shown = id, saved = false, used: string[] = []
    try {
      const first = (await load(userId, id)).video
      const done = await alone(first, async () => {
        const { video, tasks } = await load(userId, id)
        const plan = reviseVideo(video, tasks, change)
        if ("error" in plan) return stop(plan.error)
        used = plan.how === "none" ? [] : [plan.brief.singer, ...plan.brief.scenes].filter((p): p is string => Boolean(p))
        if (plan.how === "none") return true
        if (plan.how === "here") {
          if (tasks.some((t) => t.kind === "still" && isOpen(t)) && plan.brief.style !== video.brief.style) stop("Wait for the pictures being made to finish first.")
          if (plan.listen && tasks.filter((t) => t.kind === "vocals").length >= MAX_SEPARATIONS) stop("The singing couldn't be separated from this song. Try another song.")
          const change = { brief: plan.brief, ...(plan.restart ? { stage: "lyrics" as const, shots: [], finished: null } : {}), ...(plan.listen ? { stage: "listening" as const, words: [], shots: [], finished: null } : {}), ...(video.stage === "listening" && !plan.brief.singer && video.brief.singer ? { problem: null } : {}) }
          await rewrite(video, change)
          saved = true
          if (plan.listen || (video.stage === "listening" && plan.brief.singer && !tasks.some((t) => t.kind === "vocals" && (isOpen(t) || t.status === "ready")) && !video.problem)) start = { ...video, ...change }
          return true
        }
        // Each video owns its files, so deleting one never breaks the other.
        const copy = async (path: string) => {
          if (sent.includes(path)) return path
          const to = `${userId}/${randomUUID()}.${path.split(".").pop()}`
          const { error } = await files().copy(path, to)
          if (error) throw new Error(error.message)
          copies.push(to)
          return to
        }
        const { brief } = plan, made = new Map<string, Promise<string>>()
        const own = (path: string) => { const p = made.get(path) ?? copy(path); made.set(path, p); return p }
        const next: MusicVideo["brief"] = { ...brief, singer: brief.singer && (await own(brief.singer)), scenes: await Promise.all(brief.scenes.map(own)), ...(brief.cast ? { cast: await Promise.all(brief.cast.map(async (p) => ({ ...p, photo: await own(p.photo) }))) } : {}) }
        if (change.song) shown = (start = await accept(userId, { songPath: change.song.path, brief: next })).id
        else {
          const { data, error } = await db.from("music_videos").insert({
            user_id: userId, title: video.title, rights_at: iso(), used_at: iso(), brief: next, stage: plan.listen ? "listening" : "lyrics", words: plan.listen ? [] : video.words,
            song: { ...video.song, path: await own(video.song.path), vocals: video.song.vocals ? await own(video.song.vocals) : null },
          }).select("*")
          if (error || !data?.length) throw new Error(error?.message ?? "Not saved")
          shown = (data[0] as MusicVideo).id
          if (plan.listen) start = data[0] as MusicVideo
        }
        saved = true
        return true
      })
      if (!done) stop("Wait a moment for what's being done to finish, then try again.")
    } catch (e) {
      // They never joined a video, so nothing else would ever clean them up.
      if (!saved) await files().remove([...new Set([...sent, ...copies])])
      throw e
    }
    // A picture that was sent and then not needed belongs to nobody.
    const spare = sent.filter((p) => p !== change.song?.path && !used.includes(p))
    if (spare.length) await files().remove(spare)
    const waiting = start as MusicVideo | null
    if (waiting?.brief.singer) await separate(waiting, waiting.id === id ? (await load(userId, id)).tasks : []).catch((e) => save(waiting, { problem: e instanceof MusicError ? e.message : "Listening couldn't start." }))
    // Another song with nothing made from the first one: that was a wrong pick, not a second video.
    if (shown !== id) {
      const old = await load(userId, id)
      if (!hasMade(old.video, old.tasks) && !old.video.finished && !old.tasks.some((t) => t.kind === "look")) {
        // Still being listened to: it leaves the list now, and the nightly clean-up takes its files once that ends.
        if (old.tasks.some(isOpen)) await db.from("music_videos").update({ used_at: null }).eq("id", id).eq("user_id", userId)
        else await remove(userId, id)
      }
    }
    return shown
  }

  // ── Shots ──

  async function plan(userId: string, id: string, lines: string[] | null, voices?: Voice[] | null) {
    const { video, tasks } = await load(userId, id)
    if (video.stage !== "lyrics") return
    const words = lines ? correctLyrics(video.words, lines, voices) : video.words
    if (!words) return stop("The lyrics changed. Reload the page and try again.")
    const spans = withVoices(cutSong({ words, seconds: video.song.seconds, beats: video.song.beats, hasSinger: Boolean(video.brief.singer && video.song.vocals), mode: musicMode(video.brief.mode) }).map((s) => ({ ...s, visual: "", motion: "" })), words)
    if (spans.length > MAX_MUSIC_SHOTS) stop("This song needs too many shots. Choose a shorter part of it.")
    const done = await alone(video, async () => {
      const made = await deps.direct({ idea: video.brief.idea, style: video.brief.style, hasSinger: Boolean(video.brief.singer), mode: musicMode(video.brief.mode), shape: musicShape(video.brief.shape).id, scenePictures: video.brief.scenes.length, shots: spans.map((s) => forDirector(video, s)), ...castFor(video) })
      if (!made) return stop("The shots couldn't be planned. Try again. Nothing was charged.")
      const shots: MusicShot[] = spans.map((s, i) => ({ ...s, visual: made!.shots[i].visual, motion: made!.shots[i].motion, key: i + 1, ...planned(video, made!.shots[i].people, s) }))
      // Left from shots planned before the creator went back. New shots begin with the same numbers.
      if (tasks.some((t) => t.kind === "still" || t.kind === "clip")) {
        const { error } = await db.from("music_tasks").delete().eq("video_id", id).in("kind", ["still", "clip"]).in("status", ["ready", "failed", "cancelled"])
        if (error) throw new Error(error.message)
      }
      const { data, error } = await db.from("music_videos").update({ stage: "storyboard", title: made!.title, words, shots, problem: null, updated_at: iso() })
        .eq("id", id).eq("stage", "lyrics").select("id")
      if (error) throw new Error(error.message)
      if (!data?.length) return true
      // The creator's own scene pictures are used as they are, so they cost nothing.
      const own = made!.shots.flatMap((s, i) => (s.picture ? [{ shot: i + 1, path: video.brief.scenes[s.picture - 1] }] : []))
      for (const p of own) await setPicture(video, [], p.shot, p.path, false)
      return true
    })
    if (!done) stop("The shots are already being planned.")
  }

  const castFor = (video: MusicVideo) => (hasCast(video.brief) ? { cast: castOf(video.brief).map((p) => ({ name: p.name, role: roleLabel(p.role), group: p.role === "group" })) } : {})
  const forDirector = (video: MusicVideo, { start, end, lyric, sing, voice }: MusicShot) => ({ start, end, lyric, sing, ...(sing && voice && hasCast(video.brief) ? { singer: singerOf(castOf(video.brief), voice)?.name } : {}) })
  /** When the song says who sings a line, that decides, not the planner. */
  function planned(video: MusicVideo, people: number[] | undefined, { sing, voice }: MusicShot): { who?: number[] } {
    const who = hasCast(video.brief) && !(sing && voice) ? plannedWho(people ?? [], sing, castOf(video.brief)) : undefined
    return who ? { who } : {}
  }

  /** Writes the shots that have no picture yet again, with everyone who is in the video now. Free, and the cuts stay. */
  async function replan(userId: string, id: string) {
    const { video, tasks } = await load(userId, id)
    if (video.stage !== "storyboard") stop("Plan the shots first.")
    if (!hasCast(video.brief)) stop("Add someone to the cast first.")
    const open = video.shots.map((_, i) => !currentStill(video.shots, tasks, i) && !shotBusy(tasks, keyOf(video.shots, i)))
    if (!open.some(Boolean)) stop("Every shot has a picture already. Choose who is in each one in Scenes.")
    const done = await alone(video, async () => {
      const shots = video.shots.map((s) => forDirector(video, s))
      const made = await deps.direct({ idea: video.brief.idea, style: video.brief.style, hasSinger: Boolean(video.brief.singer), mode: musicMode(video.brief.mode), shape: musicShape(video.brief.shape).id, scenePictures: 0, shots, ...castFor(video) })
      if (!made) return stop("The shots couldn't be planned. Try again. Nothing was charged.")
      await recut(video, video.shots.map((s, i) => (open[i] ? { ...s, visual: made!.shots[i].visual, motion: made!.shots[i].motion, like: undefined, who: planned(video, made!.shots[i].people, s).who } : s)))
      return true
    })
    if (!done) stop("The shots are already being planned.")
  }

  // ── People ──

  async function changeCast(userId: string, id: string, command: CastCommand) {
    let done: ReturnType<typeof castCommand>
    try {
      const { video, tasks } = await load(userId, id)
      if (video.stage === "listening") stop("Wait until the song has been listened to.")
      const cast = castOf(video.brief)
      if (command.do === "add" && [...cast.map((p) => p.photo), ...video.brief.scenes, ...tasks.map((t) => t.result)].includes(command.photo)) return stop("That photo is already used in this video.")
      const person = "person" in command ? cast.find((p) => p.id === command.person) : command.do === "drop" ? wearing(cast, command.look)?.person : undefined
      const looks = person?.outfits.map((o) => o.id) ?? []
      // What is being made was paid for with them in it, and may have to be sent once more.
      if (person && command.do !== "outfit" && command.do !== "voice" && tasks.some((t) => isOpen(t) && (t.kind === "look" ? looks.includes(t.shot)
        : t.kind === "still" && video.shots.some((s, i) => keyOf(video.shots, i) === t.shot && whoOf(s, cast)?.some((l) => looks.includes(l)))))) stop("Wait for the pictures they're in to finish first.")
      if (command.do === "voice" && tasks.some((t) => isOpen(t) && t.kind === "still" && t.made_from.sing)) stop("Wait for the singing pictures being made to finish first.")
      done = castCommand(video, command)
      if ("error" in done) return stop(done.error)
      await rewrite(video, { brief: done.brief, ...(done.shots === video.shots ? {} : { shots: done.shots }) })
      if (command.do === "remove") await files().remove([person!.photo])
    } catch (e) {
      // They never joined, so nothing else knows about their photo.
      if (command.do === "add" && command.photo.startsWith(`${userId}/`) && !(e instanceof MusicError && /already used/.test(e.message))) await files().remove([command.photo])
      throw e
    }
  }

  /** Draws somebody from head to shoes in one outfit. One picture. */
  async function makeLook(userId: string, id: string, look: number) {
    const { video, tasks } = await load(userId, id)
    if (video.stage === "listening" || !wearing(castOf(video.brief), look)) return stop("That outfit isn't there any more.")
    if (forShot(tasks, "look", look).some(isOpen)) stop("That's already being made.")
    await order(video, tasks, [{ kind: "look", shot: look, units: 1, made_from: {} }])
  }

  // ── What was chosen for a shot ──

  /** Free. A picture made before the change stays until the creator asks for a new one. */
  async function changeScene(userId: string, id: string, key: number, command: SceneCommand) {
    const { video, tasks } = await load(userId, id)
    shotOf(video, key)
    if (shotBusy(tasks, key)) stop("Wait for this shot to finish first.")
    const done = sceneCommand(video, key, command)
    if ("error" in done) return stop(done.error)
    await recut(video, done.shots)
  }

  /** One look for every shot that doesn't have its own. */
  async function setStyle(userId: string, id: string, style: string) {
    const { video, tasks } = await load(userId, id)
    if (video.brief.style === style) return
    if (tasks.some((t) => t.kind === "still" && isOpen(t))) stop("Wait for the pictures being made to finish first.")
    await rewrite(video, { brief: { ...video.brief, style, began: video.brief.began ?? video.brief.style } })
  }

  /** Back to the picture all the changes began with. Free, because it is already there. */
  async function freshPicture(userId: string, id: string, key: number) {
    const { video, tasks } = await load(userId, id)
    const { shot, n } = shotOf(video, key), { first, changes } = changesOf(tasks, currentStill(video.shots, tasks, n - 1))
    if (!first || !changes) return stop("This picture hasn't been changed.")
    if (shotBusy(tasks, key)) stop("Wait for this shot to finish first.")
    await setPicture(video, tasks, key, first.result!, shot.sing, first.made_from.as)
  }

  /** Every request names a shot by its key, so a page that is out of date never changes a different shot. */
  function shotOf(video: MusicVideo, key: number) {
    const i = video.stage === "storyboard" ? video.shots.findIndex((_, k) => keyOf(video.shots, k) === key) : -1
    if (i < 0) return stop("That shot isn't there any more. Look again and retry.")
    return { shot: video.shots[i], n: i + 1 }
  }
  const shotBusy = (tasks: MusicTask[], key: number) => tasks.some((t) => t.shot === key && (t.kind === "still" || t.kind === "clip") && isOpen(t))

  async function setPicture(video: MusicVideo, tasks: MusicTask[], key: number, path: string, sing: boolean, as?: string) {
    const { error } = await db.from("music_tasks").insert({
      video_id: video.id, user_id: video.user_id, kind: "still", shot: key, status: "ready", result: path, made_from: { sing, ...(as ? { as } : {}) },
      attempt: Math.max(0, ...forShot(tasks, "still", key).map((t) => t.attempt)) + 1,
    })
    if (error?.code === "23505") stop("That shot just changed. Try again.")
    if (error) throw new Error(error.message)
  }
  async function replacePicture(userId: string, id: string, key: number, path: string) {
    const { video, tasks } = await load(userId, id)
    const { shot } = shotOf(video, key)
    if (shotBusy(tasks, key)) stop("Wait for this shot to finish first.")
    await setPicture(video, tasks, key, path, shot.sing)
  }

  /** Makes every picture that is missing, or only those of the first seconds. */
  async function makePictures(userId: string, id: string, only?: number, opening = false) {
    const { video, tasks } = await load(userId, id)
    if (video.stage !== "storyboard") stop("Plan the shots first.")
    const wanted = only ? (shotBusy(tasks, only) ? stop("That's already being made.") : [shotOf(video, only).n]) : musicPrice(opening ? openingShots(video.shots) : video.shots, tasks).pictures
    await order(video, tasks, wanted.map((n) => ({ kind: "still" as const, shot: keyOf(video.shots, n - 1), units: 1, made_from: { sing: video.shots[n - 1].sing, as: settingsOf(video.shots[n - 1], video.brief) } })))
  }

  /** One change, in the creator's words, to a finished picture. */
  async function changePicture(userId: string, id: string, key: number, note: string) {
    const { video, tasks } = await load(userId, id)
    const { shot, n } = shotOf(video, key)
    const still = currentStill(video.shots, tasks, n - 1)
    if (!still) return stop("Make this picture first.")
    if (shotBusy(tasks, key)) stop("Wait for this shot to finish first.")
    await order(video, tasks, [{ kind: "still", shot: key, units: 1, made_from: { sing: shot.sing, change: { note, of: still.id }, as: still.made_from.as ?? (outdated(still, shot, video.brief) ? "earlier" : settingsOf(shot, video.brief)) } }])
  }

  /** Singing or scene. Its picture is made again, because the two are framed differently. */
  async function switchShot(userId: string, id: string, key: number, sing: boolean) {
    const { video, tasks } = await load(userId, id)
    const { shot, n } = shotOf(video, key)
    if (shot.sing === sing) return
    if (sing && !(video.brief.singer && video.song.vocals)) stop("Add a singer to use singing shots.")
    if (sing && !shot.lyric) stop("Nobody sings in this part of the song.")
    if (shotBusy(tasks, key)) stop("Wait for this shot to finish first.")
    await recut(video, video.shots.map((s, i) => (i === n - 1 ? switched(s, sing, castOf(video.brief)) : s)))
  }

  /** Saves changed shots, unless they changed somewhere else in the meantime. The old ones can be brought back. */
  async function recut(video: MusicVideo, shots: MusicShot[], undo = [...(video.brief.undo ?? []), settled(video.shots)].slice(-MAX_UNDO)) {
    // A finished video from before its cuts were noted down was made with the cuts as they are now.
    const finished = video.finished && { ...video.finished, cuts: video.finished.cuts ?? cutsOf(video.shots) }
    await rewrite(video, { shots: withVoices(settled(shots), video.words), brief: { ...video.brief, undo }, finished })
  }
  async function rewrite(video: MusicVideo, change: Partial<Pick<MusicVideo, "shots" | "brief" | "finished" | "words">>) {
    const { data, error } = await db.from("music_videos").update({ ...change, updated_at: iso() })
      .eq("id", video.id).eq("updated_at", video.updated_at).select("id")
    if (error) throw new Error(error.message)
    if (!data?.length) stop("The storyboard just changed. Try again.")
  }

  /** Trim, split, join or move. Free: it only changes what is still to be made. */
  async function editShot(userId: string, id: string, key: number, edit: ShotEdit) {
    const { video, tasks } = await load(userId, id)
    const { n } = shotOf(video, key)
    const kept = new Set([...tasks.filter((t) => t.kind === "still" || t.kind === "clip").map((t) => t.shot), ...[video.shots, ...(video.brief.undo ?? [])].flatMap((list) => list.map((_, i) => keyOf(list, i)))])
    const free = Array.from({ length: MAX_MUSIC_SHOTS }, (_, i) => i + 1).find((k) => !kept.has(k)) ?? null
    const done = editShots(video.shots, { ...video.song, words: video.words }, n, edit, free)
    if ("error" in done) return stop(done.error)
    if (done.touched.some((k) => shotBusy(tasks, keyOf(video.shots, k - 1)))) stop("Wait for this shot and the one beside it to finish first.")
    await recut(video, done.shots)
  }

  async function undoEdit(userId: string, id: string) {
    const { video, tasks } = await load(userId, id)
    const undo = video.brief.undo ?? []
    if (video.stage !== "storyboard" || !undo.length) return stop("There's nothing to undo.")
    // A shot being made may not be in the older version, and it is being paid for.
    if (tasks.some((t) => (t.kind === "still" || t.kind === "clip") && isOpen(t))) stop("Wait for what's being made to finish, then undo.")
    // The words may have been corrected since.
    await recut(video, worded(undo.at(-1)!, video.words), undo.slice(0, -1))
  }

  /**
   * Corrects the words after the shots are planned. Free: the lips follow the recording, so nothing is filmed
   * again. A shot whose words turn out not to be sung becomes a scene, unless it was already filmed.
   */
  async function fixWords(userId: string, id: string, lines: string[]) {
    const { video, tasks } = await load(userId, id)
    if (video.stage !== "storyboard") return stop("Plan the shots first.")
    if (tasks.some((t) => (t.kind === "still" || t.kind === "clip") && isOpen(t))) stop("Wait for what's being made to finish, then fix the words.")
    const words = correctLyrics(video.words, lines)
    if (!words) return stop("The lyrics changed. Reload the page and try again.")
    const shots = worded(settled(video.shots), words).map((s, i) => (s.sing && !s.lyric && !currentClip(video.shots, tasks, i) ? switched(s, false, castOf(video.brief)) : s))
    // Its captions show the old words, so a finished video has to be put together again.
    await rewrite(video, { words, shots: withVoices(shots, words), ...(video.finished ? { finished: { ...video.finished, cuts: "" } } : {}) })
  }

  async function approve(userId: string, id: string, stills: string[]) {
    const { video, tasks } = await load(userId, id)
    // Exactly the pictures the creator was looking at; one that has changed since is left alone.
    const current = video.shots.map((_, i) => currentStill(video.shots, tasks, i)).filter((t): t is MusicTask => Boolean(t && stills.includes(t.id)))
    for (const t of current) if (!t.approved) await mark(t, ["ready"], { approved: true })
  }

  // ── Clips ──

  function clipOrder(video: MusicVideo, tasks: MusicTask[], n: number, free = false): Order {
    const shot = video.shots[n - 1], quiet = quietIn(video.words, castOf(video.brief), shot, shot.end + SING_TAIL_S)
    return { kind: "clip", shot: keyOf(video.shots, n - 1), units: clipUnits(Math.round((shot.end - shot.start) * 10) / 10), free, made_from: { still: currentStill(video.shots, tasks, n - 1)!.id, cut: [shot.start, shot.end], ...(quiet.length ? { quiet } : {}) } }
  }
  async function vocalsFor(video: MusicVideo) {
    return (video.song.vocals && readWav(await read(video.song.vocals))) || stop("The singing is missing. Start again with the song.")
  }
  /** Read before anything is charged, and once for the whole set. */
  const filming = async (video: MusicVideo, tasks: MusicTask[], shots: number[]) =>
    sender(video, tasks, { vocals: shots.some((n) => video.shots[n - 1].sing) ? await vocalsFor(video) : null })

  /** Films every shot that still needs it, or only those of the first seconds. `expected` is the price the creator saw and agreed to. */
  async function makeClips(userId: string, id: string, expected: number, opening = false) {
    const { video, tasks } = await load(userId, id)
    if (video.stage !== "storyboard") stop("Plan the shots first.")
    const wanted = opening ? openingShots(video.shots) : video.shots
    const waiting = wanted.findIndex((_, i) => !currentStill(video.shots, tasks, i)?.approved || isOpen(forShot(tasks, "still", keyOf(video.shots, i))[0]))
    if (waiting >= 0) stop(`Approve the picture for shot ${waiting + 1} first.`)
    const price = musicPrice(wanted, tasks)
    if (price.units !== expected) stop("The price changed. Check it and try again.")
    await order(video, tasks, price.clips.map((n) => clipOrder(video, tasks, n)), await filming(video, tasks, price.clips))
  }

  async function redoClip(userId: string, id: string, key: number, expected: number) {
    const { video, tasks } = await load(userId, id)
    const { shot, n } = shotOf(video, key)
    if (!currentStill(video.shots, tasks, n - 1)?.approved) stop("Approve this picture first.")
    if (shotBusy(tasks, key)) stop("That's already being made.")
    const free = freeRedoLeft(video.shots, tasks, n - 1)
    if ((free ? 0 : clipUnits(shot.end - shot.start)) !== expected) stop("The price changed. Check it and try again.")
    await order(video, tasks, [clipOrder(video, tasks, n, free)], await filming(video, tasks, [n]))
  }

  // ── Moving on ──

  /** Finishes whatever Kie has finished, then takes the next free step. Called while the page is open. */
  async function advance(userId: string, id: string) {
    let state = await load(userId, id)
    const open = state.tasks.filter(isOpen)
    // A few at a time, and not for long: a full song can have dozens open, and each finished clip is a download.
    const queue = [...open], until = now() + 25_000
    let changed = false
    await Promise.all(Array.from({ length: 6 }, async () => {
      for (let t = queue.shift(); t && now() < until; t = queue.shift()) {
        if (await finish(t).catch((e) => { console.error("[music] check failed", e instanceof Error ? e.message : e); return false })) changed = true
      }
    }))
    if (changed) state = await load(userId, id)
    const { video, tasks } = state
    if (video.stage === "listening" && !video.problem) {
      if (!video.brief.singer) { await listen(video, null); return load(userId, id) }
      const vocals = forShot(tasks, "vocals", 0)
      const ready = vocals.find((t) => t.status === "ready")
      if (ready) { await listen(video, ready); return load(userId, id) }
      if (vocals.length && !vocals.some(isOpen)) {
        await save(video, { problem: "The singing couldn't be separated from the music." })
        return load(userId, id)
      }
    }
    return state
  }

  /** The provider's callback: finishes one task by its provider id. Null when it isn't one we wait on. */
  async function finishByTask(task: string) {
    const { data, error } = await db.from("music_tasks").select("*").eq("task", task).eq("status", "running").limit(1)
    if (error) throw new Error(error.message)
    return data?.length ? finish(data[0] as MusicTask) : null
  }

  /** The nightly sweep: whatever is still open and nobody came back for. */
  async function finishStale(before: Date, limit: number) {
    const { data, error } = await db.from("music_tasks").select("*").in("status", ["held", "running"]).lt("created_at", before.toISOString()).order("created_at", { ascending: true }).limit(limit)
    if (error) throw new Error(error.message)
    let ended = 0
    for (const t of (data ?? []) as MusicTask[]) if (await finish(t).catch(() => false)) ended++
    return { checked: data?.length ?? 0, ended }
  }

  /** Removes a video with its private song, vocals and pictures. Edits already in the Editor are kept. */
  async function remove(userId: string, id: string) {
    const { video, tasks } = await load(userId, id)
    if (tasks.some(isOpen)) stop("Wait for the shots being made to finish, then delete it.")
    const { error } = await db.from("music_videos").update({ used_at: null }).eq("id", id).eq("user_id", userId)
    if (error) throw new Error(error.message)
    // It is gone for the creator from here. If a file won't go now, the nightly clean-up tries again.
    await purge(video, tasks).catch((e) => console.error("[music] files not deleted yet", e instanceof Error ? e.message : e))
  }

  /** Files first, then the row: the row is the only record of which files there are. */
  async function purge(video: MusicVideo, tasks: MusicTask[]) {
    const paths = [video.song.path, video.song.vocals, video.brief.singer, ...(video.brief.cast ?? []).map((p) => p.photo), ...(video.brief.gone ?? []), ...video.brief.scenes, ...tasks.map((t) => (t.kind === "clip" ? voicePath(t) : t.result))]
      .filter((p): p is string => typeof p === "string" && p.startsWith(`${video.user_id}/`))
    const { error: kept } = await files().remove([...new Set(paths)])
    if (kept) throw new Error(kept.message)
    const { error } = await db.from("music_videos").delete().eq("id", video.id)
    if (error) throw new Error(error.message)
  }

  /** The nightly clean-up: videos nobody has opened since `before`, and any deletion that didn't finish. */
  async function expire(before: Date | null, limit: number) {
    const cutoff = before?.toISOString()
    const { data, error } = await db.from("music_videos").select("*").or(cutoff ? `used_at.is.null,used_at.lt.${cutoff}` : "used_at.is.null").order("used_at", { ascending: true }).limit(limit)
    if (error) throw new Error(error.message)
    let deleted = 0
    for (const video of (data ?? []) as MusicVideo[]) {
      try {
        const { data: tasks, error: unread } = await db.from("music_tasks").select("*").eq("video_id", video.id)
        if (unread) throw new Error(unread.message)
        if ((tasks as MusicTask[]).some(isOpen)) continue
        if (video.used_at) {
          // Opened a moment ago? Then it stays.
          const { data: mine, error: unclaimed } = await db.from("music_videos").update({ used_at: null }).eq("id", video.id).lt("used_at", cutoff!).select("id")
          if (unclaimed) throw new Error(unclaimed.message)
          if (!mine?.length) continue
        }
        await purge(video, tasks as MusicTask[])
        deleted++
      } catch (e) { console.error("[music] clean-up will try again", video.id, e instanceof Error ? e.message : e) }
    }
    return { checked: data?.length ?? 0, deleted }
  }

  return { load, create, advance, retrySong, scenesOnly, revise, plan, makePictures, changePicture, replacePicture, switchShot, editShot, undoEdit, fixWords, replan, changeCast, makeLook, changeScene, setStyle, freshPicture, approve, makeClips, redoClip, alone, save, read, link, finishByTask, finishStale, remove, expire }
}
export type MusicEngine = ReturnType<typeof musicEngine>

/** What the page shows. Private files become short-lived links; provider ids and paths stay here. */
export async function musicView({ video, tasks }: { video: MusicVideo; tasks: MusicTask[] }, link: (path: string) => Promise<string>, now = Date.now()) {
  const price = musicPrice(video.shots, tasks)
  const clips = video.shots.map((_, i) => currentClip(video.shots, tasks, i))
  const board = video.stage === "storyboard", can = board ? shotEdits(video.shots, { ...video.song, words: video.words }) : []
  /** It didn't come through the first time and is being made again, free. */
  const again = (t?: MusicTask) => Boolean(isOpen(t) && t!.made_from.again)
  const job = (t?: MusicTask) => (isOpen(t) ? ("working" as const) : t?.status === "failed" ? ("failed" as const) : ("idle" as const))
  const first = openingShots(video.shots), firstPrice = musicPrice(first, tasks)
  const cast = castOf(video.brief), people = video.stage === "listening" ? [] : cast
  return {
    /** Everyone in it. Empty until the song has been listened to. */
    cast: await Promise.all(people.map(async (p) => ({
      id: p.id, name: p.name, role: p.role, photoUrl: await link(p.photo).catch(() => null), shots: video.shots.filter((s) => whoOf(s, cast)?.some((l) => p.outfits.some((o) => o.id === l))).length,
      looks: await Promise.all(p.outfits.map(async (o) => { const picture = lookOf(tasks, o.id), last = forShot(tasks, "look", o.id)[0]
        return { id: o.id, words: o.words, picture: picture?.id ?? null, url: picture ? await link(picture.result!).catch(() => null) : null, state: job(last), error: last?.status === "failed" ? last.error : null } })),
    }))),
    /** Shots the planner could still write again with everyone in them. */
    canReplan: board && hasCast(video.brief) && video.shots.some((_, i) => !currentStill(video.shots, tasks, i) && !forShot(tasks, "still", keyOf(video.shots, i)).some(isOpen)),
    id: video.id, title: video.title, stage: video.stage, seconds: video.song.seconds, section: video.brief.section ?? null, problem: video.problem, style: video.brief.style, shape: musicShape(video.brief.shape).id, mode: musicMode(video.brief.mode),
    busy: Boolean(video.busy_until && Date.parse(video.busy_until) > now), hasSinger: Boolean(video.brief.singer && video.song.vocals),
    songUrl: await link(video.song.path).catch(() => null),
    vocalsUrl: video.song.vocals ? await link(video.song.vocals).catch(() => null) : null,
    /** What was chosen at the start, to go back to. */
    setup: {
      model: video.brief.model ?? ("auto" as const), idea: video.brief.idea, cast: hasCast(video.brief), /** Something was made, so some changes begin a new video. */ made: hasMade(video, tasks),
      singer: video.brief.singer ? { url: await link(video.brief.singer).catch(() => null) } : null, scenes: await Promise.all(video.brief.scenes.map(async (p) => ({ url: await link(p).catch(() => null) }))),
    },
    singerUrl: board && video.brief.singer ? await link(video.brief.singer).catch(() => null) : null,
    canUndo: board && Boolean(video.brief.undo?.length),
    lines: video.stage !== "listening" ? lyricLines(video.words).map(({ start, end, text, by }) => ({ start, end, text, by: by ?? null })) : [],
    /** Whether two people were heard singing, and who each of them is in the cast. */
    voices: { two: twoVoices(video.words), singers: ([1, 2] as const).map((v) => singerOf(cast, v)?.id ?? null) },
    shots: await Promise.all(video.shots.map(async (s, i) => {
      const still = currentStill(video.shots, tasks, i), lastStill = forShot(tasks, "still", keyOf(video.shots, i))[0]
      const clip = clips[i], lastClip = forShot(tasks, "clip", keyOf(video.shots, i))[0]
      return {
        n: i + 1, key: keyOf(video.shots, i), can: can[i], start: s.start, end: s.end, lyric: s.lyric, sing: s.sing, visual: s.visual, units: clipUnits(s.end - s.start),
        who: whoOf(s, cast), size: s.size ?? null, place: s.place ?? "", look: s.look ?? null, voice: s.voice ?? null, both: voicesIn(video.words, s.start, s.end).both,
        still: { changes: changesOf(tasks, still).changes, /** Something was chosen since it was made. */ old: Boolean(still && outdated(still, s, video.brief)), id: still?.id ?? null, url: still ? await link(still.result!).catch(() => null) : null, approved: Boolean(still?.approved), state: job(lastStill), again: again(lastStill), error: lastStill?.status === "failed" ? lastStill.error : null },
        clip: { url: clip?.result ?? null, state: job(lastClip), again: again(lastClip), error: lastClip?.status === "failed" ? lastClip.error : null, freeRedo: freeRedoLeft(video.shots, tasks, i) },
      }
    })),
    price: { pictures: price.pictures.length, units: price.units, clips: price.clips.length },
    /** The first seconds on their own, when that is less than the whole video. */
    opening: board && first.length < video.shots.length ? { shots: first.length, end: first.at(-1)!.end, pictures: firstPrice.pictures.length, units: firstPrice.units, clips: firstPrice.clips.length } : null,
    finished: video.finished ? { ...video.finished, current: clips.every((c, i) => c?.id === video.finished!.clips[i]) && (video.finished.cuts ?? cutsOf(video.shots)) === cutsOf(video.shots) } : null,
  }
}
export type MusicView = Awaited<ReturnType<typeof musicView>>
