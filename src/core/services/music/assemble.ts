/** Lays a finished music video out as an edit (pure): shots back to back, silent, under the original song. */
import { wordsToCaptionSegments } from "@/core/services/captions"
import type { SungWord } from "./phrases"
import type { MusicShot } from "./engine"

export function buildMusicTimeline(
  input: { shots: MusicShot[]; clipUrls: string[]; seconds: number; words: SungWord[]; captions: boolean; shape?: string; /** The singing alone, laid under the song on a silent track. */ vocals?: { url: string; path: string } | null; song: { url: string; path: string; beats?: number[]; name: string } },
  ids: { video: string; audio: string; caption: string | null; vocals?: string | null },
) {
  const ms = (s: number) => Math.round(s * 1000)
  const durationMs = ms(input.seconds)
  const video = input.shots.map((s, i) => ({
    track_id: ids.video, clip_type: "video", asset_url: input.clipUrls[i], start_ms: ms(s.start), end_ms: ms(s.end), trim_start_ms: 0,
    metadata: { music_video: true, shot: { subject: (s.lyric || s.visual).slice(0, 120) } },
  }))
  const audio = [{
    track_id: ids.audio, clip_type: "audio", asset_url: input.song.url, start_ms: 0, end_ms: durationMs, volume: 1,
    metadata: { storage_path: input.song.path, name: input.song.name, source_duration_ms: durationMs, beats: (input.song.beats ?? []).slice(0, 1000), fade_in_sec: 0, fade_out_sec: 0.8 },
  }, ...(input.vocals && ids.vocals ? [{
    track_id: ids.vocals, clip_type: "audio", asset_url: input.vocals.url, start_ms: 0, end_ms: durationMs, volume: 1,
    metadata: { storage_path: input.vocals.path, name: "Vocals only", source_duration_ms: durationMs, beats: [], fade_in_sec: 0, fade_out_sec: 0.8 },
  }] : [])]
  const captions = input.captions && ids.caption
    ? wordsToCaptionSegments(input.words.map((w) => ({ word: w.word, start_sec: w.start, end_sec: w.end })), { maxChars: input.shape === "16:9" ? 38 : 22, maxSec: 3 }).flatMap((s) => {
        const start = ms(s.start_sec), end = Math.min(durationMs, ms(s.end_sec))
        return end > start ? [{ track_id: ids.caption!, clip_type: "caption", start_ms: start, end_ms: end, metadata: { text: s.text, style: !input.shape || input.shape === "9:16" ? "reel" : "karaoke", words: s.words, source: "auto" } }] : []
      })
    : []
  return { video, audio, captions, durationMs }
}
