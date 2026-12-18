/**
 * "Request a corrected take" with video (feature request, 7 Dec 2026). The correction supervisor
 * only sees images, so a clip stays in the browser and a few frames from it are sent instead,
 * each with its time, around any moment the note points at ("@clip1 0:04").
 */

export const MAX_CORRECTION_ATTACHMENTS = 5
export const MAX_CLIP_SECONDS = 60
/** The clip itself is never uploaded (only its frames), so this only guards the browser. */
export const MAX_CLIP_BYTES = 250 * 1024 * 1024
export const FRAMES_PER_CLIP = 5
export const CLIP_FRAME_EDGE = 768
export const CLIP_TYPES = ["video/mp4", "video/quicktime", "video/webm"] as const
const CLIP_EXTENSIONS = /\.(mp4|m4v|mov|webm)$/i

export function isClipFile(file: { type: string; name: string }) {
  return file.type.startsWith("video/") || CLIP_EXTENSIONS.test(file.name)
}

/** Why a picked video can't be used, or null when it can. Duration is checked once it loads. */
export function clipProblem(file: { type: string; name: string; size: number }, durationSec?: number): string | null {
  const known = (CLIP_TYPES as readonly string[]).includes(file.type) || (!file.type && CLIP_EXTENSIONS.test(file.name))
  if (!known) return `${file.name} isn't an MP4, MOV or WebM video.`
  if (file.size > MAX_CLIP_BYTES) return `${file.name} is ${Math.round(file.size / 1024 / 1024)} MB. Videos can be up to 250 MB.`
  if (durationSec !== undefined && durationSec > MAX_CLIP_SECONDS + 0.5) {
    return `${file.name} is ${formatClock(durationSec)} long. Trim it to ${MAX_CLIP_SECONDS} seconds or less.`
  }
  return null
}

/** 0:04, 1:05 */
export function formatClock(seconds: number) {
  const whole = Math.max(0, Math.round(seconds))
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`
}

/**
 * Moments the note points at, per clip: "@clip1 0:04", "@clip2 00:12", "@clip1 at 4s", "@clip1 4.5s".
 * Returns clip number → seconds.
 */
export function clipMomentsFromNote(note: string): Map<number, number[]> {
  const moments = new Map<number, number[]>()
  const pattern = /@clip([1-9])\b(?:\s+(?:at\s+)?(?:(\d{1,2}):(\d{2})(?:\.(\d))?|(\d{1,2}(?:\.\d)?)\s*s(?:ec(?:onds?)?)?\b))?/gi
  for (const match of note.matchAll(pattern)) {
    const clip = Number(match[1])
    let at: number | null = null
    if (match[2] !== undefined) at = Number(match[2]) * 60 + Number(match[3]) + (match[4] ? Number(match[4]) / 10 : 0)
    else if (match[5] !== undefined) at = Number(match[5])
    if (at === null) continue
    moments.set(clip, [...(moments.get(clip) ?? []), at])
  }
  return moments
}

/**
 * Which times to take frames at. With no moment named: spread across the clip, first to last.
 * With moments: a tight run around each (motion either side of it), then the rest spread out.
 */
export function clipFrameTimes(durationSec: number, moments: number[] = [], count = FRAMES_PER_CLIP): number[] {
  const end = Math.max(0, durationSec - 0.1)
  const clamp = (t: number) => Math.min(end, Math.max(0, t))
  const round = (t: number) => Math.round(t * 10) / 10
  const picked: number[] = []
  const add = (t: number) => {
    const value = round(clamp(t))
    if (picked.length < count && !picked.some((p) => Math.abs(p - value) < 0.15)) picked.push(value)
  }
  const valid = moments.filter((m) => Number.isFinite(m) && m >= 0 && m <= durationSec + 0.5).slice(0, 2)
  const around = valid.length === 1 ? [-1, -0.5, 0, 0.5, 1] : [-0.5, 0, 0.5]
  for (const moment of valid) for (const offset of around) add(moment + offset)
  // Fill the rest from evenly spaced spots, always taking the one farthest from what's already
  // picked, so the frames still reach the end of the clip.
  const start = Math.min(0.1, end)
  const spread = Math.max(2, count)
  const spots = Array.from({ length: spread }, (_, i) => round(start + ((end - start) * i) / (spread - 1)))
  while (picked.length < count) {
    const gap = (t: number) => (picked.length ? Math.min(...picked.map((p) => Math.abs(p - t))) : Infinity)
    const best = spots.filter((t) => gap(t) >= 0.15).sort((a, b) => gap(b) - gap(a))[0]
    if (best === undefined) break
    add(best)
  }
  return picked.sort((a, b) => a - b)
}
