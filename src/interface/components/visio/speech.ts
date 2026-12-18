import type { StudioVoiceId } from "@/core/config/voices"

/**
 * Visio's ears and voice. The voice is always a studio voice from our own route: when it can't be
 * reached Visio stays quiet and writes instead, never the browser's robotic voice.
 * Listening is "studio" (works in every browser with a microphone) or "browser" (the local demo).
 */
export type ListenMode = "studio" | "browser"
export type Heard = { text: string } | { error: "unavailable" | "blocked" | "silent" | "busy" }
type Listener = { onInterim: (text: string) => void; onLevel: (level: number) => void; onThinking: () => void; onDone: (heard: Heard) => void }
export type Ears = { cancel: () => void; finish: () => void }

// ── One shared audio output ──────────────────────────────────────────────────────────────────────

let context: AudioContext | null = null
/** Call from a tap: phones only allow sound that a tap has unlocked. */
export function unlockSound() {
  try {
    context ??= new AudioContext()
    if (context.state === "suspended") void context.resume()
  } catch { /* no sound on this device; Visio still writes everything */ }
}

// ── Speaking ─────────────────────────────────────────────────────────────────────────────────────

const spoken = new Map<string, ArrayBuffer>()
let current: { stop: () => void } | null = null
let turn = 0

export function hush() {
  turn += 1
  current?.stop()
  current = null
}

async function fetchLine(text: string, voice: StudioVoiceId): Promise<ArrayBuffer | null> {
  const key = `${voice}:${text}`
  const kept = spoken.get(key)
  if (kept) return kept
  try {
    const response = await fetch("/api/visio/speak", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text, voice }), signal: AbortSignal.timeout(12_000) })
    if (!response.ok) return null
    const audio = await response.arrayBuffer()
    if (spoken.size > 40) spoken.delete(spoken.keys().next().value!)
    spoken.set(key, audio)
    return audio
  } catch { return null }
}

/** Gets a line ready so it can be said without a pause. */
export function prepareLine(text: string, voice: StudioVoiceId) { void fetchLine(text, voice) }

/** Says a line and resolves when it ends, or at once when muted, interrupted or unavailable. */
export async function say(text: string, { muted, voice }: { muted: boolean; voice: StudioVoiceId }): Promise<void> {
  hush()
  if (muted || !context) return
  const mine = turn
  const audio = await fetchLine(text, voice)
  if (mine !== turn || !audio) return
  try {
    // decodeAudioData takes the buffer away, so it gets a copy.
    const buffer = await context.decodeAudioData(audio.slice(0))
    if (mine !== turn) return
    const source = context.createBufferSource()
    source.buffer = buffer
    source.connect(context.destination)
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => { if (mine === turn) hush(); else resolve() }, buffer.duration * 1000 + 1500)
      const end = () => { clearTimeout(timer); resolve() }
      source.onended = end
      current = { stop: () => { try { source.stop() } catch { /* already ended */ } end() } }
      source.start()
    })
  } catch { /* the line is on screen either way */ }
}

// ── Listening ────────────────────────────────────────────────────────────────────────────────────

const MAX_LISTEN_MS = 20_000
const NO_SPEECH_MS = 7_000
const PAUSE_ENDS_MS = 1_300
const MIN_SPEECH_MS = 180

export function listen(mode: ListenMode, listener: Listener): Ears {
  return mode === "studio" ? listenStudio(listener) : listenBrowser(listener)
}

/** Records until the person stops talking, then has it transcribed. */
function listenStudio({ onLevel, onThinking, onDone }: Listener): Ears {
  let over = false
  let stream: MediaStream | null = null
  let recorder: MediaRecorder | null = null
  let timer: ReturnType<typeof setInterval> | undefined
  let meter: AudioNode | null = null
  // A browser can leave the permission prompt unanswered indefinitely.
  let permissionTimer: ReturnType<typeof setTimeout> | undefined
  const upload = new AbortController()
  const release = () => {
    clearTimeout(permissionTimer)
    clearInterval(timer)
    meter?.disconnect()
    stream?.getTracks().forEach((track) => track.stop())
    onLevel(0)
  }
  const done = (heard: Heard) => { if (over) return; over = true; release(); onDone(heard) }
  let send = false
  const stop = (withSpeech: boolean) => {
    if (!recorder || recorder.state === "inactive") return
    clearInterval(timer)
    send = withSpeech
    recorder.stop()
  }

  void (async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") return done({ error: "unavailable" })
    try {
      permissionTimer = setTimeout(() => done({ error: "unavailable" }), 12_000)
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
    } catch (error) {
      const name = error instanceof DOMException ? error.name : ""
      return done({ error: name === "NotAllowedError" || name === "SecurityError" ? "blocked" : "unavailable" })
    }
    clearTimeout(permissionTimer)
    if (over) {
      stream.getTracks().forEach((track) => track.stop())
      return
    }
    try {
      const type = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"].find((t) => MediaRecorder.isTypeSupported(t))
      recorder = new MediaRecorder(stream, { ...(type ? { mimeType: type } : {}), audioBitsPerSecond: 48_000 })
      const parts: Blob[] = []
      recorder.ondataavailable = (event) => { if (event.data.size) parts.push(event.data) }
      recorder.onerror = () => done({ error: "unavailable" })
      recorder.onstop = async () => {
        if (over) return
        release()
        if (!send) return done({ error: "silent" })
        onThinking()
        const audio = new Blob(parts, { type: recorder!.mimeType || type || "audio/webm" })
        try {
          const response = await fetch("/api/visio/listen", { method: "POST", headers: { "Content-Type": audio.type }, body: audio, signal: AbortSignal.any([upload.signal, AbortSignal.timeout(40_000)]) })
          const body = (await response.json().catch(() => ({}))) as { text?: string }
          if (!response.ok) return done({ error: "busy" })
          done(body.text ? { text: body.text } : { error: "silent" })
        } catch { done({ error: "busy" }) }
      }

      unlockSound()
      const analyser = context?.createAnalyser()
      if (context && analyser) {
        analyser.fftSize = 1024
        meter = context.createMediaStreamSource(stream)
        meter.connect(analyser)
      }
      const samples = new Float32Array(1024)
      const started = performance.now()
      // The room's own noise sets the bar, so a fan doesn't count as talking.
      let floor = 0.01, speechMs = 0, quietSince = started, last = started
      recorder.start(250)
      timer = setInterval(() => {
        const now = performance.now()
        const step = now - last
        last = now
        if (analyser && context?.state === "running") {
          analyser.getFloatTimeDomainData(samples)
          const loud = Math.sqrt(samples.reduce((sum, v) => sum + v * v, 0) / samples.length)
          const talking = loud > Math.max(0.012, floor * 2.6)
          if (talking) { speechMs += step; quietSince = now } else floor = floor * 0.95 + loud * 0.05
          onLevel(Math.min(1, loud * 9))
          if (speechMs >= MIN_SPEECH_MS && now - quietSince >= PAUSE_ENDS_MS) return stop(true)
          if (speechMs < MIN_SPEECH_MS && now - started >= NO_SPEECH_MS) return stop(false)
        }
        // Without a level meter the person ends it by tapping, or the limit does.
        if (now - started >= MAX_LISTEN_MS) stop(!analyser || speechMs >= MIN_SPEECH_MS)
      }, 60)
    } catch { done({ error: "unavailable" }) }
  })()

  return {
    cancel: () => { over = true; upload.abort(); release(); try { if (recorder && recorder.state !== "inactive") recorder.stop() } catch { /* already stopped */ } },
    finish: () => recorder ? stop(true) : done({ error: "unavailable" }),
  }
}

type ResultEvent = { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }
type Recognition = {
  lang: string; interimResults: boolean; continuous: boolean
  onresult: ((event: ResultEvent) => void) | null
  onerror: ((event: { error: string }) => void) | null
  onend: (() => void) | null
  start(): void; stop?(): void; abort(): void
}

function listenBrowser({ onInterim, onDone }: Listener): Ears {
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition }
  const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition
  if (!Ctor) { onDone({ error: "unavailable" }); return { cancel: () => {}, finish: () => {} } }
  let over = false
  const done = (heard: Heard) => {
    if (over) return
    over = true
    clearTimeout(timer)
    onDone(heard)
  }
  const rec = new Ctor()
  let text = ""
  rec.lang = navigator.language || "en-US"
  rec.interimResults = true
  rec.continuous = false
  rec.onresult = (event) => {
    if (over) return
    const results = Array.from(event.results)
    const transcript = results.map((result) => result[0].transcript).join(" ").trim()
    text = results.every((result) => result.isFinal) ? transcript : ""
    onInterim(transcript)
  }
  rec.onerror = ({ error }) => done({ error: error === "not-allowed" ? "blocked" : error === "no-speech" ? "silent" : "unavailable" })
  rec.onend = () => done(text ? { text } : { error: "silent" })
  const cancel = () => {
    if (over) return
    over = true
    clearTimeout(timer)
    try { rec.abort() } catch { /* already stopped */ }
  }
  const timer = setTimeout(() => {
    if (over) return
    cancel()
    onDone({ error: "silent" })
  }, MAX_LISTEN_MS)
  try { rec.start() } catch { done({ error: "unavailable" }) }
  return { cancel, finish: () => rec.stop?.() }
}
