/**
 * When Visio should stop listening, and when someone is talking over it. Kept free of the browser so
 * the rules can be tested on their own.
 */

export type TurnKind = "request" | "answer"

/** Words people say just before they keep going: "a woman running with…", "make it, um…". */
const MID_THOUGHT = /\b(?:and|with|of|the|a|an|to|in|on|at|for|but|or|um|uh|erm|hmm|like|so|then|where|who|that|about|maybe|into|from|over|under|through|near|by|around|while|because|if|when|very|really|my|your|our|is|was|are)$/i

/** They stopped mid-sentence, so more is coming. */
export const unfinished = (words: string) => MID_THOUGHT.test(words.trim().replace(/[\s.,!?…:;-]+$/u, ""))

/**
 * How long a silence ends the turn. Everyone gets two to three seconds to add something, however finished
 * the words sound, and a little longer when they stop mid-sentence. An answer's words are only read afterwards,
 * so its two seconds already feel like three.
 */
export function pauseEndsTurn(kind: TurnKind, wordsSoFar = ""): number {
  if (kind === "answer") return 2_000
  return unfinished(wordsSoFar) ? 3_200 : 2_500
}

/**
 * However noisy the room, this long without the person's own voice ends the turn: the two to three
 * seconds people expect. The longer end when they stopped mid-sentence or softer words could be hidden.
 */
export function ownVoiceDelay(kind: TurnKind, words: string, extraPause: boolean, noisy = false): number {
  if (kind === "answer") return 2_200
  return (noisy || pauseEndsTurn(kind, words) > 2_500 ? 3_200 : 2_600) + (extraPause ? 1_200 : 0)
}

/**
 * Whether a moment of sound has a voice's pitch in it. A hum of the vocal cords repeats 75 to 400 times
 * a second; a fan, wind, typing and knocks don't repeat at all, however loud they are.
 */
export function hasPitch(samples: Float32Array, rate: number): boolean {
  const every = Math.max(1, Math.floor(rate / 8_000)), hz = rate / every
  const x = new Float32Array(Math.floor(samples.length / every))
  let mean = 0
  for (let i = 0; i < x.length; i++) {
    let sum = 0
    for (let j = 0; j < every; j++) sum += samples[i * every + j]
    x[i] = sum / every
    mean += x[i] / x.length
  }
  for (let i = 0; i < x.length; i++) x[i] -= mean
  const longest = Math.min(Math.floor(hz / 75), Math.floor(x.length * 0.6))
  let low = 1
  for (let lag = 2; lag <= longest; lag++) {
    let both = 0, energy = 1e-12
    for (let i = 0; i + lag < x.length; i++) { both += x[i] * x[i + lag]; energy += (x[i] * x[i] + x[i + lag] * x[i + lag]) / 2 }
    const alike = both / energy
    // A rumble is alike only while the lag is tiny; a pitch falls apart, then comes back together.
    if (lag >= hz / 400 && alike > 0.55 && alike - low > 0.5) return true
    low = Math.min(low, alike)
  }
  return false
}

/** The longest turn: a brief can take a while to say, an answer can't. */
export function longestTurn(kind: TurnKind) {
  return kind === "answer" ? 10_000 : 45_000
}

/**
 * Decides, frame by frame, whether someone has started talking while Visio speaks. The microphone
 * also picks up Visio's own voice from the speakers, so it first learns how loud that echo is relative
 * to what Visio is playing, then only counts a voice clearly louder than the echo would be.
 */
export function bargeInDetector({ frameMs = 50, learnMs = 450, holdMs = 200 } = {}) {
  let elapsed = 0
  let echo = 0
  let learned = 0
  let floor = 0.008
  let heldMs = 0
  // The echo arrives a little after the sound leaves, so expect it from the loudest of the last few frames.
  const recent: number[] = []
  return (played: number, heard: number): boolean => {
    elapsed += frameMs
    recent.push(played)
    if (recent.length > 4) recent.shift()
    // The room's own hum, measured in Visio's quiet moments; a voice there must not raise it.
    if (played < 0.015 && heard < floor * 3) floor = floor * 0.9 + heard * 0.1
    // Learn the echo while Visio is clearly speaking, assuming the person waits a moment first.
    if (learned < 4 || elapsed < learnMs) {
      if (played >= 0.02) { echo = Math.max(echo, heard / played); learned++ }
      return false
    }
    const expected = echo * Math.max(...recent)
    const talking = heard > Math.max(0.025, floor * 3, expected * 2.5 + 0.01)
    heldMs = talking ? heldMs + frameMs : Math.max(0, heldMs - frameMs)
    return heldMs >= holdMs
  }
}

export type MicSensitivity = "quiet" | "auto" | "noisy"
export function readSensitivity(raw: string): MicSensitivity | null {
  return raw === "quiet" || raw === "auto" || raw === "noisy" ? raw : null
}

export function voiceThreshold(floor: number, sensitivity: MicSensitivity = "auto") {
  if (sensitivity === "quiet") return Math.max(0.003, floor * 1.8)
  if (sensitivity === "noisy") return Math.max(0.015, floor * 3.4)
  return Math.max(0.005, floor * 2.6)
}

/** Below this the microphone is as good as silent: muted, the wrong one, or far away. */
const BARELY_THERE = 0.003

const median = (levels: number[]) => (levels.length ? [...levels].sort((a, b) => a - b)[levels.length >> 1] : 0)

/**
 * Tells talking from the room, reading by reading. The room is the quietest moment of the last second
 * and a half: speech always dips between words, a fan never does. So a soft voice is never mistaken for
 * the room, and once someone is talking the softer ends of their words still count.
 * Real rooms are uneven, so sound far below the voice already heard is the room too, and a silence is
 * only broken by sound that lasts: one bump of the desk is not somebody talking.
 */
export function speechMeter(sensitivity: MicSensitivity = "auto", { windowMs = 1_500, tailMs = 400 } = {}) {
  const recent: { at: number; level: number }[] = []
  let now = 0, speechMs = 0, peak = 0, lastTalk = -Infinity, wasLoud = false, wasVoice = false, softMs = 0
  // How loud this person has been lately. The middle reading, so a clap can't pass for their voice.
  const voiced: number[] = []
  // The same, but only sounds with a pitch: this person's own voice rather than the room's noise.
  const own: number[] = []
  let loudCount = 0, pitchedCount = 0, person = false, noisy = false
  return {
    /** `pitch`: the sound has a voice's pitch. Left out when that can't be told. */
    add(level: number, stepMs: number, pitch?: boolean): boolean {
      const pitched = pitch ?? true
      now += stepMs
      peak = Math.max(peak, level)
      recent.push({ at: now, level })
      while (recent[0].at < now - windowMs) recent.shift()
      const floor = Math.min(0.04, ...recent.map((reading) => reading.level))
      const bar = voiceThreshold(floor, sensitivity)
      const usual = voiced.length < 10 ? 0 : [...voiced].sort((a, b) => a - b)[voiced.length >> 1]
      const midSpeech = now - lastTalk <= tailMs
      // Over a steady loud noise a voice adds little loudness; its pitch gives it away, twice running.
      const voice = pitch === true && level > Math.max(0.005, floor * (sensitivity === "noisy" ? 1.8 : 1.3))
      const loud = (voice && (wasVoice || midSpeech) && level > usual * 0.2) || level > Math.max(midSpeech ? Math.max(bar * 0.6, floor * 1.4) : bar, Math.min(0.02, usual * 0.2))
      const talking = loud && (midSpeech || wasLoud)
      wasLoud = loud
      wasVoice = voice
      softMs = pitched && level > Math.max(bar * 0.6, floor * 1.6, median(own) * 0.13) ? softMs + stepMs : 0
      if (loud) { speechMs += stepMs; voiced.push(level); if (voiced.length > 50) voiced.shift() }
      if (talking) lastTalk = now
      if (loud) { loudCount++; if (pitched) pitchedCount++ }
      // Someone whispering has no pitch; then loudness has to do.
      const whispering = loudCount >= 12 && pitchedCount < loudCount * 0.12
      const mine = own.length < 6 ? 0 : median(own)
      noisy = mine > 0 && floor > mine * 0.25
      // Over a loud room the pitch tells a voice even where the loudness no longer does.
      person = whispering ? talking && level > mine * 0.4 : pitched && (talking || (mine > 0 && level > floor * 1.15)) && level > mine * 0.4
      if (person) { own.push(level); if (own.length > 40) own.shift() }
      return talking
    },
    get speechMs() { return speechMs },
    /** The room is nearly as loud as the person, so softer words can hide in it. */
    get noisy() { return noisy },
    /** Enough of this person has been heard to tell when they stop. */
    get known() { return own.length >= 6 },
    /** The last reading was this person talking, not the room. */
    get person() { return person },
    get peak() { return peak },
    /** Something a little quieter than talking has been going on: perhaps the last, trailing word. */
    get trailing() { return softMs >= 180 },
    /** Nothing worth calling a voice reached the microphone. */
    get tooQuiet() { return peak < BARELY_THERE },
  }
}

export function turnDelay(kind: TurnKind, words: string, extraPause: boolean) {
  const natural = pauseEndsTurn(kind, words)
  return kind === "answer" ? natural : natural + (extraPause ? 1200 : 0)
}

/** A partial transcript cannot tell us whether the speaker is finished. */
export function conversationDelay(extra: boolean, quick = false, words = "") {
  if (!extra && quick && words.trim() && !unfinished(words)) return 3000
  return extra ? 7000 : 5000
}

/** The longest a pause waits for the words read during it, before the turn ends without them. */
export const WORDS_WAIT_MS = 2_500

/** How many words differ between two readings, counting swaps, extras and losses. */
function wordsApart(a: string[], b: string[]) {
  let row = b.map((_, i) => i + 1)
  a.forEach((word, i) => {
    let corner = i, left = i + 1
    row = row.map((above, j) => {
      left = Math.min(above + 1, left + 1, corner + (word === b[j] ? 0 : 1))
      corner = above
      return left
    })
  })
  return row.at(-1) ?? a.length
}

/**
 * Music or a TV can sound like talking and hold a turn open. The words tell: when a later reading of
 * the recording still has the same ones, nobody has said anything new. Give it each reading and when
 * its recording was cut; true means the person has finished. Noise makes a reading waver, so a word
 * heard differently is still the same request, but one more word, or a new last word, is new speech.
 */
export function wordsStopped() {
  let words: string[] = [], since = 0
  return (text: string, at: number, delayMs: number): boolean => {
    const next = text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(" ").filter(Boolean)
    const same = next.length > 0 && next.length <= words.length && next.at(-1) === words.at(-1) &&
      wordsApart(words, next) <= Math.floor(words.length / 5)
    if (!same) { words = next; since = at; return false }
    return at - since >= Math.max(1_400, delayMs)
  }
}

/** A partial transcript is a draft only. Never use it as confirmation. */
export function routeTranscript(text: string, handsFree: boolean, review: boolean) {
  const words = text.trim()
  if (!words) return "empty"
  return (!handsFree && review) || words.length >= 500 ? "review" : "run"
}

/** One bounded, mono 16 kHz WAV for a quiet recording the first pass missed. */
export function recoveryWav(samples: Float32Array): ArrayBuffer | null {
  if (!samples.length || samples.length > 46 * 16000) return null
  let peak = 0
  for (const sample of samples) peak = Math.max(peak, Math.abs(sample))
  if (!Number.isFinite(peak) || peak < BARELY_THERE) return null
  const bytes = samples.length * 2
  const buffer = new ArrayBuffer(44 + bytes)
  const view = new DataView(buffer)
  const tag = (at: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(at + i, text.charCodeAt(i))
  }
  tag(0, "RIFF")
  view.setUint32(4, 36 + bytes, true)
  tag(8, "WAVEfmt ")
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, 16000, true)
  view.setUint32(28, 32000, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  tag(36, "data")
  view.setUint32(40, bytes, true)
  const gain = Math.min(12, 0.9 / peak)
  samples.forEach((sample, i) => view.setInt16(44 + 2 * i, Math.round(sample * gain * 32767), true))
  return buffer
}
