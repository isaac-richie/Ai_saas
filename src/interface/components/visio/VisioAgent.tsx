"use client"

import { useCallback, useEffect, useImperativeHandle, useRef, useState, useSyncExternalStore, type Ref } from "react"
import { createPortal } from "react-dom"
import { GearSix, Microphone, PaperPlaneTilt, Pause, Play, SpeakerHigh, SpeakerSlash, X } from "@phosphor-icons/react"
import { cleanAgentName, parseVisioAnswer, parseVisioCommand, type VisioCommand } from "@/core/services/visio/command"
import { STUDIO_VOICES, type StudioVoiceId } from "@/core/config/voices"
import { useStoredValue } from "@/interface/hooks/use-stored-value"
import { Stage, VisioStopped, type CursorState } from "./stage"
import { hush, listen, prepareLine, say, unlockSound, type Ears, type ListenMode } from "./speech"
import styles from "./visio.module.css"

type FastVideo = Extract<VisioCommand, { kind: "fast_video" }>
type Phase = "closed" | "ask" | "listening" | "working" | "confirm" | "finishing" | "done"

export type VisioShow = {
  /** Works the page up to the paid step and returns what to ask before it. */
  prepare: (stage: Stage, command: FastVideo, narrate: (line: string) => void) => Promise<string>
  /** Runs only after a clear yes. Returns the closing line and the clip to show. */
  finish: (stage: Stage, narrate: (line: string) => void) => Promise<{ line: string } & Partial<Clip>>
}
type Clip = { video: string; note: string }

/** Something the person can act on; its message is shown as it is. */
export class VisioProblem extends Error {}

export type VisioHandle = {
  /** Gives news later on. False while Visio is busy with something else. */
  tell: (line: string, clip?: Clip) => boolean
}

const HEARD_ERROR = {
  unavailable: "I can't listen in this browser. Type it instead.",
  blocked: "The microphone is blocked. Allow it in your browser, or type it instead.",
  silent: "I didn't catch that. Tap the microphone to try again, or type it.",
  busy: "I couldn't hear that just now. Tap the microphone to try again, or type it.",
}
const readVoice = (raw: string) => STUDIO_VOICES.find((voice) => voice.id === raw)?.id ?? null
const readFlag = (raw: string) => raw === "true"
/** Shapes are written as numbers but said as words. */
const aloud = (line: string) => line.replace(/\b16:9\b/g, "widescreen").replace(/\b9:16\b/g, "vertical").replace(/\b1:1\b/g, "square")

export function VisioAgent({ show, idea, listenWith = "studio", ref }: { show: VisioShow; /** An example request, without the greeting. */ idea: string; listenWith?: ListenMode; ref?: Ref<VisioHandle> }) {
  const [name, setName] = useStoredValue<string>("visiowave.visio.name", "Visio", cleanAgentName)
  const [voice, setVoice] = useStoredValue<StudioVoiceId>("visiowave.visio.voice", "stefanie", readVoice)
  const [muted, setMuted] = useStoredValue<boolean>("visiowave.visio.muted", false, readFlag)
  const [settings, setSettings] = useState(false)
  const [nameDraft, setNameDraft] = useState("")
  /** Waiting for a spoken "go". */
  const [hearing, setHearing] = useState(false)
  // The portal needs document.body, so the server renders nothing.
  const mounted = useSyncExternalStore(() => () => {}, () => true, () => false)
  const [phase, setPhase] = useState<Phase>("closed")
  const [line, setLine] = useState("")
  const [heard, setHeard] = useState("")
  const [draft, setDraft] = useState("")
  const [paused, setPaused] = useState(false)
  const [cursor, setCursor] = useState<CursorState>({ x: 0, y: 0, visible: false, pressing: false })
  const [glow, setGlow] = useState<DOMRect | null>(null)
  const [result, setResult] = useState<Clip | null>(null)
  const stage = useRef<Stage | null>(null)
  const ears = useRef<Ears | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const orb = useRef<HTMLButtonElement>(null)
  // Long-running steps read the latest choice, not the one from when they began.
  const sound = useRef({ muted, voice })
  useEffect(() => { sound.current = { muted, voice } }, [muted, voice])
  // Voice requests get a voice confirmation; typed ones use the buttons.
  const byVoice = useRef(false)
  const finishing = useRef(false)

  const speak = useCallback((text: string) => say(aloud(text), sound.current), [])
  const quiet = useCallback(() => { ears.current?.cancel(); ears.current = null; setHearing(false); hush() }, [])
  const level = useCallback((value: number) => root.current?.style.setProperty("--level", value.toFixed(2)), [])

  useEffect(() => {
    return () => { stage.current?.stop(); ears.current?.cancel(); hush() }
  }, [])

  const reset = useCallback((next: Phase, message = "") => {
    quiet()
    if (next === "done") stage.current?.stop()
    else stage.current?.cancel()
    stage.current = null
    setPaused(false)
    setGlow(null)
    setCursor((c) => ({ ...c, visible: false, pressing: false }))
    setPhase(next)
    setLine(message)
  }, [quiet])

  useImperativeHandle(ref, () => ({
    tell(message, clip) {
      if (phase !== "closed" && phase !== "done" && phase !== "ask") return false
      setPhase("done")
      setSettings(false)
      setLine(message)
      setResult(clip ?? null)
      void speak(message)
      return true
    },
  }), [phase, speak])

  const pause = useCallback((on: boolean) => {
    stage.current?.setPaused(on)
    setPaused(on)
    if (on) hush()
  }, [])

  const working = phase === "working" || phase === "finishing"

  // The person always wins: a real click, scroll or key on the page pauses Visio.
  useEffect(() => {
    if (!working) return
    const onHand = (event: Event) => {
      if (!event.isTrusted || (event.target as Element | null)?.closest?.("[data-visio]")) return
      pause(true)
    }
    const onKey = (event: KeyboardEvent) => {
      if (!event.isTrusted) return
      if (event.key === "Escape") reset("ask", "Stopped. What should I make instead?")
      // Shortcuts such as a screenshot aren't someone taking over the page.
      else if (!event.metaKey && !event.ctrlKey && !event.altKey && event.key !== "Shift") onHand(event)
    }
    window.addEventListener("pointerdown", onHand, true)
    window.addEventListener("wheel", onHand, { capture: true, passive: true })
    window.addEventListener("keydown", onKey, true)
    return () => {
      window.removeEventListener("pointerdown", onHand, true)
      window.removeEventListener("wheel", onHand, true)
      window.removeEventListener("keydown", onKey, true)
    }
  }, [working, pause, reset])

  const failed = (error: unknown, mine: Stage) => {
    if (error instanceof VisioStopped || stage.current !== mine) return
    const known = error instanceof VisioProblem
    if (!known) console.error(error)
    const message = known ? error.message : "I got stuck on this page. Check My videos before trying again."
    reset("ask", message)
    void speak(message)
  }

  async function finish() {
    const mine = stage.current
    if (!mine) return
    finishing.current = true
    quiet()
    setPhase("finishing")
    try {
      const end = await show.finish(mine, setLine)
      if (stage.current !== mine) return
      reset("done", end.line)
      setResult(end.video ? { video: end.video, note: end.note ?? "" } : null)
      void speak(end.line)
    } catch (error) { failed(error, mine) }
  }

  function answer(text: string, mine: Stage, tries: number) {
    const reply = parseVisioAnswer(text)
    if (reply === "go") void finish()
    else if (reply === "stop") decline()
    else {
      setLine(`I heard “${text}”. Say “go” or “stop”, or use the buttons.`)
      void askAgain(mine, tries)
    }
  }

  function decline() {
    const message = "Okay, I won't make it. What should I change?"
    reset("ask", message)
    void speak(message)
  }

  async function askAgain(mine: Stage, tries: number) {
    if (tries >= 2) return
    await speak("Say go, or stop.")
    hearAnswer(mine, tries + 1)
  }

  function hearAnswer(mine: Stage, tries = 0) {
    if (stage.current !== mine) return
    setHearing(true)
    ears.current = listen(listenWith, {
      onInterim: () => {}, onLevel: level, onThinking: () => setHearing(false),
      onDone: (reply) => {
        if (stage.current !== mine) return
        setHearing(false)
        // Silence is never an answer; the buttons stay.
        if ("text" in reply) answer(reply.text, mine, tries)
      },
    })
  }

  async function run(text: string) {
    quiet()
    setHeard(text)
    setResult(null)
    setSettings(false)
    const command = parseVisioCommand(text, name)
    if (command.kind !== "fast_video") {
      const message = command.kind === "unsupported"
        ? `I can't make ${command.tool} yet. Ask me for a quick video.`
        : "Tell me what the video should show."
      setPhase("ask")
      setLine(message)
      void speak(message)
      return
    }
    stage.current?.cancel()
    const rect = orb.current?.getBoundingClientRect()
    const mine = new Stage(
      rect ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : { x: innerWidth - 60, y: innerHeight - 60 },
      matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.classList.contains("motion-reduce-user"),
      (next) => { if (stage.current === mine) setCursor(next) },
      (next) => { if (stage.current === mine) setGlow(next) },
    )
    stage.current = mine
    finishing.current = false
    setDraft("")
    setPhase("working")
    void speak("On it.")
    try {
      const question = await show.prepare(mine, command, setLine)
      if (stage.current !== mine) return
      setLine(question)
      setPhase("confirm")
      await speak(question)
      // Listen only once Visio has stopped talking, or it hears itself. A tap on Go may have come first.
      if (byVoice.current && !finishing.current) hearAnswer(mine)
    } catch (error) { failed(error, mine) }
  }

  function startListening() {
    reset("listening", "Listening…")
    setHeard("")
    setResult(null)
    setSettings(false)
    unlockSound()
    // Said straight after the request, so have it ready.
    if (!muted) prepareLine("On it.", voice)
    ears.current = listen(listenWith, {
      onInterim: setHeard, onLevel: level, onThinking: () => setLine("Got it…"),
      onDone: (reply) => {
        if ("text" in reply) { byVoice.current = true; void run(reply.text) }
        else { setPhase("ask"); setLine(HEARD_ERROR[reply.error]) }
      },
    })
  }

  function submit(text: string) {
    if (!text.trim()) return
    unlockSound()
    byVoice.current = false
    void run(text)
  }

  if (!mounted) return null
  const open = phase !== "closed"
  const example = `Hey ${name}, ${idea}`
  const canSet = phase === "ask" || phase === "done"
  const iconButton = "grid size-10 shrink-0 place-items-center rounded-full text-[#cfc9b8] transition-colors hover:bg-white/[0.07] hover:text-white"

  return createPortal(
    <div ref={root} data-visio className={styles.root}>
      {glow ? <div aria-hidden className={styles.glow} style={{ left: glow.left - 6, top: glow.top - 6, width: glow.width + 12, height: glow.height + 12 }} /> : null}

      {open ? (
        <section aria-label={name} className={styles.panel} data-working={working || phase === "confirm" ? "true" : undefined}>
          <div className="flex items-center gap-1">
            <p className="mr-auto text-[13px] font-medium text-gold-200">{name}</p>
            {working ? <button type="button" className={iconButton} onClick={() => pause(!paused)} aria-label={paused ? "Carry on" : "Pause"}>{paused ? <Play className="size-4" weight="fill" /> : <Pause className="size-4" weight="fill" />}</button> : null}
            {canSet ? <button type="button" className={iconButton} aria-expanded={settings} aria-label="Name and voice" onClick={() => { setNameDraft(name); setSettings(!settings) }}><GearSix className="size-4" /></button> : null}
            <button type="button" className={iconButton} aria-pressed={muted} aria-label={muted ? `Turn ${name}'s voice on` : `Turn ${name}'s voice off`} onClick={() => { setMuted(!muted); if (!muted) hush() }}>{muted ? <SpeakerSlash className="size-4" /> : <SpeakerHigh className="size-4" />}</button>
            <button type="button" className={iconButton} aria-label={working || phase === "confirm" ? "Stop" : "Close"} onClick={() => { reset("closed"); setSettings(false); setResult(null); setHeard(""); orb.current?.focus() }}><X className="size-4" /></button>
          </div>

          {heard && phase !== "ask" ? <p className={styles.heard}>“{heard}”</p> : null}
          <p role="status" aria-live="polite" className="mt-1 text-[14.5px] leading-snug text-[#f3eee0]">{paused ? "Paused. You have the page." : line}</p>

          {paused ? <button type="button" className={styles.primary} onClick={() => pause(false)}>Carry on</button> : null}

          {phase === "confirm" ? (
            <div className="mt-3 flex gap-2">
              <button type="button" className={styles.primary} style={{ marginTop: 0 }} onClick={() => void finish()}>Go</button>
              <button type="button" className={styles.secondary} onClick={decline}>Not yet</button>
            </div>
          ) : null}

          {phase === "confirm" && hearing ? <p className={styles.hearing}><span aria-hidden />Listening for “go”</p> : null}

          {canSet && settings ? (
            <div className={styles.settings}>
              <label htmlFor="visio-name">Name</label>
              <input id="visio-name" value={nameDraft} maxLength={20} onChange={(event) => setNameDraft(event.target.value)} onBlur={() => { const next = cleanAgentName(nameDraft); setName(next); setNameDraft(next) }} onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur() }} />
              <div role="radiogroup" aria-label="Voice">
                {STUDIO_VOICES.map((option) => (
                  <button key={option.id} type="button" role="radio" aria-checked={voice === option.id}
                    onClick={() => { unlockSound(); setVoice(option.id); void say(`Hi, I'm ${cleanAgentName(nameDraft)}. What are we making?`, { muted: false, voice: option.id }) }}>
                    {option.label}<small>{option.hint}</small>
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {phase === "done" && result ? (
            <figure className="mt-3">
              <video src={result.video} autoPlay muted loop playsInline controls className={styles.video} />
              <figcaption className="mt-2 text-[12.5px] leading-snug text-[#a9aba3]">{result.note}</figcaption>
            </figure>
          ) : null}

          {phase === "ask" || phase === "done" ? (
            <>
              <form className={styles.form} onSubmit={(event) => { event.preventDefault(); submit(draft) }}>
                <input value={draft} onChange={(event) => setDraft(event.target.value)} maxLength={500} aria-label={`Tell ${name} what to make`} placeholder="Or type it here" className="min-w-0 flex-1 bg-transparent text-[16px] text-white outline-none placeholder:text-white/45 sm:text-[14px]" />
                <button type="submit" aria-label="Send" disabled={!draft.trim()} className={`${iconButton} disabled:opacity-40`}><PaperPlaneTilt className="size-4" weight="fill" /></button>
              </form>
              {phase === "ask" ? <button type="button" className={styles.example} onClick={() => submit(example)}>Try: “{example}”</button> : null}
            </>
          ) : null}
        </section>
      ) : null}

      <button ref={orb} type="button" className={styles.orb} data-live={phase === "listening" ? "true" : undefined} data-hide={working || phase === "confirm" ? "true" : undefined}
        aria-label={phase === "listening" ? "Done talking" : `Talk to ${name}`}
        onClick={() => (phase === "listening" ? ears.current?.finish() : startListening())}>
        <Microphone className="size-6" weight="fill" />
      </button>

      {cursor.visible ? (
        <div aria-hidden className={styles.cursor} data-press={cursor.pressing ? "true" : undefined} style={{ transform: `translate3d(${cursor.x}px, ${cursor.y}px, 0)` }}>
          <svg width="26" height="30" viewBox="0 0 26 30"><path d="M2 2l20 14.2-9 1.5L8.200 26z" fill="#d9c08a" stroke="#0a0b0a" strokeWidth="1.8" strokeLinejoin="round" /></svg>
          <span>{name}</span>
        </div>
      ) : null}
    </div>,
    document.body,
  )
}
