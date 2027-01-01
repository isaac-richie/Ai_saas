import { providerFailure } from "../provider-failure"
import OpenAI, { toFile } from "openai"
import { elevenLabs } from "./elevenlabs"
import { speechKeys, type SpeechKeys } from "./speak"

/** Times are in seconds. `low` marks a word the service wasn't sure it heard right. */
export type HeardWord = { word: string; start: number; end: number; low?: boolean; /** Whose voice it is, when that was asked for. */ speaker?: string }
export type HeardSpeech = { text: string; durationS: number; /** In English, for example "yoruba". */ language: string | null; words: HeardWord[]; engine: string }
type Audio = { bytes: Uint8Array; filename: string; /** Leave out "um", false starts and noises. */ tidy: boolean; /** Tell this many voices apart, at most. The backup service can't. */ voices?: number; timeoutMs?: number }

const MODEL = "scribe_v3"
const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null)
/** Below this log-probability the service was guessing (about 1 in 3 sure). */
const UNSURE = -1

function languageName(code: unknown): string | null {
  if (typeof code !== "string" || !code) return null
  try { return new Intl.DisplayNames(["en"], { type: "language" }).of(code)?.toLowerCase() ?? code } catch { return code }
}

/** Reads ElevenLabs' reply: only spoken words, never the spaces and sound effects it lists between them. */
export function readScribe(reply: unknown): HeardSpeech {
  const r = (reply ?? {}) as { text?: unknown; language_code?: unknown; audio_duration_secs?: unknown; words?: unknown }
  const words = (Array.isArray(r.words) ? r.words : []).flatMap((item): HeardWord[] => {
    const w = (item ?? {}) as { type?: unknown; text?: unknown; start?: unknown; end?: unknown; logprob?: unknown; speaker_id?: unknown }
    const start = num(w.start), end = num(w.end)
    if (w.type !== "word" || typeof w.text !== "string" || !w.text.trim() || start === null || end === null) return []
    return [{ word: w.text.trim(), start, end, ...((num(w.logprob) ?? 0) < UNSURE ? { low: true } : {}), ...(typeof w.speaker_id === "string" && w.speaker_id ? { speaker: w.speaker_id } : {}) }]
  })
  const lastEnd = words.reduce((latest, w) => Math.max(latest, w.end), 0)
  return { text: typeof r.text === "string" ? r.text.trim() : "", durationS: num(r.audio_duration_secs) ?? lastEnd, language: languageName(r.language_code), words, engine: MODEL }
}

type Backup = (audio: Audio, key: string) => Promise<HeardSpeech>
/** OpenAI's whisper-1, the only OpenAI model with word timing. It is switched off on 26 February 2027. */
const whisper: Backup = async ({ bytes, filename, timeoutMs = 120_000 }, key) => {
  const heard = await new OpenAI({ apiKey: key }).audio.transcriptions.create({
    file: await toFile(bytes, filename), model: "whisper-1", response_format: "verbose_json", prompt: "VisioWave", timestamp_granularities: ["word", "segment"],
  }, { signal: AbortSignal.timeout(timeoutMs) })
  const unsure = (heard.segments ?? []).filter((s) => (s.avg_logprob ?? 0) < -1 || (s.no_speech_prob ?? 0) > 0.6)
  const words = (heard.words ?? []).map(({ word, start, end }) => {
    const mid = (start + end) / 2
    return { word, start, end, ...(unsure.some((s) => mid >= s.start && mid <= s.end) ? { low: true } : {}) }
  })
  return { text: (heard.text ?? "").trim(), durationS: Number(heard.duration) || 0, language: heard.language || null, words, engine: "whisper-1" }
}

/**
 * Speech to text with the time of every word, for captions, reel timing and transcript editing.
 * Throws the main service's error when nobody could listen (`status` 429: busy or out of credit).
 */
export async function transcribeWords(
  audio: Audio,
  { elevenKey, openAiKey, fetcher = fetch, backup = whisper }: SpeechKeys & { fetcher?: typeof fetch; backup?: Backup } = speechKeys(),
): Promise<HeardSpeech> {
  let failure: unknown = new Error("No transcription service is set up.")
  if (elevenKey) {
    try {
      const form = new FormData()
      form.set("model_id", MODEL)
      form.set("file", new Blob([new Uint8Array(audio.bytes)]), audio.filename)
      form.set("timestamps_granularity", "word")
      form.set("tag_audio_events", "false")
      if (audio.tidy) form.set("no_verbatim", "true")
      if (audio.voices) { form.set("diarize", "true"); form.set("num_speakers", String(audio.voices)) }
      const response = await elevenLabs("speech-to-text", elevenKey, { body: form, timeoutMs: audio.timeoutMs ?? 120_000 }, fetcher)
      return readScribe(await response.json())
    } catch (error) {
      failure = error
      console.error("[speech] the main transcription failed", providerFailure(error))
    }
  }
  if (openAiKey) {
    try { return await backup(audio, openAiKey) } catch (error) {
      console.error("[speech] the backup transcription failed", providerFailure(error))
      if (!elevenKey) failure = error
    }
  }
  throw failure
}
