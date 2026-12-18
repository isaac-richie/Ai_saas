import { NextResponse } from "next/server"
import OpenAI, { toFile } from "openai"
import { zodTextFormat } from "openai/helpers/zod"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { z } from "zod"
import { createClient } from "@/infrastructure/supabase/server"
import { BETA_LOCKED_MESSAGE, hasBetaAccess } from "@/core/services/beta-access"
import { checkRateLimit } from "@/core/utils/security/rate-limit"
import { MediaRuntimeUnavailableError, requireMediaRuntime } from "@/core/utils/security/media-runtime"
import { plainTranscriptionModel } from "@/core/config/speech-models"
import { resolveProductionModel } from "@/core/config/production-model-routing"
import { MAX_REFERENCE_VIDEO_BYTES, REFERENCE_STUDY_S, REFERENCE_VIDEO_EXTS, isOwnReelUpload } from "@/core/config/reels"
import {
  REFERENCE_INSTRUCTIONS, countSceneCuts, hasAudioStream, parseFfmpegDuration, referenceNotesSchema, sheetSampling, type ReelReference,
} from "@/core/services/reels/reference-video"

/**
 * Reels: study a reference video the creator uploaded to their reels folder, so the Director can copy
 * its format (hook, pacing, captions, look, sound). Nothing is generated or charged.
 */
export const runtime = "nodejs"
export const maxDuration = 120
const exec = promisify(execFile)

/** ffmpeg writes its banner and filter output to stderr, and exits non-zero for some probes. */
async function ff(bin: string, args: string[], signal: AbortSignal) {
  try {
    const { stderr } = await exec(bin, ["-hide_banner", ...args], { maxBuffer: 8 * 1024 * 1024, signal })
    return stderr
  } catch (error) {
    const stderr = (error as { stderr?: string }).stderr
    if (typeof stderr === "string" && !signal.aborted) return stderr
    throw error
  }
}

export async function POST(request: Request) {
  const db = await createClient()
  const { data: { user } } = await db.auth.getUser()
  if (!user) return NextResponse.json({ error: "Please sign in again." }, { status: 401 })
  if (!(await hasBetaAccess(user.email))) return NextResponse.json({ error: BETA_LOCKED_MESSAGE }, { status: 403 })
  if (!process.env.OPENAI_API_KEY) return NextResponse.json({ error: "Video study isn't set up on this server yet." }, { status: 503 })
  if (!checkRateLimit(`reel-reference:${user.id}`, { max: 4, windowMs: 60_000 }).allowed) {
    return NextResponse.json({ error: "Please wait a minute before adding another video." }, { status: 429 })
  }
  const body = z.object({ path: z.string().max(200) }).safeParse(await request.json().catch(() => null))
  if (!body.success || !isOwnReelUpload(body.data.path, user.id, REFERENCE_VIDEO_EXTS)) {
    return NextResponse.json({ error: "That video couldn't be verified. Upload it again." }, { status: 400 })
  }
  const path = body.data.path

  const signal = AbortSignal.timeout(110_000)
  let dir: string | undefined
  try {
    const bin = await requireMediaRuntime(false, signal)
    const { data: file } = await db.storage.from("elements").download(path)
    if (!file) return NextResponse.json({ error: "Your video couldn't be read. Upload it again." }, { status: 404 })
    if (file.size > MAX_REFERENCE_VIDEO_BYTES) return NextResponse.json({ error: "That video is too large. Keep it under 60 MB." }, { status: 400 })
    dir = await mkdtemp(join(tmpdir(), "reel-ref-"))
    const input = join(dir, `in.${path.split(".").pop()}`)
    await writeFile(input, Buffer.from(await file.arrayBuffer()))

    const banner = await ff(bin, ["-i", input], signal)
    const fullS = parseFfmpegDuration(banner)
    if (!fullS) return NextResponse.json({ error: "That file doesn't look like a video we can read. Try an MP4." }, { status: 400 })
    const studyS = Math.min(fullS, REFERENCE_STUDY_S)
    const { frames, everyS } = sheetSampling(studyS)
    const cols = frames > 4 ? 4 : frames
    const rows = Math.ceil(frames / cols)

    const sheet = join(dir, "sheet.jpg")
    await ff(bin, ["-y", "-t", String(studyS), "-i", input, "-vf", `fps=1/${everyS},scale=320:-2,tile=${cols}x${rows}`, "-frames:v", "1", "-q:v", "5", sheet], signal)
    const cutLog = await ff(bin, ["-t", String(studyS), "-i", input, "-vf", "scale=320:-2,select='gt(scene,0.3)',metadata=print", "-an", "-f", "null", "-"], signal)
    const cuts = countSceneCuts(cutLog)

    const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY, maxRetries: 1 })
    let transcript = ""
    if (hasAudioStream(banner)) {
      const audio = join(dir, "audio.mp3")
      await ff(bin, ["-y", "-t", String(studyS), "-i", input, "-vn", "-ac", "1", "-ar", "16000", "-b:a", "48k", audio], signal)
      const heard = await client.audio.transcriptions.create({
        file: await toFile(await readFile(audio), "audio.mp3"),
        model: plainTranscriptionModel(),
      }, { signal }).catch(() => null)
      transcript = heard?.text?.trim().slice(0, 3000) ?? ""
    }

    const image = (await readFile(sheet)).toString("base64")
    const result = await client.responses.parse({
      model: resolveProductionModel("reel-director").model,
      store: false,
      max_output_tokens: 2000,
      instructions: REFERENCE_INSTRUCTIONS,
      input: [{
        role: "user",
        content: [
          { type: "input_text", text: JSON.stringify({ duration_s: Math.round(studyS * 10) / 10, frames_on_sheet: frames, seconds_between_frames: everyS, cuts, transcript: transcript || null }) },
          { type: "input_image", image_url: `data:image/jpeg;base64,${image}`, detail: "high" },
        ],
      }],
      text: { format: zodTextFormat(referenceNotesSchema, "reference_notes") },
    }, { signal })
    const notes = result.output_parsed
    if (!notes) return NextResponse.json({ error: "The video couldn't be studied. Try another one." }, { status: 502 })
    const reference: ReelReference = { path, durationS: Math.round(studyS * 10) / 10, cuts, cutRate: Math.round((cuts / studyS) * 100) / 100, notes }
    return NextResponse.json({ reference })
  } catch (error) {
    if (error instanceof MediaRuntimeUnavailableError) return NextResponse.json({ error: error.message }, { status: 503 })
    if (signal.aborted) return NextResponse.json({ error: "Studying the video took too long. Try a shorter clip." }, { status: 504 })
    console.error("[reels] reference study failed", { message: error instanceof Error ? error.message : String(error) })
    return NextResponse.json({ error: "The video couldn't be studied. Try again." }, { status: 500 })
  } finally {
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}
