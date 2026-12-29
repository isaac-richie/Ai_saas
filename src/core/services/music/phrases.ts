/**
 * Cuts a song into shots. Pure: words in, shots out. Shots cover the whole song with no gaps, and a cut
 * is only ever made between two words, so nobody's mouth is cut off in the middle of one.
 */
import { MAX_SHOT_S, MIN_CUT_S, MIN_SHOT_S, type MusicMode } from "@/core/config/music"
import { wordsToCaptionSegments, type CaptionWord } from "@/core/services/captions"

/** `by` is which of two singers it is. Missing when there is only one. */
export type Voice = 1 | 2
export type SungWord = { word: string; start: number; end: number; by?: Voice }
const voiced = (by?: Voice) => (by ? { by } : {})
export type Span = { start: number; end: number; lyric: string; sing: boolean }

const IDEAL_S = 6
/** A transcriber sometimes stretches one word over an instrumental break. */
const MAX_WORD_S = 6

/** Sorted, inside the song, never overlapping. */
export function cleanWords(words: SungWord[], seconds: number): SungWord[] {
  const out: SungWord[] = []
  const sorted = words
    .map((w) => ({ word: String(w.word ?? "").trim(), start: Number(w.start), end: Number(w.end), ...voiced(w.by) }))
    .filter((w) => w.word && Number.isFinite(w.start) && Number.isFinite(w.end) && w.start < seconds)
    .sort((a, b) => a.start - b.start || a.end - b.end)
  for (const w of sorted) {
    const start = Math.max(0, w.start, out.at(-1)?.end ?? 0)
    const end = Math.min(seconds, Math.max(w.end, start + 0.02), start + MAX_WORD_S)
    if (end > start) out.push({ word: w.word, start, end, ...voiced(w.by) })
  }
  return out
}

/** The words sung in a stretch of the song. */
const wordsIn = (words: SungWord[], start: number, end: number) => words.filter((w) => (w.start + w.end) / 2 >= start && (w.start + w.end) / 2 < end)
export const lyricIn = (words: SungWord[], start: number, end: number) => wordsIn(words, start, end).map((w) => w.word).join(" ")

const tenth = (n: number) => Math.round(n * 10) / 10

/** Shots with the words that are sung in them now. */
export const worded = <S extends Span>(shots: S[], words: SungWord[]): S[] => shots.map((s) => ({ ...s, lyric: lyricIn(words, s.start, s.end) }))

/** Every tenth of a second where a cut is allowed, and how good a place it is (0 is best). */
export function cutPoints(words: SungWord[], seconds: number, beats: number[]) {
  const beatTenths = new Set(beats.map((b) => Math.round(b * 10)))
  const points: { at: number; cost: number }[] = []
  let next = 0
  for (let i = 1; i < Math.round(seconds * 10); i++) {
    const at = i / 10
    while (next < words.length && words[next].end <= at + 1e-9) next++
    const word = words[next]
    if (word && word.start < at - 1e-9) continue // inside a word
    const before = words[next - 1]?.end ?? -Infinity
    const after = word?.start ?? Infinity
    const pause = after - before
    // A long breath is a natural cut. Just before the next line beats the middle of a silence.
    const tight = pause < 0.15 ? 1.2 : pause < 0.4 ? 0.5 : 0
    const early = after - at > 0.35 && at - before > 0.35 ? 0.15 : 0
    // Where the other singer takes over is the best place of all: one face to a shot.
    const change = word && words[next - 1] && word.by !== words[next - 1].by ? 1 : 0
    points.push({ at, cost: tight + early - (beatTenths.has(i) ? 0.3 : 0) - change + 0.3 })
  }
  // Singing with no space at all between words still needs somewhere to cut: exactly where two words meet.
  for (let i = 1; i < words.length; i++) {
    const at = tenth(words[i].start)
    if (at > 0 && at < seconds && words[i].start - words[i - 1].end < 0.1 && !points.some((p) => p.at === at)) points.push({ at, cost: 2.5 })
  }
  return points.sort((a, b) => a.at - b.at)
}

/** The cheapest way through the cut points with every shot between min and max seconds, or null. */
function bestCuts(points: { at: number; cost: number }[], seconds: number, min: number, max: number): number[] | null {
  const nodes = [{ at: 0, cost: 0 }, ...points, { at: seconds, cost: 0 }]
  const best = nodes.map(() => Infinity), from = nodes.map(() => -1)
  best[0] = 0
  for (let j = 1; j < nodes.length; j++) {
    for (let i = j - 1; i >= 0; i--) {
      const length = nodes[j].at - nodes[i].at
      if (length > max + 1e-6) break
      if (length < min - 1e-6 || best[i] === Infinity) continue
      const total = best[i] + ((length - IDEAL_S) / 2.5) ** 2 + nodes[j].cost
      if (total < best[j]) { best[j] = total; from[j] = i }
    }
  }
  if (best.at(-1) === Infinity) return null
  const cuts: number[] = []
  for (let k = nodes.length - 1; k >= 0; k = from[k]) cuts.unshift(nodes[k].at)
  return cuts
}

/**
 * The shots of a song. A shot with enough singing in it is a singing shot, except that after two in a row
 * the next becomes a scene, so the video breathes. A performance keeps singing; a story never does. The creator can switch any of them.
 */
export function cutSong(input: { words: SungWord[]; seconds: number; beats?: number[]; hasSinger: boolean; mode?: MusicMode }): Span[] {
  const seconds = tenth(input.seconds)
  const words = cleanWords(input.words, seconds)
  const points = cutPoints(words, seconds, input.beats ?? [])
  // A very wordy song may not allow 4 s everywhere.
  const cuts = bestCuts(points, seconds, MIN_SHOT_S, MAX_SHOT_S) ?? bestCuts(points, seconds, MIN_CUT_S, MAX_SHOT_S)
  if (!cuts) throw new Error("This part of the song couldn't be cut into shots.")
  let run = 0
  return cuts.slice(1).map((end, i) => {
    const start = cuts[i]
    const inside = wordsIn(words, start, end)
    const sung = inside.reduce((sum, w) => sum + w.end - w.start, 0)
    const enough = inside.length >= 2 && sung / (end - start) >= 0.25
    const sing = input.hasSinger && input.mode !== "story" && enough && (input.mode === "performance" || run < 2)
    run = sing ? run + 1 : 0
    return { start, end, lyric: inside.map((w) => w.word).join(" "), sing }
  })
}

const toCaption = (w: SungWord): CaptionWord => ({ word: w.word, start_sec: w.start, end_sec: w.end })

/** The lyrics as lines the creator can read and correct. A line belongs to one singer. */
export function lyricLines(words: SungWord[]) {
  const turns: SungWord[][] = []
  for (const w of words) { const last = turns.at(-1); if (last && last[0].by === w.by) last.push(w); else turns.push([w]) }
  return turns.flatMap((turn) => wordsToCaptionSegments(turn.map(toCaption), { maxChars: 48, maxSec: 7, pauseSec: 0.7 }).map((s) => ({
    start: s.start_sec, end: s.end_sec, text: s.text, ...voiced(turn[0].by),
    words: (s.words ?? []).map((w): SungWord => ({ word: w.word, start: w.start_sec, end: w.end_sec, ...voiced(turn[0].by) })),
  })))
}

// ── Two singers ──

/** A second voice with less than this is a harmony, or the same singer heard differently. */
const SECOND = { words: 4, seconds: 1.5, share: 0.08 }
/** A turn shorter than this, inside the other singer's line, is a mistake more often than a duet. */
const BLIP = { words: 2, seconds: 1 }

/** Turns the service's voices into singer 1 and 2, in the order they come in. No labels at all when only one person sings. */
export function labelVoices(words: (SungWord & { speaker?: string })[]): SungWord[] {
  const sorted = [...words].sort((a, b) => a.start - b.start), plain = sorted.map(({ word, start, end }): SungWord => ({ word, start, end }))
  const time = new Map<string, number>()
  for (const w of sorted) if (w.speaker) time.set(w.speaker, (time.get(w.speaker) ?? 0) + Math.max(0, w.end - w.start))
  const two = [...time].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([id]) => id)
  if (two.length < 2) return plain
  const order = [...new Set(sorted.flatMap((w) => (w.speaker && two.includes(w.speaker) ? [w.speaker] : [])))]
  // A word nobody was matched to goes with the word before it.
  let last: Voice = 1
  const by = sorted.map((w) => { const k = w.speaker ? order.indexOf(w.speaker) : -1; if (k >= 0) last = (k + 1) as Voice; return last })
  for (let i = 0; i < by.length;) {
    let j = i
    while (j + 1 < by.length && by[j + 1] === by[i]) j++
    if (i > 0 && j + 1 < by.length && j - i < BLIP.words && sorted[j].end - sorted[i].start < BLIP.seconds) for (let k = i; k <= j; k++) by[k] = by[i - 1]
    i = j + 1
  }
  const sung = (v: Voice) => sorted.filter((_, i) => by[i] === v), length = (list: SungWord[]) => list.reduce((sum, w) => sum + Math.max(0, w.end - w.start), 0)
  const all = length(sorted)
  if (([1, 2] as const).some((v) => { const mine = sung(v), s = length(mine); return mine.length < SECOND.words || s < SECOND.seconds || s < all * SECOND.share })) return plain
  return plain.map((w, i) => ({ ...w, by: by[i] }))
}

export const twoVoices = (words: SungWord[]) => words.some((w) => w.by === 2)
/** Who sings most of a stretch, and whether both do. */
export function voicesIn(words: SungWord[], start: number, end: number): { voice?: Voice; both: boolean } {
  const time = { 1: 0, 2: 0 }
  for (const w of wordsIn(words, start, end)) if (w.by) time[w.by] += w.end - w.start
  return time[1] || time[2] ? { voice: time[2] > time[1] ? 2 : 1, both: Boolean(time[1] && time[2]) } : { both: false }
}
/** The parts of a stretch where only the other singer is heard, up to the edges of what `mine` sings. */
export function othersIn(words: SungWord[], mine: Voice, start: number, end: number): [number, number][] {
  const inside = words.filter((w) => w.end > start && w.start < end), parts: [number, number][] = []
  if (!inside.some((w) => w.by === mine)) return []
  for (let i = 0; i < inside.length;) {
    if (inside[i].by === mine) { i++; continue }
    let j = i
    while (j + 1 < inside.length && inside[j + 1].by !== mine) j++
    // Breaths and long endings belong to the word beside them.
    const from = Math.max(start, inside[i].start - 0.2, i ? inside[i - 1].end : start), to = Math.min(end, inside[j].end + 0.4, inside[j + 1]?.start ?? end)
    const [a, b] = [from, to].map((n) => Math.round(n * 1000) / 1000)
    if (b > a) parts.push([a, b])
    i = j + 1
  }
  return parts
}

/**
 * Corrected lines keep the timing that was heard. An emptied line is one nobody sings. `voices` is who sings
 * each line; null means one singer after all, and leaving it out keeps what was heard.
 */
export function correctLyrics(words: SungWord[], texts: string[], voices?: Voice[] | null): SungWord[] | null {
  const lines = lyricLines(words)
  if (texts.length !== lines.length || (voices && voices.length !== lines.length)) return null
  const one = voices && new Set(voices.filter((_, i) => texts[i].trim())).size < 2
  return lines.flatMap(({ by: heard, ...line }, i) => {
    const by = voiced(voices === undefined ? heard : one ? undefined : voices?.[i])
    const said = texts[i].trim().split(/\s+/).filter(Boolean)
    if (said.length === line.words.length) return line.words.map(({ start, end }, k) => ({ word: said[k], start, end, ...by }))
    const letters = said.reduce((sum, w) => sum + w.length + 1, 0)
    let at = line.start
    return said.map((word) => {
      const start = at
      at += ((word.length + 1) / letters) * (line.end - line.start)
      return { word, start, end: at, ...by }
    })
  })
}
