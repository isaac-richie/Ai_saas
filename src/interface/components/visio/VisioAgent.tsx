"use client"

import { VisualReview } from "@/interface/components/visio/VisualReview"
import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, useSyncExternalStore, type Ref } from "react"
import { createPortal } from "react-dom"
import { GearSix, Microphone, PaperPlaneTilt, Pause, Play, SpeakerHigh, SpeakerSlash, X } from "@phosphor-icons/react"
import { cleanAgentName, parseVisioAnswer, parseVisioCommand, parseVisioTweak, revisePendingBrief, saysMore, type VisioCommand } from "@/core/services/visio/command"
import { STUDIO_VOICES, type StudioVoiceId } from "@/core/config/voices"
import { useStoredValue } from "@/interface/hooks/use-stored-value"
import { Stage, VisioStopped, type CursorState } from "./stage"
import { hush, listen, releaseWarmMic, prepareLine, say, unlockSound, type Ears, type ListenMode } from "./speech"
import { readSensitivity, routeTranscript, type MicSensitivity } from "./turn-taking"
import { asksForDirection, Conversation, endsConversation, recentBrief, rememberBrief, asksToRepeat } from "./conversation"
import { reelRevisionContext } from "./reel-steps"
import { filmRevisionContext } from "./film-hooks"
import { announceListening, musicRevisionContext, musicState } from "./music-hooks"
import { plainProblem } from "./outcome"
import { offerTalk, talkInView } from "./talk"
import { CONTROLS_AND_WORDS, pageControls, pickCorner, type Box, type Corner } from "./placement"
import { previewIntent, ACKNOWLEDGEMENTS, freshQuestion, nextAcknowledgement, noteQuestion, understandSaid, warmUp, type AskedQuestion } from "./understand-client"
import { plainlyAsked, rulesAreEnough, type VisioScreen } from "@/core/services/visio/understand"
import { getCreativeMemory } from "@/core/actions/creative-memory"
import { voiceTimer } from "./voice-timing"
import { directorPreferences } from "./preferences"
import { DirectorPanel } from "./DirectorPanel"
import { directVisio } from "@/core/actions/visio-director"
import { CollaborationPanel, snapshot } from "./CollaborationPanel"
import type { Collaboration, Project } from "@/core/services/visio/director"
import styles from "./visio.module.css"

type FastVideo = Extract<VisioCommand, { kind: "fast_video" }>
/** Where the mic sits: a bottom corner, or halfway down a side. */
type OrbSpot = "br" | "bl" | "mr" | "ml"
type Phase = "review" | "thinking" | "closed" | "ask" | "listening" | "working" | "confirm" | "finishing" | "done"

export type VisioShow<C = FastVideo> = {
  /** Works the page up to the paid step and returns what to ask before it. */
  prepare: (stage: Stage, command: C, narrate: (line: string) => void) => Promise<string>
  /** Runs only after a clear yes. Returns the closing line and the clip to show. */
  finish: (stage: Stage, narrate: (line: string) => void) => Promise<{ line: string } & Partial<Clip>>
}
type Clip = { video: string; note: string }

/** Something the person can act on; its message is shown as it is. */
export class VisioProblem extends Error {}
/** A free action Visio has already done (nothing to approve): its message is the answer. */
export class VisioAnswer extends VisioProblem {}

export type VisioHandle = {
  /** Gives news later on. False while Visio is busy with something else. */
  tell: (line: string, clip?: Clip) => boolean
}

const HEARD_ERROR = {
  unavailable: "I couldn’t start the mic. Check microphone access or type below.",
  device: "No microphone found. Connect one or type below.",
  inUse: "The microphone is busy. Close other recording apps and try again.",
  session: "Sign in again to use voice.",
  access: "Voice requires beta access. You can still type below.",
  limit: "Too many voice requests. Wait a minute or type below.",
  offline: "You’re offline. Reconnect and try again.",
  format: "I couldn’t read that recording. Try a shorter request or type below.",
  blocked: "The microphone is blocked. Allow it in your browser, or type it instead.",
  silent: "I didn't catch that. Tap the microphone to try again, or type it.",
  quiet: "Your microphone is almost silent. Check it isn’t muted and that your browser is using the right one, or type below.",
  busy: "I couldn't hear that just now. Tap the microphone to try again, or type it.",
}
const readVoice = (raw: string) => STUDIO_VOICES.find((voice) => voice.id === raw)?.id ?? null
const readFlag = (raw: string) => raw === "true"
/** Shapes are written as numbers but said as words. */
const aloud = (line: string) => line.replace(/\b16:9\b/g, "widescreen").replace(/\b9:16\b/g, "vertical").replace(/\b1:1\b/g, "square")

/** What is on screen now, so "approve the pictures" means the ones the person is looking at. */
const readWorkspace = () => snapshot(screenNow())

function screenNow(): VisioScreen {
  const music = musicState(), change = reelRevisionContext() ?? musicRevisionContext() ?? filmRevisionContext()
  const path = location.pathname
  const area: VisioScreen["area"] = music ? "music"
    : document.querySelector("[data-testid=reel-studio]") ? "reel"
    : document.querySelector("[data-film-room]") || new URLSearchParams(location.search).get("mode") === "film" ? "film"
    : path.startsWith("/dashboard/edit") ? "editor"
    : path.startsWith("/dashboard/mimic") ? "mimic"
    : path.startsWith("/dashboard/fast-video") ? "create" : "other"
  return { area, shots: Math.min(200, change?.shots ?? music?.shots.length ?? 0), canChange: Boolean(change) }
}

/** Said back before asking to go ahead, so a mishearing is caught before it costs anything. */
function sayBack(command: VisioCommand): string {
  if (!("prompt" in command) || command.kind === "music_video" || !command.prompt) return ""
  const words = command.prompt.split(/\s+/)
  return `“${words.slice(0, 16).join(" ").replace(/[\s.,!?;:]+$/, "")}${words.length > 16 ? "…" : ""}”. `
}

export function VisioAgent({ userId, show, studio, idea, listenWith = "studio", capture = listen, ref }: { userId?: string; show: VisioShow; studio?: VisioShow<Exclude<VisioCommand, { kind: "fast_video" | "unsupported" | "unclear" }>>; /** An example request, without the greeting. */ idea: string; listenWith?: ListenMode; capture?: typeof listen; ref?: Ref<VisioHandle> }) {
  const [name, setName] = useStoredValue<string>("visiowave.visio.name", "Visio", cleanAgentName)
  const [voice, setVoice] = useStoredValue<StudioVoiceId>("visiowave.visio.voice", "stefanie", readVoice)
  const [muted, setMuted] = useStoredValue<boolean>("visiowave.visio.muted", false, readFlag)
  const [review, setReview] = useStoredValue("visiowave.visio.review", false, readFlag)
  const [countdown, setCountdown] = useState(0)
  const [tapToFinish, setTapToFinish] = useStoredValue("visiowave.visio.tapToFinish", false, readFlag)
  const [extraPause, setExtraPause] = useStoredValue("visiowave.visio.extraPause", false, readFlag)
  const [sensitivity, setSensitivity] = useStoredValue<MicSensitivity>("visiowave.visio.sensitivity", "auto", readSensitivity)
  const [micStatus, setMicStatus] = useState<"opening" | "live" | "reading" | "retry" | null>(null)
  const [settings, setSettings] = useState(false)
  const [nameDraft, setNameDraft] = useState("")
  /** Waiting for a spoken "go". */
  const [hearing, setHearing] = useState(false)
  // The portal needs document.body, so the server renders nothing.
  const mounted = useSyncExternalStore(() => () => {}, () => true, () => false)
  const [phase, setPhase] = useState<Phase>("closed")
  const [line, setLine] = useState("")
  const [heard, setHeard] = useState("")
  const [secondsLeft, setSecondsLeft] = useState(45)
  const [draft, setDraft] = useState("")
  const [paused, setPaused] = useState(false)
  const [cursor, setCursor] = useState<CursorState>({ x: 0, y: 0, visible: false, pressing: false })
  const [glow, setGlow] = useState<DOMRect | null>(null)
  const [result, setResult] = useState<Clip | null>(null)
  const activeFinish = useRef(show.finish)
  const stage = useRef<Stage | null>(null)
  const ears = useRef<Ears | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const orb = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLElement>(null)
  /** Visio's last question and what prompted it, so a short answer ("Rolex") joins the request. */
  const asked = useRef<AskedQuestion | null>(null)
  /** Only the latest request may act once the model answers. */
  const listening = useRef(0)
  const [place, setPlace] = useState<Corner>("br")
  const [spot, setSpot] = useState<OrbSpot>("br")
  /** Every spot would cover something, so the mic tucks into the screen edge as a small tab. */
  const [tucked, setTucked] = useState(false)
  /** The page shows its own talk button, so the floating mic steps aside. */
  const [aside, setAside] = useState(false)
  const [scrolling, setScrolling] = useState(false)
  // Long-running steps read the latest choice, not the one from when they began.
  const sound = useRef({ muted, voice })
  useEffect(() => { sound.current = { muted, voice } }, [muted, voice])
  // Voice requests get a voice confirmation; typed ones use the buttons.
  const byVoice = useRef(false)
  const intent = useRef<ReturnType<typeof previewIntent> | null>(null)
  const timing = useRef<ReturnType<typeof voiceTimer> | null>(null)
  const pendingBrief = useRef<VisioCommand | null>(null)
  const recent = useRef<{ at: number; value: FastVideo } | null>(null)
  const requestText = useRef("")
  const [preferences] = useState(() => directorPreferences(userId))
  const [initial] = useState(preferences.read)
  const pendingResume = useRef(initial.id)
  const [discuss, showDiscussion] = useState(false)
  // Hands-free callbacks may still belong to the render that started a discussion.
  const [context, displayContext] = useState<Collaboration>({})
  const shared = useRef<Collaboration>({})
  function share(value: Collaboration) { shared.current = value; displayContext(value) }
  const discussing = useRef(false)
  function setDiscuss(on: boolean) {
    preferences.save({ discuss: on })
    if (!on) share({})
    discussing.current = on
    showDiscussion(on)
  }
  const [project, setProject] = useState<Project | null>(null)
  const [premium, showPremium] = useState(initial.premium)
  const premiumChoice = useRef(initial.premium)
  function setPremium(on: boolean) {
    preferences.save({ premium: on })
    premiumChoice.current = on
    showPremium(on)
  }
  const activeProject = useRef<Project | null>(null)
  function pickDiscussion(next: Project | null) {
    pendingResume.current = null
    preferences.save({ id: next?.id ?? null })
    activeProject.current = next
    setProject(next)
  }
  const pendingQuestion = useRef("")
  const transcript = useRef<HTMLParagraphElement>(null)
  useEffect(() => { if (transcript.current) transcript.current.scrollTop = transcript.current.scrollHeight }, [heard])
  const wave = useRef<HTMLDivElement>(null)
  const finishing = useRef(false)
  /** The person's own names, so they are heard as names. */
  const names = useRef<string[]>([])
  /** Talk in the room, one after another. */
  const ignored = useRef(0)

  const speak = useCallback((text: string) => say(aloud(text), sound.current), [])
  /** In a hands-free conversation the person can talk over Visio; it stops and listens. */
  const speakOpen = useCallback((text: string, open: boolean) => {
    const clock = timing.current
    return say(aloud(text), { ...sound.current, bargeIn: open && capture === listen,
      onPlayback: () => clock?.mark("playback"),
      onFinish: reason => { clock?.finish(reason); window.dispatchEvent(new Event("visio-playback-ended")) } })
  }, [capture])
  const [conversation] = useState(() => new Conversation())
  const [handsFree, setHandsFree] = useState(false)
  const [following, setFollowing] = useState(false)
  const enable = useCallback((on: boolean) => {
    conversation.setActive(on)
    setHandsFree(on)
  }, [conversation])
  const quiet = useCallback(() => { conversation.invalidate(); setMicStatus(null); setFollowing(false); ears.current?.cancel(); ears.current = null; root.current?.style.setProperty("--level", "0"); setHearing(false); hush() }, [conversation])
  const level = useCallback((value: number) => {
    root.current?.style.setProperty("--level", value.toFixed(2))
    const bars = wave.current?.children
    if (!bars?.length) return
    for (let i = 1; i < bars.length; i++) (bars[i - 1] as HTMLElement).style.height = (bars[i] as HTMLElement).style.height
    const last = bars[bars.length - 1] as HTMLElement
    last.style.height = Math.round(3 + 29 * Math.sqrt(value)) + "px"
  }, [])

  useEffect(() => {
    return () => {
      conversation.setActive(false)
      intent.current?.cancel()
      listening.current++
      releaseWarmMic()
      const previous = stage.current
      stage.current = null
      previous?.stop()
      ears.current?.cancel()
      hush()
    }
  }, [conversation])

  const reset = useCallback((next: Phase, message = "") => {
    quiet()
    // A request still being read is dropped too.
    listening.current += 1
    pendingBrief.current = null
    releaseWarmMic()
    if (next === "closed") {
      intent.current?.cancel()
      enable(false)
      recent.current = null
      asked.current = null
      setDraft("")
    }
    if (next === "done") stage.current?.stop()
    else stage.current?.cancel()
    stage.current = null
    setPaused(false)
    setGlow(null)
    setCursor((c) => ({ ...c, visible: false, pressing: false }))
    setPhase(next)
    setLine(message)
  }, [quiet, enable])

  const stopConversation = useCallback(() => {
    intent.current?.cancel()
    enable(false)
    recent.current = null
    asked.current = null
    reset("ask", "Stopped listening.")
    setHeard("")
  }, [enable, reset])

  useEffect(() => {
    if (!handsFree && phase !== "listening" && phase !== "confirm" && phase !== "review" && phase !== "thinking") return
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { setDraft(""); stopConversation() } }
    // Leaving the tab turns the microphone off, but keeps a prepared request and its buttons.
    const hidden = () => {
      if (!document.hidden) return
      if (phase === "listening") return stopConversation()
      enable(false)
      releaseWarmMic()
      quiet()
    }
    document.addEventListener("visibilitychange", hidden)
    window.addEventListener("keydown", key)
    return () => {
      document.removeEventListener("visibilitychange", hidden)
      window.removeEventListener("keydown", key)
    }
  }, [handsFree, phase, stopConversation, enable, quiet])

  useImperativeHandle(ref, () => ({
    tell(message, clip) {
      if (conversation.active || settings || draft || stage.current) return false
      if (phase !== "closed" && phase !== "done" && phase !== "ask") return false
      setPhase("done")
      setSettings(false)
      setLine(message)
      setResult(clip ?? null)
      void speak(message)
      return true
    },
  }), [phase, speak, conversation, settings, draft])

  const pause = useCallback((on: boolean) => {
    stage.current?.setPaused(on)
    setPaused(on)
    if (on) hush()
  }, [])

  const working = phase === "working" || phase === "finishing"
  const opened = phase !== "closed"

  // The mic moves to wherever it covers the fewest buttons and words, but only while Visio is closed, so it
  // never jumps out from under a finger. It looks again now and then, as pages load and change.
  useLayoutEffect(() => {
    const button = orb.current
    if (!button || opened) return
    const arrange = (margin: number) => {
      const stepAside = talkInView(innerHeight)
      setAside(stepAside)
      if (stepAside) return
      const order: OrbSpot[] = innerWidth < 768 ? ["br", "mr", "bl", "ml"] : ["br", "bl", "mr", "ml"]
      const was = button.dataset.spot as OrbSpot | undefined
      const wasTucked = button.dataset.tucked
      delete button.dataset.tucked
      const boxes: Partial<Record<OrbSpot, Box>> = {}
      for (const place of order) {
        button.dataset.spot = place
        const { left, top, right, bottom } = button.getBoundingClientRect()
        // A little room around it, so it doesn't sit right against a button either.
        boxes[place] = { left: left - 6, top: top - 6, right: right + 6, bottom: bottom + 6 }
      }
      const things = pageControls({ width: innerWidth, height: innerHeight }, CONTROLS_AND_WORDS)
      const next = pickCorner<OrbSpot>(order, boxes, things, null, was, margin)
      const chosen = boxes[next]!
      const covers = things.some((thing) => thing.left < chosen.right && thing.right > chosen.left && thing.top < chosen.bottom && thing.bottom > chosen.top)
      button.dataset.spot = next
      if (wasTucked) button.dataset.tucked = wasTucked
      setSpot(next)
      setTucked(covers)
    }
    const settle = () => arrange(1)
    settle()
    const drawn = requestAnimationFrame(settle)
    addEventListener("resize", settle)
    const watch = setInterval(() => arrange(2), 1200)
    return () => { removeEventListener("resize", settle); cancelAnimationFrame(drawn); clearInterval(watch) }
  }, [opened])

  // While the page scrolls, the mic fades back so the words passing under it can be read.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const onScroll = () => {
      setScrolling(true)
      clearTimeout(timer)
      timer = setTimeout(() => setScrolling(false), 700)
    }
    addEventListener("scroll", onScroll, { capture: true, passive: true })
    return () => { removeEventListener("scroll", onScroll, { capture: true }); clearTimeout(timer) }
  }, [])

  // Wake the model's connection while the creator is still talking, so the first request is as quick as the rest.
  // The quick "got it" lines are fetched now too, so they play the instant the creator stops talking.
  useEffect(() => {
    if (!opened) return
    warmUp()
    if (!sound.current.muted) for (const line of ACKNOWLEDGEMENTS) prepareLine(line, sound.current.voice)
  }, [opened])
  useEffect(() => {
    if (!opened || listenWith !== "studio" || names.current.length) return
    void getCreativeMemory().then(({ data }) => { if (data) names.current = [...data.cast.map((c) => c.name), ...data.say.map((p) => p.word)] }).catch(() => {})
  }, [opened, listenWith])
  const busy = working || phase === "confirm"

  // The box goes to the corner that covers the fewest of the page's controls, and never the one Visio points at.
  useLayoutEffect(() => {
    const box = panel.current
    if (!box) return
    const arrange = (margin = 1) => {
      const mobile = innerWidth < 768
      const order: Corner[] = mobile ? (busy ? ["tr", "br"] : ["br", "tr"]) : busy ? ["tr", "br", "tl", "bl"] : ["br", "tr", "bl", "tl"]
      const was = box.dataset.place as Corner | undefined
      const boxes: Partial<Record<Corner, Box>> = {}
      for (const corner of order) {
        box.dataset.place = corner
        const { left, top, right, bottom } = box.getBoundingClientRect()
        boxes[corner] = { left, top, right, bottom }
      }
      // Never over what Visio points at, nor over the mic, which is also the "done talking" button.
      const keep: Box[] = []
      if (glow) keep.push({ left: glow.left, top: glow.top, right: glow.right, bottom: glow.bottom })
      const mic = orb.current?.getBoundingClientRect()
      if (mic?.width && !orb.current?.dataset.hide) keep.push({ left: mic.left, top: mic.top, right: mic.right, bottom: mic.bottom })
      const next = pickCorner(order, boxes, pageControls({ width: innerWidth, height: innerHeight }), keep, was, margin)
      box.dataset.place = next
      setPlace(next)
    }
    const again = () => arrange()
    again()
    const resized = new ResizeObserver(again)
    resized.observe(box)
    addEventListener("resize", again)
    // The page under the box changes too (Visio opens pages, things load), so look again now and then,
    // moving only when another corner is clearly better.
    const watch = setInterval(() => arrange(3), 1000)
    return () => { resized.disconnect(); removeEventListener("resize", again); clearInterval(watch) }
  }, [phase, busy, glow, line, heard, settings, result])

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
    const message = known ? plainProblem(error.message) : "I couldn’t finish that step. Check the current project before trying again."
    reset("ask", message)
    replyAndListen(message)
  }

  async function finish() {
    const mine = stage.current
    if (!mine || finishing.current) return
    finishing.current = true
    quiet()
    setPhase("finishing")
    try {
      const end = await activeFinish.current(mine, (line) => { if (stage.current === mine) setLine(line) })
      if (stage.current !== mine) return
      reset("done", end.line)
      setResult(end.video ? { video: end.video, note: end.note ?? "" } : null)
      replyAndListen(end.line)
    } catch (error) { failed(error, mine) }
  }

  function answer(text: string, mine: Stage, tries: number) {
    if (asksToRepeat(text)) {
      setLine(pendingQuestion.current)
      void askAgain(mine, tries, pendingQuestion.current)
      return
    }
    if (endsConversation(text, name)) return stopConversation()
    const revised = revisePendingBrief(pendingBrief.current, text)
    if (revised) return void run(text, undefined, revised)
    const reply = parseVisioAnswer(text)
    if (reply === "go") void finish()
    // "No, make it a blue car" is a correction, not just a no.
    else if (saysMore(text)) void reconsider(text, mine, tries, reply === "stop")
    else if (reply === "stop") decline()
    else {
      setLine(`I heard “${text}”. Say “go” or “stop”, or use the buttons.`)
      void askAgain(mine, tries)
    }
  }

  /** More than yes or no was said while Visio waited. Nothing is spent here: a new reading is asked about again. */
  async function reconsider(text: string, mine: Stage, tries: number, refused: boolean) {
    setHeard(text)
    setLine("Let me see…")
    const understood = await understandSaid(text, { editing: location.pathname.startsWith("/dashboard/editor"), screen: screenNow(), previous: { said: requestText.current || text, asked: pendingQuestion.current } })
    if (stage.current !== mine || finishing.current) return
    if (understood && "command" in understood) return void run(text, undefined, understood.command)
    if (understood && "question" in understood) {
      reset("ask", understood.question)
      asked.current = noteQuestion(`${requestText.current}. ${text}`, understood.question)
      return replyAndListen(understood.question)
    }
    if (refused) return decline()
    const message = understood && "say" in understood && !("ignore" in understood) ? `${understood.say} Say go, or stop.` : "Say “go” or “stop”, or use the buttons."
    setLine(`${pendingQuestion.current} ${message}`)
    void askAgain(mine, tries, message)
  }

  /** Talk that wasn't for Visio: nothing is made of it. Hands-free keeps listening, but not for ever. */
  function notForMe() {
    setPhase("ask")
    setLine(`That didn’t sound like it was for me. Tell me what you’d like when you’re ready.`)
    if (conversation.active && ++ignored.current < 3) void conversation.reply(async () => {}, () => startListening(true))
    else enable(false)
  }

  function editTranscript(text: string, message = "Check your request before sending.") {
    enable(false)
    reset("review", message)
    setHeard("")
    setDraft(text)
  }

  function decline() {
    const message = "Okay, I won't make it. What should I change?"
    reset("ask", message)
    replyAndListen(message)
  }

  async function askAgain(mine: Stage, tries: number, message = "Say go, or stop.") {
    if (tries >= 2) { enable(false); return }
    const current = conversation.turn()
    await speakOpen(message, conversation.active)
    if (current()) hearAnswer(mine, tries + 1)
  }

  function hearAnswer(mine: Stage, tries = 0) {
    if (stage.current !== mine || finishing.current || document.hidden) return
    const current = conversation.turn()
    setHearing(true)
    announceListening()
    ears.current = capture(listenWith, {
      kind: "answer", sensitivity, words: [name, ...names.current], onInterim: () => {}, onLevel: (v) => { if (current()) level(v) }, onThinking: () => { if (current()) setHearing(false) },
      onDone: (reply) => {
        if (!current() || stage.current !== mine || finishing.current) return
        conversation.invalidate()
        setHearing(false)
        // Silence is never an answer; the buttons stay.
        if ("text" in reply) {
          // Going ahead can cost something, so a "go" that was mostly a guess is asked for again.
          if (reply.overlapping && parseVisioAnswer(reply.text) === "go") {
            void askAgain(mine, tries, "Please say go again after I finish, or tap Go.")
          }
          else if (reply.unsure && parseVisioAnswer(reply.text) !== "stop") { setLine(`${pendingQuestion.current} I didn’t hear that clearly.`); void askAgain(mine, tries, "I didn’t hear that clearly. Say go, or stop.") }
          else answer(reply.text, mine, tries)
        }
        else {
          enable(false)
          if (reply.error !== "silent") setLine(previous => previous + " " + HEARD_ERROR[reply.error])
        }
      },
    })
  }

  async function run(text: string, change?: FastVideo, known?: VisioCommand) {
    quiet()
    if (!change && !known && endsConversation(text, name)) return stopConversation()
    if (byVoice.current) timing.current?.mark("sent")
    const brainstorm = asksForDirection(text, name)
    const wasDiscussing = discussing.current
    if (!known && !change && (wasDiscussing || brainstorm)) {
      const turn = ++listening.current
      const current = wasDiscussing ? activeProject.current : null
      if (!wasDiscussing) pickDiscussion(null)
      asked.current = null
      recent.current = null
      setDiscuss(true)
      setHeard(text)
      setDraft("")
      setResult(null)
      setSettings(false)
      setPhase("thinking")
      setLine("Thinking through your idea…")
      try {
        const context = wasDiscussing ? { brand: shared.current.brand, workspace: shared.current.workspace ? readWorkspace() : undefined } : undefined
        const r = await directVisio({ op: "talk", context, id: current?.id ?? null, revision: current?.revision ?? 0, said: text, spoken: byVoice.current, premium: wasDiscussing && premiumChoice.current })
        if (turn !== listening.current) return
        if (!("project" in r)) throw new VisioProblem("error" in r ? r.error : "Please try again.")
        pickDiscussion(r.project)
        setPhase("ask")
        setLine(r.project.data.plan.reply)
        replyAndListen(r.project.data.plan.reply)
      } catch (error) {
        if (turn !== listening.current) return
        enable(false)
        setPhase("ask")
        setDraft(text)
        setLine(error instanceof VisioProblem ? error.message : "Connection lost. Check saved discussions before retrying.")
      }
      return
    }
    const clarification = freshQuestion(asked.current)
    if (!change && !known && clarification && asksToRepeat(text)) {
      setPhase("ask")
      setLine(clarification.asked)
      replyAndListen(clarification.asked)
      return
    }
    const prior = recentBrief(recent.current)
    const tweak = !change && !known && prior && !clarification && !location.pathname.startsWith("/dashboard/editor") && !reelRevisionContext() && !filmRevisionContext() && !musicState() ? parseVisioTweak(text) : null
    if (prior && tweak) change = { ...prior, ...tweak }
    if (!change) requestText.current = known ? `${requestText.current}. ${text}`.slice(-500) : text
    setDraft("")
    setHeard(text)
    setResult(null)
    setSettings(false)
    const editing = location.pathname.startsWith("/dashboard/editor")
    const turn = ++listening.current
    // While a reel's stills are on screen, a plain change ("make it warmer") is for the picked shot.
    let command = known ?? change ?? parseVisioCommand(text, name, { music: Boolean(musicState()), revisableShots: reelRevisionContext()?.shots ?? musicRevisionContext()?.shots ?? filmRevisionContext()?.shots, editing })
    // Short exact commands go straight through. Anything else is said however people talk, so a model
    // picks the tool and the idea; the rules stay as the fallback when it can't be reached.
    let acked = false
    if (!change && !known && !rulesAreEnough(command)) {
      setPhase("thinking")
      // Say something at once: the model takes a second or two, and silence feels like nothing happened.
      const ack = nextAcknowledgement()
      setLine(ack.replace(/\.$/, "…"))
      void speak(ack)
      acked = true
      // A question only carries over to the next thing said within two minutes.
      const previous = freshQuestion(asked.current)
      const screen = screenNow()
      const early = byVoice.current && intent.current?.take(text, { editing, previous, screen })
      const understood = early ? await early : await understandSaid(text, { editing, previous, screen })
      if (turn !== listening.current) return
      // When the model answers, its reading wins: the rules turn almost anything into a quick video.
      if (understood && "command" in understood) command = understood.command
      else if (understood && "ignore" in understood) return notForMe()
      else if (understood && "say" in understood) {
        asked.current = null
        setPhase("ask")
        setLine(understood.say)
        replyAndListen(understood.say)
        return
      }
      else if (understood) {
        asked.current = noteQuestion(previous ? `${previous.said}. ${text}` : text, understood.question)
        setPhase("ask")
        setLine(understood.question)
        replyAndListen(understood.question)
        return
      }
      // The model couldn't be reached, and the rules make a video of almost any sentence.
      else if (command.kind === "fast_video" && !plainlyAsked(text)) command = { kind: "unclear" }
    }
    ignored.current = 0
    recent.current = command.kind === "fast_video" ? rememberBrief(command) : null
    if (change) requestText.current = [change.prompt, change.ratio, change.seconds ? change.seconds + " seconds" : ""].filter(Boolean).join(", ")
    if (command.kind === "unsupported" || command.kind === "unclear" || (command.kind !== "fast_video" && !studio)) {
      const message = command.kind === "unsupported"
        ? `Sure, ${command.tool}. What should it be about? For example: “make a UGC ad for my perfume called Rolex”.`
        : "I didn’t catch what to make. Say it any way you like, for example: “a UGC ad for my perfume called Rolex”."
      asked.current = noteQuestion(text, message)
      setPhase("ask")
      setLine(message)
      replyAndListen(message)
      return
    }
    asked.current = null
    stage.current?.cancel()
    const rect = orb.current?.getBoundingClientRect()
    const mine = new Stage(
      rect ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : { x: innerWidth - 60, y: innerHeight - 60 },
      byVoice.current || matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.classList.contains("motion-reduce-user"),
      (next) => { if (stage.current === mine) setCursor(next) },
      (next) => { if (stage.current === mine) setGlow(next) },
    )
    stage.current = mine
    finishing.current = false
    setDraft("")
    timing.current?.mark("response")
    setPhase("working")
    // Visio already said "got it" while thinking; a second line straight after would only repeat it.
    if (!acked) void speak("On it.")
    try {
      activeFinish.current = command.kind === "fast_video" ? show.finish : studio!.finish
      const narrate = (line: string) => { if (stage.current === mine && !finishing.current) setLine(line) }
      const ask = command.kind === "fast_video"
        ? await show.prepare(mine, command, narrate)
        : await studio!.prepare(mine, command, narrate)
      const question = `${byVoice.current ? sayBack(command) : ""}${ask}`
      if (stage.current !== mine) return
      pendingBrief.current = command
      pendingQuestion.current = question
      setLine(question)
      setPhase("confirm")
      const current = conversation.turn()
      await speakOpen(question, conversation.active)
      // Listen only once Visio has stopped talking, or it hears itself. A tap on Go may have come first.
      if (current() && byVoice.current && !finishing.current) hearAnswer(mine)
    } catch (error) { failed(error, mine) }
  }

  function replyAndListen(message: string) {
    timing.current?.mark("response")
    void conversation.reply(() => speakOpen(message, conversation.active), () => startListening(true))
  }

  async function resumeDiscussion(id: string) {
    reset("thinking", "Opening your discussion…")
    const turn = listening.current
    try {
      const result = await directVisio({ op: "read", id })
      if (turn !== listening.current) return
      if ("project" in result) {
        pickDiscussion(result.project)
        setLine(result.project.data.plan.reply)
      } else {
        setLine("error" in result ? result.error : "Choose a saved discussion.")
      }
    } catch {
      if (turn === listening.current) setLine("Could not reconnect. Choose a saved discussion to retry.")
    } finally {
      if (turn === listening.current) setPhase("ask")
    }
  }

  function startListening(followUp = false, prefix = "") {
    if (phase === "closed" && !followUp && pendingResume.current && preferences.read().discuss) {
      setDiscuss(true)
      void resumeDiscussion(pendingResume.current)
      return
    }
    intent.current?.cancel()
    const prediction = previewIntent()
    let preflight: number | undefined
    intent.current = prediction
    const clock = voiceTimer(userId)
    timing.current = clock
    setCountdown(0)
    setSecondsLeft(45)
    if (document.hidden) return stopConversation()
    announceListening()
    if (followUp) {
      quiet()
      setFollowing(true)
    } else {
      reset("listening", "")
      setResult(null)
      unlockSound()
      if (!muted) prepareLine("On it.", voice)
    }
    setHeard("")
    setMicStatus("opening")
    setSettings(false)
    const current = conversation.turn()
    ears.current = capture(listenWith, {
      kind: "request", words: [name, ...names.current], sensitivity, extraPause, manual: tapToFinish, conversational: true,
      onVerified: text => {
        if (!current() || prefix || review || discussing.current || text.length >= 500 || endsConversation(text, name)) return
        if (asksForDirection(text, name) || !/\b(?:make|create|generate|produce|shoot)\b/i.test(text) || /\b(?:brainstorm|discuss|ideas)\b/i.test(text)) return
        const screen = screenNow()
        if (screen.canChange || !["create", "other"].includes(screen.area)) return
        preflight = performance.now()
        prediction.prepare(text, { editing: false, previous: freshQuestion(asked.current), screen })
      },
      onResume: () => { preflight = undefined; prediction.cancel() },
      onCaptureEnd: end => {
        if (!end.prepared) prediction.cancel()
        if (current()) clock.begin({ ...end, overlapMs: end.prepared && preflight != null ? end.stopped - preflight : undefined })
      },
      onCountdown: (left) => { if (current()) setCountdown(left) },
      onRemaining: (left) => { if (current()) setSecondsLeft(left) },
      onReady: () => { if (current()) setMicStatus("live") },
      onRetry: () => { if (current()) setMicStatus("retry") },
      onInterim: (text) => { if (current()) setHeard(text) },
      onLevel: (v) => { if (current()) level(v) },
      onThinking: () => { if (current()) setMicStatus("reading") },
      onDone: (reply) => {
        if (!current()) return
        conversation.invalidate()
        setFollowing(false)
        setMicStatus(null)
        if ("text" in reply && reply.text.trim()) {
          clock.mark("transcript")
          if (prefix || reply.atLimit) return editTranscript([prefix, reply.text].filter(Boolean).join(" "),
            reply.atLimit ? "Time’s up. Continue recording to finish your request." : undefined)
          if (endsConversation(reply.text, name)) return stopConversation()
          if (routeTranscript(reply.text, conversation.active, review) === "review") {
            return editTranscript(reply.text)
          }
          byVoice.current = true
          if (reply.unsure) {
            if (discussing.current) return editTranscript(reply.text, "Check these words before saving them.")
            if (!conversation.active) return editTranscript(reply.text, "I’m not sure I heard this right. Check the words before sending.")
            const check = `I’m not sure I heard you. Did you say “${reply.text}”?`
            asked.current = noteQuestion(reply.text, check)
            setPhase("ask")
            setHeard("")
            setLine(check)
            return replyAndListen(check)
          }
          void run(reply.text)
        } else {
          enable(false)
          if ("error" in reply && reply.partial) return editTranscript([prefix, reply.partial].filter(Boolean).join(" "), "Check the words I recovered before sending.")
          if (prefix) return editTranscript(prefix, "Your earlier words are saved. Try continuing again.")
          if (!followUp || !("error" in reply && reply.error === "silent")) {
            if (!followUp) setPhase("ask")
            setLine(HEARD_ERROR["error" in reply ? reply.error : "silent"])
          }
        }
      },
    })
  }

  function submit(text: string) {
    if (!text.trim() || text.length > 500) return
    unlockSound()
    byVoice.current = false
    intent.current?.cancel()
    timing.current = null
    void run(text)
  }

  // A page's own talk button does what the mic does, and never cuts into work already under way.
  const talkNow = useRef(() => {})
  useEffect(() => {
    talkNow.current = () => {
      if (micStatus === "live") ears.current?.finish()
      else if (!micStatus && !working && phase !== "confirm" && phase !== "thinking" && phase !== "review") startListening()
    }
  })
  useEffect(() => offerTalk(() => talkNow.current()), [])

  if (!mounted) return null
  const open = phase !== "closed"
  const example = `Hey ${name}, ${idea}`
  const canSet = phase === "ask" || phase === "done" || phase === "review"
  // Only for people who asked to end their own turns, or as a way out when a turn runs long.
  const tapsDone = tapToFinish
  const recording = micStatus === "live" || micStatus === "opening"
  const micLabel = micStatus === "opening" ? "Connecting microphone…" : micStatus === "reading" ? "Transcribing…" : micStatus === "retry" ? "Reconnecting…" : following ? "Listening for a follow-up…" : "Listening…"
  const iconButton = "grid size-10 shrink-0 place-items-center rounded-full text-ink-2 transition-colors hover:bg-white/[0.07] hover:text-white"

  return createPortal(
    <div ref={root} data-visio className={styles.root}>
      {glow ? <div aria-hidden className={styles.glow} style={{ left: glow.left - 6, top: glow.top - 6, width: glow.width + 12, height: glow.height + 12 }} /> : null}

      {open ? (
        <section ref={panel} aria-label={name} className={styles.panel} data-place={place}>
          <div className="flex items-center gap-1">
            <p className="mr-auto text-[13px] font-medium text-gold-200">{name}</p>
            {working ? <button type="button" className={iconButton} onClick={() => pause(!paused)} aria-label={paused ? "Carry on" : "Pause"}>{paused ? <Play className="size-4" weight="fill" /> : <Pause className="size-4" weight="fill" />}</button> : null}
            {canSet ? <button type="button" className={iconButton} aria-expanded={settings} aria-label="Name and voice" onClick={() => { enable(false); quiet(); setNameDraft(name); setSettings(!settings) }}><GearSix className="size-4" /></button> : null}
            <button type="button" className={iconButton} aria-pressed={muted} aria-label={muted ? `Turn ${name}'s voice on` : `Turn ${name}'s voice off`} onClick={() => { setMuted(!muted); if (!muted) hush() }}>{muted ? <SpeakerSlash className="size-4" /> : <SpeakerHigh className="size-4" />}</button>
            <button type="button" className={iconButton} aria-label={working || phase === "confirm" ? "Stop" : "Close"} onClick={() => { reset("closed"); setSettings(false); setResult(null); setHeard(""); orb.current?.focus() }}><X className="size-4" /></button>
          </div>

          {(canSet && phase !== "review" && !settings && !micStatus) || handsFree ? (
            <button type="button" className={styles.handsFree} aria-pressed={handsFree}
              onClick={() => {
                if (handsFree) stopConversation()
                else { enable(true); if (phase !== "listening") startListening() }
              }}>
              {handsFree ? "Stop hands-free" : "Start hands-free"}
            </button>
          ) : null}
          {micStatus ? (
            <div className={styles.meter}>
              <div className={styles.wave} ref={wave} aria-hidden="true">{Array.from({ length: 32 }, (_, i) => <i key={i} />)}</div>
              <p role="status">{micLabel}</p>
              {micStatus === "live" && listenWith === "studio" && <p className="text-xs text-white/75">{tapsDone ? "Tap Done talking when finished" : secondsLeft <= 10 ? "You can continue recording after this segment" : countdown ? `Sending in ${countdown}s · Speak to continue` : `Sends automatically after ${extraPause ? 7 : 5}s of silence`}</p>}
              {heard && <p ref={transcript} className={styles.heard}>“{heard}”</p>}
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" className={styles.secondary} onClick={stopConversation}>Cancel</button>
                {micStatus === "live" && (listenWith === "studio" || tapsDone || secondsLeft <= 30) ? <button type="button" className={tapsDone ? styles.primary : styles.secondary} style={{ marginTop: 0 }} onClick={() => ears.current?.finish()}>Done talking</button> : null}
              </div>
            </div>
          ) : null}
          {heard && !micStatus ? <p ref={transcript} className={styles.heard}>“{heard}”</p> : null}
          <p role="status" aria-live="polite" className="mt-1 text-[14.5px] leading-snug text-ink-1">{paused ? "Paused. You have the page." : line}</p>

          {paused ? <button type="button" className={styles.primary} onClick={() => pause(false)}>Carry on</button> : null}

          {phase === "confirm" ? (
            <div className="mt-3 flex gap-2">
              <button type="button" className={styles.primary} style={{ marginTop: 0 }} onClick={() => void finish()}>Go</button>
              <button type="button" className={styles.secondary} onClick={decline}>Not yet</button>
            </div>
          ) : null}

          {phase === "confirm" ? <button type="button" className={styles.example} onClick={() => editTranscript(requestText.current)}>Edit request</button> : null}

          {phase === "confirm" && heard && <VoiceReport userId={userId} />}
          {phase === "confirm" && hearing ? <p className={styles.hearing}><span aria-hidden />Listening for “go”</p> : null}

          {canSet && settings ? (
            <div className={styles.settings}>
              <VoiceReport userId={userId} />
              <label htmlFor="visio-mic">Microphone sensitivity</label>
              <select id="visio-mic" value={sensitivity} onChange={(e) => setSensitivity(readSensitivity(e.target.value) ?? "auto")}>
                <option value="auto">Automatic</option><option value="quiet">Higher · soft voice</option><option value="noisy">Lower · noisy room</option>
              </select>
              <label className={styles.choice}><input type="checkbox" checked={extraPause} onChange={e => setExtraPause(e.target.checked)} />Give me longer pauses</label>
              <label className={styles.choice}><input type="checkbox" checked={tapToFinish} onChange={e => setTapToFinish(e.target.checked)} />Wait until I tap Done talking</label>
              <label className={styles.choice}><input type="checkbox" checked={review} onChange={e => setReview(e.target.checked)} />Review tap-to-talk requests</label>
              <p className="mb-3 text-xs text-white/60">Hands-free sends requests automatically. You still confirm before generation.</p>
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
              <VisualReview url={result.video} />
              <figcaption className="mt-2 text-[12.5px] leading-snug text-quiet">{result.note}</figcaption>
            </figure>
          ) : null}

          {phase === "review" && !settings ? (
            <form className={styles.review} onSubmit={e => { e.preventDefault(); submit(draft) }}>
              <label htmlFor="visio-transcript">Your request</label>
              <textarea id="visio-transcript" rows={3} value={draft} onChange={e => setDraft(e.target.value)} />
              {draft.length > 500 ? <p role="alert">Shorten by {draft.length - 500} characters to send.</p> : null}
              <div className="flex flex-wrap gap-2">
                {draft.trim() && draft.length < 500 ? <button type="button" className={styles.secondary} onClick={() => startListening(false, draft.trim())}>Continue recording</button> : null}
                <button type="button" className={styles.secondary} onClick={() => startListening()}>Record again</button>
                <button type="submit" className={styles.primary} style={{marginTop:0}} disabled={!draft.trim() || draft.length > 500}>Send</button>
              </div>
              <button type="button" className={styles.example} onClick={() => { setDraft(""); stopConversation() }}>Discard</button>
            </form>
          ) : null}
          {(phase === "ask" || phase === "done") && !settings && !micStatus ? (
            <>
              <div className="my-2 flex gap-2 text-sm">
                {["Create", "Discuss"].map((label,i) => <button key={label} type="button" aria-pressed={discuss === !!i} className={discuss === !!i ? "rounded-full bg-white/10 px-4 py-2 text-gold-200" : "px-4 py-2 text-white/70"} onClick={() => {
                  if (discuss === !!i) return
                  stopConversation()
                  setDiscuss(!!i)
                  setDraft("")
                  setResult(null)
                  if (i && pendingResume.current) {
                    void resumeDiscussion(pendingResume.current)
                    return
                  }
                  setLine(i ? project?.data.plan.reply ?? "Pitch your idea. I’ll tell you what works, what could lose viewers and how I’d shoot it." : "What would you like to make?")
                }}>{label}</button>)}
              </div>
              {discuss && <CollaborationPanel active={context} change={share} read={readWorkspace} suggest={draft.trim() ? undefined : () => submit("Suggest one specific next edit for the current selection. What should I keep and what can I reuse?")} />}
              {discuss && <DirectorPanel project={project} premium={premium} setPremium={setPremium} ask={submit} hasDraft={!!draft.trim()}
                select={next => { stopConversation(); share({}); pickDiscussion(next); setDraft(""); setLine(next?.data.plan.reply ?? "What’s the new idea?") }}
                handoff={brief => { stopConversation(); setDiscuss(false); setDraft(brief); setLine("Edit the brief, then send it when ready.") }} />}
              <form className={styles.form} onSubmit={(event) => { event.preventDefault(); submit(draft) }}>
                <input value={draft} onChange={(event) => { enable(false); quiet(); setDraft(event.target.value) }} maxLength={500} aria-label={`Tell ${name} what to make`} placeholder={discuss ? "Explore an idea…" : "Or type it here"} className="min-w-0 flex-1 bg-transparent text-[16px] text-white outline-none placeholder:text-white/45 sm:text-[14px]" />
                <button type="submit" aria-label="Send" disabled={!draft.trim()} className={`${iconButton} disabled:opacity-40`}><PaperPlaneTilt className="size-4" weight="fill" /></button>
              </form>
              {!discuss && phase === "ask" && studio ? (
                <details className="mt-2 text-[13px] leading-5 text-white/75">
                  <summary className="cursor-pointer py-2 text-white">What can I say?</summary>
                  <ul className="space-y-2 pb-2">
                    <li>Open Voice Studio. Open Mimic. Go to my videos. Take me to Scene Studio.</li>
                    <li>In the editor, just say the change: make it shorter, add calm music, move clip two to the end.</li>
                    <li>Make a vertical video of a runner at dawn.</li>
                    <li>Create an image of a seaside café.</li>
                    <li>Plan a 15 second cartoon reel about a puppy. Then: Make the cast, make stills, animate my reel, export the reel.</li>
                    {process.env.NEXT_PUBLIC_MUSIC_VIDEO === "true" && <>
                      <li>Make a widescreen gospel music video for the full song, or a story music video about leaving the city. Add your song, then: Start, the words are right, make the pictures, approve the pictures, film the shots, finish my video. Or just say “next”.</li>
                      <li>On a music video: “in shot three, make it rain”, “film shot two again”, “film shot two”, “make shot two a scene”, “split shot three”, “make shot two shorter”, “undo”.</li>
                    </>}
                    <li>Checking a reel&apos;s stills: tap a shot and say the change, or say “in shot three, make the note bigger”.</li>
                    <li>Watching a film take: “in shot two, her coat should be red”. I’ll get the fix and ask before using it.</li>
                    <li>Remember this cast. What do you remember? Forget Ada. Say Siobhan as shi-vawn.</li>
                    <li>Make three UGC ads for my ceramic mug for up to 10 units.</li>
                    <li>Finish my reel for up to 12 units. I tell you the cost first and never go past your limit.</li>
                    <li>Plan four UGC ads for a travel mug. Then: Generate the campaign.</li>
                    <li>Make a motion ad for running shoes. Then: Preview motion ad, render final motion ad.</li>
                    <li>Make a long film about a lost city. Then: Approve direction, create film workspace, open takes, generate next take.</li>
                    <li>In Mimic: Mimic this performance at sunset. Then: Generate Mimic.</li>
                    <li>In AI Editor: Add captions. Then: Export the timeline.</li>
                  </ul>
                  Say one command at a time. Review each step before saying go.
                </details>
              ) : null}
              {!discuss && phase === "ask" ? <button type="button" className={styles.example} onClick={() => submit(example)}>Try: “{example}”</button> : null}
            </>
          ) : null}
        </section>
      ) : null}

      <button ref={orb} type="button" className={styles.orb} data-spot={spot} data-tucked={tucked && !opened ? "true" : undefined} data-scrolling={scrolling ? "true" : undefined} data-live={recording ? "true" : undefined} data-hide={(aside && !opened) || working || phase === "confirm" || (!!micStatus && !recording) || phase === "review" ? "true" : undefined}
        aria-label={recording ? "Finish recording" : `Talk to ${name}`}
        onClick={() => recording ? ears.current?.finish() : startListening()}>
        <Microphone className="size-6" weight="fill" />
      </button>

      {cursor.visible ? (
        <div aria-hidden className={styles.cursor} data-press={cursor.pressing ? "true" : undefined} style={{ transform: `translate3d(${cursor.x}px, ${cursor.y}px, 0)` }}>
          <svg width="26" height="30" viewBox="0 0 26 30"><path d="M2 2l20 14.2-9 1.5L8.200 26z" fill="var(--gold-400)" stroke="var(--ground-0)" strokeWidth="1.8" strokeLinejoin="round" /></svg>
          <span>{name}</span>
        </div>
      ) : null}
    </div>,
    document.body,
  )
}


function VoiceReport({ userId }: { userId?: string }) {
  const [rows, setRows] = useState(() => voiceTimer(userId).read())
  useEffect(() => {
    const update = () => setRows(voiceTimer(userId).read())
    window.addEventListener("visio-playback-ended", update)
    return () => window.removeEventListener("visio-playback-ended", update)
  }, [userId])
  if (!rows.length) return null
  return <details className="mb-3 rounded-lg border border-white/15 p-2 text-xs">
    <summary className="cursor-pointer">Last voice request · timing</summary>
    <dl className="mt-2 space-y-1">
      {rows.map(([label, value]) => <div className="flex justify-between gap-2" key={label}>
        <dt>{label}</dt><dd className="shrink-0 tabular-nums">{value}</dd>
      </div>)}
    </dl>
    <p className="mt-2 text-white/60">This tab only. Audio timing excludes acknowledgements.</p>
  </details>
}
