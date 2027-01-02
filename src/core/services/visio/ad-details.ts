import { takeDetails, spokenNumber } from "./command"

/**
 * The parts of a spoken ad request worth checking twice: who it is for, every number, and any "no".
 * The rest ("um", "let's", "a", "twenty" for "20") can be heard either way without changing the ad.
 */

/** How requests start. Only dropped at the start: later on the same words can be part of a name. */
const LEAD = /^(?:hey|hi|hello|ok|okay|yes|yeah|so|well|visio|visual|vizio|please|let['’]?s|let|us|me|can|could|you|i|i['’]?d|would|like|want|need|to|just|go|ahead|and|now|create|creating|make|making|produce|generate|build|plan|do|new|one)$/iu
const SMALL_WORD = /^(?:a|an|the|for|of|to|um+|uh+|er+|erm|hmm+|please|ad|add|advert|advertisement|commercial|ugc|ucg|video|long)$/iu
/** Where the name ends and the description begins. */
const DESCRIPTION = /^(?:about|showing|shows|where|with|featuring|that|who|which|starring)$/iu
const NEGATION = /^(?:no|not|never|without|except|don['’]?t|instead)$/iu
const LENGTH_WORD = /^(?:seconds?|secs?|minutes?|mins?)$/iu
const WORD = /[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}]+)*/gu

type Part = { at: number; end: number; word: string }

const numberIn = (word: string) => /^\p{N}/u.test(word) || spokenNumber(word) !== null && !/^(?:an?|half.*)$/i.test(word)

/** The words that carry the name, the numbers and the refusals, with where they stand in the text. */
function parts(text: string): Part[] {
  const kept: Part[] = []
  let leading = true, named = false, describing = false
  const words = [...text.matchAll(WORD)].map((m) => ({ word: m[0], at: m.index, end: m.index + m[0].length }))
  words.forEach((part, i) => {
    const { word } = part
    const measures = LENGTH_WORD.test(words[i + 1]?.word ?? "")
    if (leading && LEAD.test(word) && !measures) return
    // "Hey Nova": whatever they call the assistant isn't the brand.
    if (i === 1 && leading && /^(?:hey|hi|hello)$/i.test(words[0].word) && !/^(?:an?|the)$/i.test(word) && !numberIn(word)) return
    if (SMALL_WORD.test(word)) { if (!/^(?:um+|uh+|er+|erm|hmm+|an?|the)$/i.test(word)) leading = false; return }
    leading = false
    if (LENGTH_WORD.test(word) && (i > 0 && (numberIn(words[i - 1].word) || /^an?$/i.test(words[i - 1].word)))) return
    if (describing && /^one$/i.test(word)) return
    if (numberIn(word) || NEGATION.test(word)) { kept.push(part); return }
    if (DESCRIPTION.test(word)) { if (named) describing = true; return }
    if (describing) return
    named = true
    kept.push(part)
  })
  return kept
}

/** The same for two readings of one request that ask for the same ad. */
export function adEssentials(text: string): string {
  const plain = text.normalize("NFKC").replace(/&/g, " and ").replace(/\bu[. -]*g[. -]*c\b\.?/gi, "ugc")
  const { seconds, ratio, rest } = takeDetails(plain)
  // "Twenty five" is one number, and "Seven Up" is "7 Up".
  const numbered = rest.replace(/\b(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)[ -](one|two|three|four|five|six|seven|eight|nine)\b/gi, (said) => String(spokenNumber(said) ?? said))
  const words = parts(numbered).map(({ word }) => numberIn(word) ? String(spokenNumber(word) ?? word) : word)
  const same = words.join("").normalize("NFD").replace(/[\u0300-\u036f]/g, "").normalize("NFC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, "")
  return `${seconds ?? ""}|${ratio ?? ""}|${same}`
}

/** Whether the model was guessing at the name, a number or a "no", going by its score for each piece of a word. */
export function shakyAdDetail(raw: string, scores: { token?: string; logprob?: number }[], below: number): boolean {
  const matter = parts(raw)
  let cursor = 0
  return scores.some(({ token, logprob }) => {
    const piece = typeof token === "string" ? token.trim() : ""
    if (!piece) return false
    const at = raw.indexOf(piece, cursor)
    if (at >= 0) cursor = at + piece.length
    if (typeof logprob !== "number" || logprob >= below || !/[\p{L}\p{N}]/u.test(piece)) return false
    // A piece that can't be placed could be any word, so it counts.
    return at < 0 || matter.some((part) => at < part.end && at + piece.length > part.at)
  })
}
