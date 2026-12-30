"use client"

import { useState } from "react"
import { MusicStudio } from "@/interface/components/music/MusicStudio"
import { VisioAgent, VisioProblem, type VisioHandle } from "@/interface/components/visio/VisioAgent"
import { studioShow } from "@/interface/components/visio/studio-show"
import type { MusicApi } from "@/interface/components/music/music-api"
import type { MusicMode, MusicShape } from "@/core/config/music"
import { cutSong, labelVoices, lyricLines, correctLyrics, worded, type SungWord } from "@/core/services/music/phrases"
import { castCommand, castOf, plannedWho, sceneCommand, settingsOf, switched, withVoices } from "@/core/services/music/cast"
import { changesOf, currentClip, currentStill, musicView, openingShots, type MusicShot, type MusicTask, type MusicVideo } from "@/core/services/music/engine"
import { reviseVideo, type MusicChange } from "@/core/services/music/revise"
import { cutsOf, editShots, keyOf, settled } from "@/core/services/music/edit"

/** A pretend server in memory, using the real cutting, pricing and view code. ?fail=song|clip shows failures, ?fail=again a shot tried twice, ?fail=face a photo without a face, ?fail=saved a video from another day, ?fail=old a video about to be deleted, ?fail=duet a song with two singers. */
function pretend(fail: string | null): MusicApi {
  let video: MusicVideo | null = null, tasks: MusicTask[] = [], songUrl = "", exportAt = 0
  const files = new Map<string, string>(), duet = fail === "duet"
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
  const picture = (n: number, sing: boolean) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 90 160" preserveAspectRatio="xMidYMid slice"><rect x="-300" width="900" height="160" fill="hsl(${n * 47} 30% 22%)"/><circle cx="45" cy="${sing ? 70 : 110}" r="${sing ? 26 : 10}" fill="hsl(${n * 47} 35% 62%)"/></svg>`)}`
  const answer = async (error?: string) => ({ view: await musicView({ video: video!, tasks }, async (p) => files.get(p) ?? songUrl), ...(error ? { error } : {}) })
  const add = (kind: MusicTask["kind"], shot: number, made_from: MusicTask["made_from"], extra: Partial<MusicTask> = {}) => {
    tasks = [...tasks, { id: crypto.randomUUID(), video_id: "v", user_id: "u", kind, shot, attempt: tasks.filter((t) => t.kind === kind && t.shot === shot).length + 1, status: "running", free: false, approved: false, made_from, task: "t", result: null, error: null, created_at: new Date().toISOString(), updated_at: "", ...extra }]
  }
  const place = (key: number) => video!.shots.findIndex((_, i) => keyOf(video!.shots, i) === key)
  const at = (key: number) => video!.shots[place(key)]
  const film = (i: number, free = false) => { const s = video!.shots[i]; add("clip", keyOf(video!.shots, i), { still: currentStill(video!.shots, tasks, i)!.id, cut: [s.start, s.end] }, { free }) }
  const recut = (shots: MusicShot[], undo = [...(video!.brief.undo ?? []), settled(video!.shots)].slice(-5)) => { video = { ...video!, shots: withVoices(shots, video!.words), brief: { ...video!.brief, undo } } }
  const sung = (seconds: number): SungWord[] => { const text = "city lights are calling me home running through the neon rain we never look back hold on to the night".split(" "); const out: SungWord[] = []; for (let t = 2, i = 0; t < seconds - 3; i++) { out.push({ word: text[i % text.length], start: t, end: t + 0.4 }); t += i % 6 === 5 ? 1.4 : 0.5 } return out }
  const photo = () => { const c = document.createElement("canvas"); c.width = 540; c.height = 960; const x = c.getContext("2d")!; x.fillStyle = "#355"; x.fillRect(0, 0, 540, 960); return c.toDataURL("image/jpeg") }
  // A video from another day: nothing about it is on this device.
  if (fail === "saved" && typeof document !== "undefined") {
    files.set("face.jpg", picture(3, true)); files.set("scene.jpg", photo())
    video = { id: "00000000-0000-4000-8000-000000000002", user_id: "u", title: "Untitled", stage: "lyrics", song: { path: "s", seconds: 30, vocals: "s" }, brief: { style: "choir", idea: "a chapel at dawn", singer: "face.jpg", scenes: ["scene.jpg"], shape: "9:16", mode: "performance", model: "kling", section: { start: 12, end: 42 } }, words: sung(30), shots: [], finished: null, problem: null, busy_until: null, used_at: null, created_at: "", updated_at: "" }
  }
  return {
    list: async () => ({ keepDays: 30, videos: video ? [{ id: video.id, title: video.title, stage: video.stage, createdAt: "", done: Boolean(video.finished), daysLeft: fail === "old" ? 5 : 30 }] : [] }),
    face: async () => { await wait(fail === "face" ? 1500 : 300); return { problem: fail === "face" ? "none" : null } },
    upload: async (blob, ext) => { await wait(200); const p = `${crypto.randomUUID()}.${ext}`; files.set(p, URL.createObjectURL(blob)); if (ext === "wav") { songUrl = files.get(p)!; files.set("seconds", String((blob.size - 44) / 176400)) } return p },
    create: async (raw) => {
      const b = raw as { songPath: string; singer: string | null; scenes: string[]; style: string; idea: string; shape: MusicShape; mode: MusicMode }
      const seconds = Math.floor(Number(files.get("seconds")) * 10) / 10
      video = { id: "00000000-0000-4000-8000-000000000001", user_id: "u", title: "Untitled", stage: "listening", song: { path: b.songPath, seconds }, brief: b, words: [], shots: [], finished: null, problem: null, busy_until: null, used_at: new Date().toISOString(), created_at: "", updated_at: "" }
      tasks = []; if (b.singer) add("vocals", 0, {})
      return answer()
    },
    revise: async (_, raw) => {
      await wait(400)
      const plan = reviseVideo(video!, tasks, raw as MusicChange)
      if ("error" in plan) return answer(plan.error)
      if (plan.how === "none") return answer()
      const song = (raw as MusicChange).song, again = plan.listen || Boolean(song)
      if (plan.how === "new") { tasks = []; video = { ...video!, id: crypto.randomUUID(), finished: null } }
      if (song) video = { ...video!, title: "Untitled", song: { path: song.path, seconds: Math.floor(Number(files.get("seconds")) * 10) / 10 } }
      if (plan.how === "new" || plan.restart || again) { tasks = tasks.filter((t) => t.kind !== "still" && t.kind !== "clip"); video = { ...video!, stage: again ? "listening" : "lyrics", shots: [], ...(again ? { words: [] } : {}) } }
      video = { ...video!, brief: plan.brief }
      return answer()
    },
    check: async () => {
      if (!video) return { error: "That music video wasn't found." }
      if (video.stage === "listening" && !video.problem) { if (fail === "song") { fail = null; video = { ...video, problem: "The singing couldn't be separated from the music." } } else video = { ...video, stage: "lyrics", words: labelVoices(sung(video.song.seconds).map((w, i) => ({ ...w, speaker: duet && Math.floor(i / 12) % 2 ? "b" : "a" }))), song: { ...video.song, vocals: video.brief.singer ? "v" : null } } }
      if (fail === "again" && tasks.some((t) => t.kind === "clip" && t.status === "running")) { fail = null; let first = true; tasks = tasks.map((t) => (t.kind === "clip" && t.status === "running" ? (first ? ((first = false), { ...t, made_from: { ...t.made_from, again: new Date().toISOString() } }) : { ...t, status: "ready", result: "/home/film.mp4" }) : t)); return answer() }
      let broke = false
      tasks = tasks.map((t) => t.status !== "running" ? t : t.kind === "clip" && fail === "clip" && !broke ? ((broke = true), (fail = null), { ...t, status: "failed", error: "The model couldn't find a face in this picture." }) : { ...t, status: "ready", result: t.kind === "still" || t.kind === "look" ? (() => { const p = crypto.randomUUID(); files.set(p, picture(t.shot + t.attempt * 3, Boolean(t.made_from.sing))); return p })() : t.kind === "clip" ? "/home/film.mp4" : "v" })
      return answer()
    },
    retrySong: async () => { video = { ...video!, problem: null }; return answer() },
    scenesOnly: async () => { video = { ...video!, problem: null, stage: "lyrics", brief: { ...video!.brief, singer: null } }; return answer() },
    plan: async (_, lines, voices) => {
      await wait(900)
      const words = lines ? correctLyrics(video!.words, lines, voices)! : video!.words
      if (lines && lyricLines(video!.words).length !== lines.length) return answer("The lyrics changed. Reload the page and try again.")
      const shots = withVoices(cutSong({ words, seconds: video!.song.seconds, hasSinger: Boolean(video!.brief.singer), mode: video!.brief.mode }).map((s) => ({ ...s, visual: "A rooftop above the city at night, rain on the ledge, neon signs far below", motion: "slow push in" })).map((s, i) => ({ ...s, key: i + 1 })), words)
      video = { ...video!, stage: "storyboard", title: "City Lights Are Calling", words, shots }
      const scenes = shots.flatMap((s, i) => (s.sing ? [] : [i + 1]))
      video.brief.scenes.forEach((p, i) => { if (scenes[i]) add("still", scenes[i], { sing: false }, { status: "ready", result: p }) })
      return answer()
    },
    pictures: async (_, only, opening) => { (opening ? openingShots(video!.shots) : video!.shots).forEach((s, i) => { const key = keyOf(video!.shots, i); if (only ? only === key : !currentStill(video!.shots, tasks, i)) add("still", key, { sing: s.sing, as: settingsOf(s, video!.brief) }) }); return answer() },
    change: async (_, key, note) => { const of = currentStill(video!.shots, tasks, place(key))!; add("still", key, { sing: at(key).sing, as: of.made_from.as, change: { note, of: of.id } }); return answer() },
    replace: async (_, key, path) => { add("still", key, { sing: at(key).sing }, { status: "ready", result: path, task: null }); return answer() },
    switchShot: async (_, key, sing) => { recut(video!.shots.map((s) => (s === at(key) ? switched(s, sing, castOf(video!.brief)) : s))); return answer() },
    cast: async (_, c) => {
      await wait(200)
      const done = castCommand(video!, c.do === "add" ? { ...c, at: "now" } : c)
      if ("error" in done) return answer(done.error)
      video = { ...video!, ...done }
      return answer()
    },
    outfit: async (_, look) => { add("look", look, {}); return answer() },
    replan: async () => { await wait(900); const cast = castOf(video!.brief); recut(video!.shots.map((s, i) => (currentStill(video!.shots, tasks, i) ? s : { ...s, visual: `Written again: ${cast.map((p) => p.name).join(" and ")} on the rooftop`, who: plannedWho([(i % cast.length) + 1, ((i + 1) % cast.length) + 1], s.sing, cast) }))); return answer() },
    scene: async (_, key, c) => { await wait(150); const done = sceneCommand(video!, key, c); if ("error" in done) return answer(done.error); recut(done.shots); return answer() },
    style: async (_, style) => { video = { ...video!, brief: { ...video!.brief, style, began: video!.brief.began ?? video!.brief.style } }; return answer() },
    fresh: async (_, key) => { const { first } = changesOf(tasks, currentStill(video!.shots, tasks, place(key))); add("still", key, { sing: at(key).sing, as: first!.made_from.as }, { status: "ready", result: first!.result, task: null }); return answer() },
    edit: async (_, key, edit) => {
      await wait(150)
      const done = editShots(video!.shots, { ...video!.song, words: video!.words }, place(key) + 1, edit, Math.max(...settled(video!.shots).map((s) => s.key!), ...tasks.map((t) => t.shot)) + 1)
      if ("error" in done) return answer(done.error)
      recut(done.shots)
      return answer()
    },
    undo: async () => { const undo = video!.brief.undo ?? []; if (!undo.length) return answer("There's nothing to undo."); recut(undo.at(-1)!, undo.slice(0, -1)); return answer() },
    words: async (_, lines) => {
      await wait(200)
      const words = correctLyrics(video!.words, lines); if (!words) return answer("The lyrics changed. Reload the page and try again.")
      const shots = worded(settled(video!.shots), words).map((s, i) => (s.sing && !s.lyric && !currentClip(video!.shots, tasks, i) ? switched(s, false, castOf(video!.brief)) : s))
      video = { ...video!, words, shots: withVoices(shots, words), finished: video!.finished && { ...video!.finished, cuts: "" } }
      return answer()
    },
    approve: async (_, ids) => { tasks = tasks.map((t) => (ids.includes(t.id) ? { ...t, approved: true } : t)); return answer() },
    clips: async (_, expected, opening) => { const v = (await answer()).view, price = opening ? v.opening! : v.price; if (price.units !== expected) return answer("The price changed. Check it and try again."); v.shots.slice(0, opening ? v.opening!.shots : undefined).forEach((s, i) => { if (!s.clip.url) film(i) }); return answer() },
    redo: async (_, key, expected) => { film(place(key), expected === 0); return answer() },
    assemble: async (_, captions) => { await wait(400); video = { ...video!, finished: { project: "p", timeline: `t-${Date.now()}`, captions, cuts: cutsOf(video!.shots), clips: video!.shots.map((_, i) => currentClip(video!.shots, tasks, i)!.id) } }; return answer() },
    remove: async () => { video = null; tasks = []; return {} },
    download: async () => ({ error: "Downloads are off in this preview." }),
    // The job only exists a moment after it is asked for, as on the server.
    startExport: async () => { await wait(1500); if (exportAt && Date.now() - exportAt < 8000) return "This video is already rendering."; exportAt = Date.now(); return null },
    exportState: async () => { if (!exportAt) return null; const p = (Date.now() - exportAt) / 80; return p >= 100 ? { status: "completed", progress: 100, stage: null, output_url: "/home/film.mp4", error_message: null } : { status: "rendering", progress: p, stage: "Joining shots", output_url: null, error_message: null } },
  }
}

/** The real Visio on the pretend page, so voice requests can be tried without an account or any charge. */
function voice() {
  let visio: VisioHandle | null = null
  return { take: (handle: VisioHandle | null) => { visio = handle }, studio: studioShow(() => {}, () => {}, () => {}, () => {}, (line) => { visio?.tell(line) }) }
}
const elsewhere = async () => { throw new VisioProblem("Only Music Video works in this preview.") }
const show = { prepare: elsewhere, finish: elsewhere }

export function DevMusic({ fail }: { fail: string | null }) {
  const [api] = useState(() => pretend(fail))
  const [{ take, studio }] = useState(voice)
  return <>
    <MusicStudio api={api} />
    <VisioAgent ref={take} show={show} studio={studio} idea="make a late night music video about leaving the city" listenWith="browser" />
  </>
}
