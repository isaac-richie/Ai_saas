"use server"

import { randomUUID } from "crypto"
import { z } from "zod"
import { STUDIO_VOICE_IDS, currentVoiceId } from "@/core/config/voices"
import { liveVoiceDeps, voiceToSpeak } from "@/core/services/speech/my-voices"
import { sayAsRemembered, spellAsWritten } from "@/core/services/visio/memory"
import { rememberedPronunciations } from "@/core/services/visio/memory-store"
import { canUseSpeech, speak } from "@/core/services/speech/speak"
import { transcribeWords } from "@/core/services/speech/transcribe"
import { createClient } from "@/infrastructure/supabase/server"
import { BETA_LOCKED_MESSAGE, hasBetaAccess } from "@/core/services/beta-access"
import { canCreateProject } from "@/core/services/billing"
import { checkRateLimit } from "@/core/utils/security/rate-limit"
import { getOrCreateTimeline } from "@/core/actions/timeline"
import { wordsToCaptionSegments, type CaptionWord } from "@/core/services/captions"
import { openPicture, privatePictureUrl } from "@/core/services/private-pictures"
import { directReel, type ReelBrief, type ReelPlan } from "@/core/services/reels/director"
import { openAiDirectorModel } from "@/core/services/reels/openai-model"
import { referenceNotesSchema } from "@/core/services/reels/reference-video"
import { buildReelTimeline, ownsReelClipUrl, type ReelAssembly } from "@/core/services/reels/assemble"
import {
  IMAGE_EXTS, MAX_BRIEF_CHARS, MAX_REEL_IMAGES, MAX_VOICE_BYTES, MAX_VOICE_SEC, REEL_FORMAT_IDS, REEL_LENGTHS, REFERENCE_VIDEO_EXTS, VOICE_EXTS,
  imageTagProblem, isOwnReelUpload, narrationSpeed,
} from "@/core/config/reels"

/**
 * Reels Phase 1. Planning and assembly run here; stills and clips reuse Quick video's generation
 * (startQuickImage / generateFastVideo), so they are held and refunded exactly as they are there.
 * The finished reel is a normal vertical edit, so it renders with the editor's export and opens in
 * the Editor for fine changes.
 */

type Result<T> = { data?: T; error?: string }

const publicElementsUrl = (path: string) => `${process.env.NEXT_PUBLIC_SUPABASE_URL ?? ""}/storage/v1/object/public/elements/${path}`

async function gate() {
  const db = await createClient()
  const { data: { user } } = await db.auth.getUser()
  if (!user) return { error: "Please sign in again." } as const
  if (!(await hasBetaAccess(user.email))) return { error: BETA_LOCKED_MESSAGE } as const
  return { db, user } as const
}

// ── Plan ─────────────────────────────────────────────────────────────────────────────────────────

const planSchema = z.object({
  brief: z.string().trim().max(MAX_BRIEF_CHARS).default(""),
  format: z.enum(REEL_FORMAT_IDS).default("auto"),
  lengthS: z.union(REEL_LENGTHS.map((n) => z.literal(n)) as [z.ZodLiteral<15>, z.ZodLiteral<30>, z.ZodLiteral<60>]).default(30),
  vibe: z.string().trim().max(30).nullish(),
  imagePaths: z.array(z.string()).max(MAX_REEL_IMAGES).default([]),
  /** The creator ticked that they may use these pictures. */
  imageRights: z.boolean().default(false),
  voicePath: z.string().nullish(),
  /** A studied reference video (from /api/reels/reference). Only its notes reach the Director. */
  reference: z.object({
    path: z.string().max(200),
    durationS: z.number().min(0).max(600),
    cuts: z.number().int().min(0).max(2000),
    cutRate: z.number().min(0).max(50),
    notes: referenceNotesSchema,
  }).nullish(),
  /** Cast members Visio remembers, so a brief can bring them back by name. */
  remembered: z.array(z.object({ name: z.string().trim().min(1).max(24), look: z.string().trim().min(3).max(300) })).max(12).default([]),
})

export type ReelVoice = { path: string; url: string; durationS: number; transcript: string; words: CaptionWord[]; /** Made by text-to-speech, not recorded. */ ai?: string }
export type PlannedReel = { plan: ReelPlan; voice: ReelVoice | null; imageUrls: string[] }

async function transcribe(db: Awaited<ReturnType<typeof createClient>>, path: string): Promise<{ error: string } | { voice: ReelVoice }> {
  const { data: file } = await db.storage.from("elements").download(path)
  if (!file) return { error: "Your voice note couldn't be read. Upload it again." }
  if (file.size > MAX_VOICE_BYTES) return { error: "That voice note is too large. Keep it under 24 MB." }
  const ext = path.split(".").pop() || "mp3"
  const t = await transcribeWords({ bytes: new Uint8Array(await file.arrayBuffer()), filename: `voice.${ext}`, tidy: true })
  const durationS = Math.round(t.durationS * 10) / 10
  if (!(durationS > 0)) return { error: "Your voice note seems to be empty. Record it again." }
  if (durationS < 5) return { error: "Your voice note is shorter than 5 seconds. Record a little more." }
  if (durationS > MAX_VOICE_SEC) return { error: `Your voice note is ${Math.round(durationS)} s. Keep it under ${MAX_VOICE_SEC} s for a reel.` }
  const words = t.words.map((w) => ({ word: w.word, start_sec: w.start, end_sec: w.end }))
  if (!words.length || !t.text) return { error: "No speech was found in your voice note. Record it again, closer to the mic." }
  return { voice: { path, url: publicElementsUrl(path), durationS, transcript: t.text, words } }
}

export async function planReel(input: unknown): Promise<Result<PlannedReel>> {
  const g = await gate(); if ("error" in g) return { error: g.error }
  const parsed = planSchema.safeParse(input)
  if (!parsed.success) return { error: "Check your brief and settings." }
  const b = parsed.data
  if (!b.brief && !b.imagePaths.length && !b.voicePath && !b.reference) return { error: "Describe your reel, add images or record your voice first." }
  if (b.imagePaths.length && !b.imageRights) return { error: "Please confirm you have permission to use these pictures." }
  const tag = imageTagProblem(b.brief, b.imagePaths.length)
  if (tag) return { error: tag }
  if (b.imagePaths.some((p) => !isOwnReelUpload(p, g.user.id, IMAGE_EXTS))) return { error: "One of your images couldn't be verified. Upload it again." }
  if (b.voicePath && !isOwnReelUpload(b.voicePath, g.user.id, VOICE_EXTS)) return { error: "Your voice note couldn't be verified. Upload it again." }
  if (b.reference && !isOwnReelUpload(b.reference.path, g.user.id, REFERENCE_VIDEO_EXTS)) return { error: "Your reference video couldn't be verified. Add it again." }
  if (!process.env.OPENAI_API_KEY) return { error: "The Reel Director isn't set up on this server yet." }
  if (!checkRateLimit(`reel-plan:${g.user.id}`, { max: 6, windowMs: 60_000 }).allowed) return { error: "Please wait a moment before planning another reel." }

  try {
    let voice: ReelVoice | null = null
    if (b.voicePath) {
      const heard = await transcribe(g.db, b.voicePath)
      if ("error" in heard) return { error: heard.error }
      voice = heard.voice
    }
    const lines = voice ? wordsToCaptionSegments(voice.words, { maxChars: 60, maxSec: 6 }).map((s) => ({ start_s: s.start_sec, end_s: s.end_sec, text: s.text })) : []
    const brief: ReelBrief = {
      text: b.brief, format: b.format, lengthS: b.lengthS, vibe: b.vibe ?? null, imageCount: b.imagePaths.length,
      voice: voice ? { durationS: voice.durationS, transcript: voice.transcript, lines } : null,
      reference: b.reference ?? null,
      remembered: b.remembered,
    }
    // Pictures are private. Ones added before that change are still at their old public links.
    const pictures = await Promise.all(b.imagePaths.map(async (path) => {
      const link = privatePictureUrl(path)
      const opened = await openPicture(g.db, g.user.id, link).catch(() => null)
      return opened ? { keep: link, open: opened } : { keep: publicElementsUrl(path), open: publicElementsUrl(path) }
    }))
    const imageUrls = pictures.map((p) => p.keep)
    const result = await directReel(openAiDirectorModel(), brief, pictures.map((p) => p.open))
    if (!result.ok) return { error: "The Director couldn't plan this reel. Add a little more detail to your brief and try again. Nothing was charged." }
    return { data: { plan: result.plan, voice, imageUrls } }
  } catch (error) {
    const status = (error as { status?: number }).status
    if (status === 429) return { error: "The Director is busy right now. Try again in a minute. Nothing was charged." }
    return { error: "The Director couldn't plan this reel. Try again. Nothing was charged." }
  }
}

// ── AI voiceover ─────────────────────────────────────────────────────────────────────────────────

const narrateSchema = z.object({
  script: z.string().trim().min(3).max(1500),
  targetS: z.number().min(5).max(MAX_VOICE_SEC),
  voice: z.preprocess(currentVoiceId, z.union([z.enum(STUDIO_VOICE_IDS), z.uuid()]).default("stefanie")),
})

/**
 * A reel without a voice note gets the Director's script read aloud, so it never comes out silent.
 * The speech is stored in the creator's reels folder and transcribed like a voice note, so the shots
 * are timed to it and the captions follow its words.
 */
export async function narrateReel(input: unknown): Promise<Result<ReelVoice>> {
  const g = await gate(); if ("error" in g) return { error: g.error }
  const parsed = narrateSchema.safeParse(input)
  if (!parsed.success) return { error: "There's no script to read yet." }
  if (!canUseSpeech()) return { error: "AI voiceover isn't set up on this server yet." }
  if (!checkRateLimit(`reel-narrate:${g.user.id}`, { max: 8, windowMs: 60_000 }).allowed) return { error: "Please wait a moment before making another voiceover." }
  const { script, targetS, voice } = parsed.data
  try {
    const chosen = await voiceToSpeak(liveVoiceDeps(), g.user.id, voice)
    if (!chosen) return { error: "That voice is no longer in your list. Pick another one." }
    const say = await rememberedPronunciations(g.db, g.user.id)
    const audio = Buffer.from(await speak({ text: sayAsRemembered(script, say), voice: chosen, style: "narration", speed: narrationSpeed(script, targetS) }))
    const path = `${g.user.id}/reels/${randomUUID()}.mp3`
    const { error } = await g.db.storage.from("elements").upload(path, audio, { contentType: "audio/mpeg", upsert: false })
    if (error) return { error: "Couldn't save the voiceover. Try again." }
    const heard = await transcribe(g.db, path)
    if ("error" in heard) return { error: heard.error }
    // Captions follow what was heard; names said differently are spelled the real way again.
    const words = spellAsWritten(heard.voice.words, say)
    return { data: { ...heard.voice, words, transcript: words.map((w) => w.word).join(" "), ai: voice } }
  } catch (error) {
    const status = (error as { status?: number }).status
    if (status === 429) return { error: "The voice service is busy. Try again in a minute." }
    return { error: "The voiceover couldn't be made. Try again." }
  }
}

// ── Assemble ─────────────────────────────────────────────────────────────────────────────────────

const assembleSchema = z.object({
  title: z.string().trim().min(1).max(80),
  hook: z.string().trim().max(80).default(""),
  captions: z.boolean().default(true),
  shots: z.array(z.object({
    clipUrl: z.string().url(),
    durationS: z.number().min(1).max(5),
    onScreen: z.string().trim().max(80).default(""),
  })).min(1).max(16),
  voice: z.object({
    path: z.string(),
    durationS: z.number().min(1).max(MAX_VOICE_SEC),
    words: z.array(z.object({ word: z.string().max(60), start_sec: z.number().min(0), end_sec: z.number().min(0) })).max(2000),
  }).nullish(),
})

/**
 * Builds the reel as a vertical edit (shots cut to length, their own sound muted, the voice note on
 * the audio track, the hook at the top and captions inside the safe zone) and returns it, ready for
 * the editor's export. Nothing is generated or charged here.
 */
export async function assembleReel(input: unknown): Promise<Result<{ projectId: string; timelineId: string }>> {
  const g = await gate(); if ("error" in g) return { error: g.error }
  const parsed = assembleSchema.safeParse(input)
  if (!parsed.success) return { error: "Some shots aren't ready yet." }
  const a = parsed.data as ReelAssembly
  if (a.shots.some((s) => !ownsReelClipUrl(s.clipUrl, g.user.id))) return { error: "One of the clips isn't yours. Generate it again." }
  if (a.voice && !isOwnReelUpload(a.voice.path, g.user.id, VOICE_EXTS)) return { error: "Your voice note couldn't be verified. Upload it again." }
  if (!checkRateLimit(`reel-assemble:${g.user.id}`, { max: 6, windowMs: 60_000 }).allowed) return { error: "Please wait a moment and try again." }

  const limit = await canCreateProject(g.db, g.user.id)
  if (!limit.allowed) return { error: limit.message }
  const { data: project, error } = await g.db.from("projects")
    .insert({ user_id: g.user.id, name: `Reel · ${a.title}`.slice(0, 100), description: "Made in Reels", aspect_ratio: "9:16" })
    .select("id").single()
  if (error || !project) return { error: "Couldn't save the reel. Try again." }
  // A reel that can't be laid out leaves nothing behind: no empty "Reel ·" project in their list.
  const discard = async (message: string) => {
    await g.db.from("projects").delete().eq("id", project.id).eq("user_id", g.user.id)
    return { error: message }
  }

  const opened = await getOrCreateTimeline(project.id)
  if ("error" in opened || !opened.timeline) return discard("Couldn't set up the reel's edit. Try again.")
  const timelineId = opened.timeline.id
  const { data: tracks } = await g.db.from("timeline_tracks").select("id, track_type").eq("timeline_id", timelineId).order("order_index")
  const videoTrack = tracks?.find((t) => t.track_type === "video")
  const audioTrack = tracks?.find((t) => t.track_type === "audio")
  if (!videoTrack || !audioTrack) return discard("Couldn't set up the reel's edit. Try again.")
  const { data: captionTrack } = a.captions
    ? await g.db.from("timeline_tracks").insert({ timeline_id: timelineId, name: "Captions", track_type: "caption", order_index: tracks!.length }).select("id").single()
    : { data: null }

  const built = buildReelTimeline(a, {
    videoTrackId: videoTrack.id, audioTrackId: audioTrack.id, captionTrackId: captionTrack?.id ?? null,
    voiceUrl: a.voice ? publicElementsUrl(a.voice.path) : null,
  })
  // Video, voice and caption rows have different fields. In one bulk insert, a field missing from a
  // row would be sent as NULL rather than the column default, so leave missing fields to the database.
  const { error: clipError } = await g.db.from("timeline_clips")
    .insert([...built.video, ...built.audio, ...built.captions], { defaultToNull: false })
  if (clipError) {
    console.error("[reels] placing clips failed", { code: clipError.code, message: clipError.message, details: clipError.details })
    return discard("Couldn't place the shots. Try again.")
  }
  // The generated clips' own sound would fight the voice, so the shots play silent.
  await g.db.from("timeline_tracks").update({ muted: true }).eq("id", videoTrack.id)
  await g.db.from("timeline_projects").update({ duration_ms: built.durationMs, resolution: "1080x1920", updated_at: new Date().toISOString() }).eq("id", timelineId)
  return { data: { projectId: project.id, timelineId } }
}
