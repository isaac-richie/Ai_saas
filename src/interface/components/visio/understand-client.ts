import type { VisioCommand } from "@/core/services/visio/command"
import type { Understood } from "@/core/services/visio/understand"

const KINDS = new Set(["fast_video", "image", "reel", "ugc", "motion_ad", "film", "mimic", "music_video", "edit", "open"])

/** The page, as the model needs it: the path, and whether Create is showing longer films. */
export function currentPage(): string {
  const film = new URLSearchParams(location.search).get("mode") === "film"
  return `${location.pathname.replace(/[^\w\-/.]/g, "")}${film ? "?mode=film" : ""}`.slice(0, 120)
}

/** Asks the server what the creator meant. Null when it can't say, so Visio falls back to its rules. */
export async function understandSaid(said: string, context: { editing: boolean; previous: { said: string; asked: string } | null }, timeoutMs = 9_000): Promise<Understood | null> {
  try {
    const response = await fetch("/api/visio/understand", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ said: said.slice(0, 600), page: currentPage(), editing: context.editing, previous: context.previous }),
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!response.ok) return null
    const body = await response.json() as { command?: VisioCommand; question?: unknown }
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
export const ACKNOWLEDGEMENTS = ["Got it.", "Okay, one sec.", "Sure, one moment."] as const
let acknowledged = 0

/** A different acknowledgement each time, so it doesn't sound like a recording. */
export function nextAcknowledgement(): string {
  return ACKNOWLEDGEMENTS[acknowledged++ % ACKNOWLEDGEMENTS.length]
}
