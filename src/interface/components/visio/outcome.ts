import type { Stage } from "./stage"

/** Error messages the page shows right now, outside Visio's own panel. */
export function pageAlerts(): Set<string> {
  // Inline errors, and error pop-ups (which vanish after a few seconds).
  return new Set([...document.querySelectorAll<HTMLElement>('[role="alert"], [data-sonner-toast][data-type="error"]')]
    .filter((el) => !el.closest("[data-visio]") && el.getClientRects().length > 0)
    .map((el) => el.textContent?.replace(/\s+/g, " ").trim() ?? "")
    .filter(Boolean))
}

export type Outcome = { ok: true } | { ok: false; reason: string } | { ok: "slow" }

/**
 * After Visio pressed a button: wait for the page's real result rather than assume it worked.
 * Done when `done()` is true; failed when the page shows a new error (one not there at `before`)
 * or `failed()` names one; "slow" when neither happened in time. Honours pause and stop.
 */
export async function awaitOutcome(stage: Stage, options: {
  before: Set<string>
  done: () => boolean
  failed?: () => string | null
  timeoutMs: number
  every?: number
}): Promise<Outcome> {
  const deadline = Date.now() + options.timeoutMs
  for (;;) {
    await stage.ready()
    if (options.done()) return { ok: true }
    const named = options.failed?.()
    if (named) return { ok: false, reason: plainProblem(named) }
    const fresh = [...pageAlerts()].find((text) => !options.before.has(text))
    if (fresh) return { ok: false, reason: plainProblem(fresh) }
    if (Date.now() >= deadline) return { ok: "slow" }
    await new Promise((resolve) => setTimeout(resolve, options.every ?? 700))
  }
}

const TECHNICAL = /unexpected response was received from the server|failed to fetch|networkerror|load failed|fetch failed|server components render|internal server error|digest:|ECONN|ETIMEDOUT|^\s*5\d\d\b/i

/** A message fit to say out loud: server and network jargon becomes plain words. */
export function plainProblem(message: string): string {
  const text = message.replace(/\s+/g, " ").trim()
  if (!text || TECHNICAL.test(text)) return "I couldn’t reach the server. Check the page before trying again, so nothing runs twice."
  return text.length > 240 ? text.slice(0, 237).trimEnd() + "…" : text
}
