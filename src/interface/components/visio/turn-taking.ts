/**
 * When Visio should stop listening, and when someone is talking over it. Kept free of the browser so
 * the rules can be tested on their own.
 */

export type TurnKind = "request" | "answer"

/** Words people say just before they keep going: "a woman running with…", "make it, um…". */
const MID_THOUGHT = /\b(?:and|with|of|the|a|an|to|in|on|at|for|but|or|um|uh|erm|hmm|like|so|then|where|who|that|about|maybe|into|from|over|under|through|near|by|around|while|because|if|when|very|really|my|your|our|is|was|are)$/i

/**
 * How long a silence ends the turn. A short answer ("go") ends quickly; a creative brief gets time to
 * think, and more if the last words heard so far stop mid-sentence.
 */
export function pauseEndsTurn(kind: TurnKind, speechMs: number, wordsSoFar = ""): number {
  if (kind === "answer") return 1_000
  const last = wordsSoFar.trim().replace(/[\s.,!?…:;-]+$/u, "")
  if (last && MID_THOUGHT.test(last)) return 2_800
  return speechMs < 2_500 ? 1_300 : 2_000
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
  if (sensitivity === "quiet") return Math.max(0.006, floor * 1.8)
  if (sensitivity === "noisy") return Math.max(0.024, floor * 3.4)
  return Math.max(0.012, floor * 2.6)
}

export function turnDelay(kind: TurnKind, speechMs: number, words: string, extraPause: boolean) {
  const natural = pauseEndsTurn(kind, speechMs, words)
  return kind === "request" && extraPause ? natural + 1200 : natural
}

/** A partial transcript is a draft only. Never use it as confirmation. */
export function routeTranscript(text: string, handsFree: boolean, review: boolean) {
  const words = text.trim()
  if (!words) return "empty"
  return (!handsFree && review) || words.length >= 500 ? "review" : "run"
}
