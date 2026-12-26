import { z } from "zod"
import { musicLookNamed, musicMood, musicModeNamed } from "./music"
import { VISIO_PLACES, type VisioCommand, type VisioPlace } from "./command"

/**
 * Visio's ear for everyday speech. The rules in command.ts catch short exact commands instantly; anything
 * that asks for new work, or that the rules can't read, goes to the model, which picks the tool and pulls the
 * idea out of however it was said. Nothing here spends credits: every request still stops at "Shall I go?".
 */

const PLACES = Object.keys(VISIO_PLACES) as [VisioPlace, ...VisioPlace[]]

export const understandingSchema = z.object({
  kind: z.enum(["fast_video", "image", "reel", "ugc", "motion_ad", "film", "mimic", "music_video", "edit", "open", "clarify"]),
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
  /** One short, friendly question when the request is missing something only the person can say. */
  question: z.string().max(200).nullable(),
})
export type Understanding = z.infer<typeof understandingSchema>

export const UNDERSTAND_INSTRUCTIONS = [
  "You are the ear of Visio, the voice assistant in Visiowave, an AI video studio. Read what the creator said (it comes from speech recognition, so expect mishearings like \"UCG\" for UGC, \"visual\" for Visio, missing punctuation and filler) and decide what they want.",
  "Tools: fast_video = one short AI video clip of a scene. image = one still picture. reel = a vertical short-form reel for TikTok/Reels/Shorts, planned shot by shot. ugc = user-generated-content style ad videos for a product, brand or app (selfie-style creator ads, testimonials, unboxings). motion_ad = a polished animated product or brand ad. film = a longer, multi-scene film or story. mimic = the creator performs on camera and a character copies it. music_video = a video for a song the creator has, with a singer, lyrics or a track (they add the song themselves). edit = a change to the video open in the editor (only when the page is the editor). open = go to a page.",
  "Choose the tool from the meaning, not exact words: an ad, promo, commercial or UGC for a product or brand is ugc unless they ask for an animated or motion ad; anything made for a song, track or singer is music_video; a story with several scenes or a long video is film; TikTok, short, vertical series or reel is reel; a picture, photo, poster or still is image; otherwise a single scene is fast_video. Use the page as a tie-breaker when the words fit more than one tool.",
  "prompt: the idea itself in the creator's words, without the request around it (\"so I'm launching a perfume called Rolex, make me some UGC\" -> \"a perfume called Rolex\"). Keep every name, brand, product, place and detail exactly as said; never invent details, never change names, never add style words they didn't say.",
  "seconds and ratio only when said (a music video for the full or whole song = 240 seconds; vertical/portrait = 9:16, widescreen/landscape = 16:9, square = 1:1). count only for ugc when they say how many. genre only for reels and music videos when they name a style or look, or, for a music video, the kind of music (gospel, drill, Afrobeats). limit only when they give a number of units or credits to stay within; otherwise null.",
  "If the previous turn is given, the creator may be answering Visio's question: combine both into one request.",
  "Use clarify only when you truly cannot tell what to make (no subject at all, or it isn't a request). Then question is one short, friendly question in plain words, for example \"Sure! What's the perfume called, and what should the ad show?\". A music video needs no idea: when they give none, use music_video with prompt null, and never ask for the song. A missing detail that has an obvious default (length, shape, number of ads) is not a reason to clarify.",
].join("\n")

export type UnderstandInput = { said: string; page: string; previous?: { said: string; asked: string } | null }

export function understandingPrompt(input: UnderstandInput): string {
  const lines = [`Page: ${input.page}`]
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

export type Understood = { command: VisioCommand } | { question: string }

/**
 * Turns the model's reading into one of Visio's commands, keeping only what is safe and sensible.
 * Null when the reading can't be used, so the caller falls back to the rules.
 */
export function toCommand(reading: Understanding, input: { said: string; editing: boolean }): Understood | null {
  const prompt = clean(reading.prompt)
  if (reading.kind === "clarify") {
    const question = clean(reading.question)
    return question.length >= 3 ? { question: /[?.!]$/.test(question) ? question : `${question}?` } : null
  }
  if (reading.kind === "open") return reading.place ? { command: { kind: "open", place: reading.place } } : null
  if (reading.kind === "music_video") {
    const genre = clean(reading.genre), look = musicLookNamed(genre)
    const idea = [musicMood(genre), prompt].filter(Boolean).join(": ")
    return { command: { kind: "music_video", prompt: idea, look, seconds: between(reading.seconds, 1, 600), shape: reading.ratio, mode: musicModeNamed(input.said) } }
  }
  if (prompt.length < 3) return null
  switch (reading.kind) {
    case "fast_video":
      return { command: { kind: "fast_video", prompt: prompt[0].toUpperCase() + prompt.slice(1), seconds: between(reading.seconds, 1, 60), ratio: reading.ratio } }
    case "image":
      return { command: { kind: "image", prompt } }
    case "reel":
      return { command: { kind: "reel", prompt, genre: clean(reading.genre).slice(0, 40), seconds: between(reading.seconds, 5, 180) } }
    case "edit":
      return input.editing ? { command: { kind: "edit", prompt } } : null
    case "mimic":
      return { command: { kind: "mimic", prompt } }
    case "film":
    case "motion_ad":
      return { command: { kind: reading.kind, prompt } }
    case "ugc": {
      const count = between(reading.count, 1, 10)
      const limit = between(reading.limit, 1, 500)
      return { command: { kind: "ugc", prompt, ...(count ? { count } : {}), ...(limit && saidBudget(input.said, limit) ? { limit } : {}) } }
    }
  }
}

/** Short exact commands the rules already read right, instantly and for free. Everything else is worth a closer listen. */
export function rulesAreEnough(command: VisioCommand): boolean {
  return !["fast_video", "image", "reel", "ugc", "film", "motion_ad", "mimic", "unsupported", "unclear"].includes(command.kind)
}

/** A Supabase sign-in cookie is present. Not proof of who it is (the gate checks that), but signed-out callers never reach OpenAI. */
export function hasSessionCookie(request: Request): boolean {
  return /(?:^|;\s*)sb-[^=;]+-auth-token(?:\.\d+)?=/.test(request.headers.get("cookie") ?? "")
}
