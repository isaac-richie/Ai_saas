import type { VisioCommand } from "@/core/services/visio/command"
import { NOT_CLEAR, type Understood, type VisioScreen } from "@/core/services/visio/understand"

const KINDS = new Set(["fast_video", "image", "reel", "ugc", "motion_ad", "film", "mimic", "music_video", "edit", "open", "music_step", "music_shot", "reel_step", "continue", "revise"])

/** The page, as the model needs it: the path, and whether Create is showing longer films. */
export function currentPage(): string {
  const film = new URLSearchParams(location.search).get("mode") === "film"
  return `${location.pathname.replace(/[^\w\-/.]/g, "")}${film ? "?mode=film" : ""}`.slice(0, 120)
}

/** Asks the server what the creator meant. Null only when it can't be reached, so Visio falls back to its rules. */
export async function understandSaid(said: string, context: { editing: boolean; previous: { said: string; asked: string } | null; screen?: VisioScreen | null }, timeoutMs = 9_000, cancel?: AbortSignal): Promise<Understood | null> {
  try {
    const response = await fetch("/api/visio/understand", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ said: said.slice(0, 600), page: currentPage(), editing: context.editing, screen: context.screen ?? null, previous: context.previous && { said: context.previous.said.slice(-600), asked: context.previous.asked.slice(0, 300) } }),
      signal: cancel ? AbortSignal.any([cancel, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
    })
    // It was read and made no sense: the rules would only guess, so ask.
    if (response.status === 422) return { say: NOT_CLEAR }
    if (!response.ok) return null
    const body = await response.json() as { command?: VisioCommand; question?: unknown; say?: unknown; ignore?: unknown }
    if (body.ignore === true) return { ignore: true }
    if (typeof body.say === "string" && body.say.trim()) return { say: body.say.trim().slice(0, 300) }
    if (typeof body.question === "string" && body.question.trim()) return { question: body.question.trim().slice(0, 200) }
    if (body.command && KINDS.has(body.command.kind)) return { command: body.command }
    return null
  } catch {
    return null
  }
}

export type AskedQuestion = { said: string; asked: string; at: number }

/** Visio's question, kept so a short answer ("Rolex") joins the request it was about. */
export function noteQuestion(said: string, asked: string): AskedQuestion {
  return { said, asked, at: Date.now() }
}

/** The last question, if it was asked within two minutes; older ones no longer apply. */
export function freshQuestion(asked: AskedQuestion | null, now = Date.now()): { said: string; asked: string } | null {
  return asked && now - asked.at < 120_000 ? { said: asked.said, asked: asked.asked } : null
}

let warmedAt = 0

/** Wakes the server's connection to the model when Visio opens, at most every four minutes, so the first request isn't slow. */
export function warmUp(now = Date.now()): boolean {
  if (now - warmedAt < 240_000) return false
  warmedAt = now
  void fetch("/api/visio/understand", { method: "GET", cache: "no-store" }).catch(() => {})
  return true
}

/** What Visio says the moment it starts thinking, so there's no silent wait. Kept short and fetched ahead. */
export const ACKNOWLEDGEMENTS = ["Let me see.", "Okay, one sec.", "One moment."] as const
let acknowledged = 0

/** A different acknowledgement each time, so it doesn't sound like a recording. */
export function pendingAcknowledgement(): string {
  return ACKNOWLEDGEMENTS[acknowledged % ACKNOWLEDGEMENTS.length]
}

export function nextAcknowledgement(): string {
  return ACKNOWLEDGEMENTS[acknowledged++ % ACKNOWLEDGEMENTS.length]
}

/** One read-only prediction per recording. No command is run until the final transcript matches. */
export function previewIntent() {
  const controller = new AbortController()
  let pending: { key: string; result: ReturnType<typeof understandSaid> } | undefined
  type Context = Parameters<typeof understandSaid>[1]
  const key = (text: string, context: Context) => JSON.stringify([currentPage(), text, context])
  return {
    prepare(text: string, context: Context) {
      if (pending || controller.signal.aborted) return
      pending = { key: key(text, context), result: understandSaid(text, context, 9000, controller.signal) }
    },
    take(text: string, context: Context) {
      if (!controller.signal.aborted && pending?.key === key(text, context)) return pending.result
      controller.abort()
      return null
    },
    cancel() { controller.abort() },
  }
}
