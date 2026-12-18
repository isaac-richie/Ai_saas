/**
 * OpenAI's speech models. Shutdown dates from https://developers.openai.com/api/docs/deprecations :
 * speaking on 6 January 2027, listening to sound (gpt-audio-mini) on 20 January 2027, and
 * transcription on 26 February 2027.
 */
const RETIRING = /^(?:gpt-audio-mini|gpt-4o(?:-mini)?-transcribe|whisper-1)(?:-|$)/

/** A model named in the server settings, unless it is one that is being switched off. */
function chosen(setting: string | undefined, current: string): string {
  const name = setting?.trim()
  return name && !RETIRING.test(name) ? name : current
}

/** Speech to plain text. It has no word timing; captions use `transcribeWords` instead. */
export const plainTranscriptionModel = () => chosen(process.env.REFERENCE_TRANSCRIPTION_MODEL, "gpt-transcribe")
/** Describes music and sound. */
export const soundListeningModel = () => chosen(process.env.REFERENCE_AUDIO_MODEL, "gpt-audio-1.5")
