/**
 * Held generations nobody came back for. A Quick video (or a longer-film shot) holds its units while
 * the provider works, and the status check commits or refunds them. If the creator closed the tab,
 * no status check runs, so a nightly sweep asks the provider how each one ended.
 */

/** Only look at holds at least this old: the creator's own status checks get the first go. */
export const SWEEP_MIN_AGE_MS = 30 * 60 * 1000
/** A task the provider still calls unfinished after this long is treated as failed and refunded. */
export const SWEEP_GIVE_UP_MS = 24 * 60 * 60 * 1000

export type ProviderOutcome = "completed" | "failed" | "pending" | "unknown"
export type SweepAction = "commit" | "refund" | "wait"

/** What to do with one held reservation, given how the provider says its task ended. */
export function sweepAction(outcome: ProviderOutcome, ageMs: number): SweepAction {
  if (outcome === "completed") return "commit"
  if (outcome === "failed") return "refund"
  // Still running, or the provider couldn't say: wait, unless it has been far too long.
  return ageMs >= SWEEP_GIVE_UP_MS ? "refund" : "wait"
}

/** Maps a provider status to an outcome. A failed status check (transient) is not a failed task. */
export function providerOutcome(status: string | null | undefined, transient = false): ProviderOutcome {
  if (transient) return "unknown"
  const s = (status || "").toLowerCase()
  if (s === "completed" || s === "succeeded" || s === "success") return "completed"
  if (s === "failed" || s === "fail" || s === "error" || s === "cancelled") return "failed"
  if (s === "processing" || s === "pending" || s === "queued" || s === "waiting" || s === "generating") return "pending"
  return "unknown"
}
