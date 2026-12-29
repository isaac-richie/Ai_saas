/**
 * Going back to the first screen of a video that already exists. Pure: it only decides what a change means.
 * Nothing that was paid for is ever lost. While no shot has a picture the same video changes; after that, a
 * change its pictures can't follow becomes a new video, and the one it came from stays as it is.
 */
import { musicMode, musicShape, type MusicMode, type MusicShape, type MusicStyle } from "@/core/config/music"
import type { VideoModelChoice } from "@/core/config/kie-video-models"
import { hasCast } from "./cast"
import { isOpen, type MusicTask, type MusicVideo } from "./engine"
import type { Section } from "./section"

export type MusicChange = {
  /** Another song, or another part of it. Left out: the song stays. */
  song?: { path: string; section?: Section }
  style: MusicStyle; shape: MusicShape; mode: MusicMode; model: VideoModelChoice; idea: string
  /** A new photo, "keep" for the one it has, or nobody. */
  singer: string | null
  /** New pictures by path, and ones it already has by their place, from 0. */
  scenes: (string | number)[]
}
export const KEEP = "keep"
type Brief = MusicVideo["brief"]
export type Revision =
  | { how: "none" }
  /** The same video. `restart` plans its shots again, and `listen` hears the song again first. */
  | { how: "here"; brief: Brief; restart: boolean; listen: boolean }
  | { how: "new"; brief: Brief; listen: boolean }

/** Whether a shot has a picture or clip that was made, or is being made. The scene pictures they began with don't count. */
export function hasMade(video: Pick<MusicVideo, "brief" | "stage">, tasks: MusicTask[]) {
  return video.stage === "storyboard" && tasks.some((t) => (t.kind === "still" || t.kind === "clip") && (isOpen(t) || (t.status === "ready" && (t.kind === "clip" || Boolean(t.task) || !video.brief.scenes.includes(t.result ?? "")))))
}

export function reviseVideo(video: MusicVideo, tasks: MusicTask[], change: MusicChange): Revision | { error: string } {
  const { brief } = video, cast = hasCast(brief)
  // Once there is a cast, who sings is chosen there.
  const singer = cast || change.singer === KEEP ? brief.singer : change.singer
  const scenes: string[] = []
  for (const s of change.scenes) { const path = typeof s === "number" ? brief.scenes[s] : s; if (!path) return { error: "One of your pictures isn't there any more. Add it again." }; scenes.push(path) }
  const song = Boolean(change.song), restyled = change.style !== brief.style, reshaped = change.shape !== musicShape(brief.shape).id
  const remodelled = change.model !== (brief.model ?? "auto"), photo = singer !== brief.singer, someone = Boolean(singer) !== Boolean(brief.singer)
  // What the shots were written from, so changing it means writing them again.
  const rewritten = song || someone || change.mode !== musicMode(brief.mode) || change.idea !== brief.idea || scenes.join() !== brief.scenes.join()
  if (!rewritten && !restyled && !reshaped && !remodelled && !photo) return { how: "none" }

  const { section, undo, began, gone, ...rest } = brief
  const next: Brief = { ...rest, ...(song ? (change.song!.section ? { section: change.song!.section } : {}) : section ? { section } : {}), style: change.style, shape: change.shape, mode: change.mode, model: change.model, idea: change.idea, singer, scenes }
  /** The singing has to be on its own before anybody can sing to the camera. */
  const listen = song || (Boolean(singer) && !video.song.vocals)
  const made = hasMade(video, tasks)
  if (song || (made && (rewritten || reshaped || photo))) return { how: "new", brief: next, listen }

  const left = [brief.singer, ...brief.scenes].filter((p): p is string => Boolean(p) && p !== singer && !scenes.includes(p!))
  const board = video.stage === "storyboard", restart = board && rewritten
  return {
    how: "here", restart, listen: video.stage !== "listening" && listen,
    brief: {
      ...next, ...(left.length || gone ? { gone: [...(gone ?? []), ...left] } : {}),
      // Pictures made before a new look say so, exactly as when the look is changed on the shots.
      ...(board && !restart ? { ...(undo ? { undo } : {}), ...(restyled ? { began: began ?? brief.style } : began ? { began } : {}) } : {}),
    },
  }
}
