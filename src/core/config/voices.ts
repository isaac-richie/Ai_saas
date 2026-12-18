/**
 * The studio voices used everywhere the app speaks (Reels voiceover, Visio). ElevenLabs speaks them;
 * `backup` is the closest OpenAI voice, used only while ElevenLabs isn't set up or is down (OpenAI
 * retires its speech models on 6 January 2027).
 */
export const STUDIO_VOICES = [
  { id: "stefanie", label: "Stefanie", hint: "Warm, British", eleven: "D6tGpoePstC7ykbpPX5q", backup: "marin" },
  { id: "christian", label: "Christian", hint: "Calm, deep", eleven: "IDnQ7bZayM4vuzVVjGRe", backup: "cedar" },
  { id: "luana", label: "Luana", hint: "Bright, polished", eleven: "PmMpZqv6sc09bVrKAXMK", backup: "coral" },
  { id: "kevin", label: "Kevin", hint: "Friendly, steady", eleven: "J7ID9tN0yJ9kHM8jTl4l", backup: "ash" },
] as const
export type StudioVoiceId = (typeof STUDIO_VOICES)[number]["id"]
export const STUDIO_VOICE_IDS = STUDIO_VOICES.map((v) => v.id) as [StudioVoiceId, ...StudioVoiceId[]]

/** Names Reels used before; a page left open across the update may still send one. */
const FORMER: Record<string, StudioVoiceId> = { nova: "stefanie", onyx: "christian", coral: "luana", ash: "kevin" }
export function currentVoiceId(id: unknown): unknown {
  return typeof id === "string" && Object.hasOwn(FORMER, id) ? FORMER[id] : id
}
