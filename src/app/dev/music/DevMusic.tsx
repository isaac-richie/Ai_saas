"use client"

import { useState } from "react"
import { MusicStudio } from "@/interface/components/music/MusicStudio"
import { VisioAgent, VisioProblem, type VisioHandle } from "@/interface/components/visio/VisioAgent"
import { studioShow } from "@/interface/components/visio/studio-show"
import type { MusicApi } from "@/interface/components/music/music-api"
import type { MusicMode, MusicShape } from "@/core/config/music"
import { cutSong, lyricLines, correctLyrics, type SungWord } from "@/core/services/music/phrases"
import { musicView, type MusicTask, type MusicVideo } from "@/core/services/music/engine"

/** A pretend server in memory, using the real cutting, pricing and view code. ?fail=song|clip shows failures, ?fail=old a video about to be deleted. */
function pretend(fail: string | null): MusicApi {
  let video: MusicVideo | null = null, tasks: MusicTask[] = [], songUrl = "", exportAt = 0
  const files = new Map<string, string>()
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
  const picture = (n: number, sing: boolean) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 90 160" preserveAspectRatio="xMidYMid slice"><rect x="-300" width="900" height="160" fill="hsl(${n * 47} 30% 22%)"/><circle cx="45" cy="${sing ? 70 : 110}" r="${sing ? 26 : 10}" fill="hsl(${n * 47} 35% 62%)"/></svg>`)}`
  const answer = async (error?: string) => ({ view: await musicView({ video: video!, tasks }, async (p) => files.get(p) ?? songUrl), ...(error ? { error } : {}) })
  const add = (kind: MusicTask["kind"], shot: number, made_from: MusicTask["made_from"], extra: Partial<MusicTask> = {}) => {
    tasks = [...tasks, { id: crypto.randomUUID(), video_id: "v", user_id: "u", kind, shot, attempt: tasks.filter((t) => t.kind === kind && t.shot === shot).length + 1, status: "running", free: false, approved: false, made_from, task: "t", result: null, error: null, created_at: new Date().toISOString(), updated_at: "", ...extra }]
  }
  const still = (n: number) => tasks.filter((t) => t.kind === "still" && t.shot === n && t.status === "ready" && Boolean(t.made_from.sing) === video!.shots[n - 1].sing).at(-1)
  const sung = (seconds: number): SungWord[] => { const text = "city lights are calling me home running through the neon rain we never look back hold on to the night".split(" "); const out: SungWord[] = []; for (let t = 2, i = 0; t < seconds - 3; i++) { out.push({ word: text[i % text.length], start: t, end: t + 0.4 }); t += i % 6 === 5 ? 1.4 : 0.5 } return out }
  return {
    list: async () => ({ keepDays: 30, videos: video ? [{ id: video.id, title: video.title, stage: video.stage, createdAt: "", done: Boolean(video.finished), daysLeft: fail === "old" ? 5 : 30 }] : [] }),
    upload: async (blob, ext) => { await wait(200); const p = `${crypto.randomUUID()}.${ext}`; files.set(p, URL.createObjectURL(blob)); if (ext === "wav") { songUrl = files.get(p)!; files.set("seconds", String((blob.size - 44) / 176400)) } return p },
    create: async (raw) => {
      const b = raw as { songPath: string; singer: string | null; scenes: string[]; style: string; idea: string; shape: MusicShape; mode: MusicMode }
      const seconds = Math.floor(Number(files.get("seconds")) * 10) / 10
      video = { id: "00000000-0000-4000-8000-000000000001", user_id: "u", title: "Untitled", stage: "listening", song: { path: b.songPath, seconds }, brief: b, words: [], shots: [], finished: null, problem: null, busy_until: null, used_at: new Date().toISOString(), created_at: "", updated_at: "" }
      tasks = []; if (b.singer) add("vocals", 0, {})
      return answer()
    },
    check: async () => {
      if (!video) return { error: "That music video wasn't found." }
      if (video.stage === "listening" && !video.problem) { if (fail === "song") { fail = null; video = { ...video, problem: "The singing couldn't be separated from the music." } } else video = { ...video, stage: "lyrics", words: sung(video.song.seconds), song: { ...video.song, vocals: video.brief.singer ? "v" : null } } }
      let broke = false
      tasks = tasks.map((t) => t.status !== "running" ? t : t.kind === "clip" && fail === "clip" && !broke ? ((broke = true), (fail = null), { ...t, status: "failed", error: "The model couldn't find a face in this picture." }) : { ...t, status: "ready", result: t.kind === "still" ? (() => { const p = crypto.randomUUID(); files.set(p, picture(t.shot + t.attempt * 3, Boolean(t.made_from.sing))); return p })() : t.kind === "clip" ? "/home/film.mp4" : "v" })
      return answer()
    },
    retrySong: async () => { video = { ...video!, problem: null }; return answer() },
    scenesOnly: async () => { video = { ...video!, problem: null, stage: "lyrics", brief: { ...video!.brief, singer: null } }; return answer() },
    plan: async (_, lines) => {
      await wait(900)
      const words = lines ? correctLyrics(video!.words, lines)! : video!.words
      if (lines && lyricLines(video!.words).length !== lines.length) return answer("The lyrics changed. Reload the page and try again.")
      const shots = cutSong({ words, seconds: video!.song.seconds, hasSinger: Boolean(video!.brief.singer), mode: video!.brief.mode }).map((s) => ({ ...s, visual: "A rooftop above the city at night, rain on the ledge, neon signs far below", motion: "slow push in" }))
      video = { ...video!, stage: "storyboard", title: "City Lights Are Calling", words, shots }
      const scenes = shots.flatMap((s, i) => (s.sing ? [] : [i + 1]))
      video.brief.scenes.forEach((p, i) => { if (scenes[i]) add("still", scenes[i], { sing: false }, { status: "ready", result: p }) })
      return answer()
    },
    pictures: async (_, only) => { video!.shots.forEach((s, i) => { if (only ? only === i + 1 : !still(i + 1)) add("still", i + 1, { sing: s.sing }) }); return answer() },
    change: async (_, n) => { add("still", n, { sing: video!.shots[n - 1].sing }); return answer() },
    replace: async (_, n, path) => { add("still", n, { sing: video!.shots[n - 1].sing }, { status: "ready", result: path }); return answer() },
    switchShot: async (_, n, sing) => { video = { ...video!, shots: video!.shots.map((s, i) => (i === n - 1 ? { ...s, sing } : s)) }; return answer() },
    approve: async (_, ids) => { tasks = tasks.map((t) => (ids.includes(t.id) ? { ...t, approved: true } : t)); return answer() },
    clips: async (_, expected) => { const v = (await answer()).view; if (v.price.units !== expected) return answer("The price changed. Check it and try again."); v.shots.forEach((s) => { if (!s.clip.url) add("clip", s.n, { still: s.still.id! }) }); return answer() },
    redo: async (_, n, expected) => { add("clip", n, { still: still(n)!.id }, { free: expected === 0 }); return answer() },
    assemble: async (_, captions) => { await wait(400); const v = (await answer()).view; video = { ...video!, finished: { project: "p", timeline: `t-${Date.now()}`, captions, clips: v.shots.map((s) => tasks.filter((t) => t.kind === "clip" && t.shot === s.n && t.status === "ready").at(-1)!.id) } }; return answer() },
    remove: async () => { video = null; tasks = []; return {} },
    download: async () => ({ error: "Downloads are off in this preview." }),
    startExport: async () => { exportAt = Date.now(); return null },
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
