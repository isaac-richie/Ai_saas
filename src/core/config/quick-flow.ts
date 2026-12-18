/**
 * Quick video's 4-step flow (developer brief, issue 2): Prompt → 1 Still → Approve → Animate.
 * Which step the creator is on, from the still's state and the video made from it.
 */
export const QUICK_FLOW_STEPS = ["Prompt", "Still", "Approve", "Animate"] as const

export type QuickFlowStep = 1 | 2 | 3 | 4

export function quickFlowStep(input: {
  stillPhase: "idle" | "generating" | "ready" | "failed"
  /** The video was started from the still that's showing now. */
  animated: boolean
  videoStatus: "idle" | "processing" | "completed" | "failed"
}): { step: QuickFlowStep; done: boolean } {
  if (input.stillPhase === "idle") return { step: 1, done: false }
  if (input.stillPhase === "generating" || input.stillPhase === "failed") return { step: 2, done: false }
  if (!input.animated) return { step: 3, done: false }
  return { step: 4, done: input.videoStatus === "completed" }
}
