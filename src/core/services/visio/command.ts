/** What Visio understood from one spoken or typed request. */
export type VisioCommand =
  | { kind: "fast_video"; prompt: string; seconds: number | null; ratio: "16:9" | "9:16" | "1:1" | null }
  | { kind: "unsupported"; tool: string }
  | { kind: "unclear" }

const NUMBERS: Record<string, number> = { three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fifteen: 15, twenty: 20, thirty: 30 }
const NUMBER = `\\d{1,3}|${Object.keys(NUMBERS).join("|")}`

const OTHER_TOOLS: [RegExp, string][] = [
  [/\b(ugc|ads?|advert|commercial|campaign)\b/i, "ads and UGC"],
  [/\breels?\b/i, "Reels"],
  [/\b(long(er)? (video|film)|film|movie|episode)\b/i, "longer films"],
  [/\bmimic\b/i, "Mimic"],
]

/**
 * Reads a quick-video request. Only the opening ask ("make me a fast video of…") decides the tool,
 * so "a video of a woman watching a movie" is still a quick video.
 */
export function parseVisioCommand(raw: string, agentName = "Visio"): VisioCommand {
  const name = agentName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  let text = raw.replace(/\s+/g, " ").trim()
  // Speech recognition often hears "Visio" as "visual" or "vizio".
  text = text.replace(new RegExp(`^(?:(?:hey|hi|hello|ok|okay)[ ,]+)?(?:${name}|visio|vizio|visual)\\b[ ,.!:]*`, "i"), "")
  text = text.replace(/^(?:hey|hi|hello|ok|okay)\b[ ,.!]*/i, "")
  if (!text) return { kind: "unclear" }

  const subjectAt = text.search(/\b(?:of|about|showing|where|with)\b/i)
  const ask = subjectAt === -1 ? text : text.slice(0, subjectAt)
  for (const [pattern, tool] of OTHER_TOOLS) if (pattern.test(ask)) return { kind: "unsupported", tool }

  let seconds: number | null = null
  text = text.replace(new RegExp(`[ ,]*\\b(?:for |lasting )?(?:an? )?(${NUMBER})[ -]?(?:seconds?|secs?|s)\\b(?: long)?`, "i"), (_, n: string) => {
    seconds = NUMBERS[n.toLowerCase()] ?? Number(n)
    return " "
  })

  let ratio: "16:9" | "9:16" | "1:1" | null = null
  const shapes: [RegExp, "16:9" | "9:16" | "1:1"][] = [
    [/[ ,]*\b(?:in |as )?(?:an? )?(?:vertical|portrait|9:16)(?: (?:format|shape|mode))?(?=\W|$)/i, "9:16"],
    [/[ ,]*\b(?:in |as )?(?:an? )?(?:widescreen|landscape|horizontal|16:9)(?: (?:format|shape|mode))(?=\W|$)|[ ,]*\b(?:in )?(?:widescreen|16:9)(?=\W|$)/i, "16:9"],
    [/[ ,]*\b(?:in |as )?(?:an? )?(?:square (?:format|shape|video)|1:1)(?=\W|$)/i, "1:1"],
  ]
  for (const [pattern, value] of shapes) {
    if (!pattern.test(text)) continue
    ratio = value
    // "square video" keeps its noun so the opening ask still reads as one.
    text = text.replace(pattern, (match) => (/video$/i.test(match) ? " video" : " "))
    break
  }

  text = text.replace(/\s+/g, " ").trim()
  text = text.replace(/^(?:please |can you |could you |would you |i want you to |i want |i need |i'd like |let's )+/i, "")
  text = text.replace(/^(?:please )?(?:make|create|generate|build|shoot|film|give|do)(?: me| us)?\b ?/i, "")
  text = text.replace(/^(?:an? |the )?(?:(?:quick|fast|short|new|little)[ ,]+)*(?:video|clip|shot)s?\b(?: (?:of|about|showing|where|with))?[ ,:]*/i, "")
  text = text.replace(/[ ,]*\b(?:please|thanks|thank you)[.!]?$/i, "").replace(/\s+([.,!?])/g, "$1").replace(/^[ ,.]+|[ ,.]+$/g, "")
  if (text.length < 3) return { kind: "unclear" }
  return { kind: "fast_video", prompt: text[0].toUpperCase() + text.slice(1), seconds, ratio }
}

const YES = new Set(["yes", "yeah", "yep", "yup", "sure", "go", "proceed"])
const YES_PHRASES = /\b(?:do it|make it|create it|let's go|go ahead|go for it)\b/
const FILLER = new Set(["ok", "okay", "please", "visio", "hey", "ahead", "for", "it", "do", "make", "create", "let's", "and", "now", "absolutely", "definitely", "sounds", "good", "great", "perfect", "fine", "that's", "right", "thanks"])

/**
 * A spoken answer to "Shall I go?". A yes spends credits, so the whole reply has to be a yes: talk in
 * the background ("I need to go to the shop") and a lone "okay" are not enough. Anything else is null.
 */
export function parseVisioAnswer(raw: string): "go" | "stop" | null {
  const text = raw.toLowerCase().replace(/’/g, "'").replace(/[^a-z' ]/g, " ").replace(/\s+/g, " ").trim()
  if (/\b(no|nope|stop|cancel|don't|do not|not|wait|never|back)\b/.test(text)) return "stop"
  const words = text.split(" ").filter(Boolean)
  const agrees = words.some((word) => YES.has(word)) || YES_PHRASES.test(text)
  return agrees && words.length <= 10 && words.every((word) => YES.has(word) || FILLER.has(word)) ? "go" : null
}

/** The name people give their assistant: short, and only characters that can be said and matched. */
export function cleanAgentName(raw: string): string {
  return raw.replace(/[^\p{L}\p{N}' -]/gu, "").replace(/\s+/g, " ").trim().slice(0, 20).trim() || "Visio"
}
