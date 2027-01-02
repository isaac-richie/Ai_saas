import { providerFailure } from "@/core/services/provider-failure"
import OpenAI from "openai"
import { STUDIO_VOICES, type StudioVoiceId } from "@/core/config/voices"
import { elevenLabs } from "./elevenlabs"

/** "narration" is the most expressive model; "conversation" answers fastest. */
const MODELS = { narration: "eleven_v4", conversation: "eleven_v4_turbo" } as const
const TIMEOUT_MS = { narration: 90_000, conversation: 8_000 } as const
const BACKUP_STYLE = {
  narration: "Narrate a short vertical social video. Natural, engaging and clear, with energy on the first line and a short pause between ideas.",
  conversation: "You are a friendly, capable film-studio assistant talking to one person. Relaxed, warm and quick, like a colleague across the desk. Never sound like an announcer.",
} as const

/** The model has no speed control, so the pace is a direction like any other. */
const pace = (speed: number) => (speed <= 0.8 ? "very slow, unhurried pace" : speed < 0.97 ? "slow pace" : speed >= 1.15 ? "fast pace" : speed > 1.03 ? "slightly fast pace" : "")

type Style = keyof typeof MODELS
type Backup = (request: { text: string; voice: string; style: Style; speed: number; direction?: string; key: string }) => Promise<ArrayBuffer>

export const backupVoiceModel = () => process.env.OPENAI_BACKUP_VOICE_MODEL?.trim() || "gpt-4o-mini-tts"
const openAi: Backup = async ({ text, voice, style, speed, direction, key }) => {
  const speech = await new OpenAI({ apiKey: key, maxRetries: 0 }).audio.speech.create(
    { model: backupVoiceModel(), voice, input: text, instructions: direction ? `${BACKUP_STYLE[style]} For this passage the delivery is: ${direction}.` : BACKUP_STYLE[style], response_format: "mp3", speed },
    { signal: AbortSignal.timeout(TIMEOUT_MS[style]) },
  )
  return speech.arrayBuffer()
}

export type SpeechKeys = { elevenKey?: string; openAiKey?: string }
export const speechKeys = (): SpeechKeys => ({ elevenKey: process.env.ELEVENLABS_API_KEY, openAiKey: process.env.OPENAI_API_KEY })
export const canUseSpeech = ({ elevenKey, openAiKey }: SpeechKeys = speechKeys()) => Boolean(elevenKey || openAiKey)

/**
 * Reads text aloud as studio-quality mp3. ElevenLabs speaks; OpenAI stands in if it can't. Throws the
 * main service's error when nobody could, so a "busy" or "out of credit" reply reaches the person.
 */
export async function speak(
  { text, voice: id, style, speed = 1, direction, selected }: { selected?: (provider: "ElevenLabs" | "OpenAI") => void; text: string; voice: StudioVoiceId | { eleven: string }; style: Style; speed?: number; direction?: string },
  { elevenKey, openAiKey, fetcher = fetch, backup = openAi }: SpeechKeys & { fetcher?: typeof fetch; backup?: Backup } = speechKeys(),
): Promise<ArrayBuffer> {
  // A creator's own voice has no stand-in: a stranger's voice would be worse than an error.
  const voice = typeof id === "string" ? STUDIO_VOICES.find((v) => v.id === id)! : { ...id, backup: null }
  const manner = [direction, pace(speed)].filter(Boolean).join(", ")
  let failure: unknown = new Error("No voice service is set up.")
  if (elevenKey) {
    try {
      const response = await elevenLabs(`text-to-speech/${voice.eleven}?output_format=mp3_44100_128`, elevenKey, {
        // Words in square brackets are acted, not read.
        body: JSON.stringify({ text: manner ? `[${manner}] ${text}` : text, model_id: MODELS[style] }),
        json: true, timeoutMs: TIMEOUT_MS[style],
      }, fetcher)
      const audio = await response.arrayBuffer()
      if (audio.byteLength) { selected?.("ElevenLabs"); return audio }
      failure = new Error("The voice service sent nothing back.")
    } catch (error) { failure = error }
    console.error("[speech] the main voice failed", providerFailure(failure))
  }
  if (openAiKey && voice.backup) {
    try {
      const audio = await backup({ text, voice: voice.backup, style, speed, direction, key: openAiKey })
      if (audio.byteLength) { selected?.("OpenAI"); return audio }
    } catch (error) {
      console.error("[speech] the backup voice failed", providerFailure(error))
      if (!elevenKey) failure = error
    }
  }
  throw failure
}
