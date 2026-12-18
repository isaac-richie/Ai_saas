/**
 * Kie sometimes accepts a task and then never records it: every status check answers
 * "recordInfo is null", which the provider treats as "still pending". Without a limit such a clip
 * would spin forever with the user's units held. After this long with no record at all, we call
 * the task lost: it fails, the held units go back, and the person can try again.
 */
export const LOST_TASK_AFTER_MS = 10 * 60 * 1000

export const LOST_TASK_MESSAGE = "The video service lost this clip before it started. Nothing was charged. Try again."

export function isLostTask(stateRaw: unknown, startedAt: string | null | undefined, now = Date.now()): boolean {
  if (stateRaw !== "recordInfo_pending" || !startedAt) return false
  const started = Date.parse(startedAt)
  return Number.isFinite(started) && now - started >= LOST_TASK_AFTER_MS
}
