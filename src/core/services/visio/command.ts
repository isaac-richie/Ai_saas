/** What Visio understood from one spoken or typed request. */
export type VisioCommand =
  | { kind: "fast_video"; prompt: string; seconds: number | null; ratio: "16:9" | "9:16" | "1:1" | null }
  | { kind: "reel"; prompt: string; genre: string; seconds: number | null }
  | { kind: "revise_shot"; prompt: string }
  | { kind: "edit"; prompt: string }
  | { kind: "ugc" | "film" | "motion_ad"; prompt: string; count?: number }
  | { kind: "mimic"; prompt: string }
  | { kind: "image"; prompt: string }
  | { kind: "reel_step"; step: "cast" | "stills" | "clips" | "export" }
  | { kind: "continue"; action: "ugc_generate" | "motion_preview" | "motion_final" | "mimic_generate" | "film_approve" | "film_workspace" | "film_takes" | "film_generate" | "editor_export" }
  | { kind: "unsupported"; tool: string }
  | { kind: "unclear" }

const NUMBERS: Record<string, number> = { three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, sixty: 60 }
const NUMBER = `\\d{1,3}|${Object.keys(NUMBERS).join("|")}`

const CONTINUATIONS: [RegExp, Extract<VisioCommand, {kind: "continue"}>["action"]][] = [
  [/^(?:generate|run) (?:ugc ads|ads|campaign|ugc campaign)$/, "ugc_generate"],
  [/^(?:preview motion ad|approve motion storyboard)$/, "motion_preview"],
  [/^(?:render|export) (?:final )?motion ad$/, "motion_final"],
  [/^generate mimic(?: take)?$/, "mimic_generate"],
  [/^approve (?:film )?direction$/, "film_approve"],
  [/^create (?:film|production) workspace$/, "film_workspace"],
  [/^(?:continue to|open) (?:film )?takes$/, "film_takes"],
  [/^generate (?:next |opening )?(?:film )?take$/, "film_generate"],
  [/^(?:export|render) (?:video|edit|timeline)$/, "editor_export"],
]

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

  const request = text.replace(/^(?:please |can you |could you |would you |i want you to |i want |i need |i'd like |let's )+/i, "")
  // A reply outside a confirmation must never become a generation prompt.
  if (/^(?:stop|cancel|pause|resume|wait|never mind|nevermind|don't|do not|no|nope|yes|go|thanks|thank you|okay|ok|not yet|help)\b/i.test(request)) return { kind: "unclear" }
  // "Make the stills now", "export the reel please": a trailing word doesn't change the step.
  const action = request.replace(/[.!?]+$/, "").trim().replace(/(?:[ ,]+(?:now|please|for me))+$/i, "")
  if (/^(?:make|generate|create|build|prepare) (?:the |my )?(?:reel )?(?:cast|portraits|cast portraits)$/i.test(action)) return { kind: "reel_step", step: "cast" }
  if (/^(?:make|generate|create|build) (?:the |my )?(?:reel )?stills$/i.test(action)) return { kind: "reel_step", step: "stills" }
  if (/^(?:animate (?:the |my )?(?:reel |approved )?(?:stills|shots|reel)|(?:make|generate|create) (?:the |my )?reel clips)$/i.test(action)) return { kind: "reel_step", step: "clips" }
  if (/^(?:export|render) (?:the |my |this )?reel$/i.test(action)) return { kind: "reel_step", step: "export" }
  const next = action.toLowerCase().replace(/^(?:please |now )+/, "").replace(/\b(?:the|this|my) /g, "")
  for (const [pattern, step] of CONTINUATIONS) if (pattern.test(next)) return { kind: "continue", action: step }
  if (/^(?:export|render|publish|post|delete|share|download|send|approve|animate|upload|save|open|retry|undo|redo|start over)\b/i.test(action)) return { kind: "unclear" }

  const revision = request.match(/^(?:revise|change|edit) (?:this|the selected) shot\b[ ,:.-]*(.*)$/i)
  if (revision) return revision[1].trim().length >= 3 ? { kind: "revise_shot", prompt: revision[1].trim() } : { kind: "unclear" }

  const edit = request.match(/^(?:(?:ai )?edit(?: (?:this|my|the) (?:video|project|clip))?[ ,:.-]+|(?=(?:trim|split|mute|unmute|cut|remove|add captions|add subtitles|fade in|fade out)\b))(.+)/i)
  if (edit) return edit[1].length >= 3 ? { kind: "edit", prompt: edit[1] } : { kind: "unclear" }

  const target = action.replace(/^(?:make|create|generate|build|plan|give|do|write|produce|shoot|draft|draw|paint)(?: me| us)?\s+/i, "").replace(/^(?:an?|the|new)\s+/i, "")
  const task = target.match(/^((?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|\d+[ -]seconds?|\d+[ -]minutes?) )?(motion (?:ads?|advertisement)|(?:u[ .]?g[ .]?c|ucg|user[- ]generated content)(?: (?:ads?|videos?|campaign))?|(?:product |video )?(?:ads?|advertisement|commercial|campaign)|(?:long(?:er)?(?:[ -]form)? |short |feature )?(?:films?|movies?)|long(?:er)?(?:[ -]form)? video|mimic(?: take)?|(?:quick )?(?:image|photo|picture|still))\b[ ,:.-]*(?:(?:of|for|about|showing|with|where|to) )?(.*)$/i)
  if (task && !/^reel\b/i.test(task[3])) {
    const tool = task[2].toLowerCase()
    const kind = tool.startsWith("motion") ? "motion_ad" : tool.startsWith("mimic") ? "mimic"
      : /(?:films?|movies?|^long.*video)$/.test(tool) ? "film"
      : /(?:image|photo|picture|still)$/.test(tool) ? "image" : "ugc"
    if (task[3].length < 3 || /^(?:of|about|for|with|to)$/i.test(task[3])) return { kind: "unclear" }
    if (kind === "ugc" && task[1] && !/(seconds?|minutes?)/i.test(task[1])) {
      const word = task[1].trim().toLowerCase()
      const count = word === "one" ? 1 : word === "two" ? 2 : NUMBERS[word] ?? Number(word)
      return { kind, prompt: task[3], count }
    }
    if (kind === "mimic") {
      const direction = task[3].replace(/^(?:this|my|the)(?: (?:performance|take|video|clip|one))?[ ,:]+/i, "")
      return { kind, prompt: direction.length >= 3 ? direction : task[3] }
    }
    return { kind, prompt: task[1] ? target : task[3] }
  }
  const reel = request.match(/^(?:(?:make|create|generate|build|plan|give|do)(?: me| us)? )?(?:an? |the )?((?:(?!of |about |with |video |clip |shot )[^ ]+ ){0,6})reel\b[ ,:]*(?:(?:of|about|showing|where|with|for) )?(.*)$/i)
  if (reel) {
    let seconds: number | null = null
    const duration = new RegExp('\\b(' + NUMBER + ')[ -]?(?:seconds?|secs?|s)\\b', 'i')
    const strip = (value: string) => value.replace(duration, (_, n: string) => {
      seconds = NUMBERS[n.toLowerCase()] ?? Number(n)
      return ""
    }).trim()
    const genre = strip(reel[1].replace(/^(?:one|1)[ -]minute\b/i, "60 seconds")).replace(/^(?:short|vertical|new)\s*/i, "")
    const prompt = strip(reel[2]).replace(/(?:^|[ ,]+)(?:for|lasting)\s*[.!]?$/i, "").trim()
    if (/^(?:for|about|of|with|showing|where)[.!]?$/i.test(prompt)) return { kind: "unclear" }
    return prompt.length >= 3 ? { kind: "reel", prompt, genre, seconds } : { kind: "unclear" }
  }

  if (/^(?:edit|ai editor|change|replace|make it|add|adjust|shorten|extend|revise|turn it|switch|use|continue|what|how|why|when|can you|could you)\b/i.test(action)) return { kind: "unclear" }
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
  if (/[^a-zA-Z\s.,!’'-]/u.test(raw)) return null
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
