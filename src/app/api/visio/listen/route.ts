import { NextResponse } from "next/server"
import OpenAI, { toFile } from "openai"
import { plainTranscriptionModel } from "@/core/config/speech-models"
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
  const blocked = await visioGate(interim ? "peek" : "listen", interim ? 40 : 20)
  if (blocked) return blocked
  const type = (request.headers.get("content-type") || "").split(";")[0].trim().toLowerCase()
  const extension = EXTENSIONS[type]
  if (!extension) return NextResponse.json({ error: "This recording type isn't supported." }, { status: 415 })
  let audio: Buffer
  try { audio = await readBoundedBytes(request, MAX_BYTES) } catch { return NextResponse.json({ error: "That recording is too long." }, { status: 413 }) }
  if (audio.byteLength < 500) return NextResponse.json({ text: "" })
  try {
    const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY, maxRetries: 1 })
    const heard = await client.audio.transcriptions.create({
      file: await toFile(audio, `request.${extension}`, { type }),
      model: plainTranscriptionModel(),
    }, { signal: AbortSignal.timeout(30_000) })
    return NextResponse.json({ text: heard.text.trim().slice(0, 500) })
  } catch (error) {
    console.error("Visio could not hear:", error instanceof Error ? error.message : error)
    return NextResponse.json({ error: "The listening service is busy." }, { status: 502 })
  }
}
