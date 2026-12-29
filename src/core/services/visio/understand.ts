import { z } from "zod"
import { musicLookNamed, musicMood, musicModeNamed } from "./music"
import { oneAd, takeDetails, takeModel, VISIO_PLACES, type VisioCommand, type VisioPlace } from "./command"

/**
 * Visio's ear for everyday speech. The rules in command.ts catch short exact commands instantly; anything
 * that asks for new work, or that the rules can't read, goes to the model, which picks the tool and pulls the
 * idea out of however it was said. Nothing here spends credits: every request still stops at "Shall I go?".
 */

const PLACES = Object.keys(VISIO_PLACES) as [VisioPlace, ...VisioPlace[]]

/** What is on screen, so "approve the pictures" or "make it rain" can mean something. */
export const SCREEN_AREAS = ["music", "reel", "film", "editor", "mimic", "create", "other"] as const
export type VisioScreen = { area: (typeof SCREEN_AREAS)[number]; /** Shots on screen; 0 when there are none. */ shots: number; /** A plain change can be made to a shot now. */ canChange: boolean }

type Step = { area: VisioScreen["area"]; means: string; command: (shot: number | null) => VisioCommand; /** It is about one shot. */ shot?: true }
const music = (step: Extract<VisioCommand, { kind: "music_step" }>["step"], means: string): Step => ({ area: "music", means, command: () => ({ kind: "music_step", step }) })
const musicShot = (action: Extract<VisioCommand, { kind: "music_shot" }>["action"], means: string): Step => ({ area: "music", means, shot: true, command: (shot) => ({ kind: "music_shot", action, shot }) })
const reel = (step: "cast" | "stills" | "clips" | "export", means: string): Step => ({ area: "reel", means, command: () => ({ kind: "reel_step", step }) })
const go = (area: VisioScreen["area"], action: Extract<VisioCommand, { kind: "continue" }>["action"], means: string): Step => ({ area, means, command: () => ({ kind: "continue", action }) })

/** The steps each page really has. The model may only pick one of these; it can't make a step up. */
export const PAGE_STEPS = {
  music_next: music("next", "carry on with whatever comes next"),
  music_start: music("start", "start, or listen to the song"),
  music_retry: music("retry", "try the song again"),
  music_plan: music("plan", "the words are right, so plan the shots"),
  music_pictures: music("pictures", "make the pictures"),
  music_approve: music("approve", "approve the pictures"),
  music_film: music("clips", "film all the shots"),
  music_finish: music("finish", "join the shots into the finished video"),
  music_captions_on: music("captions_on", "show the lyrics on screen"),
  music_captions_off: music("captions_off", "hide the lyrics"),
  music_advanced: music("advanced", "switch to the Advanced view"),
  music_quick: music("quick", "switch to the Quick view"),
  music_undo: music("undo", "undo the last cut or change"),
  music_refilm_shot: musicShot("refilm", "film one shot, or film it again"),
  music_sing_shot: musicShot("sing", "make one shot a singing shot"),
  music_scene_shot: musicShot("scene", "make one shot a scene without singing"),
  music_split_shot: musicShot("split", "split one shot in two"),
  music_join_shot: musicShot("join", "join one shot with the next"),
  music_shorter_shot: musicShot("shorter", "make one shot shorter"),
  music_longer_shot: musicShot("longer", "make one shot longer"),
  reel_cast: reel("cast", "make the cast portraits"),
  reel_stills: reel("stills", "make the stills"),
  reel_animate: reel("clips", "approve the stills and animate them"),
  reel_export: reel("export", "export the finished reel"),
  film_approve_direction: go("film", "film_approve", "approve the direction"),
  film_workspace: go("film", "film_workspace", "create the film workspace"),
  film_open_takes: go("film", "film_takes", "open the takes"),
  film_generate_take: go("film", "film_generate", "generate the next take"),
  ads_generate: go("create", "ugc_generate", "generate the planned UGC ads"),
  motion_preview: go("create", "motion_preview", "preview the motion ad"),
  motion_render: go("create", "motion_final", "render the final motion ad"),
  mimic_generate: go("mimic", "mimic_generate", "generate the Mimic take"),
  editor_export: go("editor", "editor_export", "export the timeline"),
} satisfies Record<string, Step>
const STEP_IDS = Object.keys(PAGE_STEPS) as [keyof typeof PAGE_STEPS, ...(keyof typeof PAGE_STEPS)[]]

/** Questions Visio may be asked. The answers are written here, never by the model, so they can't be made up. */
export const HELP = {
  what_can_you_do: "I can make videos, pictures, reels, ads, films and music videos, open any page, and carry on with what’s on screen. Just say what you want. Nothing paid starts until you say go.",
  cost_or_credits: "I can’t see your balance from here. I always tell you what something uses before it starts, and it only starts when you say go.",
  delete: "I don’t delete anything by voice, so nothing is lost by mistake. Say “open my videos” and you can delete it there.",
  not_possible: "I can’t do that by voice yet. You can do it on the page, or ask me to make something.",
} as const
const HELP_IDS = Object.keys(HELP) as [keyof typeof HELP, ...(keyof typeof HELP)[]]
/** Heard, but nothing in it could be used. */
export const NOT_CLEAR = "I heard you, but I’m not sure what you’d like me to do. Can you say it another way?"

export const understandingSchema = z.object({
  kind: z.enum(["fast_video", "image", "reel", "ugc", "motion_ad", "film", "mimic", "music_video", "edit", "open", "step", "change", "help", "ignore", "clarify"]),
  /** What to make, in the person's own words, names kept exactly; null for open and clarify, and for a music video with no idea given. */
  prompt: z.string().max(600).nullable(),
  seconds: z.number().int().nullable(),
  ratio: z.enum(["16:9", "9:16", "1:1"]).nullable(),
  /** UGC only: how many ad videos. */
  count: z.number().int().nullable(),
  /** Reels: a style such as anime, cartoon, 3D toy world. Music videos: the look they name. */
  genre: z.string().max(40).nullable(),
  /** Only when the person said a number of units or credits to stay within. */
  limit: z.number().int().nullable(),
  place: z.enum(PLACES).nullable(),
  /** Only for step. */
  step: z.enum(STEP_IDS).nullable(),
  /** For step and change: which shot, -1 for the last; null for the one picked on screen. */
  shot: z.number().int().nullable(),
  /** Only for help. */
  help: z.enum(HELP_IDS).nullable(),
  /** One short, friendly question when the request is missing something only the person can say. */
  question: z.string().max(200).nullable(),
})
export type Understanding = z.infer<typeof understandingSchema>

export const UNDERSTAND_INSTRUCTIONS = [
  "You are the ear of Visio, the voice assistant in Visiowave, an AI video studio. Read what the creator said (it comes from speech recognition, so expect mishearings like \"UCG\" for UGC, \"visual\" for Visio, missing punctuation and filler) and decide what they want.",
  "Tools: fast_video = one short AI video clip of a scene. image = one still picture. reel = a vertical short-form reel for TikTok/Reels/Shorts, planned shot by shot. ugc = user-generated-content style ad videos for a product, brand or app (selfie-style creator ads, testimonials, unboxings). motion_ad = a polished animated product or brand ad. film = a longer, multi-scene film or story. mimic = the creator performs on camera and a character copies it. music_video = a video for a song the creator has, with a singer, lyrics or a track (they add the song themselves). edit = a change to the video open in the editor (only when the page is the editor). open = go to a page they ask for by name; never a stand-in for something else they asked.",
  "They may also be: carrying on with what is on screen (step: pick only from the steps listed for this page), asking for a change to one shot's picture (change: only when the page says shots can be changed; put the change itself in prompt and the shot number in shot), asking a question or for something no tool does (help: pick what_can_you_do, cost_or_credits, delete or not_possible), or not talking to you at all (ignore: a conversation with someone else, a phone call, TV, song lyrics, or words that make no sense as a request).",
  "When a step or a change fits what is on screen, prefer it to starting something new. Start something new only when they ask for something new or describe a scene to make.",
  "Never guess. If two readings are both likely and would do different things, use clarify and name both in the question. If it isn't meant for you, use ignore rather than turning it into a video idea.",
  "Choose the tool from the meaning, not exact words: an ad, promo, commercial or UGC for a product or brand is ugc unless they ask for an animated or motion ad; anything made for a song, track or singer is music_video; a story with several scenes or a long video is film; TikTok, short, vertical series or reel is reel; a picture, photo, poster or still is image; otherwise a single scene is fast_video. Use the page as a tie-breaker when the words fit more than one tool.",
  "prompt: the idea itself in the creator's words, without the request around it (\"so I'm launching a perfume called Rolex, make me some UGC\" -> \"a perfume called Rolex\"). Keep every name, brand, product, place and detail exactly as said; never invent details, never change names, never add style words they didn't say.",
  "seconds and ratio only when said (a music video for the full or whole song = 240 seconds; vertical/portrait = 9:16, widescreen/landscape = 16:9, square = 1:1). count only for ugc: how many videos they ask for, 1 when they ask for one ad or describe one video, null when they don't say. genre only for reels and music videos when they name a style or look, or, for a music video, the kind of music (gospel, drill, Afrobeats). limit only when they give a number of units or credits to stay within; otherwise null.",
  "If the previous turn is given, the creator may be answering Visio's question: combine both into one request.",
  "Use clarify only when you truly cannot tell what to make (no subject at all, or it isn't a request). Then question is one short, friendly question in plain words, for example \"Sure! What's the perfume called, and what should the ad show?\". A music video needs no idea: when they give none, use music_video with prompt null, and never ask for the song. A missing detail that has an obvious default (length, shape, number of ads) is not a reason to clarify.",
].join("\n")

export type UnderstandInput = { said: string; page: string; screen?: VisioScreen | null; previous?: { said: string; asked: string } | null }

export function understandingPrompt(input: UnderstandInput): string {
  const lines = [`Page: ${input.page}`]
  const screen = input.screen
  if (screen) {
    const steps = STEP_IDS.filter((id) => PAGE_STEPS[id].area === screen.area)
    lines.push(steps.length ? `Steps on this page: ${steps.map((id) => `${id} = ${PAGE_STEPS[id].means}`).join("; ")}` : "Steps on this page: none, so never use step")
    lines.push(screen.canChange ? `Shots on screen: ${screen.shots}. Their pictures can be changed.` : "Shots can't be changed here, so never use change.")
  }
  if (input.previous) lines.push(`Previous turn — creator said: ${JSON.stringify(input.previous.said)}; Visio asked: ${JSON.stringify(input.previous.asked)}`)
  lines.push(`Creator says now: ${JSON.stringify(input.said)}`)
  return lines.join("\n")
}

const clean = (value: string | null | undefined) => (value ?? "").replace(/\s+/g, " ").trim().replace(/^[\s,.:;-]+|[\s,;:-]+$/g, "")
const between = (value: number | null, low: number, high: number) => (value !== null && Number.isInteger(value) && value >= low && value <= high ? value : null)

/** Did the creator themself give a budget? A limit lets Visio generate without asking again, so it must be heard, not guessed. */
function saidBudget(said: string, limit: number): boolean {
  const words: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50 }
  for (const m of said.toLowerCase().matchAll(/\b(\d{1,3}|[a-z]+)\s+(?:units?|credits?)\b/g)) {
    if ((/^\d+$/.test(m[1]) ? Number(m[1]) : words[m[1]]) === limit) return true
  }
  return false
}

const plainWords = (text: string) => text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").match(/[\p{L}\p{N}]+/gu) ?? []

/**
 * Did these words come from the person? A model asked to tidy a request sometimes adds to it. Most of
 * the longer words must have been said, allowing for endings and a mishearing put right.
 */
export function cameFrom(prompt: string, said: string): boolean {
  const heard = plainWords(said), long = plainWords(prompt).filter((word) => word.length >= 4)
  const known = long.filter((word) => heard.some((h) => h === word || (h.length >= 4 && (h.startsWith(word.slice(0, 4)) || word.startsWith(h.slice(0, 4))))))
  return long.length - known.length <= Math.floor(long.length / 4) + (long.length > 1 ? 1 : 0)
}

/** A command, a question for the person, a line to say, or nothing at all because it wasn't meant for Visio. */
export type Understood = { command: VisioCommand } | { question: string } | { say: string } | { ignore: true }

const AD_WORDS = "ads?|adverts?|advertisements?|commercials?|promos?|u ?g ?c|ucg"
/** The ad they asked for by name. What the video shows ("a man reading an ad") doesn't count, and nor does a quick video asked for as one. */
function adNamed(said: string): "ugc" | "motion_ad" | null {
  const ask = said.replace(/\bu\.g\.c\b\.?/gi, "ugc").split(/\b(?:of|about|showing|where)\b/i)
  const named = new RegExp(`\\b(?:${AD_WORDS})\\b`, "i")
  if (/\b(?:quick|fast) (?:video|clip)\b/i.test(said)) return null
  if (!named.test(ask[0]) && !/\b(?:u ?g ?c|ucg)\b/i.test(ask.join(" "))) return null
  return /\b(?:motion|animated) (?:ad|advert|commercial|promo)/i.test(said) ? "motion_ad" : "ugc"
}
/** "Coca-Cola ad" and "an ad for Coca-Cola" are both about Coca-Cola. */
const withoutAdWords = (prompt: string) => clean(prompt
  .replace(new RegExp(`^(?:an? |the )?(?:(?:${AD_WORDS}) )+(?:videos? )?(?:for|about|of) `, "i"), "")
  .replace(new RegExp(`[ ,]+(?:${AD_WORDS})(?:[ ,]+(?:${AD_WORDS}|videos?))*$`, "i"), ""))

/**
 * Turns the model's reading into one of Visio's commands, keeping only what is safe and sensible.
 * Null when the reading can't be used, so Visio asks instead of guessing.
 */
export function toCommand(reading: Understanding, input: { said: string; editing: boolean; screen?: VisioScreen | null; previous?: { said: string } | null }): Understood | null {
  if (reading.kind === "ignore") return { ignore: true }
  if (reading.kind === "help") return { say: HELP[reading.help ?? "not_possible"] }
  if (reading.kind === "clarify") {
    const question = clean(reading.question)
    return question.length >= 3 ? { question: /[?.!]$/.test(question) ? question : `${question}?` } : null
  }
  if (reading.kind === "open") return reading.place ? { command: { kind: "open", place: reading.place } } : null
  const { screen } = input
  const shot = reading.shot !== null && screen && (reading.shot === -1 || (reading.shot >= 1 && reading.shot <= screen.shots)) ? reading.shot : null
  // A shot that isn't there must not quietly become the one picked on screen.
  const noSuchShot = screen && reading.shot !== null && shot === null ? { question: `There ${screen.shots === 1 ? "is 1 shot" : `are ${screen.shots} shots`} here. Which one do you mean?` } : null
  if (reading.kind === "step") {
    const step: Step | null = reading.step && PAGE_STEPS[reading.step]
    if (!step || step.area !== screen?.area) return null
    return step.shot && noSuchShot ? noSuchShot : { command: step.command(shot) }
  }
  const heard = `${input.previous?.said ?? ""} ${input.said}`
  let prompt = clean(reading.prompt)
  // Words nobody said are dropped for the person's own.
  if (prompt && !cameFrom(prompt, heard)) prompt = clean(heard)
  // A length or shape said out loud always counts, even when the model leaves it out.
  const spoken = takeDetails(heard)
  const seconds = reading.seconds ?? spoken.seconds, ratio = reading.ratio ?? spoken.ratio
  if (reading.kind === "change") {
    if (!screen?.canChange || prompt.length < 3) return null
    return noSuchShot ?? { command: { kind: "revise", note: prompt[0].toUpperCase() + prompt.slice(1), shot } }
  }
  // An ad goes to the ads, even when the model called it a single clip.
  const kind = reading.kind === "fast_video" ? adNamed(input.said) ?? (input.previous ? adNamed(input.previous.said) : null) ?? reading.kind : reading.kind
  if (kind !== reading.kind) prompt = withoutAdWords(prompt) || prompt
  if (reading.kind === "music_video") {
    const genre = clean(reading.genre), look = musicLookNamed(genre)
    const idea = [musicMood(genre), prompt].filter(Boolean).join(": ")
    return { command: { kind: "music_video", prompt: idea, look, seconds: between(reading.seconds, 1, 600), shape: reading.ratio, mode: musicModeNamed(input.said) } }
  }
  // "HP" and "3M" are brands.
  if (prompt.length < (kind === "ugc" || kind === "motion_ad" ? 2 : 3)) return null
  switch (kind) {
    case "fast_video": {
      const { model, rest } = takeModel(prompt)
      const idea = clean(rest)
      if (idea.length < 3) return null
      const named = model ?? takeModel(input.said).model
      return { command: { kind: "fast_video", prompt: idea[0].toUpperCase() + idea.slice(1), seconds: between(seconds, 1, 60), ratio, ...(named ? { model: named } : {}) } }
    }
    case "image":
      return { command: { kind: "image", prompt, ...(ratio ? { ratio } : {}) } }
    case "reel":
      return { command: { kind: "reel", prompt, genre: clean(reading.genre).slice(0, 40), seconds: between(seconds, 5, 180) } }
    case "edit":
      return input.editing ? { command: { kind: "edit", prompt } } : null
    case "mimic":
      return { command: { kind: "mimic", prompt } }
    case "film":
    case "motion_ad": {
      const length = between(seconds, 1, 600)
      return { command: { kind, prompt, ...(length ? { seconds: length } : {}), ...(ratio ? { ratio } : {}) } }
    }
    case "ugc": {
      // One ad asked for is one ad made and paid for, not the page's usual three.
      const count = oneAd(input.said) ? 1 : between(reading.count, 1, 10)
      const length = between(seconds, 1, 600)
      const { model, rest } = takeModel(prompt)
      const named = model ?? takeModel(input.said).model
      const idea = clean(rest).length >= 2 ? clean(rest) : prompt
      const limit = between(reading.limit, 1, 500)
      return { command: { kind: "ugc", prompt: idea, ...(count ? { count } : {}), ...(length ? { seconds: length } : {}), ...(ratio ? { ratio } : {}), ...(named ? { model: named } : {}), ...(limit && saidBudget(input.said, limit) ? { limit } : {}) } }
    }
  }
  return null
}

/** A change said outright. Anything else said while shots or the editor are open could be a question, or talk in the room. */
const PICTURE_CHANGE = /^(?:make|change|turn|remove|replace|swap|brighten|darken|lighten|zoom|keep|less|more)\b/i
const EDIT_CHANGE = /^(?:make|change|turn|remove|replace|swap|brighten|darken|lighten|zoom|cut|trim|split|mute|unmute|add|fade|move|speed|slow|shorten|extend|delete|crop|reverse|loop|reorder)\b/i
/** Not something a picture has: a voice, a model or the shape of the whole video. */
const NOT_A_PICTURE = /\b(?:voice|voiceover|narrat\w+|music|song|singer|sound|captions?|subtitles|lyrics|model|vertical|portrait|widescreen|landscape|square|seconds?|longer|shorter)\b/i

/** Short exact commands the rules already read right, instantly and for free. Everything else is worth a closer listen. */
export function rulesAreEnough(command: VisioCommand): boolean {
  if (command.kind === "revise") return PICTURE_CHANGE.test(command.note) && !/^(?:make|do)(?: me| us)? (?:an?|another|some|new)\b/i.test(command.note) && !NOT_A_PICTURE.test(command.note)
  if (command.kind === "edit") return EDIT_CHANGE.test(command.prompt)
  return !["fast_video", "image", "reel", "ugc", "film", "motion_ad", "mimic", "unsupported", "unclear"].includes(command.kind)
}

/** Without the model, only a request that plainly asks for a video may become one. */
export function plainlyAsked(said: string): boolean {
  return /\b(?:make|create|generate|produce|shoot|film|video|clip|animate)\b/i.test(said)
}

/** A Supabase sign-in cookie is present. Not proof of who it is (the gate checks that), but signed-out callers never reach OpenAI. */
export function hasSessionCookie(request: Request): boolean {
  return /(?:^|;\s*)sb-[^=;]+-auth-token(?:\.\d+)?=/.test(request.headers.get("cookie") ?? "")
}
