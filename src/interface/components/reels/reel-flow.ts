import { ratings } from "@/core/services/visio/outcomes"
/**
 * The Reels page's state rules, kept pure so they are tested without a browser: which step the
 * creator is on, what each shot becomes once a hook is picked, what the reel will use up, and what
 * is safe to keep in the browser between visits.
 */
import { CLIP_SECONDS, reelUsage } from "@/core/config/reels"
import { fastTrackUnitsForDuration } from "@/core/config/kie-video-models"
import { shotCast, type CastMember, type ReelPlan, type ReelShot } from "@/core/services/reels/director"

export type Job = {
  status: "idle" | "working" | "ready" | "failed"
  url?: string | null
  taskId?: string | null
  /** Quick image's signed ticket for its status check. */
  ticket?: string | null
  error?: string | null
  attempts?: number
  /** The still came from the creator's own image, so it is never generated. */
  own?: boolean
  /** The still before a change was asked for; it comes back if the change fails. */
  previous?: string | null
  rating?: Omit<import("@/core/services/visio/outcomes").Rating,"kept">
  budgeted?: boolean
}
export const IDLE: Job = { status: "idle" }

export type ShotRun = { still: Job; clip: Job; approved: boolean }

export type ReelStep = "brief" | "plan" | "stills" | "reel"
export const REEL_STEPS: { id: ReelStep; label: string }[] = [
  { id: "brief", label: "Brief" },
  { id: "plan", label: "Plan" },
  { id: "stills", label: "Stills" },
  { id: "reel", label: "Reel" },
]

/** The shots as they will be made: the chosen hook plays over shot 1 and sets its opening visual. */
export function effectiveShots(plan: ReelPlan, hookIndex: number): ReelShot[] {
  const hook = plan.hooks[hookIndex] ?? plan.hooks[0]
  return plan.shots.map((s, i) => (i === 0 && hook && s.image === null ? { ...s, visual: hook.visual, on_screen: hook.text } : i === 0 && hook ? { ...s, on_screen: hook.text } : s))
}

/** Generations this reel will use: a still for every shot without the creator's image, and one clip per shot. */
export function usageFor(shots: Pick<ReelShot, "image">[]) {
  const usage = reelUsage(shots.length, fastTrackUnitsForDuration(CLIP_SECONDS))
  return { images: shots.filter((s) => s.image === null).length, clips: shots.length, videoUnits: usage.videoUnits }
}

export function stillsReady(runs: ShotRun[]) {
  return runs.length > 0 && runs.every((r) => r.still.status === "ready" && r.still.url)
}
export function allApproved(runs: ShotRun[]) {
  return stillsReady(runs) && runs.every((r) => r.approved)
}
export function clipsReady(runs: ShotRun[]) {
  return runs.length > 0 && runs.every((r) => r.clip.status === "ready" && r.clip.url)
}

/** A failed clip is tried once more on its own (a failed generation is refunded, so the retry is free). */
export const MAX_CLIP_ATTEMPTS = 2
export function shouldRetryClip(job: Job) {
  return job.status === "failed" && !job.previous && !job.budgeted && (job.attempts ?? 1) < MAX_CLIP_ATTEMPTS
}

/**
 * What is kept in the browser: the plan and finished files, plus the task ids of anything still
 * generating so the page picks it up again. Nothing secret is stored here; the image ticket only
 * proves the task belongs to this signed-in creator.
 */
export function sanitizeRuns(raw: unknown): ShotRun[] {
  if (!Array.isArray(raw)) return []
  const job = (j: unknown): Job => {
    const o = (j && typeof j === "object" ? j : {}) as Record<string, unknown>
    const status = o.status === "ready" || o.status === "working" || o.status === "failed" ? o.status : "idle"
    const str = (v: unknown) => (typeof v === "string" && v.length < 2000 ? v : null)
    // Something "working" with no task to check can't be resumed; start it again.
    if (status === "working" && !str(o.taskId)) {
      const url = str(o.previous)
      if (url) return { status: "ready", url, error: "The earlier version is back. Check activity before retrying." }
      if (o.budgeted === true) return { status: "failed", error: "Lost contact during submission. Check activity before retrying." }
      return IDLE
    }
    if (status === "ready" && !str(o.url)) return IDLE
    const valid = ratings([{...(o.rating as object),kept:false}])[0]
    const rating = valid ? {take:valid.take,model:valid.model,profile:valid.profile,units:valid.units} : undefined
    return { ...(rating ? {rating} : {}), status, url: str(o.url), taskId: str(o.taskId), ticket: str(o.ticket), error: str(o.error), attempts: typeof o.attempts === "number" ? o.attempts : undefined, own: o.own === true, previous: str(o.previous), ...(o.budgeted === true ? { budgeted: true } : {}) }
  }
  return raw.slice(0, 16).map((r) => {
    const o = (r && typeof r === "object" ? r : {}) as Record<string, unknown>
    return { still: job(o.still), clip: job(o.clip), approved: o.approved === true }
  })
}

export function stepFor(state: { planned: boolean; runs: ShotRun[]; assembling: boolean }): ReelStep {
  if (!state.planned) return "brief"
  if (state.assembling || state.runs.some((r) => r.clip.status !== "idle")) return "reel"
  if (state.runs.some((r) => r.still.status !== "idle")) return "stills"
  return "plan"
}

/** What each step is called in a sentence. */
export const STEP_NAMES: Record<ReelStep, string> = { brief: "the brief", plan: "the script", stills: "the pictures", reel: "your reel" }
const place = (step: ReelStep) => REEL_STEPS.findIndex((s) => s.id === step)
export const stepBefore = (step: ReelStep): ReelStep | null => REEL_STEPS[place(step) - 1]?.id ?? null
/** The step on screen: an earlier one they went back to, or as far as the reel has come. */
export const shownStep = (reached: ReelStep, wanted: ReelStep | null): ReelStep => (wanted && place(wanted) < place(reached) ? wanted : reached)

/** The cast members who appear in at least one generated still (shots using the creator's own image need no portrait). */
export function castToPortray(plan: Pick<ReelPlan, "cast">, shots: Pick<ReelShot, "image" | "cast">[]): CastMember[] {
  const seen = new Set<string>()
  for (const s of shots) if (s.image === null) for (const c of shotCast(plan, s)) seen.add(c.name.toLowerCase())
  return (plan.cast ?? []).filter((c) => seen.has(c.name.toLowerCase()))
}

export function portraitsReady(cast: Pick<CastMember, "name">[], portraits: Record<string, Job>) {
  return cast.every((c) => { const j = portraits[c.name.toLowerCase()]; return j?.status === "ready" && Boolean(j.url) })
}

/** Portraits kept between visits, with the same rules as a shot's still. */
export function sanitizePortraits(raw: unknown): Record<string, Job> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {}
  const out: Record<string, Job> = {}
  for (const [k, v] of Object.entries(raw as Record<string, unknown>).slice(0, 4)) {
    if (k.length > 24) continue
    out[k] = sanitizeRuns([{ still: v }])[0].still
  }
  return out
}

export function formatSeconds(s: number) {
  return `${Math.round(s * 10) / 10} s`
}

export function replacementFailure(previous: string | null | undefined, error: string): Job {
  return previous ? {status:"ready", url:previous, previous:null, taskId:null, error:error+" Original clip kept."} : {status:"failed",error}
}
