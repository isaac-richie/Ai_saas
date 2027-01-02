// The voices and transcription behind Reels, captions, transcripts and Visio.
import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync, readdirSync } from "node:fs"
import { loadTs } from "./load-ts.mjs"

const { speak } = await loadTs("core/services/speech/speak.ts")
const { transcribeWords, readScribe } = await loadTs("core/services/speech/transcribe.ts")
const { STUDIO_VOICES, STUDIO_VOICE_IDS, currentVoiceId } = await loadTs("core/config/voices.ts")
const models = await loadTs("core/config/speech-models.ts")
const { wordsToCaptionSegments } = await loadTs("core/services/captions.ts")
const { buildTranscriptWords } = await loadTs("core/services/transcript.ts")
console.error = () => {}

const mp3 = new Uint8Array([1, 2, 3]).buffer
const refuse = (status, body = "no") => async () => new Response(body, { status })

test("the voiceover uses ElevenLabs with the chosen voice, model and pace", async () => {
  const calls = []
  const fetcher = async (url, init) => { calls.push([url, JSON.parse(init.body), init.headers["xi-api-key"]]); return new Response(mp3) }
  const deps = { elevenKey: "k", openAiKey: "o", fetcher, backup: async () => assert.fail("no backup needed") }
  assert.equal((await speak({ text: "Hi.", voice: "christian", style: "narration", speed: 1.25 }, deps)).byteLength, 3)
  await speak({ text: "Hi.", voice: "stefanie", style: "conversation" }, deps)
  assert.equal(calls[0][0], "https://api.elevenlabs.io/v1/text-to-speech/IDnQ7bZayM4vuzVVjGRe?output_format=mp3_44100_128")
  assert.deepEqual(calls[0].slice(1), [{ text: "[fast pace] Hi.", model_id: "eleven_v4" }, "k"])
  assert.deepEqual(calls[1][1], { text: "Hi.", model_id: "eleven_v4_turbo" })
  await speak({ text: "Hi.", voice: "kevin", style: "narration", direction: "whispering", speed: 0.7 }, deps)
  await speak({ text: "Hi.", voice: "kevin", style: "narration", direction: "", speed: 1 }, deps)
  assert.deepEqual(calls.slice(2).map((c) => c[1].text), ["[whispering, very slow, unhurried pace] Hi.", "Hi."])
})

test("the voiceover has a backup, and a clear error when both fail", async () => {
  const ask = { text: "Hi.", voice: "kevin", style: "narration", speed: 0.9 }
  let got
  await speak(ask, { elevenKey: "k", openAiKey: "o", fetcher: refuse(500), backup: async (r) => { got = r; return mp3 } })
  assert.deepEqual([got.voice, got.speed, got.style], ["ash", 0.9, "narration"])
  await speak(ask, { elevenKey: "k", openAiKey: "o", fetcher: async () => new Response(new ArrayBuffer(0)), backup: async (r) => { got = "empty"; return mp3 } })
  assert.equal(got, "empty", "an empty file counts as a failure")
  await speak({ ...ask, direction: "sad" }, { openAiKey: "o", backup: async (r) => { got = r; return mp3 } })
  assert.deepEqual([got.text, got.direction], ["Hi.", "sad"], "the stand-in is told, and never reads the note aloud")
  const gone = async () => { throw Object.assign(new Error("model retired"), { status: 404 }) }
  for (const reply of [refuse(402), refuse(429), refuse(401, '{"detail":{"status":"quota_exceeded"}}')]) {
    await assert.rejects(speak(ask, { elevenKey: "k", openAiKey: "o", fetcher: reply, backup: gone }), { status: 429 })
  }
  await assert.rejects(speak(ask, { elevenKey: "k", fetcher: refuse(401) }), { status: 401 })
  await assert.rejects(speak(ask, { openAiKey: "o", backup: gone }), { status: 404 })
  await assert.rejects(speak(ask, {}), /set up/)
})

const reply = {
  language_code: "eng", language_probability: 0.99, audio_duration_secs: 6.4, text: " Hello there. (laughs) Big news ",
  words: [
    { type: "word", text: "Hello", start: 0.1, end: 0.5, logprob: -0.01 }, { type: "spacing", text: " ", start: 0.5, end: 0.6, logprob: 0 },
    { type: "word", text: "there.", start: 0.6, end: 1, logprob: -0.02 }, { type: "audio_event", text: "(laughs)", start: 1, end: 2, logprob: -0.1 },
    { type: "word", text: "Big", start: 2, end: 2.3, logprob: -2.2 }, { type: "word", text: "news", start: 2.3, end: 2.8, logprob: -0.1 },
    { type: "word", text: "lost", start: null, end: null, logprob: 0 }, null,
  ],
}

test("only spoken words are kept, with timing, language and doubt", () => {
  const heard = readScribe(reply)
  assert.deepEqual(heard.words, [
    { word: "Hello", start: 0.1, end: 0.5 }, { word: "there.", start: 0.6, end: 1 },
    { word: "Big", start: 2, end: 2.3, low: true }, { word: "news", start: 2.3, end: 2.8 },
  ])
  assert.deepEqual([heard.language, heard.durationS, heard.text], ["english", 6.4, "Hello there. (laughs) Big news"])
  assert.equal(readScribe({ ...reply, audio_duration_secs: undefined }).durationS, 2.8)
  for (const junk of [null, {}, { words: "x" }]) assert.deepEqual(readScribe(junk), { text: "", durationS: 0, language: null, words: [], engine: "scribe_v3" })
  const lines = wordsToCaptionSegments(heard.words.map((w) => ({ word: w.word, start_sec: w.start, end_sec: w.end })))
  assert.deepEqual(lines.map((l) => l.text), ["Hello there.", "Big news"])
  assert.deepEqual(buildTranscriptWords(heard.words)[2], { id: "w2", text: "Big", start_ms: 2000, end_ms: 2300, low: true })
})

test("transcription sends the right form, keeps fillers only for editing, and falls back", async () => {
  const forms = []
  const fetcher = async (url, init) => { forms.push([url, init.body, init.headers]); return Response.json(reply) }
  const audio = { bytes: new Uint8Array([9, 9]), filename: "voice.webm" }
  await transcribeWords({ ...audio, tidy: true }, { elevenKey: "k", fetcher })
  await transcribeWords({ ...audio, tidy: false }, { elevenKey: "k", fetcher })
  const [url, form, headers] = forms[0]
  assert.equal(url, "https://api.elevenlabs.io/v1/speech-to-text")
  assert.deepEqual(headers, { "xi-api-key": "k" }, "the form sets its own content type")
  assert.deepEqual([form.get("model_id"), form.get("no_verbatim"), form.get("timestamps_granularity"), form.get("file").name, form.get("file").size], ["scribe_v3", "true", "word", "voice.webm", 2])
  assert.equal(forms[1][1].get("no_verbatim"), null)
  assert.equal(forms[1][1].get("diarize"), null, "voices are only told apart when asked")
  await transcribeWords({ ...audio, tidy: false, voices: 2 }, { elevenKey: "k", fetcher })
  assert.deepEqual([forms[2][1].get("diarize"), forms[2][1].get("num_speakers")], ["true", "2"])
  assert.deepEqual(readScribe({ words: [{ type: "word", text: "hi", start: 0, end: 1, speaker_id: "speaker_1" }, { type: "word", text: "you", start: 1, end: 2, speaker_id: null }] }).words, [{ word: "hi", start: 0, end: 1, speaker: "speaker_1" }, { word: "you", start: 1, end: 2 }])
  const backup = async () => ({ text: "ok", durationS: 1, language: "english", words: [], engine: "whisper-1" })
  assert.equal((await transcribeWords({ ...audio, tidy: true }, { elevenKey: "k", openAiKey: "o", fetcher: refuse(500), backup })).engine, "whisper-1")
  await assert.rejects(transcribeWords({ ...audio, tidy: true }, { elevenKey: "k", openAiKey: "o", fetcher: refuse(402), backup: async () => { throw new Error("retired") } }), { status: 429 })
})

test("voices: one shared list, and the former Reels names still work", () => {
  assert.deepEqual(STUDIO_VOICE_IDS, STUDIO_VOICES.map((v) => v.id))
  assert.equal(new Set(STUDIO_VOICES.map((v) => v.eleven)).size, STUDIO_VOICES.length)
  assert.deepEqual(["nova", "onyx", "coral", "ash"].map(currentVoiceId), STUDIO_VOICE_IDS)
  assert.deepEqual([currentVoiceId("kevin"), currentVoiceId(undefined), currentVoiceId("constructor")], ["kevin", undefined, "constructor"])
})

test("a retiring model named in the server settings is ignored", () => {
  const env = process.env
  process.env = { ...env, REFERENCE_TRANSCRIPTION_MODEL: "gpt-4o-mini-transcribe", REFERENCE_AUDIO_MODEL: "gpt-audio-mini-2025-12-15" }
  assert.deepEqual([models.plainTranscriptionModel(), models.soundListeningModel()], ["gpt-transcribe", "gpt-audio-1.5"])
  process.env = { ...env, REFERENCE_TRANSCRIPTION_MODEL: "gpt-live-transcribe", REFERENCE_AUDIO_MODEL: "" }
  assert.deepEqual([models.plainTranscriptionModel(), models.soundListeningModel()], ["gpt-live-transcribe", "gpt-audio-1.5"])
  process.env = env
})

test("retiring models appear only as the backups", () => {
  const src = new URL("../src/", import.meta.url)
  const users = readdirSync(src, { recursive: true }).filter((f) => /\.tsx?$/.test(f) && /["'](?:whisper-1|gpt-4o-mini-tts|gpt-4o-mini-transcribe|gpt-audio-mini|tts-1(?:-hd)?)["']/.test(readFileSync(new URL(f, src), "utf8")))
  assert.deepEqual(users.sort(), ["core/services/speech/speak.ts", "core/services/speech/transcribe.ts"])
})

test("Visio identifies the audio returned even when the main voice was denied", async () => {
  const providers = []
  const request = { text: "Hello", voice: "stefanie", style: "conversation", selected: name => providers.push(name) }
  const keys = { elevenKey: "test", openAiKey: "test", backup: async () => mp3 }
  await speak(request, { ...keys, fetcher: async () => new Response(mp3) })
  await speak(request, { ...keys, fetcher: refuse(401, "missing_permissions") })
  assert.deepEqual(providers, ["ElevenLabs", "OpenAI"])
})

test("the startup deadline does not cut off a long reply, and audio stays ordered", async () => {
  const {firstAudio} = await loadTs("core/services/speech/first-audio.ts")
  const lifetime = new AbortController()
  let upstream, transport
  const active = await firstAudio(async signal => {
    transport = signal
    return new ReadableStream({start(controller) {
      upstream = controller
      controller.enqueue(new Uint8Array())
      controller.enqueue(Uint8Array.of(1,2))
    }})
  },lifetime.signal,20)
  await new Promise(resolve=>setTimeout(resolve,55))
  assert.equal(transport.aborted,false)
  upstream.enqueue(Uint8Array.of(3,4))
  upstream.close()
  assert.deepEqual([...new Uint8Array(await new Response(active).arrayBuffer())],[1,2,3,4])
  lifetime.abort()
  assert.equal(transport.aborted,true)
})

test("a silent stream times out before playback and an empty one can fall back", async () => {
  const {firstAudio} = await loadTs("core/services/speech/first-audio.ts")
  const lifetime = new AbortController()
  await assert.rejects(firstAudio(async signal=>new ReadableStream({
    start(c){ signal.addEventListener("abort",()=>c.error(signal.reason)) }
  }),lifetime.signal,20),{name:"AbortError"})
  await assert.rejects(firstAudio(async()=>new ReadableStream({start(c){c.close()}}),lifetime.signal,100),/Empty voice/)
})
