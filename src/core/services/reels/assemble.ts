/**
 * Lays a planned reel out as timeline clips (pure, so it is tested without a database):
 * shots back to back, each cut to its planned length; the voice note on the audio track from 0;
 * the hook at the top of the first shot; and captions inside the platforms' safe zone, word by word
 * from the voice when there is one, otherwise each shot's on-screen line.
 */
import { wordsToCaptionSegments, type CaptionWord } from "@/core/services/captions"
import { CLIP_SECONDS } from "@/core/config/reels"

export type ReelAssembly = {
  title: string
  hook: string
  captions: boolean
  shots: { clipUrl: string; durationS: number; onScreen: string }[]
  voice?: { path: string; durationS: number; words: CaptionWord[] } | null
}

type Ids = { videoTrackId: string; audioTrackId: string; captionTrackId: string | null; voiceUrl: string | null }

/** Clips are the creator's own: stored by Quick video in renders/{userId}/… or uploaded to elements/{userId}/…. */
export function ownsReelClipUrl(url: string, userId: string, base = process.env.NEXT_PUBLIC_SUPABASE_URL || "") {
  try {
    const target = new URL(url)
    const origin = new URL(base).origin
    if (target.origin !== origin || target.search) return false
    return [`/storage/v1/object/public/renders/${userId}/`, `/storage/v1/object/public/elements/${userId}/`].some((p) => target.pathname.startsWith(p))
  } catch { return false }
}

export function buildReelTimeline(a: ReelAssembly, ids: Ids) {
  const ms = (s: number) => Math.round(s * 1000)
  let cursor = 0
  const spans = a.shots.map((s) => {
    const start = cursor
    cursor += ms(Math.min(s.durationS, CLIP_SECONDS))
    return { start, end: cursor }
  })
  const durationMs = cursor

  const video = a.shots.map((s, i) => ({
    track_id: ids.videoTrackId, clip_type: "video", asset_url: s.clipUrl,
    start_ms: spans[i].start, end_ms: spans[i].end, trim_start_ms: 0,
    metadata: { source_duration_ms: ms(CLIP_SECONDS), reel: true, shot: { subject: (s.onScreen || `Shot ${i + 1}`).slice(0, 120) } },
  }))

  const audio = a.voice && ids.voiceUrl ? [{
    track_id: ids.audioTrackId, clip_type: "audio", asset_url: ids.voiceUrl,
    start_ms: 0, end_ms: Math.min(durationMs, ms(a.voice.durationS)), volume: 1,
    metadata: { storage_path: a.voice.path, source_duration_ms: ms(a.voice.durationS), fade_in_sec: 0, fade_out_sec: 0.2, name: "Voice note", reel: true },
  }] : []

  const captions: Record<string, unknown>[] = []
  if (a.captions && ids.captionTrackId) {
    const hook = a.hook.trim()
    if (hook && spans[0]) {
      captions.push({ track_id: ids.captionTrackId, clip_type: "caption", start_ms: 0, end_ms: spans[0].end, metadata: { text: hook, style: "reel_hook", source: "reel" } })
    }
    if (a.voice?.words.length) {
      for (const seg of wordsToCaptionSegments(a.voice.words, { maxChars: 22, maxSec: 2.4 })) {
        const start = ms(seg.start_sec), end = Math.min(durationMs, ms(seg.end_sec))
        if (end > start) captions.push({ track_id: ids.captionTrackId, clip_type: "caption", start_ms: start, end_ms: end, metadata: { text: seg.text, style: "reel", words: seg.words, source: "auto" } })
      }
    } else {
      // No voice: each shot's line, except the first shot, which already carries the hook.
      a.shots.forEach((s, i) => {
        const text = s.onScreen.trim()
        if (!text || (i === 0 && hook)) return
        captions.push({ track_id: ids.captionTrackId, clip_type: "caption", start_ms: spans[i].start, end_ms: spans[i].end, metadata: { text, style: "reel", source: "reel" } })
      })
    }
  }
  return { video, audio, captions, durationMs }
}
