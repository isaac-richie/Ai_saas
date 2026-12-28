import { MAX_SONG_SECONDS, MIN_SONG_SECONDS, MUSIC_LENGTHS, START_SONG_SECONDS, lengthLabel } from "@/core/config/music"

/** The part of a song a video is made from. Pure, and always on tenths of a second, so what is shown is what is cut. */
export type Section = { start: number; end: number }

const tenth = (s: number) => Math.round(s * 10) / 10
/** A song's length as it can be used: never past its last sample. */
export const usable = (total: number) => Math.floor(total * 10 + 1e-6) / 10
export const lengthOf = (s: Section) => tenth(s.end - s.start)
const between = (n: number, low: number, high: number) => Math.max(low, Math.min(high, n))
const longest = (total: number) => Math.min(usable(total), MAX_SONG_SECONDS)

/** The whole of a short song, or the start of a long one. */
export const firstSection = (total: number, seconds = START_SONG_SECONDS): Section => ({ start: 0, end: between(seconds, MIN_SONG_SECONDS, longest(total)) })

/** Moves one end. It stops at the shortest and longest part allowed, and says which it met. */
export function moveEdge(s: Section, edge: "start" | "end", to: number, total: number): { section: Section; limit: "min" | "max" | null } {
  const want = between(tenth(to), 0, usable(total))
  const length = tenth(edge === "start" ? s.end - want : want - s.start)
  const limit = length < MIN_SONG_SECONDS ? "min" : length > MAX_SONG_SECONDS ? "max" : null
  const kept = between(length, MIN_SONG_SECONDS, MAX_SONG_SECONDS)
  return { section: edge === "start" ? { start: tenth(s.end - kept), end: s.end } : { start: s.start, end: tenth(s.start + kept) }, limit }
}

/** Moves the whole part without changing its length. */
export function slide(s: Section, to: number, total: number): Section {
  const length = lengthOf(s), start = tenth(between(to, 0, usable(total) - length))
  return { start, end: tenth(start + length) }
}

/** Keeps the start and moves the end; if the song ends first, the start moves back to fit. */
export function withLength(s: Section, seconds: number, total: number): Section {
  const length = tenth(between(seconds, MIN_SONG_SECONDS, longest(total))), start = tenth(Math.min(s.start, usable(total) - length))
  return { start, end: tenth(start + length) }
}

/** The lengths offered for this song. One longer than the song is never shown. */
export function quickLengths(total: number): { seconds: number; label: string }[] {
  const whole = longest(total)
  const list = MUSIC_LENGTHS.filter((n) => n <= whole && n < MAX_SONG_SECONDS).map((n) => ({ seconds: n as number, label: lengthLabel(n) }))
  if (list.some((l) => l.seconds === whole)) return list
  return [...list, { seconds: whole, label: usable(total) > MAX_SONG_SECONDS ? plainLength(MAX_SONG_SECONDS) : "Full song" }]
}

/** "1:05", or "1:05.5" when it isn't a whole second. */
export function timeLabel(s: number) {
  const t = Math.round(s * 10)
  return `${Math.floor(t / 600)}:${String(Math.floor(t / 10) % 60).padStart(2, "0")}${t % 10 ? `.${t % 10}` : ""}`
}
export const plainLength = (s: number) => (s >= 60 && s % 60 === 0 ? `${s / 60} minute${s === 60 ? "" : "s"}` : `${tenth(s)} seconds`)
export const sectionLabel = (s: Section) => `${timeLabel(s.start)} to ${timeLabel(s.end)} · ${plainLength(lengthOf(s))}`

/** Reads "1:10", "1:10.5", "70" or "70,5". Null for anything else. */
export function parseTime(text: string): number | null {
  const m = /^(?:(\d{1,2}):([0-5]\d)|(\d{1,3}))(?:[.,](\d)\d*)?$/.exec(text.trim())
  if (!m) return null
  return tenth((m[1] ? Number(m[1]) * 60 + Number(m[2]) : Number(m[3])) + Number(m[4] ?? 0) / 10)
}

/**
 * Both typed times, read together. Typing only a new start that leaves too little (or nothing) before the end
 * moves the whole part there. Null when the times can't be used.
 */
export function typedSection(now: Section, startText: string, endText: string, total: number): Section | null {
  const start = parseTime(startText), end = parseTime(endText)
  if (start === null || end === null) return null
  const ok = (s: Section) => s.start >= 0 && s.end <= usable(total) && lengthOf(s) >= MIN_SONG_SECONDS && lengthOf(s) <= MAX_SONG_SECONDS
  const typed = { start, end }
  if (ok(typed)) return typed
  const moved = { start, end: tenth(start + lengthOf(now)) }
  return start !== now.start && end === now.end && lengthOf(typed) < MIN_SONG_SECONDS && ok(moved) ? moved : null
}

export const TOO_SHORT = `This song is too short. Add one that is at least ${MIN_SONG_SECONDS} seconds long.`
export const SECTION_NOTES = {
  min: `Your section needs to be at least ${plainLength(MIN_SONG_SECONDS)}.`,
  max: `Your section can be up to ${plainLength(MAX_SONG_SECONDS)}.`,
  range: `Choose a section between ${plainLength(MIN_SONG_SECONDS)} and ${plainLength(MAX_SONG_SECONDS)}.`,
}
