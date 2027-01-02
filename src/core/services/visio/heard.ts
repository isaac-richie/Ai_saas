/**
 * What Visio's transcription is told to expect, and whether what came back can be trusted. A speech
 * model asked to read a recording of a quiet room, a TV or a mumble still answers with words.
 */

/** Names the studio uses that ordinary English would be heard as something else ("happy one", "sea dance"). */
const STUDIO_WORDS = ["Visio", "Visiowave", "UGC", "Mimic", "Muse", "HappyWan", "Kling", "Seedance", "MAGI-2"]
/** ISO-639-1 codes we pass on. The service refuses the whole recording over one it doesn't know. */
const LANGUAGES = new Set(["en", "es", "fr", "de", "it", "pt", "nl", "pl", "ru", "uk", "tr", "ar", "hi", "id", "ja", "ko", "zh", "vi", "sv", "da", "no", "fi", "el", "cs", "ro", "hu", "he", "th"])

const decode = (raw: string) => { try { return decodeURIComponent(raw) } catch { return "" } }

/** The studio's words plus this creator's own names. Only letters: the service refuses some symbols outright. */
export function hearingKeywords(header: string | null): string[] {
  const own = decode((header ?? "").slice(0, 900)).split("|")
    .map((word) => word.normalize("NFC").replace(/[^\p{L}\p{M}\p{N}' -]/gu, "").replace(/\s+/g, " ").trim())
    .filter((word) => word.length >= 2 && word.length <= 30)
  const seen = new Set<string>()
  return [...STUDIO_WORDS, ...own].filter((word) => !seen.has(word.toLowerCase()) && seen.add(word.toLowerCase())).slice(0, 24)
}

/** The browser's languages as hints, English included: the studio's own words are English. */
export function hearingLanguages(header: string | null): string[] {
  const codes = (header ?? "").slice(0, 200).split(",").map((tag) => tag.split(";")[0].trim().toLowerCase().split("-")[0]).filter((code) => LANGUAGES.has(code))
  return [...new Set([...codes.slice(0, 2), "en"])]
}

/** What speech models write when a recording has no speech in it: the ends of the videos they learned from. */
const NOT_SPEECH = /^(?:(?:thanks?(?: you)?(?: (?:so|very) much)?(?: (?:guys|everyone|all))? for (?:watching|listening|viewing)|(?:please )?(?:like and |don't forget to )?subscribe(?: to (?:my|our|the) channel)?|see you (?:in the )?next (?:time|video)|(?:sub(?:title)?s|captions|transcri(?:bed|ption)) by.*|amara\.org.*|you|the|uh+|um+|hmm+|mm+|ah+|oh+)[ .,!?]*)+$/i
/** Sounds written as words: "[music]", "(applause)", "♪". */
const SOUNDS = /\[[^\]]*\]|\([^)]*\)|[♪♫]+/g
/** Below this average the model was mostly guessing (about 1 in 3 sure of each piece of a word). */
const GUESSING = -1.1

export type Heard = { text: string; unsure: boolean }

/** The words worth acting on. Empty when nothing was said; `unsure` when the model was guessing. */
export function readHeard(raw: string | null | undefined, logprobs?: { logprob?: number; token?: string }[] | null, keywords: string[] = []): Heard {
  const text = (raw ?? "").replace(SOUNDS, " ").replace(/\s+/g, " ").trim()
  if (!/[\p{L}\p{N}]/u.test(text) || NOT_SPEECH.test(text.replace(/’/g, "'"))) return { text: "", unsure: false }
  // Given a list of words and a silent room, a model can hand the list back.
  const pieces = text.toLowerCase().split(/[,.;]+/).map((piece) => piece.trim()).filter(Boolean)
  const known = new Set(keywords.map((word) => word.toLowerCase()))
  if (pieces.length >= 3 && pieces.every((piece) => known.has(piece))) return { text: "", unsure: false }
  const scores = (logprobs ?? []).map((token) => token.logprob).filter((n): n is number => typeof n === "number" && Number.isFinite(n))
  const average = scores.length ? scores.reduce((sum, n) => sum + n, 0) / scores.length : 0
  // A confident introduction can hide one badly guessed name or duration.
  const uncertainDetail = /\b(?:ad|ugc|commercial|advert|advertisement)\b/i.test(text) &&
    logprobs?.some(({ token, logprob }) => typeof logprob === "number" && logprob < -2 &&
      typeof token === "string" && /[\p{L}\p{N}]/u.test(token))
  return { text, unsure: average < GUESSING || !!uncertainDetail }
}
