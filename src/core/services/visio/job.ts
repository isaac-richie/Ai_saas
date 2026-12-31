/**
 * A job handed to Visio: finish a reel within a limit. The plan is worked out up front from what
 * is still missing, so the creator hears the full cost before saying yes.
 */
export const MAX_JOB_UNITS = 20

export type ReelJobState = {
  /** Cast portraits still to make, and stills still to make. Each is one image unit. */
  portraits: number
  stills: number
  /** Clips still to make and their video units. */
  clips: number
  clipUnits: number
  exported: boolean
  review?: boolean
  revision?: string
}

export type ReelJobPlan = { steps: string[]; units: number }

export function reelJobPlan(s: ReelJobState): ReelJobPlan {
  const steps: string[] = []
  if (s.portraits) steps.push(`${s.portraits} cast portrait${s.portraits === 1 ? "" : "s"}`)
  if (s.stills) steps.push(`${s.stills} still${s.stills === 1 ? "" : "s"}`)
  if (s.clips) steps.push(`${s.clips} clip${s.clips === 1 ? "" : "s"} (${s.clipUnits} video unit${s.clipUnits === 1 ? "" : "s"})`)
  if (!s.exported) steps.push("the export")
  return { steps, units: s.portraits + s.stills + s.clipUnits }
}

const list = (items: string[]) => items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`

/** What Visio says before a job: the question, or why it can't start. */
export function reelJobQuestion(s: ReelJobState, limit: number | null): { question: string } | { problem: string } {
  const plan = reelJobPlan(s)
  if (!plan.steps.length) return { problem: "This reel is already finished." }
  if (s.review && !s.portraits && !s.stills) return { problem: reviewStop(s.clips ? "clips" : "export", true)! }
  if (s.review && limit === null) return { problem: reelAdvice(s) }
  if (limit === null) return { problem: `Finishing this reel takes about ${plan.units} unit${plan.units === 1 ? "" : "s"}. Tell me a limit, like “finish my reel for up to ${Math.min(MAX_JOB_UNITS, plan.units + 2)} units”.` }
  if (limit > MAX_JOB_UNITS) return { problem: `I can take jobs up to ${MAX_JOB_UNITS} units. Give me a smaller limit, or go step by step.` }
  const required = s.review ? s.portraits + s.stills : plan.units
  if (required > limit) return { problem: `${s.review ? "Making the pictures" : "Finishing this reel"} takes about ${required} units, more than your limit of ${limit}. Give me a higher limit, or go step by step.` }
  if (s.review) {
    const first = s.portraits + s.stills
    return { question: `Make the remaining portraits and stills for about ${first} units, then stop for your approval? Animation and export are separate. Your limit is ${limit}.` }
  }
  return { question: `Finish this reel on my own: ${list(plan.steps)}. That's about ${plan.units} unit${plan.units === 1 ? "" : "s"}, and I'll never go past ${limit}. If a clip has to be redone it comes from the same limit. Go?` }
}

/** Estimates count only outstanding work. No inference about provider prices or account balance. */
export function reelAdvice(state: ReelJobState) {
  const { units } = reelJobPlan(state)
  if (!units) return "All clips are ready. Export without generating anything else."
  if (state.review) {
    const first = state.portraits + state.stills
    if (!first) return reviewStop("clips", true)!
    if (first > MAX_JOB_UNITS) return "The pictures exceed the job cap. Use your own images or work in stages."
    return `Ask Visio to finish my reel for up to ${first} units. It will stop at the pictures. Animation is a separate approval for ${state.clipUnits} units.`
  }
  const saving = state.stills ? `Use your own images for the remaining stills to save up to ${state.stills} image units.`
    : "Keep the finished frames. Redo only shots that fail review."
  return saving + " " + (units > MAX_JOB_UNITS ? "Over the single job cap. Work in stages." : `For a tight cap, ask Visio to finish my reel for up to ${units} units.`)
}

export function reviewStop(step: string, review: boolean) {
  if (!review) return null
  if (step === "clips") return "Check the stills. Choose Approve & animate to start a separate batch at the price shown."
  if (step === "export") return "Your clips are ready. Check the cuts and choose Export reel when satisfied."
  return null
}
