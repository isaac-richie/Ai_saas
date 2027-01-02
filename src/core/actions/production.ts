"use server"


import { condensePrompt } from "@/core/services/prompt-condenser"
import { z } from "zod"
import { createClient } from "@/infrastructure/supabase/server"
import { createAdminClient } from "@/infrastructure/supabase/admin"
import { trimToLastSentence } from "@/core/services/production-crew"
import { productionPlanSchema, canApproveProduction, productionBibleSchema, departmentDirectionSchema, crewShotsSchema, blockingFindings, findingsRepairUsed } from "@/core/validation/production-crew"
import { generateFastVideo, persistFastVideoMedia, pollFastVideoStatus } from "@/core/actions/fast-video"
import { resolveKieVideoModelByFamily, clampDurationForFamily, getKieVideoModelFamily } from "@/core/config/kie-video-models"
import type { Json } from "@/core/types/db"
import { labelProductionAssets, productionAssetsSchema, ownsAssetUrl, resolveReferenceTags, selectEndReference, selectOpeningReference, selectShotReferences, type ProductionAsset } from "@/core/validation/production-assets"
import { buildRevisionContext, revisionSaveError } from "@/core/utils/production/revision-context"
import { isFilmAspectRatio, productionShotSettingsSchema } from "@/core/validation/production-settings"
import { movedLockIssues, planLockedRequest, resolveLocks } from "@/core/services/long-form-locks"
import { isRetiredShot, livePlanShots } from "@/core/services/production-shots"
import { isWholeFilm, normalizeShotScope } from "@/core/services/production-replan"
import { loadFilmLocks, requestFingerprint, verifyPinnedImages } from "@/core/services/long-form-lock-store"
import { mediaCountLabel, resolveVideoRefs } from "@/core/services/long-form-video-refs"
import { loadFilmVideoRefs, verifyPinnedClips } from "@/core/services/long-form-video-store"

const updateSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), brief: z.string().trim().min(8).max(50000), assets: productionAssetsSchema.default([]), shotSettings: productionShotSettingsSchema }),
  z.object({ action: z.literal("plan"), id: z.string().uuid(), plan: productionPlanSchema }),
  z.object({ action: z.literal("approve"), id: z.string().uuid(), acknowledgeFindings: z.boolean().optional() }),
])

export async function listProductions() {
  const db = await createClient()
  const { data: { user } } = await db.auth.getUser()
  if (!user) return { error: "Please sign in." }
  const data = []
  for (let offset = 0; ; offset += 100) {
    const { data: page, error } = await db.from("production_jobs").select("*").eq("user_id", user.id).order("created_at", { ascending: false }).order("id").range(offset, offset + 99)
    if (error) return { error: "Could not load saved productions. Please retry." }
    data.push(...(page || []))
    if (!page || page.length < 100) break
  }
  return { data }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function updateProduction(input: unknown): Promise<{ data?: any; error?: string; notice?: string }> {
  const parsed = updateSchema.safeParse(input)
  if (!parsed.success) return { error: "Please check the production details." }
  const db = await createClient()
  const { data: { user } } = await db.auth.getUser()
  if (!user) return { error: "Please sign in." }
  const payload = parsed.data
  if (payload.action === "create" && payload.assets.some(asset => !ownsAssetUrl(asset.url, user.id))) return { error: "Choose references uploaded to your account." }
  if (payload.action === "approve") {
    const { data: job, error } = await db.from("production_jobs").select("plan").eq("id", payload.id).eq("user_id", user.id).maybeSingle()
    if (error || !job || !canApproveProduction(job.plan)) return { error: "The executable prompts need a repair before approval. Check each shot's prompt, model, duration, and continuity handoff." }
    // Crew findings are advisory, but approving past them must be a deliberate choice.
    if (blockingFindings(job.plan).length > 0 && !payload.acknowledgeFindings) return { error: "The crew flagged continuity notes on this plan. Review them, then choose Approve anyway or Repair with crew." }
  }
  const query = payload.action === "create"
    ? db.from("production_jobs").insert({ user_id: user.id, brief: payload.brief, planning_context: { shotSettings: payload.shotSettings }, ...(payload.assets.length ? { reference_assets: payload.assets } : {}) })
    : db.from("production_jobs").update(payload.action === "plan"
      ? { status: "awaiting_approval", plan: payload.plan }
      : { status: "approved" }).eq("id", payload.id).eq("user_id", user.id).eq("status", payload.action === "plan" ? "brief" : "awaiting_approval")
  let { data, error } = await query.select("*").single()
  let notice: string | null = null
  // Before migration 0043 the database caps briefs at 4,000 characters: condense a longer brief
  // with the AI director (meaning kept, not cut off) and save that, instead of failing.
  if (error?.code === "23514" && payload.action === "create" && payload.brief.length > 4000) {
    try {
      const condensed = await condensePrompt(payload.brief, 3900, "video")
      ;({ data, error } = await db.from("production_jobs").insert({ user_id: user.id, brief: condensed.prompt, planning_context: { shotSettings: payload.shotSettings }, ...(payload.assets.length ? { reference_assets: payload.assets } : {}) }).select("*").single())
      if (!error) notice = `Your brief was ${payload.brief.length.toLocaleString()} characters, so the crew condensed it to ${condensed.to.toLocaleString()} to save it. Apply migration 0043 to keep long briefs in full.`
    } catch {
      return { error: `Your brief is ${payload.brief.length.toLocaleString()} characters; this database stores up to 4,000 until migration 0043 is applied. Shorten it, or apply the migration.` }
    }
  }
  if (error && ["42703", "PGRST204"].includes(error.code || "")) return { error: "Reference storage is not configured yet. Apply migration 0026, then save your brief again. Your draft is still here." }
  if (error) {
    console.error("updateProduction failed", { action: payload.action, code: error.code, message: error.message })
    return { error: payload.action === "create"
      ? `Could not save this brief (${error.code ?? "unknown"}). Your draft is still here; try again.`
      : "Could not save this production. Refresh and try again; the plan may already have changed." }
  }
  return { data, ...(notice ? { notice } : {}) }
}

const productionRevisionSchema = z.object({
  productionId: z.string().uuid(),
  direction: z.string().trim().min(8).max(50000),
  repair: z.boolean().optional(),
  shotSettings: productionShotSettingsSchema.optional(),
  /** Re-plan only these shots (1-based). Left out, or every shot, means the whole film. */
  shotNumbers: z.array(z.number().int().min(1).max(24)).min(1).max(24).optional(),
  /** Approving the new plan keeps each re-planned shot's approved take (default) or clears it. Takes are never deleted. */
  keepWork: z.boolean().default(true),
})

const replaceProductionReferencesSchema = z.object({
  id: z.string().uuid(),
  assets: productionAssetsSchema,
})

/**
 * References remain editable until a paid take has been submitted. This lets
 * creators correct a sheet discovered during planning without abandoning the
 * film, while preserving the exact assets used by any rendered take.
 */
export async function replaceProductionReferences(input: unknown) {
  const parsed = replaceProductionReferencesSchema.safeParse(input)
  if (!parsed.success) return { error: "Check the reference files and try again." }
  const db = await createClient()
  const { data: { user } } = await db.auth.getUser()
  if (!user) return { error: "Please sign in." }
  if (parsed.data.assets.some(asset => !ownsAssetUrl(asset.url, user.id))) return { error: "Choose references uploaded to your account." }
  const { data: job, error: jobError } = await db.from("production_jobs")
    .select("id,status,scene_id,parent_job_id")
    .eq("id", parsed.data.id)
    .eq("user_id", user.id)
    .in("status", ["brief", "awaiting_approval", "approved"])
    .maybeSingle()
  if (jobError || !job) return { error: "This production is not available for reference changes." }

  // A locked image can't leave the library while a lock still requires it. (Replacing a file keeps the
  // asset and its lock: the lock stays pinned to the version it was saved with.)
  try {
    const locks = await loadFilmLocks(db, (job.parent_job_id as string | null) || (job.id as string))
    const keptIds = new Set(parsed.data.assets.map(asset => asset.id))
    const required = [...locks.scene, ...Object.values(locks.shots).flat()].filter(binding => !keptIds.has(binding.assetId))
    if (required.length) return { error: `"${required[0].assetName}" is a locked image. Unlock it from its shot first, then remove it here.` }
    // The same holds for a video a shot or scene uses as a reference.
    const videoRefs = await loadFilmVideoRefs(db, (job.parent_job_id as string | null) || (job.id as string))
    const usedVideo = [...videoRefs.scene, ...Object.values(videoRefs.shots).flat()].find(binding => !keptIds.has(binding.assetId))
    if (usedVideo) return { error: `"${usedVideo.assetName}" is a video reference. Unlock it from its shot first, then remove it here.` }
  } catch {
    return { error: "Could not check locked images. Your references are unchanged." }
  }

  if (job.scene_id) {
    const { data: shots, error: shotsError } = await db.from("shots").select("id").eq("scene_id", job.scene_id)
    if (shotsError) return { error: "Could not verify the production takes. Your references are unchanged." }
    const shotIds = (shots || []).map(shot => shot.id)
    if (shotIds.length) {
      const { data: generated, error: generatedError } = await db.from("generation_jobs").select("id").in("shot_id", shotIds).limit(1).maybeSingle()
      if (generatedError) return { error: "Could not verify the production takes. Your references are unchanged." }
      if (generated) return { error: "References lock once a video has been generated, so finished takes keep their source. To use a new image, revise the plan (Adjust production direction) to start a new version." }
    }
  }

  const { data, error } = await db.from("production_jobs")
    .update({ reference_assets: parsed.data.assets })
    .eq("id", parsed.data.id)
    .eq("user_id", user.id)
    .select("*")
    .maybeSingle()
  if (error) return { error: "Could not update the references. Your saved brief is unchanged." }
  if (!data) return { error: "This production is not available for reference changes." }
  return { data }
}

function repairTerminalNegativeInstruction(prompt: string) {
  const normalized = prompt.replace(/\s+/g, " ").trim()
  // A frequent structured-output failure is a clipped terminal exclusion such
  // as "No music, morphing". This is a deterministic grammar repair, not a
  // creative rewrite: it preserves the two exclusions and makes the provider
  // instruction executable.
  const match = normalized.match(/\bno\s+([a-z][a-z -]{1,80}),\s*([a-z][a-z -]{1,80})$/i)
  if (!match || match.index === undefined) return null
  const prefix = normalized.slice(0, match.index).trimEnd()
  const separator = prefix && !/[.!?…]["')\]]*$/.test(prefix) ? "." : ""
  return `${prefix}${separator}${prefix ? " " : ""}Do not add ${match[1].trim()} or ${match[2].trim()}.`
}

export async function applyMechanicalPlanRepair(input: unknown) {
  const id = z.string().uuid().safeParse(input)
  if (!id.success) return { error: "Choose a valid production." }
  const db = await createClient()
  const { data: { user } } = await db.auth.getUser()
  if (!user) return { error: "Please sign in." }
  const { data: job, error } = await db.from("production_jobs")
    .select("id,plan")
    .eq("id", id.data)
    .eq("user_id", user.id)
    .eq("status", "awaiting_approval")
    .maybeSingle()
  if (error || !job) return { error: "This production is not available for automatic repair." }
  const parsed = productionPlanSchema.safeParse(job.plan)
  if (!parsed.success) return { error: "This plan needs a crew repair because its saved structure is incomplete." }

  const repairedShots = new Set<number>()
  const deliverables = parsed.data.deliverables.map((shot, index) => {
    const masterPrompt = repairTerminalNegativeInstruction(shot.masterPrompt) ?? trimToLastSentence(shot.masterPrompt)
    if (!masterPrompt) return shot
    repairedShots.add(index + 1)
    return { ...shot, masterPrompt }
  })
  const repaired = repairedShots.size
  // The reviewer's finding described the cut-off prompt; once it ends cleanly that finding is resolved.
  const crew = parsed.data.crew && { ...parsed.data.crew, review: { ...parsed.data.crew.review, findings: parsed.data.crew.review.findings.filter(finding => !repairedShots.has(finding.shotNumber)) } }
  const plan = { ...parsed.data, deliverables, ...(crew ? { crew } : {}) }
  if (!repaired) return { error: "No safe automatic prompt repair applies to this plan. Use crew repair for a creative or continuity issue." }
  if (!canApproveProduction(plan)) return { error: "The automatic repair was not enough to satisfy the production gate. Use crew repair for the remaining issue." }

  const { data, error: updateError } = await db.from("production_jobs")
    .update({ plan })
    .eq("id", job.id)
    .eq("user_id", user.id)
    .eq("status", "awaiting_approval")
    .select("*")
    .maybeSingle()
  if (updateError || !data) return { error: "Could not save the automatic repair. Your plan is unchanged." }
  return { data, repaired }
}

async function getShotReferenceImage(db: Awaited<ReturnType<typeof createClient>>, shotId: string, userId: string) {
  const { data, error } = await db
    .from("shot_elements")
    .select("elements(id,type,image_url)")
    .eq("shot_id", shotId)
  if (error) return null

  const candidates = (data || [])
    .flatMap((item) => item.elements || [])
    .filter((element): element is { id: string; type: string; image_url: string | null } => Boolean(element.image_url && ownsAssetUrl(element.image_url, userId)))
    .sort((a, b) => Number(b.type === "reference_image") - Number(a.type === "reference_image"))
  return candidates[0]?.image_url || null
}

function buildReferenceElements(assets: ProductionAsset[], userId: string) {
  const images = assets.filter(asset => asset.mediaType === "image" && ownsAssetUrl(asset.url, userId))
  if (images.length < 2) return []
  const groups = images.length <= 4
    ? [images]
    : images.length === 5
      ? [images.slice(0, 3), images.slice(3)]
      : [images.slice(0, 3), images.slice(3, 6)]
  return groups.map((group, index) => ({
    name: `reference_set_${index + 1}`,
    description: group.map(asset => `${asset.role}: ${asset.name}`).join("; ").slice(0, 500),
    image_urls: group.map(asset => asset.url),
  }))
}

export async function createProductionRevision(input: unknown) {
  const parsed = productionRevisionSchema.safeParse(input)
  if (!parsed.success) return { error: "Describe the direction you want revised." }
  const db = await createClient()
  const { data: { user } } = await db.auth.getUser()
  if (!user) return { error: "Please sign in." }
  const { data: source } = await db.from("production_jobs").select("*").eq("id", parsed.data.productionId).eq("user_id", user.id).maybeSingle()
  if (!source) return { error: "Production not found." }
  const lineageRoot = source.parent_job_id || source.id
  const { data: latestRevision, error: latestError } = await db.from("production_jobs").select("*").eq("user_id", user.id).eq("parent_job_id", lineageRoot).order("revision_number", { ascending: false }).limit(1).maybeSingle()
  if (latestError) return { error: "Could not load the current film. Please retry." }
  if (parsed.data.repair) {
    if (latestRevision && latestRevision.id !== source.id && latestRevision.revision_number > source.revision_number) return { data: latestRevision }
    if (source.status === "brief") return { data: source }
    if (source.status !== "awaiting_approval") return { error: "This film does not need a repair. Refresh to see its current direction." }
    if (canApproveProduction(source.plan)) {
      // An approvable plan may be repaired only for flagged findings, once per lineage.
      if (blockingFindings(source.plan).length === 0) return { error: "This film does not need a repair. Refresh to see its current direction." }
      if (findingsRepairUsed(source.planning_context)) return { error: "The crew already repaired this film once. Review the remaining notes and approve anyway, or adjust the direction." }
    }
  }
  const advisoryRepair = Boolean(parsed.data.repair && canApproveProduction(source.plan))
  const repairUsed = findingsRepairUsed(source.planning_context) || advisoryRepair
  const nextRevision = Math.max(source.revision_number || 1, latestRevision?.revision_number || 1) + 1
  const sourcePlan = productionPlanSchema.safeParse(source.plan)
  const findings = parsed.data.repair && sourcePlan.success
    ? sourcePlan.data.crew?.review.findings.filter(item => item.severity === "blocking") || []
    : []
  const existingSettings = productionShotSettingsSchema.safeParse(isJsonObject(source.planning_context) ? source.planning_context.shotSettings : undefined)
  const shotSettings = parsed.data.shotSettings ?? (existingSettings.success ? existingSettings.data : undefined)
  const revisionContext = buildRevisionContext(source.planning_context, parsed.data.direction, findings)
  const savedContext = z.object({
    shotSettings: productionShotSettingsSchema,
    referenceSnapshot: z.string().optional(),
    story: productionBibleSchema,
    camera: departmentDirectionSchema,
    lighting: departmentDirectionSchema,
    productionDesign: departmentDirectionSchema,
    performance: departmentDirectionSchema,
    editor: crewShotsSchema,
    stages: z.array(z.object({ role: z.string(), responseId: z.string(), model: z.string().optional() })),
  }).safeParse(source.planning_context)
  const savedReferences = productionAssetsSchema.safeParse(source.reference_assets || [])
  const referenceSnapshot = savedReferences.success ? JSON.stringify(savedReferences.data) : null
  // Older plans lack a reference snapshot. Their final planning and row update
  // timestamps coincide unless references or the plan were edited afterwards.
  const legacyUnchanged = Number.isFinite(Date.parse(source.updated_at || ""))
    && Number.isFinite(Date.parse(source.planning_updated_at || ""))
    && Math.abs(Date.parse(source.updated_at) - Date.parse(source.planning_updated_at)) <= 5000
  const referencesUnchanged = savedContext.success && referenceSnapshot !== null
    && (savedContext.data.referenceSnapshot === referenceSnapshot
      || (!savedContext.data.referenceSnapshot && legacyUnchanged))
  const departmentRoles = ["cinematographer", "lighting-director", "production-designer", "performance-director"]
  const departmentStages = savedContext.success
    ? departmentRoles.map(role => savedContext.data.stages.find(stage => stage.role === role)).filter((stage): stage is { role: string; responseId: string; model?: string } => Boolean(stage))
    : []
  // A repair can reuse paid specialist work only when the executable plan still
  // matches its saved editor output. Broad direction or timing changes replan.
  const reuseDepartments = Boolean(parsed.data.repair
    && source.status === "awaiting_approval" && source.planning_stage === "complete"
    && sourcePlan.success && sourcePlan.data.crew?.version === 2
    && savedContext.success && shotSettings && referencesUnchanged
    && JSON.stringify(shotSettings) === JSON.stringify(savedContext.data.shotSettings)
    && sourcePlan.data.deliverables.length === savedContext.data.editor.shots.length
    && sourcePlan.data.deliverables.every((shot, index) => shot.masterPrompt === savedContext.data.editor.shots[index].prompt)
    && departmentStages.length === departmentRoles.length)
  const extractorStage = savedContext.success ? savedContext.data.stages.find(stage => stage.role === "continuity-extractor") : undefined
  // Re-plan chosen shots only: reuse the saved story and department work and the exact shots the
  // crew wrote, so every other shot stays as it is.
  const total = parsed.data.shotNumbers && sourcePlan.success ? sourcePlan.data.deliverables.length : 0
  const scope = parsed.data.shotNumbers ? normalizeShotScope(parsed.data.shotNumbers, total) : []
  if (parsed.data.shotNumbers && !scope.length) return { error: "Choose shots that are in this film." }
  const scoped = !parsed.data.repair && scope.length > 0 && !isWholeFilm(scope, total)
  if (scoped) {
    if (source.status === "brief") return { error: "The crew is still planning this film. Let it finish, then re-plan a shot." }
    if (parsed.data.shotSettings) return { error: "Change shot models and timing for the whole film, not one shot at a time." }
    // The saved crew work must be complete (all four departments recorded), so the finished plan is valid.
    const editorMatches = savedContext.success && sourcePlan.success && sourcePlan.data.crew?.version === 2
      && departmentStages.length === departmentRoles.length
      && sourcePlan.data.deliverables.length === savedContext.data.editor.shots.length
      && sourcePlan.data.deliverables.every((shot, index) => shot.masterPrompt === savedContext.data.editor.shots[index].prompt)
    if (!editorMatches || !savedContext.success || !sourcePlan.success) return { error: "This plan can't be re-planned one shot at a time (an older crew made it, or it was changed since). Choose Whole film instead." }
    const { data, error } = await db.from("production_jobs").insert({
      user_id: user.id, brief: source.brief, planning_stage: "departments", parent_job_id: lineageRoot, revision_number: nextRevision,
      planning_context: {
        ...revisionContext,
        ...(repairUsed ? { findingsRepairUsed: true } : {}),
        shotSettings: savedContext.data.shotSettings,
        model: sourcePlan.data.crew?.model,
        // The scoped run never restarts the film when references change; it records the current set.
        ...(referenceSnapshot ? { referenceSnapshot } : {}),
        story: savedContext.data.story,
        camera: savedContext.data.camera,
        lighting: savedContext.data.lighting,
        productionDesign: savedContext.data.productionDesign,
        performance: savedContext.data.performance,
        previousEditor: savedContext.data.editor,
        stages: [...(extractorStage ? [extractorStage] : []), ...departmentStages],
        revisionScope: { shots: scope },
        keepWork: parsed.data.keepWork,
      },
      ...(source.reference_assets ? { reference_assets: source.reference_assets } : {}),
    }).select("*").single()
    if (error) {
      console.error("Production revision save failed", { productionId: source.id, code: error.code })
      return { error: revisionSaveError(error.code) }
    }
    return { data }
  }
  const planningContext = {
    keepWork: parsed.data.keepWork,
    ...revisionContext,
    ...(repairUsed ? { findingsRepairUsed: true } : {}),
    ...(shotSettings ? { shotSettings } : {}),
    ...(reuseDepartments && savedContext.success && sourcePlan.success ? {
      model: sourcePlan.data.crew?.model,
      referenceSnapshot: referenceSnapshot || undefined,
      story: savedContext.data.story,
      camera: savedContext.data.camera,
      lighting: savedContext.data.lighting,
      productionDesign: savedContext.data.productionDesign,
      performance: savedContext.data.performance,
      previousEditor: savedContext.data.editor,
      stages: [...(extractorStage ? [extractorStage] : []), ...departmentStages],
    } : {}),
  }
  const { data, error } = await db.from("production_jobs").insert({ user_id: user.id, brief: source.brief, planning_stage: reuseDepartments ? "departments" : "brief", planning_context: planningContext, parent_job_id: lineageRoot, revision_number: nextRevision, ...(source.reference_assets ? { reference_assets: source.reference_assets } : {}) }).select("*").single()
  if (error) {
    if (error.code === "23505" && parsed.data.repair) {
      const { data: concurrent } = await db.from("production_jobs").select("*").eq("user_id", user.id).eq("parent_job_id", lineageRoot).eq("revision_number", nextRevision).maybeSingle()
      if (concurrent) return { data: concurrent }
    }
    console.error("Production revision save failed", { productionId: source.id, code: error.code })
    return { error: revisionSaveError(error.code) }
  }
  return { data }
}

const restoreSchema = z.object({ productionId: z.string().uuid(), versionId: z.string().uuid() })

/**
 * Brings back an earlier version of a film's plan (Keep Progress Step 5). Every re-plan is saved as
 * its own version, so nothing is lost: restoring copies that version's plan into a new version ready
 * to approve, and approving it applies it to the same shots (Takes stay).
 */
export async function restoreProductionVersion(input: unknown) {
  const parsed = restoreSchema.safeParse(input)
  if (!parsed.success) return { error: "Choose a version to restore." }
  const db = await createClient()
  const { data: { user } } = await db.auth.getUser()
  if (!user) return { error: "Please sign in." }
  const { data: current } = await db.from("production_jobs").select("id,parent_job_id,revision_number").eq("id", parsed.data.productionId).eq("user_id", user.id).maybeSingle()
  if (!current) return { error: "Production not found." }
  const root = current.parent_job_id || current.id
  const { data: version } = await db.from("production_jobs").select("*").eq("id", parsed.data.versionId).eq("user_id", user.id).maybeSingle()
  if (!version || (version.parent_job_id || version.id) !== root) return { error: "That version belongs to another film." }
  const plan = productionPlanSchema.safeParse(version.plan)
  if (!plan.success || version.status === "brief") return { error: "That version has no finished plan to restore." }
  const { data: latest, error: latestError } = await db.from("production_jobs").select("revision_number").eq("user_id", user.id).or(`id.eq.${root},parent_job_id.eq.${root}`).order("revision_number", { ascending: false }).limit(1).maybeSingle()
  if (latestError) return { error: "Could not load the current film. Please retry." }
  const context = isJsonObject(version.planning_context ?? null) ? { ...(version.planning_context as Record<string, unknown>) } : {}
  // A restored plan is applied as a whole and keeps everything made since.
  delete context.revisionScope
  context.keepWork = true
  const { data: created, error } = await db.from("production_jobs").insert({
    user_id: user.id, brief: version.brief, planning_stage: "brief", parent_job_id: root, revision_number: (latest?.revision_number || 1) + 1,
    ...(version.reference_assets ? { reference_assets: version.reference_assets } : {}),
  }).select("id").single()
  if (error || !created) return { error: revisionSaveError(error?.code) }
  const { data: restored, error: fillError } = await db.from("production_jobs").update({
    status: "awaiting_approval", plan: plan.data, planning_stage: "complete", planning_context: context as Json, planning_updated_at: new Date().toISOString(),
  }).eq("id", created.id).eq("user_id", user.id).select("*").single()
  if (fillError || !restored) {
    await db.from("production_jobs").delete().eq("id", created.id).eq("user_id", user.id)
    return { error: "Could not restore that version. Your film is unchanged." }
  }
  return { data: restored }
}

export async function materializeProduction(jobId: string) {
  const id = z.string().uuid().safeParse(jobId)
  if (!id.success) return { error: "Choose a valid production." }
  const db = await createClient()
  const { data: { user } } = await db.auth.getUser()
  if (!user) return { error: "Please sign in." }
  const { data: sourceJob } = await db.from("production_jobs").select("plan,planning_context").eq("id", id.data).eq("user_id", user.id).maybeSingle()
  const { data, error } = await db.rpc("materialize_production_job", { target_job: id.data })
  if (error?.message.includes("Production requires three shots")) return { error: "Apply migration 0029 to create workspaces for longer films. Your approved plan is saved." }
  if (error) return { error: error.message.includes("Could not find") ? "Apply migration 0022 to create production workspaces." : "Could not create the production workspace." }
  const workspace = data as { projectId: string; sceneId: string; sequenceId: string; existing: boolean; updatedInPlace?: boolean }
  const plan = productionPlanSchema.safeParse(sourceJob?.plan)
  const parsedPlan = plan.success ? plan.data : null
  // The database function always makes 16:9 projects; the film's own frame decides how Edit &
  // deliver exports it. A plan without a ratio is a film made before the choice existed: 16:9.
  const frame = parsedPlan?.deliverables[0]?.aspectRatio
  if (isFilmAspectRatio(frame)) await db.from("projects").update({ aspect_ratio: frame }).eq("id", workspace.projectId).eq("user_id", user.id)
  const ledger = parsedPlan?.crew?.bible.continuityLedger
  if (ledger && parsedPlan) {
    const { data: sceneShots, error: shotsError } = await db.from("shots").select("id,sequence_order,generation_settings").eq("scene_id", workspace.sceneId).order("sequence_order")
    if (shotsError || !sceneShots) return { error: "The workspace was created, but its continuity locks could not be loaded. Retry to finish setup." }
    // Only the film's live shots, in plan order: hand-made Scene Studio shots and shots a later plan
    // left out are not part of this plan.
    const shots = livePlanShots(sceneShots, parsedPlan.deliverables.length)
    for (const [index, shot] of shots.entries()) {
      const deliverable = parsedPlan.deliverables[index]
      const previousShot = index > 0 ? shots[index - 1] : null
      const existingSettings = isJsonObject(shot.generation_settings) ? shot.generation_settings : {}
      const continuityState = {
        start: deliverable?.continuityStartState || null,
        end: deliverable?.continuityEndState || null,
        intentionalChanges: deliverable?.intentionalChanges || [],
      }
      const { error: lockError } = await db.from("shot_continuity").upsert({
        shot_id: shot.id,
        character_locked: true,
        character_value: [ledger.subjectIdentity, ledger.heroObjects.length ? `Hero objects: ${ledger.heroObjects.join(", ")}` : ""].filter(Boolean).join(" | "),
        wardrobe_locked: true,
        wardrobe_value: ledger.wardrobe,
        location_locked: true,
        location_value: `${ledger.location} | ${ledger.environment}`,
        lighting_locked: true,
        lighting_value: ledger.lighting,
        color_grade_locked: true,
        color_grade_value: ledger.palette.join(", "),
        camera_style_locked: true,
        camera_style_value: `${ledger.cameraRules} | ${ledger.screenDirection}`,
        source_shot_id: previousShot?.id || null,
        updated_at: new Date().toISOString(),
      }, { onConflict: "shot_id" })
      const { error: settingsError } = await db.from("shots").update({
        generation_settings: { ...existingSettings, continuity_ledger: ledger, continuity_state: continuityState } as Json,
      }).eq("id", shot.id)
      if (lockError || settingsError) return { error: "The workspace was created, but its continuity contract was not fully saved. Retry to finish setup." }
    }
  }
  // "Don't keep" was chosen for this re-plan: the re-planned shots lose their approved take so they
  // can be chosen again. Their Takes are never deleted, and other shots are untouched.
  if (workspace.updatedInPlace && parsedPlan) {
    const context = isJsonObject(sourceJob?.planning_context ?? null) ? sourceJob!.planning_context as Record<string, unknown> : {}
    if (context.keepWork === false) {
      const scope = normalizeShotScope((context.revisionScope as { shots?: number[] } | undefined)?.shots, parsedPlan.deliverables.length)
      const numbers = scope.length ? scope : parsedPlan.deliverables.map((_, index) => index + 1)
      const { data: sceneShots } = await db.from("shots").select("id,sequence_order,generation_settings").eq("scene_id", workspace.sceneId)
      const live = livePlanShots(sceneShots ?? [], parsedPlan.deliverables.length)
      const ids = numbers.map(n => live[n - 1]?.id).filter((shotId): shotId is string => Boolean(shotId))
      if (ids.length) {
        const { error: clearError } = await db.from("shots").update({ approved_take_id: null }).in("id", ids)
        if (clearError) return { error: "Your shots were updated, but their approved takes could not be cleared. Choose new takes in Takes & review." }
      }
    }
  }
  return { data: workspace }
}

function isJsonObject(value: Json | null): value is { [key: string]: Json | undefined } {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

const productionShotSchema = z.object({ productionId: z.string().uuid(), shotId: z.string().uuid(), newTake: z.boolean().default(false) })
const activeGenerationStatuses = ["queued", "preparing", "submitted", "generating", "downloading", "processing"]

async function getOwnedProductionShot(db: Awaited<ReturnType<typeof createClient>>, userId: string, productionId: string, shotId: string) {
  const { data: production } = await db.from("production_jobs").select("*").eq("id", productionId).eq("user_id", userId).eq("status", "approved").maybeSingle()
  if (!production?.scene_id) return null
  const { data: shot } = await db.from("shots").select("id,name,prompt_text,description,model,duration_target,aspect_ratio,generation_settings,approved_take_id,previous_shot_id,sequence_order").eq("id", shotId).eq("scene_id", production.scene_id).maybeSingle()
  // A shot a later plan left out keeps its Takes but is no longer generated for this film.
  return shot && !isRetiredShot(shot.generation_settings) ? { production, shot } : null
}

export async function listProductionShots(productionId: string) {
  const id = z.string().uuid().safeParse(productionId)
  if (!id.success) return { error: "Choose a valid production." }
  const db = await createClient()
  const { data: { user } } = await db.auth.getUser()
  if (!user) return { error: "Please sign in." }
  const { data: production } = await db.from("production_jobs").select("scene_id").eq("id", id.data).eq("user_id", user.id).maybeSingle()
  if (!production?.scene_id) return { error: "Create the production workspace first." }
  const { data: shots, error } = await db.from("shots").select("id,name,prompt_text,model,duration_target,aspect_ratio,approved_take_id,previous_shot_id,shot_generations!shot_generations_shot_id_fkey(id,take_number,status,output_url,model_version_used,parameters,review_status,review_notes,media_inspection,first_frame_url,last_frame_url,created_at),generation_jobs(id,status,progress,error_message,provider_task_id,take_id,created_at)").eq("scene_id", production.scene_id).is("generation_settings->>retired_at", null).order("sequence_order")
  if (error) return { error: "Could not load production shots." }
  return { data: shots || [] }
}

export async function queueProductionShot(input: unknown) {
  const parsed = productionShotSchema.safeParse(input)
  if (!parsed.success) return { error: "Choose a valid production shot." }
  const db = await createClient()
  const { data: { user } } = await db.auth.getUser()
  if (!user) return { error: "Please sign in." }
  const owned = await getOwnedProductionShot(db, user.id, parsed.data.productionId, parsed.data.shotId)
  if (!owned) return { error: "Approved production shot not found." }
  const { shot, production } = owned
  if (!parsed.data.newTake) {
    const { data: completed, error } = await db.from("shot_generations").select("id").eq("shot_id", shot.id).eq("status", "completed").not("output_url", "is", null).limit(1).maybeSingle()
    if (error) return { error: "Could not verify existing takes. No generation was submitted." }
    if (completed || shot.approved_take_id) return { error: "This shot already has a completed take. Review it or explicitly generate another take." }
  }
  const { data: active, error: activeError } = await db.from("generation_jobs").select("id,status,provider_task_id,take_id").eq("user_id", user.id).eq("shot_id", shot.id).in("status", activeGenerationStatuses).limit(1).maybeSingle()
  if (activeError) return { error: "Could not verify active generations. No generation was submitted." }
  if (active) return { data: active, existing: true }

  const { data: latestTake, error: latestTakeError } = await db.from("shot_generations").select("take_number").eq("shot_id", shot.id).order("take_number", { ascending: false }).limit(1).maybeSingle()
  if (latestTakeError) return { error: "Could not load take history. No generation was submitted." }
  let continuityReferenceUrl: string | null = null
  let endReferenceUrl: string | null = null
  let referenceElements: ReturnType<typeof buildReferenceElements> = []
  // Older films saved references before tags were stamped; label them the same way the editor shows them.
  const parsedReferences = productionAssetsSchema.safeParse(production.reference_assets || [])
  const filmReferences = parsedReferences.success ? labelProductionAssets(parsedReferences.data) : []
  const shotText = shot.prompt_text || shot.description || shot.name
  if (!shot.previous_shot_id) {
    // Video models ignore "@image3" as text; the tagged location becomes the opening frame instead.
    const openingReference = selectOpeningReference(filmReferences, shotText)
    if (openingReference && ownsAssetUrl(openingReference.url, user.id)) continuityReferenceUrl = openingReference.url
    referenceElements = buildReferenceElements(selectShotReferences(filmReferences, shotText), user.id)
    // An explicitly attached Reference Image is sent to the I2V adapter, rather
    // than being retained only as shot metadata.
    continuityReferenceUrl = await getShotReferenceImage(db, shot.id, user.id) || continuityReferenceUrl
  }
  if (shot.previous_shot_id) {
    const { data: previousShot } = await db.from("shots").select("approved_take_id").eq("id", shot.previous_shot_id).eq("scene_id", production.scene_id).maybeSingle()
    if (!previousShot?.approved_take_id) return { error: "Approve the previous shot before generating this continuity-linked shot." }
    const { data: previousTake } = await db.from("shot_generations").select("last_frame_url").eq("id", previousShot.approved_take_id).eq("status", "completed").maybeSingle()
    if (!previousTake?.last_frame_url) return { error: "Inspect the approved previous take first so its ending frame can guide this shot." }
    continuityReferenceUrl = previousTake.last_frame_url
    // The ending frame is the physical anchor; the film's @image references still hold identity,
    // so a continued shot never drops them (Kling sends them as elements beside the opening frame).
    referenceElements = buildReferenceElements(selectShotReferences(filmReferences, shotText), user.id)
  }
  // "Push through @image3 into @image2": the second place becomes the end frame the camera arrives at.
  if (continuityReferenceUrl) {
    const opening = shot.previous_shot_id ? null : selectOpeningReference(filmReferences, shotText)
    const ending = selectEndReference(filmReferences, shotText, opening)
    if (ending && ownsAssetUrl(ending.url, user.id) && ending.url !== continuityReferenceUrl) endReferenceUrl = ending.url
  }
  // The provider receives words, not tags: "@image3" becomes "estate", bound to the images sent above.
  const providerPrompt = resolveReferenceTags(shotText, filmReferences)
  // Conditioning order, stated for the model: opening frame (position, light, pose) first, then the
  // references (who and what), then the shot's own action.
  let continuationPrefix = shot.previous_shot_id
    ? "Seamless continuation from the opening frame, which is the previous shot's final frame: keep its framing, lighting, positions and every character's identity, then perform this shot's action. "
    : ""
  const family = getKieVideoModelFamily(shot.model).id
  const model = resolveKieVideoModelByFamily({ familyId: family, useImageToVideo: Boolean(continuityReferenceUrl) })
  // Each model's own range from Kie (Kling 3.0: 3-15 s, Seedance 2.5: 4-30 s); a fixed 15 s cap
  // used to cut 20-30 s Seedance shots short.
  const duration = clampDurationForFamily(shot.duration_target || 10, getKieVideoModelFamily(family))
  const aspect = ["16:9", "9:16", "1:1", "4:5", "21:9"].includes(shot.aspect_ratio || "") ? shot.aspect_ratio! : "16:9"
  const settings = (shot.generation_settings || {}) as Record<string, unknown>
  // The lighting the creator chose for this shot (shots are numbered from 1 in film order).
  const planned = productionShotSettingsSchema.safeParse(isJsonObject(production.planning_context) ? production.planning_context.shotSettings : undefined)
  const lightingPresetId = planned.success && shot.sequence_order ? planned.data[shot.sequence_order - 1]?.lighting ?? null : null

  // Long Form mandatory image locks. When the film or this shot has locks, they replace the automatic
  // reference choice and EVERY locked image must reach the request. Anything that can't is blocked here,
  // before a take, a job or any credit exists.
  const productionRoot = (production.parent_job_id as string | null) || (production.id as string)
  let filmLocks
  try { filmLocks = await loadFilmLocks(db, productionRoot) } catch { return { error: "Could not check this shot's locked images. No video job has been submitted." } }
  const resolvedLocks = resolveLocks(filmLocks.scene, shot.sequence_order ? filmLocks.shots[shot.sequence_order] ?? [] : [])
  // Video references are required inputs in the same way: every effective clip is sent, or nothing is.
  let filmVideoRefs
  try { filmVideoRefs = await loadFilmVideoRefs(db, productionRoot) } catch { return { error: "Could not check this shot's video references. No video job has been submitted." } }
  const shotVideoRefs = shot.sequence_order ? filmVideoRefs.shots[shot.sequence_order] ?? [] : []
  const videoRefs = resolveVideoRefs(filmVideoRefs.scene, shotVideoRefs)
  let lockedInputs: { reference_image_urls?: string[]; reference_video_urls?: string[]; required: { field: string; url: string; sha256?: string }[] } | null = null
  let lockSnapshot: Record<string, unknown> | null = null
  let lockNote = ""
  if (resolvedLocks.bindingCount || videoRefs.length) {
    const blocked = (issues: string[]) => ({
      error: `Cannot generate with this configuration. Required: ${mediaCountLabel(resolvedLocks.requiredImageCount, videoRefs.length)}. ${issues.join(" ")} Your locked references are saved. No video job has been submitted.`,
      blocked: issues,
    })
    // Locks belong to the permanent shot: a re-plan that renamed it never blocks them. Only a lock
    // saved on a different shot than this one waits for the creator.
    const moved = movedLockIssues(shot.sequence_order ? filmLocks.shots[shot.sequence_order] ?? [] : [], shot.sequence_order ?? 0, shot.id)
    const movedVideos = movedLockIssues(shotVideoRefs, shot.sequence_order ?? 0, shot.id, "video references")
    if (moved.length || movedVideos.length) return blocked([...moved, ...movedVideos])
    const lockPlan = planLockedRequest(resolvedLocks, model, { continuityStartUrl: shot.previous_shot_id ? continuityReferenceUrl : null, videos: videoRefs })
    if (!lockPlan.ok) return blocked(lockPlan.issues)
    // Revalidated on every generation: a saved "mapped" status is never trusted for the files themselves.
    const fileIssues = [...await verifyPinnedImages(resolvedLocks.bindings), ...await verifyPinnedClips(videoRefs)]
    if (fileIssues.length) return blocked(fileIssues)
    const planInputs = lockPlan.plan
    if (planInputs.referenceImageUrls.length || planInputs.referenceVideoUrls.length) {
      // Seedance reference mode (images, videos or both): no frame rides with references. A continued
      // shot's last frame is already in the references as image 1 (planInputs.continuityAsReference).
      continuityReferenceUrl = null
      endReferenceUrl = null
      referenceElements = []
    } else {
      // Kling: the locked subjects are the elements; nothing is picked automatically beside them.
      referenceElements = planInputs.elements
    }
    if (planInputs.startFrameUrl) continuityReferenceUrl = planInputs.startFrameUrl
    if (planInputs.endFrameUrl) endReferenceUrl = planInputs.endFrameUrl
    lockedInputs = {
      ...(planInputs.referenceImageUrls.length ? { reference_image_urls: planInputs.referenceImageUrls } : {}),
      ...(planInputs.referenceVideoUrls.length ? { reference_video_urls: planInputs.referenceVideoUrls } : {}),
      required: [
        ...planInputs.manifest.map(entry => ({ field: entry.field, url: entry.assetUrl, sha256: entry.sha256 })),
        ...planInputs.videoManifest.map(entry => ({ field: entry.field, url: entry.clipUrl })),
      ],
    }
    lockNote = planInputs.promptNote
    if (planInputs.continuityAsReference) continuationPrefix = "Seamless continuation from reference image 1, which is the previous shot's final frame: open on it, keep its framing, lighting, positions and every character's identity, then perform this shot's action. "
    lockSnapshot = {
      binding_revision: filmLocks.revision,
      required_image_count: resolvedLocks.requiredImageCount,
      binding_count: resolvedLocks.bindingCount,
      provider: "kie", model, endpoint: planInputs.endpoint,
      resolved_bindings: resolvedLocks.bindings.map(b => ({ key: b.key, asset_id: b.assetId, asset_url: b.assetUrl, sha256: b.sha256, role: b.role, entity: b.entityLabel, view: b.viewLabel, scopes: b.scopes })),
      input_manifest: planInputs.manifest,
      // Exactly which clips, ranges and intents were submitted (the clip is the selected range, silent).
      video_reference_count: videoRefs.length,
      video_references: videoRefs.map(v => ({ key: v.key, asset_id: v.assetId, name: v.assetName, clip_url: v.clipUrl, sha256: v.sha256, trim_start_ms: v.trimStartMs, trim_end_ms: v.trimEndMs, clip_duration_ms: v.clipDurationMs, scopes: v.scopes, guidance: v.guidance })),
      video_manifest: planInputs.videoManifest,
      request_fingerprint: requestFingerprint({ model, duration, aspect, manifest: planInputs.manifest, videos: planInputs.videoManifest, start: planInputs.continuityAsReference ? planInputs.referenceImageUrls[0] : continuityReferenceUrl, end: endReferenceUrl }),
    }
  }

  const { data: take, error: takeError } = await db.from("shot_generations").insert({
    shot_id: shot.id, take_number: (latestTake?.take_number || 0) + 1, prompt: shot.prompt_text || shot.description || shot.name,
    compiled_prompt: shot.prompt_text || null, negative_prompt: typeof settings.negative_prompt === "string" ? settings.negative_prompt : null,
    model_version_used: model, duration_seconds: duration, aspect_ratio: aspect, status: "pending",
    parameters: { source: "production_crew", production_job_id: production.id, requested_duration_seconds: duration, requested_aspect_ratio: aspect, start_frame_url: continuityReferenceUrl, end_frame_url: endReferenceUrl, ...(lockSnapshot ? { locked_inputs: lockSnapshot } : {}) },
  }).select("id,take_number").single()
  if (takeError || !take) return { error: "Could not create the take record." }
  const { data: generationJob, error: jobError } = await db.from("generation_jobs").insert({ user_id: user.id, shot_id: shot.id, take_id: take.id, provider: "kie", model, status: "preparing", progress: 5 }).select("*").single()
  if (jobError || !generationJob) {
    await db.from("shot_generations").update({ status: "failed" }).eq("id", take.id)
    return { error: "Could not create the generation job." }
  }

  const generated = await generateFastVideo({
    request_type: "fast_video", project_id: production.project_id, scene_id: production.scene_id, shot_id: shot.id,
    prompt_inputs: { text_subject: continuationPrefix + providerPrompt + (lockNote ? `\n${lockNote}` : ""), style_preset_id: null, motion_preset_id: null, aspect_ratio: aspect, reference_image: continuityReferenceUrl, end_reference_image: endReferenceUrl, reference_elements: model.includes("kling-3.0") ? referenceElements : undefined, variation_setting: "strict", lighting_preset_id: lightingPresetId, ...(lockedInputs ? { locked_inputs: lockedInputs } : {}) },
    settings: { duration_seconds: duration, model },
  })
  if (generated.error || !generated.data) {
    await Promise.all([
      db.from("shot_generations").update({ status: "failed" }).eq("id", take.id),
      db.from("generation_jobs").update({ status: "failed", progress: 100, error_message: generated.error || "Generation failed", updated_at: new Date().toISOString() }).eq("id", generationJob.id),
    ])
    return { error: generated.error || "Generation failed.", data: { id: generationJob.id, status: "failed", take_id: take.id } }
  }
  const completed = generated.data.status === "completed" && Boolean(generated.data.url)
  await Promise.all([
    db.from("shot_generations").update({ status: completed ? "completed" : "processing", output_url: generated.data.url, parameters: { source: "production_crew", production_job_id: production.id, task_id: generated.data.taskId, trace_id: generated.data.debug?.traceId, requested_duration_seconds: duration, applied_duration_seconds: generated.data.durationSeconds, requested_aspect_ratio: aspect, start_frame_url: continuityReferenceUrl, end_frame_url: endReferenceUrl, ...(lockSnapshot ? { locked_inputs: lockSnapshot } : {}) } }).eq("id", take.id),
    db.from("generation_jobs").update({ status: completed ? "completed" : "submitted", progress: completed ? 100 : 15, provider_task_id: generated.data.taskId, updated_at: new Date().toISOString() }).eq("id", generationJob.id),
  ])
  return { data: { ...generationJob, status: completed ? "completed" : "submitted", provider_task_id: generated.data.taskId, take_id: take.id, output_url: generated.data.url, take_number: take.take_number } }
}

export async function pollProductionGeneration(generationJobId: string) {
  const id = z.string().uuid().safeParse(generationJobId)
  if (!id.success) return { error: "Invalid generation job." }
  const db = await createClient()
  const { data: { user } } = await db.auth.getUser()
  if (!user) return { error: "Please sign in." }
  const { data: job } = await db.from("generation_jobs").select("*").eq("id", id.data).eq("user_id", user.id).maybeSingle()
  if (!job) return { error: "Generation job not found." }
  if (["completed", "failed", "cancelled"].includes(job.status)) return { data: job }
  if (!job.provider_task_id) return { data: job }
  const result = await pollFastVideoStatus(job.provider_task_id)
  // Transport failures do not prove that the provider's paid generation failed.
  if (result.error) return { error: result.error, data: job }
  if (result.data?.status === "failed") {
    const message = result.error || result.data?.error || "Generation failed."
    await Promise.all([
      db.from("generation_jobs").update({ status: "failed", progress: 100, error_message: message, updated_at: new Date().toISOString() }).eq("id", job.id),
      job.take_id ? db.from("shot_generations").update({ status: "failed" }).eq("id", job.take_id) : Promise.resolve(),
    ])
    return { error: message, data: { ...job, status: "failed", error_message: message } }
  }
  if (result.data?.status !== "completed" || !result.data.url) {
    await db.from("generation_jobs").update({ status: "generating", progress: Math.min(90, Math.max(25, job.progress + 10)), updated_at: new Date().toISOString() }).eq("id", job.id)
    return { data: { ...job, status: "generating", progress: Math.min(90, Math.max(25, job.progress + 10)) } }
  }
  const persisted = await persistFastVideoMedia(result.data.url)
  if (!persisted.data?.url) {
    const message = persisted.error || "The render finished, but its file could not be saved yet. Retry this status check."
    await db.from("generation_jobs")
      .update({ status: "generating", progress: 95, error_message: message, updated_at: new Date().toISOString() })
      .eq("id", job.id)
    return { error: message, data: { ...job, status: "generating", progress: 95 } }
  }
  const url = persisted.data.url
  await Promise.all([
    db.from("generation_jobs").update({ status: "completed", progress: 100, updated_at: new Date().toISOString() }).eq("id", job.id),
    job.take_id ? db.from("shot_generations").update({ status: "completed", output_url: url }).eq("id", job.take_id) : Promise.resolve(),
  ])
  return { data: { ...job, status: "completed", progress: 100, output_url: url } }
}

/**
 * Deletes the signed-in creator's productions (and every revision of each). Ownership is checked
 * with the creator's own session first; the delete then runs with the server's admin connection,
 * because production rows have no delete policy for regular sessions.
 */
export async function deleteProductions(ids: unknown): Promise<{ data?: { deleted: number; ids: string[] }; error?: string }> {
  const parsed = z.array(z.string().uuid()).min(1).max(200).safeParse(ids)
  if (!parsed.success) return { error: "Choose productions to delete." }
  const db = await createClient()
  const { data: { user } } = await db.auth.getUser()
  if (!user) return { error: "Please sign in." }
  // The list shows each film's latest revision, so deleting one means the whole film: resolve every
  // chosen row to its original, then take the original and all of its revisions.
  const { data: chosen, error: chosenError } = await db.from("production_jobs").select("id,parent_job_id").eq("user_id", user.id).in("id", parsed.data)
  if (chosenError) return { error: "Couldn't load those productions. Try again." }
  const roots = [...new Set((chosen || []).map((row) => (row.parent_job_id as string | null) || (row.id as string)))]
  if (!roots.length) return { error: "Those productions no longer exist." }
  const { data: owned, error } = await db.from("production_jobs").select("id").eq("user_id", user.id)
    .or(`id.in.(${roots.join(",")}),parent_job_id.in.(${roots.join(",")})`)
  if (error) return { error: "Couldn't load those productions. Try again." }
  const targets = (owned || []).map((row) => row.id as string)
  if (!targets.length) return { error: "Those productions no longer exist." }
  const admin = createAdminClient()
  // Revisions first (they point at their original), then the originals.
  const { error: deleteError } = await admin.from("production_jobs").delete().in("id", targets).eq("user_id", user.id).not("parent_job_id", "is", null)
  const { error: rootError } = deleteError ? { error: deleteError } : await admin.from("production_jobs").delete().in("id", targets).eq("user_id", user.id)
  if (rootError) {
    console.error("deleteProductions failed", { code: rootError.code, message: rootError.message })
    return { error: `Couldn't delete (${rootError.code ?? "unknown"}). Try again.` }
  }
  return { data: { deleted: roots.length, ids: targets } }
}
