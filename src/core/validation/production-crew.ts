import { MAX_FILM_SHOTS, MAX_SHOT_PROMPT_CHARS, MIN_FILM_SHOTS, SHOT_EDITOR_BATCH } from "@/core/config/film"
import { MAX_FAST_TRACK_SECONDS, MIN_FAST_TRACK_SECONDS, KIE_VIDEO_MODEL_FAMILIES } from "@/core/config/kie-video-models"
import { z } from "zod"
import { studioAdCampaignPlanSchema, studioAdCampaignDeliverableSchema } from "./studio-ad"

const note = z.string().min(3).max(600)

export const continuityLedgerSchema = z.object({
  subjectIdentity: z.string().min(3).max(300),
  wardrobe: z.string().min(3).max(300),
  heroObjects: z.array(z.string().min(2).max(160)).max(8),
  location: z.string().min(3).max(300),
  environment: z.string().min(3).max(300),
  palette: z.array(z.string().min(2).max(80)).min(1).max(8),
  lighting: z.string().min(3).max(300),
  screenDirection: z.string().min(3).max(220),
  cameraRules: z.string().min(3).max(300),
  invariants: z.array(z.string().min(3).max(180)).min(3).max(12),
})

export const shotContinuityStateSchema = z.object({
  startState: z.string().min(3).max(300),
  endState: z.string().min(3).max(300),
  carriedDetails: z.array(z.string().min(2).max(160)).min(3).max(12),
  intentionalChanges: z.array(z.string().min(2).max(160)).max(4),
})

export const productionBibleSchema = z.object({
  title: z.string().min(3).max(120),
  treatment: note,
  audienceEmotion: note,
  world: note,
  continuityAnchors: z.array(z.string().min(3).max(240)).min(1).max(8),
  // Optional only so productions planned before continuity-ledger v2 remain readable.
  // Structured Outputs requires optional object properties to be nullable.
  continuityLedger: continuityLedgerSchema.nullable(),
  beats: z.array(note).min(MIN_FILM_SHOTS).max(MAX_FILM_SHOTS),
  assumptions: z.array(note).max(6),
})

export const departmentDirectionSchema = z.object({
  approach: note,
  shotDirections: z.array(note).min(MIN_FILM_SHOTS).max(MAX_FILM_SHOTS),
  constraints: z.array(note).min(1).max(6),
})

export const crewShotsSchema = z.object({
  shots: z.array(z.object({
    title: z.string().min(3).max(120),
    intent: z.string().min(5).max(220),
    action: z.string().min(10).max(500),
    prompt: z.string().min(30).max(MAX_SHOT_PROMPT_CHARS),
    negativePrompt: z.string().min(5).max(500),
    // The crew writes for these two; the creator's own model for the shot always wins over it.
    model: z.enum(["kling", "seedance"]),
    editNote: z.string().min(3).max(1200),
    continuity: shotContinuityStateSchema.nullable(),
  })).min(MIN_FILM_SHOTS).max(MAX_FILM_SHOTS),
})

/** Re-planning chosen shots only (Keep Progress Step 4): one or more rewritten shots, in order. */
export const crewShotRewriteSchema = z.object({
  shots: z.array(crewShotsSchema.shape.shots.element).min(1).max(MAX_FILM_SHOTS),
})

export const crewReviewSchema = z.object({
  summary: note,
  findings: z.array(z.object({
    shotNumber: z.number().int().min(1).max(MAX_FILM_SHOTS),
    severity: z.enum(["note", "blocking"]),
    evidence: note,
    correction: note,
  })).max(48),
})

export const crewMetadataSchema = z.object({
  version: z.union([z.literal(1), z.literal(2)]),
  model: z.string(),
  createdAt: z.string(),
  bible: productionBibleSchema,
  camera: departmentDirectionSchema,
  lighting: departmentDirectionSchema,
  productionDesign: departmentDirectionSchema.optional(),
  performance: departmentDirectionSchema.optional(),
  review: crewReviewSchema,
  // These identify completed model calls, not generated footage.
  // Five to seven roles, plus one more shot-editor step for each extra batch a long film is written in
  // (a 24-shot film is written in two batches of 12, so it records 8 steps).
  stages: z.array(z.object({ role: z.string(), responseId: z.string(), model: z.string().optional() })).refine(
    (stages) => stages.length >= 5 && stages.length <= 7 + Math.ceil(MAX_FILM_SHOTS / SHOT_EDITOR_BATCH) - 1,
    "Crew plans must contain the five to seven crew roles, with one shot-editor step per batch.",
  ),
})

export const productionPlanSchema = studioAdCampaignPlanSchema.extend({
  // Editorial notes are not provider prompts and need room for complete cut/compositing instructions.
  deliverables: z.array(studioAdCampaignDeliverableSchema.extend({
    // Film shot prompts may use the full film budget (2,000), not the campaign cap of 1,200.
    masterPrompt: z.string().min(30).max(MAX_SHOT_PROMPT_CHARS),
    durationSeconds: z.number().int().min(MIN_FAST_TRACK_SECONDS).max(MAX_FAST_TRACK_SECONDS),
    productionNotes: z.array(z.string().min(3).max(1200)).max(5).default([]),
  })).min(MIN_FILM_SHOTS).max(MAX_FILM_SHOTS),
  crew: crewMetadataSchema.optional(),
})
export type ProductionPlan = z.infer<typeof productionPlanSchema>
export type CrewMetadata = z.infer<typeof crewMetadataSchema>

function hasExecutableProviderPrompt(prompt: string) {
  const normalized = prompt.replace(/\s+/g, " ").trim()
  // Provider prompts are the only text the renderer executes. Do not let a
  // truncated internal planning note prevent a creator from reaching takes.
  return normalized.length >= 30
    && normalized.length <= MAX_SHOT_PROMPT_CHARS
    && /[.!?…][\])"']*$/.test(normalized)
}

function supportsRequestedTiming(model: string, durationSeconds: number) {
  const family = KIE_VIDEO_MODEL_FAMILIES.find((item) => item.id === model)
  if (!family) return false
  return durationSeconds >= family.minSeconds && durationSeconds <= family.maxSeconds
}

export function canApproveProduction(plan: unknown): boolean {
  const parsed = productionPlanSchema.safeParse(plan)
  if (!parsed.success) return false
  if (!parsed.data.deliverables.every(shot =>
    hasExecutableProviderPrompt(shot.masterPrompt)
    && supportsRequestedTiming(shot.modelFamilyId, shot.durationSeconds)
  )) return false
  if (parsed.data.crew?.version === 2) {
    return Boolean(
      parsed.data.crew.bible.continuityLedger
      && parsed.data.deliverables.every(shot => shot.continuityStartState && shot.continuityEndState)
    )
  }
  return true
}

export type CrewFinding = z.infer<typeof crewReviewSchema>["findings"][number]

/** Reviewer findings the crew marked as blocking. Advisory: they never gate approval alone. */
export function blockingFindings(plan: unknown): CrewFinding[] {
  const parsed = productionPlanSchema.safeParse(plan)
  if (!parsed.success) return []
  return parsed.data.crew?.review.findings.filter(finding => finding.severity === "blocking") ?? []
}

/** A lineage may spend one crew repair on advisory findings; later findings are approve-anyway only. */
export function findingsRepairUsed(planningContext: unknown): boolean {
  return Boolean(planningContext && typeof planningContext === "object"
    && (planningContext as { findingsRepairUsed?: unknown }).findingsRepairUsed === true)
}
