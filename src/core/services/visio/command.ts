import type { VideoModelChoice } from "@/core/config/kie-video-models"
import { readMusicRequest, type MusicCommand } from "./music"

export type Shape = "16:9" | "9:16" | "1:1"

/** What Visio understood from one spoken or typed request. */
export type VisioCommand =
  | { kind: "fast_video"; prompt: string; seconds: number | null; ratio: "16:9" | "9:16" | "1:1" | null; /** Only when they named one. */ model?: VideoModelChoice }
  /** Picks the AI model on the page. */
  | { kind: "model"; model: VideoModelChoice }
  | { kind: "reel"; prompt: string; genre: string; seconds: number | null }
  | { kind: "edit"; prompt: string }
  | { kind: "ugc" | "film" | "motion_ad"; prompt: string; count?: number; /** Generate after planning, never past this many units. */ limit?: number; /** Only when they said so. */ seconds?: number; ratio?: Shape; model?: VideoModelChoice }
  | { kind: "mimic"; prompt: string }
  | { kind: "image"; prompt: string; ratio?: Shape }
  | { kind: "reel_step"; step: "cast" | "stills" | "clips" | "export" }
  /** One change to one shot of a reel. `shot` is 1-based, -1 for the last, null for the one picked on screen. */
  | { kind: "revise"; note: string; shot: number | null }
  /** Visio's memory: keep or drop a cast member (null: the whole cast on screen), or say what is kept. */
  | { kind: "memory"; action: "remember" | "forget" | "list" | "pronounce" | "unpronounce"; name: string | null; as?: string }
  /** Finish the reel on screen without asking at each step, never past `limit` units. */
  | { kind: "reel_job"; limit: number | null }
  | MusicCommand
  | { kind: "open"; place: VisioPlace }
  | { kind: "continue"; action: "ugc_generate" | "motion_preview" | "motion_final" | "mimic_generate" | "film_approve" | "film_workspace" | "film_takes" | "film_generate" | "editor_export" }
  | { kind: "unsupported"; tool: string }
  | { kind: "unclear" }

const NUMBERS: Record<string, number> = { three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, sixty: 60 }
const NUMBER = `\\d{1,3}|${Object.keys(NUMBERS).join("|")}`

const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 }
/** "Twenty five", "45", "a", "half a": the number people say before seconds or minutes. */
const SPOKEN_LENGTH = /[ ,]*\b(?:(?:for|lasting|about|around|like) )*(?:an? (?=\d|[a-z]+[ -]?(?:sec|min)))?(half an?|an?|\d{1,3}(?:\.5)?|(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[ -](?:one|two|three|four|five|six|seven|eight|nine))?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen)[ -]?(seconds?|secs?|minutes?|mins?|s)\b(?:[ -]long\b)?/gi
const SPOKEN_SHAPES: [RegExp, Shape][] = [
  [/[ ,]*\b(?:in |as )?(?:an? )?(?:vertical|portrait (?:format|shape|mode|video|ad)|9:16|(?:nine|9) by (?:sixteen|16))(?: (?:format|shape|mode))?(?=\W|$)/i, "9:16"],
  [/[ ,]*\b(?:in |as )?(?:an? )?(?:(?:landscape|horizontal) (?:format|shape|mode|video|ad)|widescreen|wide screen|16:9|(?:sixteen|16) by (?:nine|9))(?: (?:format|shape|mode))?(?=\W|$)/i, "16:9"],
  [/[ ,]*\b(?:in |as )?(?:an? )?(?:square (?:format|shape|mode|video|ad)|1:1)(?=\W|$)/i, "1:1"],
]

export function spokenNumber(word: string): number | null {
  const w = word.toLowerCase()
  if (w.startsWith("half")) return 0.5
  if (w === "a" || w === "an") return 1
  if (/^\d/.test(w)) return Number(w)
  const [tens, ones] = w.split(/[ -]/)
  return TENS[tens] !== undefined ? TENS[tens] + (ones ? SMALL[ones] ?? 0 : 0) : SMALL[w] ?? null
}

/**
 * The length and shape someone said, and their words without them. Two different lengths ("cut from
 * ten seconds to five") mean neither is plainly the length of the video, so neither is taken.
 */
export function takeDetails(text: string): { seconds: number | null; ratio: Shape | null; rest: string } {
  const found = [...text.matchAll(SPOKEN_LENGTH)].filter((m) => !/^an?$/i.test(m[1]) || /^min/i.test(m[2]))
  const lengths = found.map((m) => { const n = spokenNumber(m[1]); return n === null ? null : Math.round(n * (/^min/i.test(m[2]) ? 60 : 1)) })
  const seconds = lengths.length && lengths.every((n) => n !== null && n > 0 && n === lengths[0]) ? lengths[0] : null
  let rest = text
  if (seconds !== null) for (const m of found) rest = rest.replace(m[0], " ")
  let ratio: Shape | null = null
  for (const [pattern, shape] of SPOKEN_SHAPES) {
    if (!pattern.test(rest)) continue
    ratio = shape
    // "a square ad" keeps its noun.
    rest = rest.replace(pattern, (m) => ` ${m.match(/(?:video|ad)$/i)?.[0] ?? ""} `)
    break
  }
  return { seconds, ratio, rest: rest.replace(/\s+/g, " ").replace(/ ([,.!?])/g, "$1").replace(/^[ ,]+|[ ,]+$/g, "") }
}

/** Only a single, explicit, duration-bound ad. Never infer approval or a budget. */
export function directSpokenAd(text: string, command: VisioCommand): boolean {
  if (command.kind !== "ugc" || command.count !== 1 || !command.seconds || command.model || command.limit != null) return false
  const request = text.trim().match(/^(?:(?:hey|hi|hello|okay)[ ,]+)?(?:(?:visio|visual|vizio)[ ,.!]+)?(?:please |let['’]s )?(?:create|make|produce|generate) (?:me )?(?:an? |one )?/iu)
  if (!request) return false
  const body = text.trim().slice(request[0].length)
  const match = body.match(/^(?:(?:\d+|[a-z]+(?:[ -][a-z]+)?)[ -]seconds? )?u[. -]*g[. -]*c\.? (?:ad|add) (?:for|of) ([\p{L}\d][\p{L}\d'’& -]{0,65}?)(?:[, ]+(?:\d+|[a-z]+(?:[ -][a-z]+)?)[ -]seconds?)?[.!]?$/iu)
    ?? body.match(/^(?:\d+|[a-z]+(?:[ -][a-z]+)?)[ -]seconds? ad (?:for|of) ([\p{L}][\p{L}'’&-]{1,35}(?: [\p{L}][\p{L}'’&-]{1,35})?)[.!]?$/iu)
    ?? body.match(/^(?:\d+|[a-z]+(?:[ -][a-z]+)?)[ -]seconds? ([\p{L}][\p{L}'’&-]{1,35}(?: [\p{L}][\p{L}'’&-]{1,35})?) ad[.!]?$/iu)
  return !!match && !/\b(?:and|or|instead|except|without|but|then|not)\b/i.test(match[1]) &&
    match[1].toLowerCase() === command.prompt.toLowerCase()
}

/** "Make a Coca-Cola ad" is one ad; "some ads" and "UGC for my perfume" leave the number open. */
export function oneAd(said: string): boolean {
  // A number only counts next to what it counts: "9 PM" and "7 Up" are names, "20 seconds" a length.
  return !/\b(?:ads|adverts|advertisements|commercials|promos|videos|clips|versions|campaign|some|few|several|multiple)\b|\b(?:set|couple|bunch) of\b|\b(?:two|three|four|five|[2-5]) (?:different )?(?:u ?g ?c|ucg)\b/i.test(said)
    && /\b(?:ad|advert|advertisement|commercial|promo|video|clip)\b|\b(?:an?|one) (?:u ?g ?c|ucg)\b/i.test(said)
}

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

const ORDINALS: Record<string, number> = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10, eleventh: 11, twelfth: 12, thirteenth: 13, fourteenth: 14, fifteenth: 15, sixteenth: 16, seventeenth: 17, eighteenth: 18, nineteenth: 19, twentieth: 20, last: -1 }
const SMALL: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20 }
const SHOT_WORD = "(?:shot|frame|still|scene|picture|image)"

/** "In shot three, …", "the second frame", "this one": which shot a change is for, and the rest of the words. */
export function findShotReference(text: string): { shot: number | null; rest: string } | null {
  const lead = "(?:\\b(?:in|on|for|to|with|from)\\s+)?(?:the\\s+)?"
  const forms: [RegExp, (m: RegExpMatchArray) => number | null][] = [
    [new RegExp(`${lead}\\b(${Object.keys(ORDINALS).join("|")})\\s+${SHOT_WORD}\\b`, "i"), (m) => ORDINALS[m[1].toLowerCase()]],
    [new RegExp(`${lead}\\b${SHOT_WORD}\\s*(?:number\\s*|no\\.?\\s*|#\\s*)?(\\d{1,2}|${Object.keys(SMALL).join("|")})\\b`, "i"), (m) => SMALL[m[1].toLowerCase()] ?? Number(m[1])],
    [new RegExp(`${lead}\\b(?:this|that|selected|picked|current|highlighted)\\s+(?:${SHOT_WORD.slice(3, -1)}|one)\\b`, "i"), () => null],
  ]
  for (const [pattern, read] of forms) {
    const m = text.match(pattern)
    if (!m) continue
    const before = text.slice(0, m.index).trim(), after = text.slice(m.index! + m[0].length).trim()
    // "make this one brighter" -> "make it brighter"; a leading or trailing reference just goes.
    const rest = (before && /^[a-z]/i.test(after) ? `${before} it ${after}` : `${before} ${after}`).replace(/\s+/g, " ").replace(/^[\s,:;.-]+|[\s,:;-]+$/g, "").replace(/\s+([,.!?])/g, "$1")
    return { shot: read(m), rest }
  }
  return null
}

const NUMBER_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50 }

/** "Finish my reel for up to 12 units", "do the rest of the reel", "complete it within ten units". */
function readReelJob(action: string): { kind: "reel_job"; limit: number | null } | null {
  const job = action.match(/^(?:finish|complete|do|make|produce|wrap up)(?: off| up)? (?:(?:all |the )?rest of )?(?:the |my |this )?(?:whole |entire |full )?(?:reel|it)(?: for me)?(?:[ ,]+(?:on your own|by yourself|yourself|end to end|all the way))?(?:[ ,]+(.*))?$/i)
  if (!job) return null
  if (/^(?:make|do|produce)/i.test(action) && !/\b(?:rest|whole|entire|full)\b/i.test(action) && !job[1]) return null
  const tail = (job[1] ?? "").trim()
  if (!tail) return { kind: "reel_job", limit: null }
  const limit = tail.match(/^(?:for|with(?:in)?|under|on|using|and)?\s*(?:a )?(?:budget(?: of)?|limit(?: of)?|spend(?:ing)?|max(?:imum)?(?: of)?)?\s*(?:up to|at most|no more than|max(?:imum)?|less than|under)?\s*(\d{1,3}|[a-z]+)\s+(?:units?|credits?)(?:\s+(?:max|maximum|at most|tops))?$/i)
  if (!limit) return null
  const n = /^\d+$/.test(limit[1]) ? Number(limit[1]) : NUMBER_WORDS[limit[1].toLowerCase()]
  return n ? { kind: "reel_job", limit: n } : null
}

/** Pages Visio can open by name. */
export const VISIO_PLACES = {
  home: { path: "/dashboard", label: "Home" },
  create: { path: "/dashboard/fast-video", label: "Create" },
  film: { path: "/dashboard/fast-video?mode=film", label: "Longer film" },
  anime: { path: "/dashboard/anime", label: "Anime Studio" },
  music: { path: "/dashboard/music", label: "Music Video" },
  voice: { path: "/dashboard/voice", label: "Voice Studio" },
  reels: { path: "/dashboard/reels", label: "Reels" },
  mimic: { path: "/dashboard/mimic", label: "Mimic" },
  editor: { path: "/dashboard/edit", label: "the Editor" },
  studio: { path: "/dashboard/studio", label: "Scene Studio" },
  videos: { path: "/dashboard/gallery", label: "My videos" },
  projects: { path: "/dashboard/projects", label: "your projects" },
  downloads: { path: "/dashboard/exports", label: "Downloads" },
  settings: { path: "/dashboard/settings", label: "Settings" },
} as const
export type VisioPlace = keyof typeof VISIO_PLACES

const PLACE_NAMES: [RegExp, VisioPlace][] = [
  [/^(?:home|dashboard|start|home ?page)$/, "home"],
  [/^(?:create|quick videos?|fast videos?|ads?|ugc(?: ads)?|ads and ugc|motion ads?)$/, "create"],
  [/^(?:films?|longer films?|long(?: form)? videos?|productions?|production desk)$/, "film"],
  [/^(?:reels?|reel studio|shorts)$/, "reels"],
  [/^(?:anime|anime studio)$/, "anime"],
  [/^(?:music|music videos?|music (?:video )?studio)$/, "music"],
  [/^(?:voice studio|voiceover studio|narration studio)$/, "voice"],
  [/^mimic$/, "mimic"],
  [/^(?:edit|editor|ai editor|video editor|timeline)$/, "editor"],
  [/^(?:scene studio|scenes?|studio|image studio)$/, "studio"],
  [/^(?:videos?|gallery|library|last video|latest video|recent videos?|finished videos?|creations)$/, "videos"],
  [/^(?:projects?|all projects)$/, "projects"],
  [/^(?:downloads?|exports?)$/, "downloads"],
  [/^(?:settings|preferences|account|keys)$/, "settings"],
]

/** "Open Mimic", "go to my videos", "take me to the editor". Only exact page names count. */
function readOpen(action: string): { kind: "open"; place: VisioPlace } | null {
  const m = action.match(/^(?:open|go to|go back to|take me to|bring me to|bring up|show(?: me)?|switch to|navigate to|jump to|head to)\s+(.+)$/i)
  if (!m) return null
  const name = m[1].toLowerCase().replace(/[.!?]+$/, "").replace(/^(?:the |my |our |your )+/, "").replace(/ (?:page|tab|section|screen)$/, "").trim()
  for (const [pattern, place] of PLACE_NAMES) if (pattern.test(name)) return { kind: "open", place }
  return null
}

const MODEL_NAMES: [string, VideoModelChoice][] = [
  ["muse", "muse"], ["happy ?(?:wan|one|juan|won)", "happywan"], ["(?:kling|cling|klink)", "kling"],
  ["(?:seedance|sea ?dance|seed dance|see dance)", "seedance"], ["ma(?:gi|ggie|ggy|gee)(?=[ -]?(?:2|two|model)\\b)", "magi"], ["magi", "magi"],
]
const MODEL_TAIL = "(?:[ -]?(?:2(?:\\.[05])?|3(?:\\.0)?|two|three)\\b)?(?: pro\\b)?(?: (?:ai )?model\\b)?"

/** "... with Muse", "... using the Kling model": which model was asked for, and the idea without it. */
export function takeModel(text: string): { model: VideoModelChoice | null; rest: string } {
  for (const [name, model] of MODEL_NAMES) {
    // "With a muse" is a person; "with Muse" is the model.
    const m = text.match(new RegExp(`[ ,]*\\b(?:with|using|on|via|in|by|and use|use) (?:the )?${name}\\b${MODEL_TAIL}(?=[ ,.!?]|$)`, "i"))
    if (m) return { model, rest: text.replace(m[0], "").replace(/\s+/g, " ").trim() }
  }
  return { model: null, rest: text }
}

/** "Use Muse", "switch to Kling", "change the model to auto". */
function readModel(action: string): { kind: "model"; model: VideoModelChoice } | null {
  const m = action.match(/^(?:use|switch(?: it)? to|change(?: it)? to|pick|choose|select|try|(?:change|switch|set) (?:the |my )?(?:ai |video )?model to) (?:the )?(.+?)(?: (?:for (?:this|it)(?: one| video)?|instead))?$/i)
  if (!m) return null
  if (/^(?:auto(?:matic)?)(?: model)?$/i.test(m[1])) return { kind: "model", model: "auto" }
  const found = MODEL_NAMES.find(([name]) => new RegExp(`^${name}${MODEL_TAIL}$`, "i").test(m[1]))
  return found ? { kind: "model", model: found[1] } : null
}

/** "Remember this cast", "remember Ada", "forget Ada", "what do you remember?" */
function readMemory(action: string): Extract<VisioCommand, { kind: "memory" }> | null {
  const word = "([\\p{L}][\\p{L}'’-]{0,29})"
  const say = action.match(new RegExp(`^(?:say|pronounce) ${word} (?:as|like) ${word}$`, "iu")) ?? action.match(new RegExp(`^${word} is (?:pronounced|said) (?:as |like )?${word}$`, "iu"))
  if (say) return { kind: "memory", action: "pronounce", name: say[1], as: say[2] }
  const unsay = action.match(new RegExp(`^forget (?:how to say|the pronunciation of) ${word}(?: differently| that way)?$`, "iu"))
  if (unsay) return { kind: "memory", action: "unpronounce", name: unsay[1] }
  if (/^(?:what|who) (?:do you|did you) (?:remember|keep|know)|^(?:show|list|open)(?: me)? (?:my |your |the )?(?:memory|saved cast|remembered cast)|^what(?:'s| is) in (?:your|my) memory/i.test(action)) return { kind: "memory", action: "list", name: null }
  const m = action.match(/^(remember|keep|save|memori[sz]e|forget|drop)\s+(.+?)(?:\s+(?:in|to|from|into) (?:your |my |the )?memory)?(?:\s+for (?:later|next time))?$/i)
  if (!m) return null
  const verb = /^(?:forget|drop)$/i.test(m[1]) ? "forget" : "remember"
  const who = m[2].trim()
  if (/^(?:this|the|my|our|whole|entire|all)?\s*(?:whole |entire )?(?:cast|characters?|people|portraits?|everyone)$|^(?:them|everyone|everybody)$/i.test(who)) return verb === "remember" ? { kind: "memory", action: "remember", name: null } : null
  // Only a name: one or two words, letters only, so "save the reel" or "remember to export" stay out.
  if (!/^[a-z][a-z'-]{1,23}(?: [a-z][a-z'-]{1,23})?$/i.test(who) || /^(?:to|that|it|this|the|my|reel|video|everything|me)\b/i.test(who)) return null
  // "Keep going" and "drop shadows" are not about memory unless they say so.
  if (/^(?:keep|save|drop)$/i.test(m[1]) && !/memory/i.test(action)) return null
  return { kind: "memory", action: verb, name: who.replace(/\b[a-z]/g, (c) => c.toUpperCase()) }
}

/** Asking for something new, rather than a change to what is on screen. */
const NEW_WORK = /^(?:make|create|generate|build|plan|give|do|write|produce|shoot|draft|draw|paint)(?: me| us)? (?:an? |new |another |(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten) )*(?:(?:\d+|one|two|three|four|five|ten)[ -](?:seconds?|minutes?) |quick |short |fast |vertical |square |long |cartoon |anime )*(?:music video|video|clip|reel|image|photo|picture|still|ads?|advert|commercial|campaign|film|movie|motion ad|mimic|u ?g ?c)s?\b/i

/** "Make a Coca-Cola ad", "create a new Nike commercial": the name comes first. Never a change to the picture on screen. */
const NEW_NAMED_WORK = /^(?:make|create|generate|build|plan|give|do|write|produce|shoot)(?: me| us)? (?:an?|another|new|some|\d+|one|two|three|four|five) (?:(?!(?:to|in|into|on|of|for|the|this|that|look|like)\b)[\p{L}\p{N}'’&.-]+[ ,]+){0,7}(?:ads?|adverts?|advertisements?|commercials?|promos?|u ?g ?c|ucg|reels?|films?|movies?|videos?|clips?)\b/iu

/**
 * Reads a quick-video request. Only the opening ask ("make me a fast video of…") decides the tool,
 * so "a video of a woman watching a movie" is still a quick video.
 */
export function parseVisioCommand(raw: string, agentName = "Visio", context: { revisableShots?: number; editing?: boolean; /** The Music Video page is on screen. */ music?: boolean } = {}): VisioCommand {
  const name = agentName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  let text = raw.replace(/\s+/g, " ").trim().replace(/\blet’s\b/gi, "let's")
  // Speech recognition often hears "Visio" as "visual" or "vizio".
  text = text.replace(new RegExp(`^(?:(?:hey|hi|hello|ok|okay)[ ,]+)?(?:${name}|visio|vizio)\\b[ ,.!:]*`, "i"), "")
  // "Visual effects of fire" is an idea, not a greeting.
  text = text.replace(/^(?:(?:hey|hi|hello|ok|okay)[ ,]+visual\b|visual(?=[,.!:]| (?:make|create|generate|build|plan|open|go|can|could|please|i|let's|show|use|edit|film|start|stop|next|finish)\b))[ ,.!:]*/i, "")
  text = text.replace(/^(?:hey|hi|hello|ok|okay)\b[ ,.!]*/i, "")
  // Dictation often separates the letters or hears "ad" as "add".
  text = text.replace(/\bu[. -]*g[. -]*c\.?\s+(?:add|ad)\b/i, "UGC ad")
  if (!text) return { kind: "unclear" }

  const request = text.replace(/^(?:please |can you |could you |would you |i want you to |i want |i need |i'd like |let's )+/i, "")
  // A reply outside a confirmation must never become a generation prompt.
  if (/^(?:stop|cancel|pause|resume|wait|never mind|nevermind|don't|do not|no|nope|yes|go(?! (?:back )?to )|thanks|thank you|okay|ok|not yet|help)\b/i.test(request)) return { kind: "unclear" }
  // "Make the stills now", "export the reel please": a trailing word doesn't change the step.
  const action = request.replace(/[.!?]+$/, "").trim().replace(/(?:[ ,]+(?:now|please|for me))+$/i, "")
  const music = readMusicRequest(action, Boolean(context.music), findShotReference)
  if (music) return music
  if (/^(?:make|generate|create|build|prepare) (?:the |my )?(?:reel )?(?:cast|portraits|cast portraits)$/i.test(action)) return { kind: "reel_step", step: "cast" }
  if (/^(?:make|generate|create|build) (?:the |my )?(?:reel )?stills$/i.test(action)) return { kind: "reel_step", step: "stills" }
  if (/^(?:animate (?:the |my )?(?:reel |approved )?(?:stills|shots|reel)|(?:make|generate|create) (?:the |my )?reel clips)$/i.test(action)) return { kind: "reel_step", step: "clips" }
  if (/^(?:export|render) (?:the |my |this )?reel$/i.test(action)) return { kind: "reel_step", step: "export" }
  const next = action.toLowerCase().replace(/^(?:please |now )+/, "").replace(/\b(?:the|this|my) /g, "")
  for (const [pattern, step] of CONTINUATIONS) if (pattern.test(next)) return { kind: "continue", action: step }
  const job = readReelJob(action)
  if (job) return job
  const model = readModel(action)
  if (model) return model
  const memory = readMemory(action)
  if (memory) return memory
  const open = readOpen(action)
  if (open) return open
  // Inside the editor, a change is an edit of this video ("make it shorter", "add music"), unless it
  // clearly asks for something new in another studio or is a question.
  if (context.editing) {
    const asksElsewhere = /^(?:make|create|generate|produce|plan|build|start) (?:me )?(?:a |an |another |new |\d+ |two |three |four |five )+.*?\b(?:reels?|ugc|ads?|campaign|films?|movies?|images?|pictures?|photos?|stills?|videos? (?:of|about|showing|with)|clips? (?:of|about|showing))\b/i.test(action)
      || /^(?:mimic|plan a|make a reel|make a ugc)\b/i.test(action)
    const question = /^(?:what|how|why|who|when|where|which|help|is it|are you|do you|can i)\b/i.test(action)
    const prompt = action.replace(/^(?:(?:ai )?edit(?: (?:this|my|the) (?:video|project|clip|film|edit|cut))?[ ,:.-]+)/i, "").trim()
    if (!asksElsewhere && !question && prompt.length >= 3) return { kind: "edit", prompt }
  }
  if (/^(?:export|render|publish|post|delete|share|download|send|approve|animate|upload|save|open|retry|undo|redo|start over|remember|forget|finish|complete)\b/i.test(action)) return { kind: "unclear" }
  if (/^(?:make|create|generate|build|do|produce) (?:the |my |this |a |an )?(?:reel|video|clip|film|movie|ad|image|photo|picture|still)s?$/i.test(action)) return { kind: "unclear" }
  // A change to one shot: named ("in shot three, …"), or the shot picked on screen while checking stills.
  if (!NEW_WORK.test(action) && !NEW_NAMED_WORK.test(action) && !/^(?:mimic|edit)\b/i.test(action)) {
    const named = findShotReference(action)
    if (named || context.revisableShots) {
      const note = (named?.rest ?? action).replace(/^(?:please |can you |could you |and |then |just )+/i, "").trim()
      if (note.length >= 3 && /[a-z]{3}/i.test(note)) return { kind: "revise", note: note[0].toUpperCase() + note.slice(1), shot: named?.shot ?? null }
      return { kind: "unclear" }
    }
  }

  const edit = request.match(/^(?:(?:ai )?edit(?: (?:this|my|the) (?:video|project|clip))?[ ,:.-]+|(?=(?:trim|split|mute|unmute|cut|remove|add captions|add subtitles|fade in|fade out)\b))(.+)/i)
  if (edit) return edit[1].length >= 3 ? { kind: "edit", prompt: edit[1] } : { kind: "unclear" }

  const target = action.replace(/^(?:make|create|generate|build|plan|give|do|write|produce|shoot|draft|draw|paint)(?: me| us)?\s+/i, "").replace(/^(?:an?|the|new)\s+/i, "")
  const taskTarget = target.replace(/^([a-z]+(?:[ -](?:one|two|three|four|five|six|seven|eight|nine))?)(?=[ -](?:seconds?|minutes?)\b)/i,
    (said) => /^an?$/i.test(said) ? said : String(spokenNumber(said) ?? said))
  const task = taskTarget.match(/^((?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|\d+[ -]seconds?|\d+[ -]minutes?) )?(motion (?:ads?|advertisement)|(?:u[ .]?g[ .]?c|ucg|user[- ]generated content)(?: (?:ads?|videos?|campaign))?|(?:product |video )?(?:ads?|advertisement|commercial|campaign)|(?:long(?:er)?(?:[ -]form)? |short |feature )?(?:films?|movies?)|long(?:er)?(?:[ -]form)? video|mimic(?: take)?|(?:quick )?(?:image|photo|picture|still))\b[ ,:.-]*(?:(?:of|for|about|showing|with|where|to) )?(.*)$/i)
  if (task && !/^reel\b/i.test(task[3])) {
    const tool = task[2].toLowerCase()
    const kind = tool.startsWith("motion") ? "motion_ad" : tool.startsWith("mimic") ? "mimic"
      : /(?:films?|movies?|^long.*video)$/.test(tool) ? "film"
      : /(?:image|photo|picture|still)$/.test(tool) ? "image" : "ugc"
    if (task[3].length < 3 || /^(?:of|about|for|with|to)$/i.test(task[3])) return { kind: "unclear" }
    const details = kind === "ugc" || kind === "motion_ad" || kind === "film" ? takeDetails(action) : null
    const said = details ? { ...(details.seconds ? { seconds: details.seconds } : {}), ...(details.ratio ? { ratio: details.ratio } : {}) } : {}
    // The length and shape are settings, not part of the idea.
    const idea = details ? takeDetails(task[3]).rest : task[3]
    if (kind === "ugc") {
      // "… for up to 10 units": plan, then generate without asking again if it fits.
      const capped = task[3].match(/^(.*?)[ ,;.-]+(?:and )?(?:for|within|under|with|spending|using|on)(?: a)?(?: budget of| limit of| max(?:imum)? of)? (?:up to |at most |no more than |max |maximum )?(\d{1,3}|[a-z]+) (?:units?|credits?)(?: max| maximum| tops)?$/i)
      const limitWord = capped?.[2].toLowerCase()
      const limit = limitWord ? (/^\d+$/.test(limitWord) ? Number(limitWord) : NUMBER_WORDS[limitWord]) : undefined
      let prompt = capped && limit ? capped[1].trim() : task[3]
      // A spoken addendum can be entirely settings. Keep creative instructions intact.
      const addendum = prompt.match(/^(.+?)[ ,]+(?:and )?make it (.+)$/i)
      if (addendum) {
        const tail = takeDetails(addendum[2])
        if ((tail.seconds || tail.ratio) && !tail.rest && (!tail.seconds || tail.seconds === details?.seconds)
          && (!tail.ratio || tail.ratio === details?.ratio)) prompt = addendum[1]
      }
      const extra = { ...(capped && limit ? { limit } : {}), ...said }
      if (task[1] && !/(seconds?|minutes?)/i.test(task[1])) {
        const word = task[1].trim().toLowerCase()
        const count = word === "one" ? 1 : word === "two" ? 2 : NUMBERS[word] ?? Number(word)
        return { kind, prompt: takeDetails(prompt).rest || prompt, count, ...extra }
      }
      return { kind, prompt: takeDetails(prompt).rest || prompt, ...(oneAd(action) ? { count: 1 } : {}), ...extra }
    }
    if (kind === "mimic") {
      const direction = task[3].replace(/^(?:this|my|the)(?: (?:performance|take|video|clip|one))?[ ,:]+/i, "")
      return { kind, prompt: direction.length >= 3 ? direction : task[3] }
    }
    if (kind === "image") return { kind, prompt: task[1] ? target : task[3] }
    return { kind, prompt: (task[1] && !/(seconds?|minutes?)/i.test(task[1]) ? target : idea) || task[3], ...said }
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
  // "Make a Coca-Cola ad, UGC, 20 seconds": the name comes before the tool.
  if (NEW_NAMED_WORK.test(action)) {
    const details = takeDetails(target)
    const named = details.rest.match(/^(.+?)[ ,]+(?:(?:u ?g ?c|ucg)[ ,]*(?:ads?|videos?)?|(?:video )?(?:ads?|adverts?|advertisements?|commercials?|promos?))\b(.*)$/i)
    if (named && !/\b(?:of|about|showing|where|with|for)\b/i.test(named[1])) {
      const more = named[2].replace(/^[ ,.]*(?:u ?g ?c|ucg)\b/i, "").replace(/^[ ,.]+|[ ,.]+$/g, "")
      return { kind: "ugc", prompt: [named[1].trim(), more].filter(Boolean).join(" "), ...(oneAd(action) ? { count: 1 } : {}), ...(details.seconds ? { seconds: details.seconds } : {}), ...(details.ratio ? { ratio: details.ratio } : {}) }
    }
  }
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
  const named = takeModel(text)
  text = named.rest
  if (text.length < 3) return { kind: "unclear" }
  return { kind: "fast_video", prompt: text[0].toUpperCase() + text.slice(1), seconds, ratio, ...(named.model ? { model: named.model } : {}) }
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

/** More was said than yes or no ("no, make it a blue car"), so the rest must not be thrown away. */
export function saysMore(raw: string): boolean {
  const extra = raw.toLowerCase().replace(/’/g, "'").match(/[\p{L}\p{N}']+/gu)?.filter((word) => !YES.has(word) && !FILLER.has(word) && !/^(?:no|nope|stop|cancel|don't|not|wait|never|mind|back|yet|i|to|a|the|this|that|one|want|you|actually|just|hold|on|please|thank|um|uh)$/.test(word)) ?? []
  return extra.length >= 2
}

/**
 * A change to the quick video Visio is about to make, said instead of yes or no: "actually, vertical",
 * "make it ten seconds", "no, square please". Only a shape and a length count; anything else said
 * alongside them makes it not a tweak, so it can't quietly drop part of what the person asked.
 */
export function parseVisioTweak(raw: string): { seconds?: number; ratio?: "16:9" | "9:16" | "1:1" } | null {
  if (/\d[.,]\d/.test(raw)) return null
  let text = raw.toLowerCase().replace(/’/g, "'").replace(/[.,!?;]+/g, " ")
  const tweak: { seconds?: number; ratio?: "16:9" | "9:16" | "1:1" } = {}
  text = text.replace(new RegExp(`\\b(${NUMBER})[ -]?(?:seconds?|secs?|s)\\b`, "i"), (_, n: string) => {
    tweak.seconds = NUMBERS[n] ?? Number(n)
    return " "
  })
  const shapes: [RegExp, "16:9" | "9:16" | "1:1"][] = [
    [/\b(?:vertical|portrait|9:16|tall)\b/, "9:16"], [/\b(?:widescreen|wide|landscape|horizontal|16:9)\b/, "16:9"], [/\b(?:square|1:1)\b/, "1:1"],
  ]
  for (const [pattern, ratio] of shapes) if (pattern.test(text)) { if (tweak.ratio) return null; tweak.ratio = ratio; text = text.replace(pattern, " ") }
  if (tweak.seconds === undefined && !tweak.ratio) return null
  if (tweak.seconds !== undefined && !(tweak.seconds > 0)) return null
  const filler = /^(?:actually|no|nope|sorry|oh|um|uh|hmm|wait|make|it|that|this|change|switch|go|to|instead|please|rather|let's|lets|do|a|an|the|video|clip|one|in|as|format|shape|mode|long|and|but|i|mean|meant|hey|visio|okay|ok)$/
  return text.split(/\s+/).filter(Boolean).every((word) => filler.test(word)) ? tweak : null
}

/** Only revise a draft awaiting confirmation. Never execute a follow-up as approval. */
export function revisePendingBrief(command: VisioCommand | null, raw: string): VisioCommand | null {
  if (!command || !["fast_video", "ugc", "motion_ad", "film"].includes(command.kind)) return null
  const tweak = parseVisioTweak(raw)
  return tweak ? { ...command, ...tweak } : null
}

/** The name people give their assistant: short, and only characters that can be said and matched. */
export function cleanAgentName(raw: string): string {
  return raw.replace(/[^\p{L}\p{N}' -]/gu, "").replace(/\s+/g, " ").trim().slice(0, 20).trim() || "Visio"
}
