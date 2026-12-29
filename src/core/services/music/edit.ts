/**
 * Changing the cut by hand. Pure: shots in, shots out. Shots always cover the whole song back to back, and
 * a cut is only ever placed where the song allows one, never inside a word.
 */
import { MAX_MUSIC_SHOTS, MAX_SHOT_S, MIN_CUT_S } from "@/core/config/music"
import type { MusicShot } from "./engine"
import { cutPoints, lyricIn, type SungWord } from "./phrases"

export type ShotEdit =
  | { do: "trim"; edge: "start" | "end"; to: number }
  | { do: "split"; at: number }
  /** With the shot after it. */
  | { do: "join" }
  /** Trades places with the nearest shot nobody sings in. Singing stays with its own words. */
  | { do: "move"; by: -1 | 1 }
  /** Trades what is seen with any shot of the same kind, named by its key. The words stay where they are. */
  | { do: "swap"; with: number }
  /** Its time goes to the shots beside it. */
  | { do: "remove" }

type Song = { words: SungWord[]; seconds: number; beats?: number[] }
type Point = { at: number; cost: number }

/** A shot's own number. It never changes, so its pictures and clips stay with it when others come and go. */
export const keyOf = (shots: MusicShot[], i: number) => shots[i].key ?? i + 1
/** Writes down what older videos leave out: each shot's number, and the length its first clip was made for. */
export const settled = (shots: MusicShot[]): MusicShot[] => shots.map((s, i) => ({ ...s, key: s.key ?? i + 1, first: s.first ?? [s.start, s.end] }))
/** Where every cut is, to tell whether a finished video still matches. */
export const cutsOf = (shots: MusicShot[]) => shots.map((s) => s.end).join()

const EPS = 1e-6
const lasts = (seconds: number) => seconds >= MIN_CUT_S - EPS && seconds <= MAX_SHOT_S + EPS
const same = (a: number, b: number) => Math.abs(a - b) < 0.01

/** The next good place to cut, about half a second away, that leaves both shots a length that can be filmed. */
function nudge(shots: MusicShot[], points: Point[], left: number, by: -1 | 1): number | null {
  const a = shots[left], b = shots[left + 1]
  if (!a || !b) return null
  const score = (p: Point) => Math.abs(Math.abs(p.at - a.end) - 0.5) + p.cost * 0.3
  const open = points.filter((p) => (p.at - a.end) * by >= 0.2 - EPS && lasts(p.at - a.start) && lasts(b.end - p.at))
  return open.length ? open.reduce((best, p) => (score(p) < score(best) ? p : best)).at : null
}
const partner = (shots: MusicShot[], i: number, by: -1 | 1) => {
  if (shots[i].sing) return -1
  for (let j = i + by; j >= 0 && j < shots.length; j += by) if (!shots[j].sing) return j
  return -1
}

/** Where the time of a removed shot goes: to one side, or shared at a good place to cut. A scene takes it before singing does. */
function given(shots: MusicShot[], points: Point[], i: number): number | null {
  const shot = shots[i], left = shots[i - 1], right = shots[i + 1]
  const sides = [left && lasts(shot.end - left.start) ? { at: shot.end, sing: left.sing } : null, right && lasts(right.end - shot.start) ? { at: shot.start, sing: right.sing } : null].filter((s) => s !== null)
  if (sides.length) return (sides.find((s) => !s.sing) ?? sides[0]).at
  if (!left || !right) return null
  const middle = (shot.start + shot.end) / 2, score = (p: Point) => Math.abs(p.at - middle) + p.cost * 0.3
  const open = points.filter((p) => p.at > shot.start && p.at < shot.end && lasts(p.at - left.start) && lasts(right.end - p.at))
  return open.length ? open.reduce((best, p) => (score(p) < score(best) ? p : best)).at : null
}

/** Everything that can be done to each shot right now. The page offers exactly these. */
export function shotEdits(shots: MusicShot[], song: Song) {
  const points = cutPoints(song.words, song.seconds, song.beats ?? [])
  return shots.map((s, i) => ({
    start: { earlier: nudge(shots, points, i - 1, -1), later: nudge(shots, points, i - 1, 1) },
    end: { earlier: nudge(shots, points, i, -1), later: nudge(shots, points, i, 1) },
    /** Every place its end can be dragged to, where it is now included. */
    ends: shots[i + 1] ? [...new Set([s.end, ...points.map((p) => p.at).filter((at) => lasts(at - s.start) && lasts(shots[i + 1].end - at))])].sort((a, b) => a - b) : [],
    splits: shots.length < MAX_MUSIC_SHOTS ? points.filter((p) => lasts(p.at - s.start) && lasts(s.end - p.at)).map((p) => p.at) : [],
    join: Boolean(shots[i + 1]) && lasts(shots[i + 1].end - s.start),
    remove: given(shots, points, i) !== null,
    /** The shot number it would trade places with. */
    move: { earlier: partner(shots, i, -1) + 1 || null, later: partner(shots, i, 1) + 1 || null },
  }))
}

/** The second half of a split is the same moment seen differently, so the cut doesn't look like a mistake. */
const ANGLES = ["Seen closer, from a new angle.", "Seen from further back.", "Seen from the side."]
export function anotherAngle(visual: string) {
  const now = ANGLES.findIndex((a) => visual.endsWith(a))
  return `${(now < 0 ? visual : visual.slice(0, -ANGLES[now].length)).trim()} ${ANGLES[(now + 1) % ANGLES.length]}`
}

/** One change, or why it can't be made. `touched` are the shot numbers it changes, before the change. */
export function editShots(input: MusicShot[], song: Song, n: number, edit: ShotEdit, newKey: number | null): { shots: MusicShot[]; touched: number[] } | { error: string } {
  const shots = settled(input), i = n - 1, shot = shots[i]
  if (!shot) return { error: "That shot wasn't found." }
  /** A shot nobody sings in any more is a scene. */
  const spanned = (s: MusicShot, start: number, end: number): MusicShot => { const lyric = lyricIn(song.words, start, end); return { ...s, start, end, lyric, sing: s.sing && Boolean(lyric) } }
  const allowed = (at: number) => cutPoints(song.words, song.seconds, song.beats ?? []).find((p) => same(p.at, at))?.at

  if (edit.do === "trim") {
    const left = edit.edge === "start" ? i - 1 : i, a = shots[left], b = shots[left + 1]
    if (!a || !b) return { error: edit.edge === "start" ? "The first shot starts with the song." : "The last shot ends with the song." }
    const at = allowed(edit.to)
    if (at === undefined) return { error: "That would cut into a word." }
    if (!lasts(at - a.start) || !lasts(b.end - at)) return { error: `Every shot lasts ${MIN_CUT_S} to ${MAX_SHOT_S} seconds.` }
    return { shots: shots.map((s, k) => (k === left ? spanned(a, a.start, at) : k === left + 1 ? spanned(b, at, b.end) : s)), touched: [left + 1, left + 2] }
  }
  if (edit.do === "split") {
    if (shots.length >= MAX_MUSIC_SHOTS) return { error: `A video can have ${MAX_MUSIC_SHOTS} shots at most.` }
    if (newKey === null) return { error: "This video has had too many shots added. Join two first, or undo." }
    const at = allowed(edit.at)
    if (at === undefined) return { error: "That would cut into a word." }
    if (!lasts(at - shot.start) || !lasts(shot.end - at)) return { error: `Both halves need at least ${MIN_CUT_S} seconds.` }
    const second = { ...spanned({ ...shot, visual: anotherAngle(shot.visual) }, at, shot.end), key: newKey, first: [at, shot.end] as [number, number] }
    return { shots: shots.flatMap((s, k) => (k === i ? [spanned(shot, shot.start, at), second] : [s])), touched: [n] }
  }
  if (edit.do === "join") {
    const next = shots[i + 1]
    if (!next) return { error: "There's no shot after this one." }
    if (!lasts(next.end - shot.start)) return { error: `Together they'd be longer than ${MAX_SHOT_S} seconds.` }
    return { shots: shots.flatMap((s, k) => (k === i ? [spanned(shot, shot.start, next.end)] : k === i + 1 ? [] : [s])), touched: [n, n + 1] }
  }
  if (edit.do === "remove") {
    const at = given(shots, cutPoints(song.words, song.seconds, song.beats ?? []), i)
    if (at === null) return { error: shots.length < 2 ? "A video needs at least one shot." : "The shots beside it can't fill its time. Make them shorter first." }
    const left = shots[i - 1], right = shots[i + 1]
    const kept = shots.flatMap((s, k) => (k === i ? [] : s === left && at > shot.start ? [spanned(left, left.start, at)] : s === right && at < shot.end ? [spanned(right, at, right.end)] : [s]))
    return { shots: kept, touched: [...(left && at > shot.start ? [n - 1] : []), n, ...(right && at < shot.end ? [n + 1] : [])] }
  }
  const j = edit.do === "swap" ? shots.findIndex((s) => s.key === edit.with) : partner(shots, i, edit.by)
  if (edit.do === "swap" && (j < 0 || j === i)) return { error: "That shot isn't there any more. Look again and retry." }
  if (edit.do === "swap" && shots[j].sing !== shot.sing) return { error: "Singing trades places with singing, and scenes with scenes." }
  if (j < 0) return { error: shot.sing ? "A singing shot stays with its words." : "There's no scene to trade places with." }
  /** The place in the song stays; what is seen there changes. */
  const seen = (place: MusicShot, from: MusicShot): MusicShot => ({ ...from, start: place.start, end: place.end, lyric: place.lyric, sing: place.sing })
  return { shots: shots.map((s, k) => (k === i ? seen(s, shots[j]) : k === j ? seen(s, shot) : s)), touched: [n, j + 1] }
}
