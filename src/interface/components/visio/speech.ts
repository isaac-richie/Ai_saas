import { liveCaptions } from "./realtime"
import { playStream, type PreparedAudio } from "./stream"
import type { CaptureEnd, StopReason } from "./voice-timing"
import { adEssentials } from "@/core/services/visio/ad-details"
import type { StudioVoiceId } from "@/core/config/voices"
import { conversationDelay, bargeInDetector, unfinished, hasPitch, ownVoiceDelay, recoveryWav, longestTurn, speechMeter, turnDelay, wordsStopped, WORDS_WAIT_MS, type MicSensitivity, type TurnKind } from "./turn-taking"

/**
 * Visio's ears and voice. The voice is always a studio voice from our own route: when it can't be
 * reached Visio stays quiet and writes instead, never the browser's robotic voice.
 * Listening is "studio" (works in every browser with a microphone) or "browser" (the local demo).
 */
export type ListenMode = "studio" | "browser"
export type Heard = { text: string; backup?: boolean; atLimit?: boolean; /** The service was mostly guessing. */ unsure?: boolean; overlapping?: boolean } | { error: "unavailable" | "blocked" | "silent" | "busy" | "quota" | "device" | "inUse" | "session" | "access" | "limit" | "offline" | "format" | "quiet"; partial?: string }
type Listener = {
  onInterim: (text: string) => void; onLevel: (level: number) => void; onThinking: () => void; onDone: (heard: Heard) => void
  /** A request gets time to think and shows its words as they come; an answer ends quickly. */
  kind?: TurnKind
  sensitivity?: MicSensitivity
  backup?: boolean
  manual?: boolean
  realtime?: boolean
  conversational?: boolean
  quick?: boolean
  onVerified?: (text: string) => void
  onResume?: () => void
  onCaptureEnd?: (end: CaptureEnd) => void
  onCountdown?: (seconds: number) => void
  onRemaining?: (seconds: number) => void
  extraPause?: boolean
  onRetry?: () => void
  onReady?: () => void
  /** Names this person uses (their cast, the assistant), so they are heard as names. */
  words?: string[]
}
export type Ears = { hold?: () => void; cancel: () => void; finish: () => void }

// ── One shared audio output ──────────────────────────────────────────────────────────────────────

let context: AudioContext | null = null
/** Call from a tap: phones only allow sound that a tap has unlocked. */
export function unlockSound() {
  try {
    if (!context || context.state === "closed") context = new AudioContext()
    if (context.state !== "running") void context.resume()?.catch(() => {})
  } catch { /* no sound on this device; Visio still writes everything */ }
}

// ── Speaking ─────────────────────────────────────────────────────────────────────────────────────

const audioProviders = new WeakMap<ArrayBuffer, string>()
const spoken = new Map<string, ArrayBuffer>()
let current: { stop: () => void } | null = null
let turn = 0

export function hush() {
  turn += 1
  current?.stop()
  current = null
}

const pendingLines = new Map<string, Promise<ArrayBuffer | null>>()
function fetchLine(text: string, voice: StudioVoiceId) {
  const key = voice + ":" + text
  const pending = pendingLines.get(key)
  if (pending) return pending
  const request = requestLine(text, voice).finally(() => pendingLines.delete(key))
  pendingLines.set(key, request)
  return request
}

async function requestLine(text: string, voice: StudioVoiceId): Promise<ArrayBuffer | null> {
  const key = `${voice}:${text}`
  const kept = spoken.get(key)
  if (kept) return kept
  try {
    const response = await fetch("/api/visio/speak", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text, voice }), signal: AbortSignal.timeout(12_000) })
    if (!response.ok) return null
    const audio = await response.arrayBuffer()
    if (spoken.size > 40) spoken.delete(spoken.keys().next().value!)
    const provider = response.headers?.get?.("X-Visio-Voice")
    if (provider) audioProviders.set(audio, provider)
    spoken.set(key, audio)
    return audio
  } catch { return null }
}

/** Gets a line ready so it can be said without a pause. */
export function prepareLine(text: string, voice: StudioVoiceId) { void fetchLine(text, voice) }

/**
 * Says a line and resolves when it ends, or at once when muted, interrupted or unavailable.
 * With `bargeIn`, someone starting to talk cuts the line short, and their microphone is kept open
 * for the listening that follows.
 */
export async function say(text: string, { muted, voice, bargeIn = false, onPlayback, onFinish, prepared }: { prepared?: PreparedAudio; onFinish?: (reason: "Completed" | "Interrupted" | "Stopped") => void; onPlayback?: (provider?: string | null) => void; muted: boolean; voice: StudioVoiceId; bargeIn?: boolean }): Promise<void> {
  hush()
  if (muted) return
  if (!context) { onFinish?.("Stopped"); return }
  const mine = turn
  const ctx = context
  // Keep one interruption monitor across both sentences, including while audio is pending.
  const bus = bargeIn && ctx.createGain ? ctx.createGain() : null
  bus?.connect(ctx.destination)
  let interrupted = false
  const interrupt = () => { if (mine === turn) { interrupted = true; hush() } }
  const unwatch = bus ? watchForVoice(bus, interrupt) : () => {}
  let playback = false
  let completed = false
  let cancel!: () => void
  const cancelled = new Promise<null>(resolve => { cancel = () => resolve(null) })
  let active: AudioBufferSourceNode | undefined
  let abort: AbortController | undefined
  current = { stop() { abort?.abort(); cancel(); try { active?.stop() } catch { /* already ended */ } } }
  try {
    const key = voice + ":" + text
    if (text.length <= 400 && typeof ctx.createBuffer === "function" && typeof ctx.createGain === "function" && !spoken.has(key) && !pendingLines.has(key)) {
      abort = new AbortController()
      let refused = false
      try {
        completed = await playStream(ctx, bus ?? ctx.destination, text, voice,
          AbortSignal.any([abort.signal, AbortSignal.timeout(45000)]), provider => {
            playback = true
            onPlayback?.(provider)
          }, prepared, () => { refused = true })
      } catch {
        // A failed transport can use the buffered route only before any audio started.
      }
      if (refused || completed || playback || mine !== turn || abort.signal.aborted) return
      abort.abort()
    }
    const parts = speechParts(text)
    let firstProvider: string | undefined
    const decode = async (part: string) => {
      const audio = await fetchLine(part, voice)
      if (!audio || mine !== turn) return null
      if (!playback) firstProvider = audioProviders.get(audio)
      try { return await ctx.decodeAudioData(audio.slice(0)) } catch { return null }
    }
    let pending = decode(parts[0])
    for (let i = 0; i < parts.length; i++) {
      const buffer = await Promise.race([pending, cancelled])
      if (mine !== turn || !buffer) return
      if (i + 1 < parts.length) pending = decode(parts[i + 1])
      const source = ctx.createBufferSource()
      active = source
      source.buffer = buffer
      source.connect(bus ?? ctx.destination)
      const off = bargeIn && !bus ? watchForVoice(source, interrupt) : () => {}
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        const ended = new Promise<boolean>(resolve => {
          source.onended = () => resolve(mine === turn)
          timer = setTimeout(() => resolve(false), buffer.duration * 1000 + 1500)
        })
        source.start()
        if (!playback && ctx.state === "running") { playback = true; onPlayback?.(firstProvider) }
        if (!await Promise.race([ended, cancelled]) || mine !== turn) return
      } finally {
        clearTimeout(timer)
        off()
        try { source.disconnect() } catch { /* detached */ }
      }
    }
    completed = true
  } catch { /* the complete reply is also on screen */ }
  finally {
    unwatch()
    bus?.disconnect()
    if (mine === turn) current = null
    onFinish?.(completed ? "Completed" : interrupted ? "Interrupted" : "Stopped")
  }
}

// The speech API accepts 400 UTF-16 code units. Keep long replies in order.
export function speechParts(text: string) {
  if (text.length > 400) {
    const chunks: string[] = []
    let remaining = text.trim()
    while (remaining.length > 400) {
      const prefix = remaining.slice(0, 400)
      const boundary = prefix.search(/\s+\S*$/u)
      const cut = boundary >= 200 ? boundary : /[\uD800-\uDBFF]$/.test(prefix) ? 399 : 400
      chunks.push(remaining.slice(0, cut).trim())
      remaining = remaining.slice(cut).trimStart()
    }
    if (remaining) chunks.push(remaining)
    return chunks
  }
  if (text.length >= 125) {
    const match = /^(.{28,145}?[.!?])\s+(?=\p{Lu})/u.exec(text)
    if (match && !/\b(?:Dr|Mr|Ms|Mrs|e\.g|i\.e|[A-Z])\.$/.test(match[1]) && text.length - match[0].length >= 25)
      return [match[1], text.slice(match[0].length)]
  }
  return [text]
}

// ── Hearing someone over Visio's own voice ───────────────────────────────────────────────────────

const MIC = { audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }
/** A microphone already open from an interruption, handed to the listening that follows. */
let warm: { stream: MediaStream; at: number; dispose: () => void } | null = null
let warmTimer: ReturnType<typeof setTimeout> | undefined
export function releaseWarmMic() {
  takeWarmMic()?.dispose()
}

function takeWarmMic() {
  clearTimeout(warmTimer)
  const kept = warm
  warm = null
  if (kept && performance.now() - kept.at < 3_000 && kept.stream.getAudioTracks().every((track) => track.readyState === "live")) return kept
  kept?.dispose()
  return null
}

/** Never asks for the microphone just to listen for an interruption: only uses one already allowed. */
async function micAllowed() {
  try { return (await navigator.permissions?.query({ name: "microphone" as PermissionName }))?.state === "granted" } catch { return false }
}

const rms = (samples: Float32Array) => Math.sqrt(samples.reduce((sum, v) => sum + v * v, 0) / samples.length)

function watchForVoice(output: AudioNode, onVoice: () => void): () => void {
  let over = false
  let stream: MediaStream | null = null
  let timer: ReturnType<typeof setInterval> | undefined
  // The detector needs 200 ms of speech. Keep a short local delay so the
  // recorder inherits the start of the word, including a short "stop".
  let delayed: MediaStreamAudioDestinationNode | undefined
  let delay: DelayNode | undefined
  const unhook: (() => void)[] = []
  const finish = (keep: boolean) => {
    if (over) return
    over = true
    clearInterval(timer)
    unhook.forEach((undo) => { try { undo() } catch { /* already gone */ } })
    if (!stream) return
    const input = stream
    const dispose = () => {
      delay?.disconnect()
      delayed?.stream.getTracks().forEach(track => track.stop())
      input.getTracks().forEach(track => track.stop())
    }
    if (keep) {
      releaseWarmMic()
      warm = { stream: delayed?.stream ?? input, at: performance.now(), dispose }
      warmTimer = setTimeout(releaseWarmMic, 3000)
    }
    else dispose()
  }
  void (async () => {
    if (!context || !navigator.mediaDevices?.getUserMedia || !(await micAllowed()) || over) return
    try { stream = await navigator.mediaDevices.getUserMedia(MIC) } catch { return }
    if (over || !context) { stream.getTracks().forEach((track) => track.stop()); return }
    const played = context.createAnalyser(), heard = context.createAnalyser()
    played.fftSize = heard.fftSize = 1024
    const mic = context.createMediaStreamSource(stream)
    output.connect(played)
    mic.connect(heard)
    try {
      delay = context.createDelay(1)
      delay.delayTime.value = 0.35
      const destination = context.createMediaStreamDestination()
      delay.connect(destination)
      mic.connect(delay)
      delayed = destination
    } catch { delay?.disconnect() }
    unhook.push(() => mic.disconnect(heard), () => output.disconnect(played))
    const out = new Float32Array(1024), inp = new Float32Array(1024)
    const talking = bargeInDetector({ frameMs: 50 })
    timer = setInterval(() => {
      played.getFloatTimeDomainData(out)
      heard.getFloatTimeDomainData(inp)
      if (talking(rms(out), rms(inp))) { finish(true); onVoice() }
    }, 50)
  })().catch(() => finish(false))
  return () => finish(false)
}

// ── Listening ────────────────────────────────────────────────────────────────────────────────────

const wordsHeader = (words: string[] = []): Record<string, string> => (words.length ? { "X-Visio-Words": encodeURIComponent(words.join("|")).slice(0, 900) } : {})

/** Retry a brief once on a transient transport fault. Never replay a confirmation. */
export async function transcribeTurn(audio: Blob, signal: AbortSignal, onRetry?: () => void, about = "", words: string[] = [], backup = false): Promise<Heard> {
  const errors = { 401: "session", 402: "quota", 403: "access", 413: "format", 415: "format", 429: "limit" } as const
  for (let attempt = 0; attempt < 2; attempt++) {
    if (signal.aborted) return { error: "busy" }
    try {
      const response = await fetch("/api/visio/listen", {
        method: "POST", headers: { "Content-Type": audio.type, ...(backup ? { "X-Visio-Backup": "elevenlabs" } : {}), ...(about ? { "X-Visio-Audio": about } : {}), ...wordsHeader(words) }, body: audio,
        signal: AbortSignal.any([signal, AbortSignal.timeout(40_000)]),
      })
      if (response.ok) {
        const body = await response.json().catch(() => null)
        if (typeof body?.text !== "string") return { error: "busy" }
        const text = body.text.trim()
        return text ? { text, ...(body.backup === true ? { backup:true } : {}), ...(body.unsure === true ? { unsure: true } : {}) } : { error: "silent" }
      }
      if (response.status in errors) return { error: errors[response.status as keyof typeof errors] }
      if (![502, 504].includes(response.status)) return { error: "busy" }
    } catch (error) {
      if (navigator.onLine === false) return { error: "offline" }
      if (signal.aborted || (error instanceof Error && error.name === "TimeoutError")) return { error: "busy" }
    }
    if (attempt || !onRetry || signal.aborted) break
    onRetry()
    await new Promise<void>(resolve => setTimeout(resolve, 450))
  }
  return { error: "busy" }
}

const MAX_LISTEN_MS = longestTurn("request")
const NO_SPEECH_MS = 7_000
const MIN_SPEECH_MS = 180
/** How often a request's words so far are shown while someone is still talking. */
const PEEK_EVERY_MS = 1_500
/** A pause this long may be the end, so its words are read now instead of after the turn ends. */
const READ_AHEAD_MS = 450
/** In a noisy room, the words are read this long after the person's own voice was last heard. */
const READ_OWN_MS = 800
/** A voice barely above the room is easily missed, so a silence there must last longer to be believed. */
const UNSURE_VOICE_MS = 3_500
/** Without a level meter the words themselves show when someone has finished, so they are read often. */
const PEEK_UNMETERED_MS = 1_300
/** Small noises make many short pauses. This many reads may overlap, and none is thrown away for a newer one. */
const MAX_READS = 2

export function listen(mode: ListenMode, listener: Listener): Ears {
  return mode === "studio" ? listenStudio(listener) : listenBrowser(listener)
}

/** Records until the person stops talking, then has it transcribed. */
function listenStudio({ onInterim, onLevel, onThinking, onDone, onReady, onRetry, backup, manual, conversational, realtime, quick, onVerified, onResume, onCaptureEnd, onCountdown, onRemaining, sensitivity, extraPause = false, kind = "request", words = [] }: Listener): Ears {
  let over = false
  let stream: MediaStream | null = null
  let recorder: MediaRecorder | null = null
  let timer: ReturnType<typeof setInterval> | undefined
  let inherited: ReturnType<typeof takeWarmMic> = null
  let meter: AudioNode | null = null
  // A browser can leave the permission prompt unanswered indefinitely.
  let permissionTimer: ReturnType<typeof setTimeout> | undefined
  const upload = new AbortController()
  let streamed = false
  let live: ReturnType<typeof liveCaptions> | undefined
  const release = () => {
    live?.close()
    clearTimeout(permissionTimer)
    clearInterval(timer)
    meter?.disconnect()
    if (inherited) inherited.dispose()
    else stream?.getTracks().forEach((track) => track.stop())
    onLevel(0)
  }
  const done = (heard: Heard) => { if (over) return; over = true; release(); onDone(inherited && kind === "answer" && "text" in heard ? { ...heard, overlapping: true } : heard) }
  let send = false, atLimit = false
  /** The whole recording's words, when a pause already had them read. */
  let ready = "", readyUnsure = false
  let pausedText = ""
  const normalize = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "")
  // A name can be wrong even when the surrounding sentence is very confident.
  // Never substitute a brand. Let the creator correct conflicting complete reads.
  function disputedAd(text: string) {
    const isAd = /\b(?:ad|ugc|commercial|advertisement)\b/i
    return isAd.test(pausedText) && isAd.test(text) &&
      adEssentials(pausedText) !== adEssentials(text)
  }
  const chat = conversational && kind === "request"
  const silenceLimit = chat ? 18000 : NO_SPEECH_MS
  const delay = (text: string) => chat ? conversationDelay(extraPause, quick, text) : turnDelay(kind, text, extraPause)
  const voice = speechMeter(sensitivity)
  let metered = false, startedAt = 0
  /** Loudness and length only, so the server can say why a recording had no words in it. */
  const soundFacts = () => `ms=${Math.round(performance.now() - startedAt)};speech=${Math.round(voice.speechMs)};peak=${voice.peak.toFixed(4)};metered=${metered ? 1 : 0}`
  let lastVoice: number | null = null, firstVoice: number | null = null, firstWordsMs: number | undefined
  const stop = (withSpeech: boolean, known = "", reason: StopReason = "Automatic") => {
    if (!recorder || recorder.state === "inactive") return
    clearInterval(timer)
    if (withSpeech) onCaptureEnd?.({ reason: atLimit ? "Time limit" : reason,
      lastVoice: reason === "Automatic" || reason === "Tapped" ? lastVoice : null,
      captions: streamed ? "Live stream" : realtime ? "Fallback" : "Recorder",
      ...(live?.diagnostics() ?? (realtime && chat ? { rtc: "Unsupported" as const } : {})),
      firstWordsMs, stopped: performance.now(), prepared: Boolean(known) })
    live?.close()
    ready = known
    send = withSpeech
    recorder.stop()
  }

  void (async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") return done({ error: "unavailable" })
    try {
      permissionTimer = setTimeout(() => done({ error: "unavailable" }), 12_000)
      inherited = takeWarmMic()
      stream = inherited?.stream ?? await navigator.mediaDevices.getUserMedia(MIC)
    } catch (error) {
      const name = error instanceof DOMException ? error.name : ""
      if (name === "NotFoundError") return done({ error: "device" })
      if (name === "NotReadableError" || name === "AbortError") return done({ error: "inUse" })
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
      let arrived: (() => void) | null = null
      recorder.ondataavailable = (event) => { if (event.data.size) parts.push(event.data); arrived?.() }
      // The recorder hands sound over every quarter second; without this an early read misses the last of it.
      const upToNow = () => recorder?.state === "recording" && typeof recorder.requestData === "function"
        ? new Promise<void>((resolve) => { arrived = resolve; setTimeout(resolve, 150); recorder!.requestData() }).finally(() => { arrived = null })
        : null
      recorder.onerror = () => done({ error: "unavailable" })
      // A removed headset can stop MediaRecorder without producing a usable turn.
      stream.getAudioTracks?.().forEach(track => track.addEventListener?.("ended", () => {
        if (!over && !send && recorder?.state === "recording") {
          upload.abort()
          done({ error: "device", ...(kind === "request" && soFar ? { partial: soFar } : {}) })
        }
      }, { once: true }))
      recorder.onstop = async () => {
        if (over) return
        release()
        if (!send) return done({ error: metered && voice.tooQuiet ? "quiet" : "silent" })
        onThinking()
        if (ready) { upload.abort(); return done({ text: ready, ...(readyUnsure ? { unsure: true } : {}) }) }
        const audio = new Blob(parts, { type: recorder!.mimeType || type || "audio/webm" })
        const result = await transcribeTurn(audio, upload.signal, kind === "request" ? onRetry : undefined, soundFacts(), words, backup && kind === "request")
        // A second pass can only offer an editable draft. Never retry spoken approvals.
        if (!over && kind === "request" && "error" in result && result.error === "silent" &&
            !soFar && voice.speechMs >= MIN_SPEECH_MS && !voice.tooQuiet && context) {
          try {
            const decoded = await context.decodeAudioData(await audio.arrayBuffer())
            if (over || decoded.duration > 46) return done(result)
            const offline = new OfflineAudioContext(1, Math.ceil(decoded.duration * 16000), 16000)
            const source = offline.createBufferSource()
            source.buffer = decoded
            source.connect(offline.destination)
            source.start()
            const wav = recoveryWav((await offline.startRendering()).getChannelData(0))
            if (wav && !over) {
              const retry = await transcribeTurn(new Blob([wav], { type: "audio/wav" }), upload.signal, undefined, "", words)
              if ("text" in retry) return done({ error: "silent", partial: retry.text })
            }
          } catch { /* Some browsers cannot decode their own recorder format. */ }
        }
        if ("error" in result && result.error === "silent" && metered && voice.tooQuiet) result.error = "quiet"
        if ("error" in result && kind === "request" && soFar) result.partial = soFar
        if (chat && "text" in result && disputedAd(result.text)) result.unsure = true
        if (atLimit && "text" in result) result.atLimit = true
        done(result)
      }

      unlockSound()
      let analyser: AnalyserNode | undefined
      try {
        analyser = context?.createAnalyser()
        if (context && analyser) {
          // About 40 ms, enough for two waves of a deep voice.
          analyser.fftSize = (context.sampleRate || 48_000) > 32_000 ? 2048 : 1024
          meter = context.createMediaStreamSource(stream)
          meter.connect(analyser)
        }
      } catch {
        // A working recorder can still use the transcript-based silence detector.
        analyser = undefined
        meter?.disconnect()
        meter = null
      }
      const samples = new Float32Array(analyser?.fftSize ?? 1024)
      let captionAt = -Infinity
      if (chat && realtime && typeof RTCPeerConnection !== "undefined") {
        live = liveCaptions(stream, text => {
          if (over || recorder?.state !== "recording") return
          captionAt = performance.now()
          streamed = true
          if (settled === quietSince || soFar.length > text.length) return
          if (firstVoice != null) firstWordsMs ??= performance.now() - firstVoice
          onInterim(text)
        })
      }
      const started = performance.now()
      const longest = longestTurn(kind)
      // The words so far: shown while someone talks, and a hint that they're mid-sentence.
      let soFar = "", lastPeek = started, quietSince = started
      let reading = 0, newest = 0
      // When sound last came back after a pause, and a finished turn's second look at whether it's a voice.
      let resumed = started
      let ending: { at: number; since: number } | null = null
      // Which silence was read ahead, and which one's words arrived. A new word starts a new silence.
      let asked = -1, settled = -1
      let countdown = 0, verifiedAt = -1, checkedAt = -1
      // Read the final transcript during silence, rejecting shortened or uncertain results.
      // A new syllable invalidates both, including requests still in flight.
      // Something soft was said after the early read, so its words may be missing the last one.
      let trailed = false
      // The same for the person's own voice, which other sounds in the room can't keep going.
      let personAt = started, personBack = started, askedOwn = -1, settledOwn = -1, ownWords = "", ownUnsure = false
      /** The browser can switch its sound engine off (a call, a headset connecting); then nothing hears the silence. */
      let hearing = false, nudged = started
      const finished = wordsStopped()
      let unchanged = "", unchangedSince = 0, matchingReads = 0
      let committedAt = -1, lastPitch = -Infinity
      // A word takes a moment to be heard, so sound from just before a reading may not be in its words yet.
      const soundSince = (at: number) => resumed > at - 500 && performance.now() - quietSince < 150
      let pauseInterim = false
      const peek = async (silence = -1, verify = false) => {
        if (pauseInterim) return
        reading++
        const at = lastPeek = performance.now(), voiceAt = personAt
        try {
          const flushed = upToNow()
          if (flushed) await flushed
          if (over) return
          const audio = new Blob(parts, { type: recorder!.mimeType || type || "audio/webm" })
          const response = await fetch(verify ? "/api/visio/listen" : "/api/visio/listen?interim=1", { method: "POST", headers: { "Content-Type": audio.type, ...wordsHeader(words) }, body: audio, signal: AbortSignal.any([upload.signal, AbortSignal.timeout(8_000)]) })
          // Stop speculative uploads during throttling, but keep recording for one final request.
          if (response.status === 503 || response.status === 429) pauseInterim = true
          // A provider credit failure applies to the whole turn. Never submit an interim guess.
          if (response.status === 402 && !over && recorder?.state === "recording") {
            if (backup && kind === "request") { pauseInterim = true; return }
            upload.abort()
            return done({ error: "quota", ...(soFar ? { partial: soFar } : {}) })
          }
          const body = (await response.json().catch(() => ({}))) as { text?: string; unsure?: boolean }
          if (!response.ok || !body.text || over || at < newest || recorder?.state !== "recording") return
          if (chat && silence === quietSince && flushed && !trailed) {
            if (!verify) pausedText = body.text
            else if (settled === silence && pausedText && !readyUnsure && !body.unsure) {
              const sameWords = normalize(body.text) === normalize(pausedText)
              if (sameWords || body.text.trim().length >= pausedText.trim().length) {
                verifiedAt = silence
                if (disputedAd(body.text)) body.unsure = true
                if (!manual && sameWords) onVerified?.(body.text)
              }
            }
          }
          newest = at
          soFar = body.text
          if (firstVoice != null) firstWordsMs ??= performance.now() - firstVoice
          onInterim(body.text)
          if (silence === quietSince) { settled = silence; readyUnsure = body.unsure === true }
          if (at - voiceAt >= READ_AHEAD_MS - 60 && voiceAt === personAt) { settledOwn = voiceAt; ownWords = body.text; ownUnsure = body.unsure === true }
          // Someone talking adds a few words a second, so the same words twice over means they have stopped.
          const full = delay(body.text)
          // Over a TV or music that keeps sounding like a voice, readings are far apart and they had stopped
          // before the first one, so a finished sentence needs less. Anywhere else the full gap counts.
          const patience = !chat && metered && performance.now() - personAt < READ_AHEAD_MS && performance.now() - quietSince < READ_AHEAD_MS && performance.now() - Math.max(resumed, personBack) > full && !unfinished(body.text) ? full - 1_100 : full
          // An overlapping read can repeat old words just as a new phrase begins.
          // With a working meter only the live silence checks may close a chat turn.
          if (chat && hearing) {
            // A fan can keep the level meter active. Require stable words and no
            // renewed voice before falling back to a full recording.
            // Intermittent background sound can repeatedly reset both amplitude clocks.
            // Require independent, identical full-prefix reads and a fresh final pass.
            const key = body.text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()
            if (body.unsure || !key || key !== unchanged) {
              unchanged = body.unsure ? "" : key
              unchangedSince = at
              matchingReads = 1
            } else matchingReads++
            const stable = matchingReads >= 3 && at - unchangedSince >= full &&
              at - captionAt >= full && performance.now() - lastPitch >= 800 &&
              !unfinished(body.text)
            const continuous = silence < 0 && finished(body.text, at, full) &&
              at - Math.max(resumed, personBack, captionAt) >= full
            if (!manual && !body.unsure && (stable || continuous) &&
                performance.now() - quietSince < READ_AHEAD_MS) stop(true, "", "Noise fallback")
            return
          }
          if (!finished(body.text, at, patience) || manual) return
          // They may have started again since this was recorded. A bump is over in a moment, a voice isn't.
          if (soundSince(at)) ending = { at: performance.now() + 300, since: at }
          else { readyUnsure = body.unsure === true; stop(true, chat || trailed ? "" : body.text, "Transcript fallback") }
        } catch { /* the final transcript still comes */ } finally { reading-- }
      }
      startedAt = started
      let last = started
      let remaining = -1
      recorder.start(250)
      onReady?.()
      timer = setInterval(() => {
        const now = performance.now()
        const left = Math.max(0, Math.ceil((longest - (now - started)) / 1000))
        if (remaining !== left) { remaining = left; onRemaining?.(left) }
        const step = now - last
        last = now
        const running = Boolean(analyser) && context?.state === "running"
        if (running) analyser!.getFloatTimeDomainData(samples)
        // A dead engine gives perfect zeros; even a silent room never does for long.
        if (running && samples.some((v) => v !== 0)) hearing = true
        else if (!running) hearing = false
        if (context && !running && now - nudged >= 1_000) { nudged = now; void context.resume?.()?.catch?.(() => {}) }
        if (running && (hearing || now - started < 2_500)) {
          const loud = Math.sqrt(samples.reduce((sum, v) => sum + v * v, 0) / samples.length)
          metered = true
          const pitched = loud > 0.002 && hasPitch(samples, context!.sampleRate || 48_000)
          const talking = voice.add(loud, step, pitched)
          if (pitched && (voice.person || voice.trailing)) lastPitch = now
          if (voice.person) {
            // A voice after a second of none is this person adding something, not a TV carrying on.
            if (now - personAt >= 1_000) personBack = now
            personAt = now
          }
          if (talking || (chat && (voice.person || voice.trailing))) {
            if (chat) {
              pausedText = ""
              live?.activity()
              ending = null
              if (verifiedAt !== -1) onResume?.()
              verifiedAt = -1
            }
            if (now - quietSince >= READ_AHEAD_MS) resumed = now
            firstVoice ??= now
            lastVoice = quietSince = now
          }
          const speechMs = voice.speechMs
          onLevel(Math.min(1, loud * 9))
          if (!manual && ending && now >= ending.at) {
            const { since } = ending
            ending = null
            if (!soundSince(since)) return stop(true)
          }
          const silence = now - quietSince
          const known = settled === quietSince ? soFar : ""
          if (asked === quietSince && silence > READ_AHEAD_MS + 180 && voice.trailing) trailed = true
          // Words on their way decide whether this was mid-sentence, so give them a moment.
          const natural = delay(known), wait = voice.noisy && kind === "request" ? Math.max(natural, 2_600) : natural
          // A caption boundary is independent of submitting the recording.
          if (chat && speechMs >= MIN_SPEECH_MS && silence >= 900 && committedAt !== quietSince) {
            committedAt = quietSince
            live?.commit()
          }
          if (chat && !manual && speechMs >= MIN_SPEECH_MS) {
            const left = silence < 500 ? 0 : Math.max(0, Math.ceil((wait - silence) / 1000))
            if (left !== countdown) { countdown = left; onCountdown?.(left) }
            if (silence >= 1400 && silence < wait - 500 && known && !trailed &&
                checkedAt !== quietSince && !reading && !readyUnsure) {
              checkedAt = quietSince
              void peek(quietSince, true)
            }
          }
          const waiting = !known && reading > 0
          // Starting to speak again right at the end of the gap, softly at first: let it become a word.
          const starting = voice.trailing && silence < wait + 700
          if (!manual && !starting && speechMs >= MIN_SPEECH_MS && (voice.known || silence >= UNSURE_VOICE_MS) && silence >= (waiting ? Math.max(wait, WORDS_WAIT_MS) : wait) && now - personAt >= (chat ? wait : Math.min(wait, 1_000))) return stop(true, trailed || (chat && verifiedAt !== quietSince) ? "" : known)
          // Noise, music or a TV carries on, but the person has stopped.
          const alone = now - personAt, own = settledOwn === personAt ? ownWords : quietSince - personAt < 200 ? known : ""
          // Its words are on their way: a moment more saves reading everything again.
          const due = !own && kind === "request" && askedOwn === personAt && reading > 0
          const personalWait = ownVoiceDelay(kind, own || soFar, extraPause, voice.noisy)
          if (!manual && !chat && voice.known && alone >= personalWait + (due ? 500 : 0)) {
            if (own && settledOwn === personAt) readyUnsure = ownUnsure
            return stop(true, trailed && settledOwn !== personAt ? "" : own)
          }
          if (!chat && kind === "request" && speechMs >= MIN_SPEECH_MS && voice.known && !manual && alone >= READ_OWN_MS && askedOwn !== personAt && !(asked === quietSince && quietSince - personAt < 200) && reading <= MAX_READS) { askedOwn = personAt; void peek() }
          if (kind === "request" && speechMs >= MIN_SPEECH_MS) {
            if (!manual && silence >= READ_AHEAD_MS && asked !== quietSince &&
                (!chat || lastPeek === started || now - lastPeek >= 350)) {
              if (reading < MAX_READS) { asked = quietSince; trailed = false; void peek(quietSince) }
            } else if ((!live?.showing() || now - captionAt >= PEEK_EVERY_MS) && speechMs >= 800 && reading < (chat ? 1 : MAX_READS) && (manual || !silence) && now - lastPeek >= PEEK_EVERY_MS && quietSince > lastPeek) void peek()
          }
          if (!manual && speechMs < MIN_SPEECH_MS && now - started >= silenceLimit) return stop(false)
        }
        else if (kind === "request" && !manual && reading < MAX_READS && now - lastPeek >= PEEK_UNMETERED_MS) {
          // Can't hear the silence, so watch the words: nothing new means they have finished.
          if (!soFar && now - started >= silenceLimit + 3_000) return stop(true)
          void peek()
        }
        // An answer without a level meter ends at its limit, or on a tap.
        if (now - started >= longest) {
          atLimit = true
          stop(manual || !hearing || voice.speechMs >= MIN_SPEECH_MS)
        }
      }, 60)
    } catch { done({ error: "unavailable" }) }
  })()

  return {
    hold: () => { manual = true },
    cancel: () => { over = true; upload.abort(); release(); try { if (recorder && recorder.state !== "inactive") recorder.stop() } catch { /* already stopped */ } },
    finish: () => recorder ? stop(true, "", "Tapped") : done({ error: "unavailable" }),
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

function listenBrowser({ onInterim, onDone, onReady }: Listener): Ears {
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition }
  const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition
  releaseWarmMic()
  if (!Ctor) { onDone({ error: "unavailable" }); return { cancel: () => {}, finish: () => {} } }
  let over = false
  const done = (heard: Heard) => {
    if (over) return
    over = true
    clearTimeout(timer)
    onDone(heard)
  }
  let rec: Recognition
  try { rec = new Ctor() } catch {
    onDone({ error: "unavailable" })
    return { cancel: () => {}, finish: () => {} }
  }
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
  try { rec.start(); onReady?.() } catch { done({ error: "unavailable" }) }
  return { cancel, finish: () => rec.stop?.() }
}
