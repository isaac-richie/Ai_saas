/** The music video engine wired to the real services. Server only. */
import { mkdtemp, readFile, rm, writeFile } from "fs/promises"
import { execFile } from "child_process"
import { promisify } from "util"
import { tmpdir } from "os"
import { join } from "path"
import { DAY_MS, MAX_SONG_SECONDS, musicKeepDays, singModel } from "@/core/config/music"
import { modelForChoice } from "@/core/config/kie-video-models"
import { kieCallbackUrl } from "@/core/services/kie-callback"
import { quickImageModel } from "@/core/config/quick-image"
import { attachReservationToTask, getBillingSnapshotForUser, reserveUsageQuota, settleUsageQuota } from "@/core/services/billing"
import { decodeMono, detectBeats } from "@/core/services/beat-detect"
import { openAiDirectorModel } from "@/core/services/reels/openai-model"
import { transcribeWords } from "@/core/services/speech/transcribe"
import { requireMediaRuntime } from "@/core/utils/security/media-runtime"
import { fetchPublicBytes } from "@/core/utils/security/safe-fetch"
import { enforcePromptCompliance } from "@/core/utils/ai/prompt-compliance"
import { ProviderFactory } from "@/infrastructure/ai/factory"
import type { GenerationRequest } from "@/infrastructure/ai/types"
import { createAdminClient, hasSupabaseAdminEnv } from "@/infrastructure/supabase/admin"
import type { SupabaseClient } from "@supabase/supabase-js"
import { directMusic, musicPlanSchema } from "./director"
import { musicEngine, MusicError } from "./engine"
import { kieTasks } from "./kie-tasks"

export const musicReady = () => Boolean(process.env.KIE_AI_API_KEY && process.env.OPENAI_API_KEY && hasSupabaseAdminEnv())

async function withFile<T>(bytes: Buffer, work: (ffmpeg: string, path: string, dir: string) => Promise<T>): Promise<T> {
  const ffmpeg = await requireMediaRuntime()
  const dir = await mkdtemp(join(tmpdir(), "music-video-"))
  try {
    const path = join(dir, "in")
    await writeFile(path, bytes)
    return await work(ffmpeg, path, dir)
  } finally { await rm(dir, { recursive: true, force: true }).catch(() => {}) }
}

/** `session` is the signed-in creator's client; the callback and the sweep have none. All they may send is a failed job once more, on units already held. */
export function liveMusicEngine(session?: { db: SupabaseClient; userId: string }, callbackUrl?: string) {
  const apiKey = process.env.KIE_AI_API_KEY
  if (!apiKey) throw new Error("Kie isn't set up on this server.")
  const provider = ProviderFactory.create("kie", { apiKey })
  const tasks = kieTasks(apiKey)
  const generate = async (request: GenerationRequest) => {
    const safe = enforcePromptCompliance({ prompt: request.prompt, outputType: request.output_type! })
    if (safe.blocked) return { error: safe.reason || "This can't be made. Change it and try again." }
    const sent = await provider.generate({ ...request, prompt: safe.prompt, negative_prompt: safe.negativePrompt || undefined, callback_url: callbackUrl })
    return sent.status !== "failed" && sent.provider_check_id ? { task: sent.provider_check_id } : { error: sent.error || "It couldn't be started. Try again." }
  }
  return musicEngine({
    db: createAdminClient(),
    kie: {
      check: tasks.check,
      separate: (url) => tasks.separate(url, callbackUrl),
      still: ({ prompt, references, shape }) => generate({ prompt, output_type: "image", model: quickImageModel(), aspect_ratio: shape, reference_image_urls: references.length ? references : undefined }),
      clip: (c) => generate(c.sing
        ? { prompt: c.prompt, output_type: "video", model: singModel(), image_prompt: c.image, audio_url: c.audio }
        // The song is laid over the whole video, so a scene's own sound would only cost more.
        : { prompt: c.prompt, output_type: "video", model: modelForChoice(c.model, { seconds: c.seconds, exactFrame: true }).i2vModel, image_prompt: c.image, aspect_ratio: c.shape, duration_seconds: c.seconds, is_generate_audio: false }),
    },
    units: {
      async reserve(id, feature, units, batch) {
        if (!session) return { error: "Please sign in again." }
        const quota = await reserveUsageQuota(session.db, session.userId, feature, id, units, batch)
        return quota.allowed ? { ok: true } : { error: quota.message || "You've used all your generations for now." }
      },
      attach: attachReservationToTask,
      settle: settleUsageQuota,
      async paused(userId) {
        return Boolean((await getBillingSnapshotForUser(session?.db ?? createAdminClient(), userId))?.beta?.paused)
      },
    },
    download: (url, max) => fetchPublicBytes(url, max, AbortSignal.timeout(90_000)),
    toWav: (bytes) => withFile(bytes, async (ffmpeg, path, dir) => {
      const out = join(dir, "out.wav")
      await promisify(execFile)(ffmpeg, ["-nostdin", "-v", "error", "-y", "-i", path, "-vn", "-ac", "1", "-ar", "44100", "-c:a", "pcm_s16le", out], { timeout: 60_000 })
      return readFile(out)
    }),
    beats: (bytes) => withFile(bytes, async (ffmpeg, path) => detectBeats(await decodeMono(ffmpeg, path, MAX_SONG_SECONDS + 1)).beats),
    transcribe: async (bytes, voices) => (await transcribeWords({ bytes: new Uint8Array(bytes), filename: "singing.wav", tidy: false, ...(voices ? { voices: 2 } : {}) })).words,
    direct: (brief) => {
      const model = openAiDirectorModel(undefined, { role: "music-director", schema: musicPlanSchema, name: "music_plan" })
      return directMusic(model, brief).catch((e) => {
        console.error("[music] planning failed", e instanceof Error ? e.message : e)
        throw new MusicError("The Director is busy right now. Try again in a minute. Nothing was charged.")
      })
    },
  })
}

export async function finishMusicTask(task: string): Promise<boolean | null> {
  return liveMusicEngine(undefined, await kieCallbackUrl()).finishByTask(task)
}
export async function sweepMusicTasks(before: Date, limit: number) {
  return liveMusicEngine(undefined, await kieCallbackUrl()).finishStale(before, limit)
}
/** One day of grace, because opening a video is only noted once a day. */
export async function expireMusicVideos(limit: number) {
  const days = musicKeepDays()
  return liveMusicEngine().expire(days === null ? null : new Date(Date.now() - (days + 1) * DAY_MS), limit)
}
