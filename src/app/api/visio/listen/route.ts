import { NextResponse } from "next/server"
import OpenAI, { toFile } from "openai"
import { plainTranscriptionModel } from "@/core/config/speech-models"
import { hearingKeywords, hearingLanguages, readHeard } from "@/core/services/visio/heard"
import { visioGate } from "@/core/services/visio/gate"
import { readBoundedBytes } from "@/core/utils/security/bounded-body"

export const runtime = "nodejs"
export const maxDuration = 45

/** The recorder stops at 45 seconds; this leaves room for a high-bitrate browser. */
const MAX_BYTES = 3_000_000
const EXTENSIONS: Record<string, string> = { "audio/webm": "webm", "audio/mp4": "mp4", "audio/ogg": "ogg", "audio/wav": "wav" }

/**
 * Turns one spoken request into text. The recording is not stored. `?interim=1` is the words so far
 * while someone is still talking, shown on screen only, with its own allowance.
 */
export async function POST(request: Request) {
  const interim = new URL(request.url).searchParams.get("interim") === "1"
  const blocked = await visioGate(interim ? "peek" : "listen", interim ? 60 : 20)
  if (blocked) return blocked
  const type = (request.headers.get("content-type") || "").split(";")[0].trim().toLowerCase()
  const extension = EXTENSIONS[type]
  if (!extension) return NextResponse.json({ error: "This recording type isn't supported." }, { status: 415 })
  let audio: Buffer
  try { audio = await readBoundedBytes(request, MAX_BYTES) } catch { return NextResponse.json({ error: "That recording is too long." }, { status: 413 }) }
  // Size and loudness only, never the words or the recording: enough to tell a silent microphone from a missed one.
  const facts = /^ms=\d{1,7};speech=\d{1,7};peak=\d\.\d{4};metered=[01]$/.exec(request.headers.get("x-visio-audio") ?? "")?.[0] ?? "unknown"
  if (audio.byteLength < 500) {
    if (!interim) console.warn(`Visio heard nothing: recording too small, bytes=${audio.byteLength};type=${type};${facts}`)
    return NextResponse.json({ text: "" })
  }
  try {
    const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY, maxRetries: 1 })
    const keywords = hearingKeywords(request.headers.get("x-visio-words"))
    const read = async (hints: object) => client.audio.transcriptions.create({
      file: await toFile(audio, `request.${extension}`, { type }),
      model: plainTranscriptionModel(),
      response_format: "json",
      ...hints,
    }, { signal: AbortSignal.timeout(20_000) })
    // Names and languages to expect, and how sure it was. A model that won't take the hints still gets the recording.
    const heard = await read({ keywords, languages: hearingLanguages(request.headers.get("accept-language")), include: ["logprobs"] })
      .catch((error) => { if (error instanceof OpenAI.BadRequestError) { console.warn("Visio's hearing hints were refused"); return read({}) } throw error })
    const { text, unsure } = readHeard(heard.text, heard.logprobs, keywords)
    if (!text && !interim) console.warn(`Visio heard nothing: no words in the recording, bytes=${audio.byteLength};type=${type};${facts}`)
    return NextResponse.json({ text, unsure })
  } catch (error) {
    console.error("Visio could not hear:", error instanceof OpenAI.APIError ? error.status : "transport error")
    return NextResponse.json({ error: "The listening service is busy." }, { status: 502 })
  }
}
