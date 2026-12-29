"use server"
import { resolveLockedRoles, referenceConflicts } from "@/core/validation/media-reference"

import { revalidatePath } from "next/cache"
import { createClient } from "@/infrastructure/supabase/server"
import { ProviderFactory } from "@/infrastructure/ai/factory"
import { decrypt } from "@/core/utils/security/encryption"
import { fastVideoRequestSchema, type FastVideoRequest } from "@/core/validation/fast-video"
import {
  FAST_VIDEO_ASPECT_RATIOS,
  FAST_VIDEO_VARIATIONS,
  findMotionPreset,
  findStylePreset,
  type FastVideoAspectRatio,
  type FastVideoVariation,
} from "@/core/config/fast-video-presets"
import * as ShotRepo from "@/infrastructure/repositories/shot.repository"
import { normalizeGenerationError } from "@/core/utils/ai/error-normalization"
import { attachReservationToTask, reservationStartedAt, reserveUsageQuota, settleReservationForTask, settleUsageQuota } from "@/core/services/billing"
import { LOST_TASK_MESSAGE, isLostTask } from "@/core/services/lost-task"
import { findBackgroundTake, finishBackgroundTake } from "@/core/services/background-takes"
import { kieCallbackUrl } from "@/core/services/kie-callback"
import { enforcePromptCompliance } from "@/core/utils/ai/prompt-compliance"
import { PICTURE_GONE, openPicture } from "@/core/services/private-pictures"
import { REFERENCE_BUCKET, referencePromptBudget, referenceRoles as referenceRolesOf, planReferenceDelivery, bindReferenceTags, type ReferenceDelivery, fitReferencePrompt, referenceCompatibility, referenceIsInContext, referencePrompt, unseenVideoReferences, validateOwnedReferences, type MediaReference } from "@/core/validation/media-reference"
import { KIE_VIDEO_MODEL_FAMILIES, LIP_SYNC_MODEL, MAX_FAST_TRACK_SECONDS, MIN_FAST_TRACK_SECONDS, clampDurationForFamily, fastTrackUnitsForDuration, getKieVideoModelFamilyByModel, videoModelOffMessage } from "@/core/config/kie-video-models"
import { promptBudgetFor } from "@/core/config/prompt-limits"
import { NO_SCREEN_TEXT_DIRECTIVE, SCREEN_TEXT_NEGATIVES, speechDirective, wantsOnScreenText } from "@/core/utils/ai/screen-text"
import { condensePrompt } from "@/core/services/prompt-condenser"
import { frameCapability, frameDirective, frameIssues, hasShotFrames, validateOwnedFrames, type ShotFrames } from "@/core/validation/shot-frames"
import { campaignCharacters, campaignLockDirective, campaignProducts, campaignLockNegatives, campaignMode, campaignReferenceIssues, canonicalReferenceMentions, klingElementName, labelledCampaignReferences, missingReferenceMentions, missingReferenceMessage, referenceMapDirective, validateOwnedCampaignReferences, type CampaignReferences } from "@/core/validation/campaign-references"
import { trimPromptBySegments } from "@/core/utils/ai/prompt-budget"
import { ownsAssetUrl, ownsInspectionFrameUrl } from "@/core/validation/production-assets"
import { findLightingPreset } from "@/core/config/lighting-presets"
import { AVOID_RESERVE, buildAvoidClause, supportsNegativePrompt } from "@/core/utils/ai/avoid-clause"
import { returnToBudget, spendFromBudget } from "@/core/services/visio/budget"

const VARIATION_HINTS: Record<FastVideoVariation, string> = {
  strict: "preserve subject identity and scene composition with minimal deviation",
  balanced: "maintain core subject while allowing moderate cinematic interpretation",
  creative: "allow expressive cinematic reinterpretation while preserving primary subject intent",
}

const BASE_QUALITY_TOKENS = [
  "cinematic continuity",
  "clean composition",
  "high production value",
  "coherent lighting direction",
  "subject readability across frames",
]

const BASE_NEGATIVE_TOKENS = [
  "distorted anatomy",
  "broken geometry",
  "unreadable details",
  "flicker",
  "temporal jitter",
  "warped limbs",
  "mushy textures",
  "text artifacts",
  "watermarks",
]

function nearestAllowedDuration(value: number, allowed: number[]): number {
  return allowed.reduce((best, current) => {
    const currentDistance = Math.abs(current - value)
    const bestDistance = Math.abs(best - value)
    return currentDistance < bestDistance ? current : best
  }, allowed[0])
}

function resolveModelAwareDuration(seconds: number, model?: string | null): number {
  const family = getKieVideoModelFamilyByModel(model)
  if (family) return clampDurationForFamily(seconds, family)
  const clamped = Math.max(5, Math.min(15, Math.floor(seconds)))
  const normalizedModel = (model || "").toLowerCase()
  if (!normalizedModel) return clamped

  if (normalizedModel.includes("kling/v2-1")) return 5
  if (normalizedModel.includes("kling/v2-5")) return nearestAllowedDuration(clamped, [5, 10])
  if (normalizedModel.includes("runway/")) return nearestAllowedDuration(clamped, [5, 10])
  if (normalizedModel.includes("veo/")) return nearestAllowedDuration(clamped, [5, 8])
  if (normalizedModel.includes("seedance-2")) return Math.max(4, Math.min(15, Math.floor(seconds)))
  if (normalizedModel.includes("hailuo/2-3")) return 6

  return clamped
}

type FastVideoDebugEvent = {
  at: string
  step: string
  details?: Record<string, unknown>
}

const createFastVideoDebug = () => {
  const traceId = crypto.randomUUID()
  const events: FastVideoDebugEvent[] = []

  const push = (step: string, details?: Record<string, unknown>) => {
    const event: FastVideoDebugEvent = { at: new Date().toISOString(), step, details }
    events.push(event)
    if (process.env.NODE_ENV !== "production") {
      console.log(`[FastVideo][${traceId}] ${step}`, details || {})
    }
  }

  return {
    traceId,
    events,
    push,
  }
}

async function ensureSession() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  return { supabase, user }
}

async function resolveKieConfig(userId?: string | null) {
  const supabase = await createClient()
  const { data: providerRow } = await supabase
    .from("providers")
    .select("id, slug")
    .eq("slug", "kie")
    .eq("is_active", true)
    .maybeSingle()

  let apiKey = process.env.KIE_AI_API_KEY

  if (!apiKey && userId && providerRow?.id) {
    const { data: userKey } = await supabase
      .from("user_api_keys")
      .select("encrypted_key")
      .eq("user_id", userId)
      .eq("provider_id", providerRow.id)
      .maybeSingle()

    if (userKey?.encrypted_key) {
      apiKey = decrypt(userKey.encrypted_key) || undefined
    }
  }

  if (!apiKey) return { error: "Kie.ai API key missing. Add KIE_AI_API_KEY or connect provider key in settings." }

  return { data: { apiKey, providerId: providerRow?.id || null } }
}

function cleanClause(value: string): string {
  return value.replace(/\s+/g, " ").replace(/\s+,/g, ",").trim()
}

function dedupeClauses(parts: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []

  for (const part of parts) {
    const normalized = cleanClause(part)
    const key = normalized.toLowerCase()
    if (!normalized || seen.has(key)) continue
    seen.add(key)
    out.push(normalized)
  }

  return out
}

function inferSubjectClass(subject: string): "product" | "portrait" | "vehicle" | "environment" | "action" {
  const s = subject.toLowerCase()
  if (/(jacket|shoe|sneaker|dress|watch|perfume|product|bottle|bag|hoodie|fashion)/i.test(s)) return "product"
  if (/(car|bike|motorcycle|vehicle|truck|drift|racing)/i.test(s)) return "vehicle"
  if (/(fight|run|chase|explosion|stunt|parkour|sprint)/i.test(s)) return "action"
  if (/(cityscape|landscape|forest|mountain|ocean|street|architecture|interior)/i.test(s)) return "environment"
  return "portrait"
}

function buildSubjectDirectives(subject: string, variation: FastVideoVariation): string[] {
  const cls = inferSubjectClass(subject)

  if (cls === "product") {
    return [
      "hero product framing with clear silhouette and material texture readability",
      "controlled highlight roll-off and edge separation",
      variation === "creative"
        ? "bold premium ad choreography while preserving product geometry"
        : "stable geometry and logo readability across all frames",
    ]
  }

  if (cls === "vehicle") {
    return [
      "vehicle body lines remain coherent during motion",
      "ground contact and wheel geometry stay physically plausible",
      variation === "strict"
        ? "predictable camera path for clean editorial continuity"
        : "dynamic parallax with controlled motion blur",
    ]
  }

  if (cls === "action") {
    return [
      "strong subject legibility during fast movement",
      "clear action axis and screen direction continuity",
      variation === "strict"
        ? "stabilized framing priority with minimal scene drift"
        : "kinetic camera energy without losing subject clarity",
    ]
  }

  if (cls === "environment") {
    return [
      "depth-rich foreground-midground-background layering",
      "atmospheric perspective and scale readability",
      "clean horizon and architectural line integrity",
    ]
  }

  return [
    "facial and body identity consistency across all frames",
    "natural skin rendering and stable proportions",
    variation === "creative"
      ? "expressive cinematic stylization while preserving subject identity"
      : "subtle cinematic realism with controlled movement",
  ]
}

function buildAspectDirective(aspectRatio: FastVideoRequest["prompt_inputs"]["aspect_ratio"]): string {
  if (aspectRatio === "9:16") return "vertical composition optimized for mobile-safe framing"
  if (aspectRatio === "21:9") return "ultra-wide cinematic composition with strong lateral balance"
  if (aspectRatio === "1:1" || aspectRatio === "4:5") return "center-weighted framing optimized for social crop safety"
  return "landscape cinematic composition with balanced headroom and lead room"
}

function buildVariationNegatives(variation: FastVideoVariation): string[] {
  if (variation === "strict") {
    return ["identity drift", "camera instability", "frame-to-frame inconsistency"]
  }
  if (variation === "creative") {
    return ["over-chaotic motion", "incoherent perspective jumps", "subject obliteration"]
  }
  return ["over-processing", "unnatural sharpening halos", "inconsistent exposure flicker"]
}

type SceneContext = {
  locationPrompt?: string | null
  lightingPrompt?: string | null
  colorPrompt?: string | null
}

function buildContinuityClauseFromRow(cont: Record<string, unknown>): string | null {
  const parts: string[] = []
  if (cont.character_locked && cont.character_value) parts.push(`character: ${cont.character_value}`)
  if (cont.wardrobe_locked && cont.wardrobe_value) parts.push(`wardrobe: ${cont.wardrobe_value}`)
  if (cont.location_locked && cont.location_value) parts.push(`location: ${cont.location_value}`)
  if (cont.lighting_locked && cont.lighting_value) parts.push(`lighting: ${cont.lighting_value}`)
  if (cont.color_grade_locked && cont.color_grade_value) parts.push(`color grade: ${cont.color_grade_value}`)
  if (cont.camera_style_locked && cont.camera_style_value) parts.push(`camera style: ${cont.camera_style_value}`)
  if (parts.length === 0) return null
  return `continuity locks -> ${parts.join(", ")}`
}

async function fetchPromptContext(
  supabase: Awaited<ReturnType<typeof createClient>>,
  sceneId?: string | null,
  shotId?: string | null,
) {
  let sceneCtx: SceneContext | undefined
  let continuityCtx: ContinuityContext | undefined

  if (sceneId) {
    const { data: scene } = await supabase
      .from("scenes")
      .select("location_prompt, lighting_prompt, color_prompt")
      .eq("id", sceneId)
      .maybeSingle()
    if (scene) {
      sceneCtx = {
        locationPrompt: scene.location_prompt,
        lightingPrompt: scene.lighting_prompt,
        colorPrompt: scene.color_prompt,
      }
    }
  }

  if (shotId) {
    const { data: cont } = await supabase
      .from("shot_continuity")
      .select("*")
      .eq("shot_id", shotId)
      .maybeSingle()
    if (cont) {
      const clause = buildContinuityClauseFromRow(cont as Record<string, unknown>)
      if (clause) continuityCtx = { clause }
    }
  }

  return { sceneCtx, continuityCtx }
}

type ContinuityContext = {
  clause: string
}

function assembleFastVideoPrompt(
  payload: FastVideoRequest,
  safeDuration: number,
  extra?: { scene?: SceneContext; continuity?: ContinuityContext }
) {
  const { prompt_inputs } = payload
  const style = findStylePreset(prompt_inputs.style_preset_id)
  const motion = findMotionPreset(prompt_inputs.motion_preset_id)
  const lighting = findLightingPreset(prompt_inputs.lighting_preset_id)
  const subject = cleanClause(prompt_inputs.text_subject)
  const subjectDirectives = buildSubjectDirectives(subject, prompt_inputs.variation_setting)
  const aspectDirective = buildAspectDirective(prompt_inputs.aspect_ratio)

  // Role isolation leads: each applied reference is told what it controls and nothing else.
  const guidance = referencePrompt(prompt_inputs.media_references || [])
  // fitReferencePrompt keeps both inside the budget; if they ever don't fit, the creator's words go first.
  const parts = !guidance ? [subject]
    : guidance.length + subject.length < promptBudgetFor(payload.settings.model) - 120 ? [`[REFERENCE ROLES] ${guidance}`, `[PROMPT] ${subject}`]
      : [subject, `[REFERENCE ROLES] ${guidance}`]
  // The chosen lighting follows the idea directly: early segments are the last to be trimmed.
  if (lighting) parts.push(lighting.promptTokens)
  // Quoted lyrics or dialogue must be heard, not painted on screen as (misspelled) captions.
  const noScreenText = !wantsOnScreenText(prompt_inputs.text_subject)
  if (noScreenText) parts.push(NO_SCREEN_TEXT_DIRECTIVE)
  // Who speaks: lips in sync with every word, or nobody talks. Lip-sync takes use the real audio instead.
  if (!payload.settings.lip_sync) parts.push(speechDirective(prompt_inputs.text_subject, safeDuration))
  parts.push(`duration ${safeDuration}s with coherent start-middle-end motion arc`)

  if (extra?.continuity?.clause) parts.push(extra.continuity.clause)

  if (extra?.scene?.locationPrompt) parts.push(`location: ${extra.scene.locationPrompt}`)
  // A lighting setup chosen for this shot wins over the scene's general lighting note.
  if (extra?.scene?.lightingPrompt && !lighting) parts.push(`lighting: ${extra.scene.lightingPrompt}`)
  if (extra?.scene?.colorPrompt) parts.push(`color grade: ${extra.scene.colorPrompt}`)

  if (style?.styleTokens) parts.push(style.styleTokens)
  if (motion?.motionTokens) parts.push(motion.motionTokens)
  parts.push(...subjectDirectives)
  parts.push(aspectDirective)
  parts.push(`duration ${safeDuration}s with coherent start-middle-end motion arc`)
  parts.push(VARIATION_HINTS[prompt_inputs.variation_setting])
  parts.push(...BASE_QUALITY_TOKENS)

  const uniquePromptParts = dedupeClauses(parts)
  const avoidRoom = supportsNegativePrompt(payload.settings.model) ? 0 : AVOID_RESERVE
  const prompt = trimPromptBySegments(uniquePromptParts, promptBudgetFor(payload.settings.model) - avoidRoom)

  // Most important first: when the list becomes a sentence in the prompt, the tail is what gets cut.
  const negativePrompt = dedupeClauses([
    ...(lighting ? lighting.negativeTokens.split(",") : []),
    ...(style?.negativeTokens ? style.negativeTokens.split(",") : []),
    ...(noScreenText ? SCREEN_TEXT_NEGATIVES : []),
    ...BASE_NEGATIVE_TOKENS,
    ...buildVariationNegatives(prompt_inputs.variation_setting),
  ]).join(", ")

  return {
    prompt,
    negativePrompt,
    style,
    motion,
    lighting,
  }
}

const persistRemoteMedia = async (
  supabase: Awaited<ReturnType<typeof createClient>>,
  input: {
    url?: string
    userId: string
    shotId: string
    kind: "image" | "video"
  }
) => {
  if (!input.url) return null
  if (input.url.includes("/storage/v1/object/public/renders/")) return input.url

  try {
    const response = await fetch(input.url)
    if (!response.ok) return null

    const contentTypeHeader = response.headers.get("content-type") || ""
    const contentType = contentTypeHeader || (input.kind === "video" ? "video/mp4" : "image/png")
    const ext =
      input.kind === "video"
        ? "mp4"
        : contentType.includes("jpeg") || contentType.includes("jpg")
          ? "jpg"
          : contentType.includes("webp")
            ? "webp"
            : "png"

    const key = `${input.userId}/fast-video/${input.shotId}/${Date.now()}-${crypto.randomUUID()}.${ext}`
    const buffer = Buffer.from(await response.arrayBuffer())

    const { error } = await supabase.storage.from("renders").upload(key, buffer, { contentType, upsert: false })
    if (error) return null

    const {
      data: { publicUrl },
    } = supabase.storage.from("renders").getPublicUrl(key)

    return publicUrl || null
  } catch {
    return null
  }
}

export async function generateFastVideo(input: unknown, previewOnly = false) {
  const debug = createFastVideoDebug()
  debug.push("request.received")

  const parsed = fastVideoRequestSchema.safeParse(input)
  if (!parsed.success) {
    debug.push("request.invalid", { issue: parsed.error.issues[0]?.message || "Invalid request payload" })
    return { error: parsed.error.issues[0]?.message || "Invalid request payload" }
  }

  const payload = parsed.data
  const modelOff = payload.settings.lip_sync ? null : videoModelOffMessage(payload.settings.model)
  if (modelOff) return { error: modelOff }
  const pickedFamily = getKieVideoModelFamilyByModel(payload.settings.model)
  const requestedDuration = payload.settings.duration_seconds || 5
  const safeDuration = resolveModelAwareDuration(requestedDuration, payload.settings.model?.trim() || undefined)
  debug.push("request.validated", {
    hasReference: Boolean(payload.prompt_inputs.reference_image),
    model: payload.settings.model?.trim() || null,
    requestedDurationSeconds: requestedDuration,
    appliedDurationSeconds: safeDuration,
    aspectRatio: payload.prompt_inputs.aspect_ratio,
  })
  const { supabase, user } = await ensureSession()
  if (!user) {
    debug.push("session.missing_user")
    return { error: "Unauthorized" }
  }
  debug.push("session.resolved", { userId: user.id })
  if (payload.prompt_inputs.reference_image) {
    const picture = await openPicture(supabase, user.id, payload.prompt_inputs.reference_image)
    if (!picture) return { error: PICTURE_GONE }
    payload.prompt_inputs.reference_image = picture
  }

  // Long Form locks: owned images only, and never mixed with Quick Shot's own reference features.
  const locked = payload.prompt_inputs.locked_inputs ?? null
  if (locked) {
    if (payload.prompt_inputs.media_references?.length || payload.prompt_inputs.campaign_references || payload.prompt_inputs.shot_frames || payload.settings.lip_sync) {
      return { error: "Locked references can't be combined with other reference features. Nothing was charged." }
    }
    const requiredUrls = new Set(locked.required.map(r => r.url))
    if ([...requiredUrls].some(url => !ownsAssetUrl(url, user.id))) return { error: "A locked image doesn't belong to your account. Nothing was charged." }
    // Beside the locks, a continued Seedance shot carries the previous shot's last frame as a reference.
    const extras = (locked.reference_image_urls ?? []).filter(url => !requiredUrls.has(url))
    if (extras.length > 1 || extras.some(url => !ownsAssetUrl(url, user.id) && !ownsInspectionFrameUrl(url, user.id))) return { error: "A locked image doesn't belong to your account. Nothing was charged." }
    // Every reference video is a required input; nothing else may ride in that field.
    if ((locked.reference_video_urls ?? []).some(url => !requiredUrls.has(url))) return { error: "A video reference isn't locked to this shot. Nothing was charged." }
  }

  // Reject unsupported inputs before consuming quota or calling the provider.
  let endFramePrompt: string | undefined
  let shotFrames: ShotFrames | null = null
  let referenceImageUrls: string[] | undefined
  let referenceVideoUrls: string[] | undefined
  let campaignRefs: CampaignReferences | null = null
  let delivery: { label: string; name: string; as: ReferenceDelivery | "waveform" }[] = []
  let lipSyncAudioUrl: string | undefined
  let promptCondensed: { from: number; to: number } | null = null
  let lipSyncAudioLabel: string | undefined
  let lipSyncFace: string | undefined
  try {
    const refs = resolveLockedRoles(validateOwnedReferences(payload.prompt_inputs.media_references, user.id), {})
      // Muse has no exact first frame, so a "direct" picture is one it matches. Lip-sync still opens on it.
      .map((ref) => ref.target === "provider" && pickedFamily && !pickedFamily.exactFrame && !payload.settings.lip_sync ? { ...ref, target: "director" as const } : ref)
    payload.prompt_inputs.media_references = refs
    const conflicts = referenceConflicts(refs)
    if (conflicts.length) return { error: `${conflicts.join(" ")} Choose one primary reference per role before generating.` }
    const issues = referenceCompatibility(refs)
    if (issues.length) return { error: issues.join(" ") }
    if (refs.some((ref) => ref.applied && !referenceIsInContext(ref, payload.project_id || null, payload.scene_id || null))) {
      return { error: "A reference belongs to a different project or scene. Reattach it in this context." }
    }
    const direct = refs.find((ref) => ref.applied && ref.target === "provider")
    if (direct) {
      if (payload.prompt_inputs.reference_image) return { error: "Remove the legacy image before applying another direct image." }
      if (!KIE_VIDEO_MODEL_FAMILIES.some((family) => family.i2vModel === payload.settings.model?.trim())) {
        return { error: "Select a supported image-to-video model for this direct reference." }
      }
      const { data, error } = await supabase.storage.from(REFERENCE_BUCKET).createSignedUrl(direct.assetPath, 3600)
      if (error || !data) return { error: "Direct reference unavailable. Check the file and storage configuration." }
      payload.prompt_inputs.reference_image = data.signedUrl
    }
    // Start / End Frames: validated, capability-checked and signed before any
    // allowance is reserved, so an invalid frame never costs a generation.
    const frames: ShotFrames = validateOwnedFrames(payload.prompt_inputs.shot_frames, user.id)
    if (hasShotFrames(frames)) {
      const requestedModel = payload.settings.model?.trim() || ""
      const family = KIE_VIDEO_MODEL_FAMILIES.find((item) => item.i2vModel === requestedModel)
      if (!family) return { error: "Start and End Frames need an image-to-video model. Choose Auto and retry; nothing was charged." }
      const issues = frameIssues(frames, family.id)
      if (issues.length) return { error: issues.join(" ") }
      const sign = async (assetPath: string) => {
        const { data, error } = await supabase.storage.from(REFERENCE_BUCKET).createSignedUrl(assetPath, 3600)
        if (error || !data) throw new Error("A Start or End Frame file is unavailable. Re-add it, then retry; nothing was charged.")
        return data.signedUrl
      }
      if (frames.start) {
        // The Start Frame owns the opening image. A direct-image reference keeps
        // working as director guidance instead of competing for the same slot.
        payload.prompt_inputs.reference_image = await sign(frames.start.assetPath)
        if (direct) {
          payload.prompt_inputs.media_references = refs.map((ref) => ref.id === direct.id ? { ...ref, target: "director" as const } : ref)
          debug.push("frames.direct_reference_as_guidance", { referenceId: direct.id })
        }
      }
      if (frames.end) endFramePrompt = await sign(frames.end.assetPath)
      payload.prompt_inputs.text_subject = `${frameDirective(frames)}. ${payload.prompt_inputs.text_subject}`
      shotFrames = frames
      debug.push("frames.validated", { start: frames.start?.id || null, end: frames.end?.id || null, family: family.id })
    }
    // A film shot that travels between two tagged places ends on the second one.
    if (!endFramePrompt && payload.prompt_inputs.end_reference_image && payload.prompt_inputs.reference_image) {
      endFramePrompt = payload.prompt_inputs.end_reference_image
      debug.push("frames.end_reference", {})
    }
    // Campaign character / product references: validated, rights-checked and
    // signed before any allowance is reserved. They are never dropped silently.
    const campaign = payload.prompt_inputs.campaign_references
      ? validateOwnedCampaignReferences(payload.prompt_inputs.campaign_references, user.id)
      : null
    if (campaign && campaignMode(campaign) !== "generic") {
      const requestedModel = payload.settings.model?.trim() || ""
      const family = KIE_VIDEO_MODEL_FAMILIES.find((item) => item.i2vModel === requestedModel || item.t2vModel === requestedModel)
      const issues = campaignReferenceIssues(campaign, family?.id)
      if (!family) issues.push("This model can't take character or product references. Choose Auto.")
      // "Product 2" in the prompt must point at a real Product 2, or the model guesses.
      const missing = missingReferenceMentions(payload.prompt_inputs.text_subject, campaign)
      if (missing.length) issues.push(missingReferenceMessage(missing))
      if (issues.length) return { error: `${issues.join(" ")} Nothing was charged.` }
      const signReference = async (assetPath: string) => {
        const { data, error } = await supabase.storage.from(REFERENCE_BUCKET).createSignedUrl(assetPath, 3600)
        if (error || !data) throw new Error("A campaign reference image is unavailable. Re-add it, then retry; nothing was charged.")
        return data.signedUrl
      }
      const labelled = labelledCampaignReferences(campaign)
      const ordered = labelled.map((item) => item.ref)
      if (family!.id !== "kling") {
        if (payload.prompt_inputs.reference_image || hasShotFrames(frames)) {
          return { error: `${family!.label} cannot combine character / product references with a starting image or Start / End Frames. Remove the frame, or switch to Kling. Nothing was charged.` }
        }
        referenceImageUrls = []
        for (const ref of ordered) for (const path of ref.assetPaths) referenceImageUrls.push(await signReference(path))
      } else {
        if (requestedModel !== family!.i2vModel) return { error: "Kling references need its image-to-video model. Retry; nothing was charged." }
        payload.prompt_inputs.reference_elements = await Promise.all(labelled.map(async ({ label, ref }) => ({
          name: klingElementName(label),
          description: `${label}: ${ref.name}`.slice(0, 500),
          image_urls: await Promise.all(ref.assetPaths.map(signReference)),
        })))
        // Kling elements require an opening image: keep a Start Frame, else open on the lead reference.
        if (!payload.prompt_inputs.reference_image) payload.prompt_inputs.reference_image = payload.prompt_inputs.reference_elements[0].image_urls[0]
      }
      // The model gets the explicit map (label = reference = files) and the prompt in those same labels.
      payload.prompt_inputs.text_subject = `${referenceMapDirective(campaign, family!.id)}. ${campaignLockDirective(campaign)}. ${canonicalReferenceMentions(payload.prompt_inputs.text_subject)}`
      campaignRefs = campaign
      debug.push("campaign.references", { mode: campaignMode(campaign), family: family!.id, labels: labelled.map((item) => item.label), images: ordered.reduce((sum, ref) => sum + ref.assetPaths.length, 0) })
    }
    // Fit instead of refusing: condense directions first, the creator's prompt last.
    // Only the provider text changes; saved takes keep every attached reference.
    // Lip-sync: the real audio drives a face image on Kling AI Avatar Pro. Checked before any quota.
    if (payload.settings.lip_sync) {
      const sync = payload.settings.lip_sync
      if (!sync.audio_path && !previewOnly) return { error: "Re-trim the audio, then try again. Nothing was charged." }
      if (sync.audio_path && !sync.audio_path.startsWith(`${user.id}/`)) return { error: "Reference access denied." }
      const audioRef = refs.find((ref) => ref.id === sync.audio_reference_id && ref.applied && ref.mediaType === "audio")
      if (!audioRef) return { error: "Apply the audio you want to lip-sync, then try again. Nothing was charged." }
      if (!payload.prompt_inputs.reference_image) {
        const face = refs.find((ref) => ref.applied && ref.mediaType === "image" && referenceRolesOf(ref).includes("character"))
          ?? refs.find((ref) => ref.applied && ref.mediaType === "image")
        if (!face) return { error: "Lip-sync needs a face: add a Start Frame or apply a Character image. Nothing was charged." }
        // A preview only reports the plan; files are signed for a real generation.
        if (!previewOnly) {
          const { data, error } = await supabase.storage.from(REFERENCE_BUCKET).createSignedUrl(face.assetPath, 3600)
          if (error || !data) return { error: `${face.name} is unavailable. Re-add it, then retry; nothing was charged.` }
          payload.prompt_inputs.reference_image = data.signedUrl
        }
        lipSyncFace = face.label ?? face.name
      }
      if (sync.audio_path) {
        const { data: audio, error: audioError } = await supabase.storage.from(REFERENCE_BUCKET).createSignedUrl(sync.audio_path, 3600)
        if (audioError || !audio) return { error: "The trimmed audio is unavailable. Try again; nothing was charged." }
        lipSyncAudioUrl = audio.signedUrl
      } else lipSyncAudioUrl = "preview:waveform"
      lipSyncAudioLabel = audioRef.label ?? audioRef.name
      payload.settings.model = LIP_SYNC_MODEL
      // The avatar model has no end-frame control; the performance follows the audio.
      endFramePrompt = undefined
      debug.push("lip_sync.ready", { audio: lipSyncAudioLabel, face: lipSyncFace ?? "start frame" })
    }
    // Deliver reference images the model can actually use, decided by the same rule the panel shows.
    const deliveryRefs = payload.prompt_inputs.media_references ? validateOwnedReferences(payload.prompt_inputs.media_references, user.id) : refs
    const plan = planReferenceDelivery(deliveryRefs, {
      model: payload.settings.model?.trim() || "",
      hasStartFrame: Boolean(frames.start) || (Boolean(payload.prompt_inputs.reference_image) && !direct),
      campaignImages: Boolean(referenceImageUrls?.length),
    })
    const sentImages = deliveryRefs.filter((ref) => plan[ref.id] === "image")
    if (sentImages.length) {
      referenceImageUrls = []
      for (const ref of sentImages) {
        const { data, error } = await supabase.storage.from(REFERENCE_BUCKET).createSignedUrl(ref.assetPath, 3600)
        if (error || !data) return { error: `${ref.name} is unavailable. Re-add it, then retry; nothing was charged.` }
        referenceImageUrls.push(data.signedUrl)
      }
    }
    // A video the model can neither watch nor read about would be silently ignored, and the clip
    // would ignore it too. Stop before anything is charged and say what to do instead.
    const unseen = lipSyncAudioUrl ? [] : unseenVideoReferences(deliveryRefs, plan)
    if (unseen.length) {
      const tags = unseen.map((ref) => ref.label ?? ref.name).join(", ")
      const watches = pickedFamily?.referenceVideos
      return { error: watches
        ? `${tags} can't be sent to ${pickedFamily.label} as a video here (it needs to be ${watches.minSeconds} to ${watches.maxSeconds} seconds, ${watches.totalSeconds} seconds in total${pickedFamily.exactFrame ? ", with no start frame" : ""}). Analyse it or write what it shows, then retry; nothing was charged.`
        : `The selected model can't watch ${tags}. Switch to Auto or Seedance 2.5 to send the video itself, or analyse it so its content is described. Nothing was charged.` }
    }
    const sentVideos = deliveryRefs.filter((ref) => plan[ref.id] === "video")
    if (sentVideos.length) {
      referenceVideoUrls = []
      for (const ref of sentVideos) {
        const { data, error } = await supabase.storage.from(REFERENCE_BUCKET).createSignedUrl(ref.assetPath, 3600)
        if (error || !data) return { error: `${ref.name} is unavailable. Re-add it, then retry; nothing was charged.` }
        referenceVideoUrls.push(data.signedUrl)
      }
    }
    delivery = deliveryRefs.filter((ref) => ref.applied).map((ref) => ({ label: ref.label ?? ref.name, name: ref.name, as: plan[ref.id] }))
    if (lipSyncAudioUrl) {
      // On the avatar route only the face image and the waveform are sent; the rest guide the acting prompt.
      delivery = delivery.map((item) => item.label === lipSyncAudioLabel ? { ...item, as: "waveform" as const }
        : item.label === lipSyncFace ? { ...item, as: "start-frame" as const }
          : item.as === "image" || item.as === "video" ? { ...item, as: "text" as const } : item)
      referenceImageUrls = undefined
      referenceVideoUrls = undefined
    }
    debug.push("references.delivery", { delivery })
    // Long briefs (pasted scripts, JSON scene breakdowns) are condensed by the AI director to the
    // model's real budget, preserving meaning; the deterministic fitter below is the safety net.
    // A chosen lighting setup is written in beside the idea, so the idea is fitted to the room left.
    const lighting = findLightingPreset(payload.prompt_inputs.lighting_preset_id)
    // Models without a negative-prompt field get their avoid list as a closing sentence; keep room for it too.
    const budget = promptBudgetFor(payload.settings.model) - (lighting ? lighting.promptTokens.length + 2 : 0)
      - (supportsNegativePrompt(payload.settings.model) ? 0 : AVOID_RESERVE)
    const reserve = referencePromptBudget("", deliveryRefs, budget).used
    if (payload.prompt_inputs.text_subject.length > budget - reserve && process.env.OPENAI_API_KEY) {
      try {
        const condensed = // Bounded so a slow director never holds the render: past 20 s the sentence-safe fitter takes over.
        await condensePrompt(payload.prompt_inputs.text_subject, Math.max(400, budget - reserve), lipSyncAudioUrl ? "lip-sync" : "video", { timeoutMs: 20_000 })
        debug.push("prompt.condensed", { from: condensed.from, to: condensed.to, structured: condensed.structured })
        promptCondensed = { from: condensed.from, to: condensed.to }
        payload.prompt_inputs.text_subject = condensed.prompt
      } catch (error) {
        debug.push("prompt.condense_failed", { message: error instanceof Error ? error.message : "unknown" })
      }
    }
    const fit = fitReferencePrompt(payload.prompt_inputs.text_subject, deliveryRefs, budget)
    delivery = delivery.map(item => ({ ...item, as: item.as === "text" && !fit.references.some(ref => (ref.label ?? ref.name) === item.label && ref.applied) ? "not-used" as const : item.as }))
    if (fit.notes.length) debug.push("prompt.fitted", { notes: fit.notes })
    payload.prompt_inputs.text_subject = fit.subject
    payload.prompt_inputs.media_references = fit.references
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Invalid media references" }
  }

  const kie = await resolveKieConfig(user.id)
  if (!kie.data) {
    debug.push("provider.missing_key", { message: kie.error || "Kie key missing" })
    return { error: kie.error }
  }
  debug.push("provider.ready", { providerId: kie.data.providerId })

  const { sceneCtx, continuityCtx } = await fetchPromptContext(supabase, payload.scene_id, payload.shot_id)
  debug.push("prompt.context", {
    hasSceneContext: Boolean(sceneCtx),
    hasContinuity: Boolean(continuityCtx),
  })

  const composed = assembleFastVideoPrompt(payload, safeDuration, { scene: sceneCtx, continuity: continuityCtx })
  const lockNegatives = campaignLockNegatives(campaignRefs)
  const checked = enforcePromptCompliance({
    prompt: composed.prompt,
    negativePrompt: lockNegatives.length ? `${lockNegatives.join(", ")}, ${composed.negativePrompt}` : composed.negativePrompt,
    outputType: "video",
  })
  // Kling 3.0 and Seedance have no negative-prompt field on Kie: the avoid list goes into the prompt,
  // in the room reserved for it, and the separate field is not sent.
  const avoid = supportsNegativePrompt(payload.settings.model) ? "" : buildAvoidClause(checked.negativePrompt.split(","), AVOID_RESERVE - 2)
  const folded = avoid ? { ...checked, prompt: `${checked.prompt.replace(/[\s,.]+$/, "")}. ${avoid}` } : checked
  // These two find each file by its place in the request, so the creator's own tags are turned into places.
  const sentAs = (as: string) => delivery.filter((item) => item.as === as).map((item) => item.label)
  const compliance = pickedFamily && ["happywan", "muse", "magi"].includes(pickedFamily.id) && !lipSyncAudioUrl
    ? { ...folded, prompt: bindReferenceTags(folded.prompt, { images: sentAs("image"), videos: sentAs("video") }) } : folded
  if (avoid) debug.push("prompt.avoid_folded", { length: avoid.length })
  if (compliance.blocked) {
    debug.push("prompt.blocked", { reason: compliance.reason || "Prompt blocked by compliance guardrails" })
    return { error: compliance.reason || "Prompt blocked by safety guardrails. Revise and retry." }
  }
  debug.push("prompt.assembled", {
    promptLength: compliance.prompt.length,
    negativePromptLength: compliance.negativePrompt.length,
  })

  let reservationIdForAttempt: string | undefined
  if (previewOnly) return { data: {
    taskId: null, status: "preview", url: null, prompt: compliance.prompt,
    negativePrompt: compliance.negativePrompt, stylePresetName: composed.style?.name || null,
    motionPresetName: composed.motion?.name || null, lightingPresetName: composed.lighting?.name || null, durationSeconds: safeDuration,
    requestedDurationSeconds: requestedDuration, model: payload.settings.model?.trim() || null,
    referenceDelivery: delivery, promptCondensed, debug: { traceId: debug.traceId, events: debug.events },
  } }
  let providerSubmissionStarted = false
  try {
    const provider = ProviderFactory.create("kie", { apiKey: kie.data.apiKey })
    const generationRequest = {
      prompt: compliance.prompt,
      negative_prompt: compliance.negativePrompt,
      image_prompt: payload.prompt_inputs.reference_image || undefined,
      end_image_prompt: endFramePrompt,
      kling_resolution: payload.settings.kling_resolution,
      audio_url: lipSyncAudioUrl,
      reference_image_urls: locked?.reference_image_urls?.length ? locked.reference_image_urls : referenceImageUrls,
      reference_video_urls: locked?.reference_video_urls?.length ? locked.reference_video_urls : referenceVideoUrls,
      required_inputs: locked?.required,
      reference_elements: payload.prompt_inputs.reference_elements,
      output_type: "video" as const,
      aspect_ratio: payload.prompt_inputs.aspect_ratio,
      duration_seconds: safeDuration,
      model: payload.settings.model?.trim() || undefined,
      callback_url: payload.settings.save_to_gallery ? await kieCallbackUrl() : undefined,
    }
    // Stage provider-owned reference URLs before quota consumption. This is
    // deliberately separate from task creation: a bad asset must not cost a
    // generation or leave a remote render job behind.
    const preparedRequest = await provider.prepareRequest(generationRequest)
    // Fast Track charges by length: one allowance unit per 10 seconds started.
    const clipUnits = fastTrackUnitsForDuration(safeDuration)
    const budget = payload.settings.visio_budget
    const withinBudget = await spendFromBudget(supabase, budget, clipUnits)
    if ("error" in withinBudget) return { error: withinBudget.error }
    const quota = await reserveUsageQuota(supabase, user.id, "fast_video", undefined, clipUnits, payload.settings.batch_key)
    if (!quota.allowed) {
      await returnToBudget(supabase, budget, clipUnits)
      debug.push("quota.denied", { feature: "fast_video", message: quota.message || null })
      return { error: quota.message || "You've used all your Quick video generations on this plan." }
    }
    reservationIdForAttempt = quota.reservationId
    debug.push("provider.generate.start")
    providerSubmissionStarted = true
    const result = await provider.generate(preparedRequest)
    debug.push("provider.generate.done", {
      status: result.status,
      taskId: result.provider_check_id || result.id || null,
      url: result.url || null,
      providerDebug: result.debug || null,
    })

    if (result.status === "failed") {
      if (quota.reservationId) {
        const released = await settleUsageQuota(user.id, quota.reservationId, false)
        debug.push("quota.rejected_job_released", { released })
      }
      await returnToBudget(supabase, budget, clipUnits)
      const normalizedError = normalizeGenerationError(result.error, "Fast video generation failed")
      debug.push("provider.generate.failed", { error: normalizedError, rawError: result.error || null })
      return { error: normalizedError }
    }

    if (quota.reservationId) {
      // Still running at the provider: keep the units reserved until the status check sees how
      // it ended, so a task that fails later is refunded. Finished already, or not trackable: commit.
      const taskId = result.provider_check_id || result.id || null
      const held = result.status !== "completed" && taskId
        ? await attachReservationToTask(user.id, quota.reservationId, taskId)
        : false
      const committed = held ? false : await settleUsageQuota(user.id, quota.reservationId, true)
      debug.push(held ? "quota.held_until_task_ends" : "quota.accepted_job_committed", { committed })
    }

    const stableUrl = await persistRemoteMedia(supabase, {
      url: result.url,
      userId: user.id,
      shotId: result.provider_check_id || crypto.randomUUID(),
      kind: "video",
    })
    debug.push("media.persist.complete", {
      hadProviderUrl: Boolean(result.url),
      persistedUrl: stableUrl || null,
    })

    // A provider-completed job is not a durable completed take until our copy
    // succeeds. Keep its task ID so polling can retry persistence without
    // submitting (and charging for) another generation.
    const waitingForStorage = result.status === "completed" && Boolean(result.url) && !stableUrl

    // From here the video no longer needs this tab. If this save fails the open page still finishes it.
    let background = false
    if (payload.settings.save_to_gallery && result.provider_check_id && !stableUrl) {
      const saved = await insertGalleryTake(supabase, user.id, {
        url: null, taskId: result.provider_check_id, prompt: compliance.prompt, subject: payload.prompt_inputs.text_subject,
        durationSeconds: safeDuration, projectId: payload.project_id, mediaReferences: payload.prompt_inputs.media_references ?? [],
        shotFrames: shotFrames ?? {}, modelFamilyId: getKieVideoModelFamilyByModel(payload.settings.model?.trim() || "")?.id ?? null,
      }).catch((error: unknown) => ({ error: error instanceof Error ? error.message : "unknown" }))
      background = !("error" in saved)
      if ("error" in saved) console.error("Quick video not saved as in progress:", saved.error)
      debug.push("gallery.pending_saved", { background })
    }

    return {
      data: {
        background,
        taskId: result.provider_check_id || result.id || null,
        status: waitingForStorage ? "processing" : result.status,
        url: stableUrl || null,
        prompt: compliance.prompt,
        negativePrompt: compliance.negativePrompt,
        stylePresetName: composed.style?.name || null,
        motionPresetName: composed.motion?.name || null,
        lightingPresetName: composed.lighting?.name || null,
        durationSeconds: safeDuration,
        requestedDurationSeconds: requestedDuration,
        model: payload.settings.model?.trim() || null,
        // Frame IDs are reported separately from media references.
        startFrameId: shotFrames?.start?.id || null,
        // What reached the model, per applied reference (start frame / image / text).
        referenceDelivery: delivery,
        promptCondensed,
        endFrameId: shotFrames?.end?.id || null,
        characterReferenceId: campaignCharacters(campaignRefs)[0]?.id || null,
        productReferenceId: campaignProducts(campaignRefs)[0]?.id || null,
        debug: {
          traceId: debug.traceId,
          events: debug.events,
        },
      },
    }
  } catch (error: unknown) {
    if (reservationIdForAttempt && !providerSubmissionStarted) {
      await settleUsageQuota(user.id, reservationIdForAttempt, false)
    }
    const message = normalizeGenerationError(
      error instanceof Error ? error.message : undefined,
      "Fast video generation failed"
    )
    debug.push("provider.generate.exception", { message })
    return { error: providerSubmissionStarted
      ? `The provider response was interrupted, so this job may have started. Do not submit it again yet. Request ${reservationIdForAttempt || debug.traceId}. ${message}`
      : message }
  }
}

export async function pollFastVideoStatus(taskId: string, traceId?: string) {
  const debug = createFastVideoDebug()
  const activeTraceId = traceId || debug.traceId
  if (!taskId?.trim()) return { error: "Missing task id" }
  debug.push("poll.received", { taskId, traceId: activeTraceId })

  const { supabase, user } = await ensureSession()
  if (!user) return { error: "Unauthorized" }
  debug.push("poll.session.resolved", { userId: user.id })

  const kie = await resolveKieConfig(user.id)
  if (!kie.data) return { error: kie.error }
  debug.push("poll.provider.ready")

  try {
    const provider = ProviderFactory.create("kie", { apiKey: kie.data.apiKey })
    if (!provider.checkStatus) return { error: "Provider does not support polling" }

    // Already saved as in progress: finish that one record, which the callback may have done first.
    const take = await findBackgroundTake(supabase, taskId, user.id)
    if (take) {
      const outcome = await finishBackgroundTake(take, { db: supabase, checkStatus: (id) => provider.checkStatus!(id), settle: settleReservationForTask })
        .catch((error: unknown) => {
          console.error("Background video check failed:", error instanceof Error ? error.message : error)
          return { status: "processing" as const, url: null, error: null }
        })
      debug.push("poll.background", { status: outcome.status })
      return { data: { status: outcome.status, url: outcome.url, ...(outcome.error ? { error: outcome.error } : {}), debug: { traceId: activeTraceId, events: debug.events } } }
    }

    const result = await provider.checkStatus(taskId)
    debug.push("poll.provider.status", {
      status: result.status,
      url: result.url || null,
      error: result.error || null,
      providerDebug: result.debug || null,
    })
    if (result.status === "failed") {
      // The provider doesn't charge for failed tasks, so neither do we. A failed status check (a
      // network blip) says nothing about the task, so its units stay held for the next check.
      if (!result.transient) await settleReservationForTask(user.id, taskId, false)
      const normalizedError = normalizeGenerationError(result.error, "Generation failed")
      return {
        data: {
          status: "failed",
          url: null,
          error: normalizedError,
          debug: { traceId: activeTraceId, events: debug.events },
        },
      }
    }

    // Kie never recorded this task. Past the limit, stop waiting and give the units back.
    const stateRaw = (result.debug as { stateRaw?: unknown } | undefined)?.stateRaw
    if (result.status !== "completed" && stateRaw === "recordInfo_pending" && isLostTask(stateRaw, await reservationStartedAt(user.id, taskId))) {
      await settleReservationForTask(user.id, taskId, false)
      debug.push("poll.lost_task", { taskId })
      return { data: { status: "failed", url: null, error: LOST_TASK_MESSAGE, debug: { traceId: activeTraceId, events: debug.events } } }
    }

    // Finished at the provider (it charged for it): the reservation becomes a spent generation.
    if (result.status === "completed") await settleReservationForTask(user.id, taskId, true)

    if (result.status === "completed" && !result.url) {
      debug.push("poll.waiting_for_url")
      return {
        data: {
          status: "processing",
          url: null,
          message: "Finalizing video file...",
          waitingForUrl: true,
          debug: { traceId: activeTraceId, events: debug.events },
        },
      }
    }

    // A provider URL is temporary. Do not tell either Fast Video or the crew
    // that a clip is complete until its durable copy is available.
    const stableUrl = result.status === "completed" && result.url
      ? await persistRemoteMedia(supabase, {
          url: result.url,
          userId: user.id,
          shotId: taskId,
          kind: "video",
        })
      : null
    if (result.status === "completed" && !stableUrl) {
      debug.push("poll.media.persist.pending", { taskId })
      return {
        data: {
          status: "processing",
          url: null,
          message: "The render finished. Saving its file now; check again shortly without regenerating.",
          waitingForUrl: true,
          debug: { traceId: activeTraceId, events: debug.events },
        },
      }
    }
    debug.push("poll.media.persist.complete", {
      providerUrl: result.url || null,
      stableUrl,
      persisted: Boolean(stableUrl),
    })

    return {
      data: {
        status: result.status,
        url: stableUrl,
        debug: { traceId: activeTraceId, events: debug.events },
      },
    }
  } catch (error: unknown) {
    const message = normalizeGenerationError(error instanceof Error ? error.message : undefined, "Polling failed")
    debug.push("poll.exception", { message })
    return { error: message }
  }
}

/**
 * Copies a still-ephemeral provider video URL into durable storage. Called
 * from the client in the background right after a clip completes, so the local
 * scratch list keeps working after the provider URL expires. A failed copy is
 * reported, rather than returning a temporary URL as though it were durable.
 */
export async function persistFastVideoMedia(url: string) {
  if (!url?.trim()) return { error: "Missing url" }
  if (url.includes("/storage/v1/object/public/renders/")) return { data: { url } }

  const { supabase, user } = await ensureSession()
  if (!user) return { error: "Unauthorized" }

  const durable = await persistRemoteMedia(supabase, {
    url,
    userId: user.id,
    shotId: `scratch/${crypto.randomUUID()}`,
    kind: "video",
  })

  if (!durable) return { error: "The video finished, but its file could not be saved yet. Retry without generating again." }
  return { data: { url: durable } }
}

export async function promoteFastVideoToScene(input: {
  sceneId: string
  name?: string
  subject: string
  finalPrompt: string
  outputUrl: string
  aspectRatio: string
  durationSeconds: number
  stylePresetId?: string | null
  motionPresetId?: string | null
  variationSetting: FastVideoVariation
}) {
  return routeFastVideoToScene({
    mode: "append",
    sceneId: input.sceneId,
    name: input.name,
    subject: input.subject,
    finalPrompt: input.finalPrompt,
    outputUrl: input.outputUrl,
    aspectRatio: input.aspectRatio,
    durationSeconds: input.durationSeconds,
    stylePresetId: input.stylePresetId,
    motionPresetId: input.motionPresetId,
    variationSetting: input.variationSetting,
  })
}

export async function routeFastVideoToScene(input: {
  mode: "append" | "create_scene" | "replace_shot"
  projectId?: string | null
  sceneId?: string | null
  targetShotId?: string | null
  newSceneName?: string | null
  name?: string
  subject: string
  finalPrompt: string
  outputUrl: string
  aspectRatio: string
  durationSeconds: number
  stylePresetId?: string | null
  motionPresetId?: string | null
  lightingPresetId?: string | null
  variationSetting: FastVideoVariation
  mediaReferences?: MediaReference[]
}) {
  const { supabase, user } = await ensureSession()
  if (!user) return { error: "Unauthorized" }

  let mediaReferences: MediaReference[]
  try { mediaReferences = validateOwnedReferences(input.mediaReferences, user.id) }
  catch { return { error: "Invalid media references." } }

  const shotName = input.name?.trim() || `Quick video: ${input.subject.slice(0, 36)}`
  const settings = {
    aspect_ratio: input.aspectRatio,
    duration_seconds: input.durationSeconds,
    style_preset_id: input.stylePresetId || null,
    motion_preset_id: input.motionPresetId || null,
    lighting_preset_id: input.lightingPresetId || null,
    variation: input.variationSetting,
    source: "fast_video",
    media_references: mediaReferences,
  }
  const cameraMovement = findMotionPreset(input.motionPresetId)?.name || null
  const kie = await resolveKieConfig(user.id)

  const registerCompletedGeneration = async (shotId: string) => {
    // Poll-resolved fast videos carry an ephemeral provider URL that expires.
    // Persist to durable storage now (at promote/save time) so the gallery and
    // scene keep working after the provider URL is gone.
    const durableUrl = await persistRemoteMedia(supabase, {
        url: input.outputUrl,
        userId: user.id,
        shotId,
        kind: "video",
      })
    if (!durableUrl) return { error: "The video finished, but its file could not be saved to the project. Retry saving the same clip." }

    const { error: generationError } = await supabase.from("shot_generations").insert({
      shot_id: shotId,
      prompt: input.finalPrompt,
      provider_id: kie.data?.providerId || null,
      status: "completed",
      output_url: durableUrl,
      parameters: settings,
    })

    if (generationError) {
      return { error: generationError.message }
    }

    return { data: { durableUrl } }
  }

  if (input.mode === "replace_shot") {
    if (!input.targetShotId) return { error: "Select a shot to replace." }

    const { data: shot } = await supabase
      .from("shots")
      .select("id, name, scene_id")
      .eq("id", input.targetShotId)
      .maybeSingle()

    if (!shot?.id) {
      return { error: "Target shot not found" }
    }

    const { data: replaceScene } = await supabase
      .from("scenes")
      .select("id, project_id, projects!inner(user_id)")
      .eq("id", shot.scene_id)
      .eq("projects.user_id", user.id)
      .maybeSingle()

    if (!replaceScene?.id) {
      return { error: "Target shot access denied" }
    }

    const resolvedSceneId = shot.scene_id
    const resolvedProjectId = replaceScene.project_id

    const { error: updateError } = await supabase
      .from("shots")
      .update({
        name: input.name?.trim() || shot.name,
        description: input.subject,
        shot_type: "Quick video",
        camera_movement: cameraMovement,
        estimated_duration: input.durationSeconds,
        generation_settings: settings,
        prompt_text: input.finalPrompt,
      })
      .eq("id", shot.id)

    if (updateError) {
      return { error: updateError.message }
    }

    const generationResult = await registerCompletedGeneration(shot.id)
    if (generationResult.error) return generationResult

    revalidatePath(`/dashboard/projects/${resolvedProjectId}/scenes/${resolvedSceneId}`)
    revalidatePath(`/dashboard/projects/${resolvedProjectId}`)
    revalidatePath("/dashboard/gallery")

    return { data: { shotId: shot.id, projectId: resolvedProjectId, sceneId: resolvedSceneId, mode: input.mode } }
  }

  let resolvedSceneId = input.sceneId || null
  let resolvedProjectId = input.projectId || null

  if (input.mode === "create_scene") {
    if (!input.projectId) return { error: "Select a project first." }
    const sceneName = input.newSceneName?.trim()
    if (!sceneName) return { error: "Add a name for the new scene." }

    const { data: project } = await supabase
      .from("projects")
      .select("id")
      .eq("id", input.projectId)
      .eq("user_id", user.id)
      .maybeSingle()

    if (!project?.id) {
      return { error: "Project not found or access denied" }
    }

    const { data: latestScene } = await supabase
      .from("scenes")
      .select("sequence_order")
      .eq("project_id", input.projectId)
      .order("sequence_order", { ascending: false })
      .limit(1)
      .maybeSingle()

    const { data: createdScene, error: createSceneError } = await supabase
      .from("scenes")
      .insert({
        project_id: input.projectId,
        name: sceneName,
        description: `Created from Quick video for ${input.subject.slice(0, 120)}`,
        sequence_order: (latestScene?.sequence_order ?? 0) + 1,
      })
      .select("id, project_id")
      .single()

    if (createSceneError || !createdScene?.id) {
      return { error: createSceneError?.message || "Failed to create destination scene" }
    }

    resolvedSceneId = createdScene.id
    resolvedProjectId = createdScene.project_id
  } else {
    if (!input.sceneId) return { error: "Select a destination scene." }

    const { data: scene } = await supabase
      .from("scenes")
      .select("id, project_id, projects!inner(user_id)")
      .eq("id", input.sceneId)
      .eq("projects.user_id", user.id)
      .maybeSingle()

    if (!scene?.id) {
      return { error: "Scene not found or access denied" }
    }

    resolvedSceneId = scene.id
    resolvedProjectId = scene.project_id
  }

  if (!resolvedSceneId || !resolvedProjectId) {
    return { error: "Could not resolve the destination scene." }
  }

  const sequenceOrder = await ShotRepo.getNextSequenceOrder(resolvedSceneId)

  const { data: shot, error: shotError } = await supabase
    .from("shots")
    .insert({
      scene_id: resolvedSceneId,
      name: shotName,
      description: input.subject,
      shot_type: "Quick video",
      camera_movement: cameraMovement,
      estimated_duration: input.durationSeconds,
      generation_settings: settings,
      prompt_text: input.finalPrompt,
      sequence_order: sequenceOrder,
    })
    .select("id")
    .single()

  if (shotError || !shot?.id) {
    return { error: shotError?.message || "Failed to create promoted shot" }
  }

  const generationResult = await registerCompletedGeneration(shot.id)
  if (generationResult.error) return generationResult

  revalidatePath(`/dashboard/projects/${resolvedProjectId}/scenes/${resolvedSceneId}`)
  revalidatePath(`/dashboard/projects/${resolvedProjectId}`)
  revalidatePath("/dashboard/gallery")

  return { data: { shotId: shot.id, projectId: resolvedProjectId, sceneId: resolvedSceneId, mode: input.mode } }
}

/**
 * Save a FastVideo clip to the gallery without requiring a project/scene.
 * Creates a temporary scene if needed to store the clip.
 */
/**
 * Frame records live beside the generation log (migration 0034). The clip is
 * already saved with its frames in parameters, so a missing migration only
 * skips these typed rows instead of failing the save.
 */
async function recordShotFrames(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  shotId: string,
  generationId: string,
  frames: ShotFrames,
  modelFamilyId?: string | null,
) {
  const rows = (["start", "end"] as const).flatMap((frameType) => {
    const frame = frames[frameType]
    return frame ? [{
      user_id: userId, frame_id: frame.id, shot_id: shotId, frame_type: frameType, asset_path: frame.assetPath,
      source_type: frame.sourceType, source_shot_id: frame.sourceShotId || null,
      source_timestamp_ms: frame.sourceTimestampMs ?? null, influence_strength: frame.influence,
    }] : []
  })
  const { data, error } = await supabase.from("shot_frame_refs").insert(rows).select("id,frame_type")
  if (error || !data) {
    console.warn("Shot frame records skipped; apply migration 0034.", { code: error?.code })
    return
  }
  const idFor = (type: "start" | "end") => data.find((row) => row.frame_type === type)?.id ?? null
  const { error: updateError } = await supabase.from("shot_generations").update({
    start_frame_ref_id: idFor("start"),
    end_frame_ref_id: idFor("end"),
    transition_direction: frames.transitionDirection?.trim() || null,
    capability_snapshot: { modelFamily: modelFamilyId ?? null, ...frameCapability(modelFamilyId) },
  }).eq("id", generationId)
  if (updateError) console.warn("Generation frame columns skipped; apply migration 0034.", { code: updateError.code })
}

/** One clip in My videos. Without a url it is still being made: `taskId` is the job that will finish it. */
async function insertGalleryTake(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  input: {
    url: string | null
    taskId?: string | null
    prompt: string
    subject: string
    durationSeconds: number
    projectId?: string | null
    mediaReferences: MediaReference[]
    shotFrames: ShotFrames
    modelFamilyId?: string | null
  },
) {
  const { mediaReferences, shotFrames } = input
  // If no project, use the creator's "My videos" project (older accounts have "My Videos")
  let projectId = input.projectId ?? null
  if (!projectId) {
    const { data: projects } = await supabase
      .from("projects")
      .select("id")
      .eq("user_id", userId)
      .in("name", ["My videos", "My Videos"])
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle()

    if (projects?.id) {
      projectId = projects.id
    } else {
      const { data: created, error: createError } = await supabase
        .from("projects")
        .insert({
          user_id: userId,
          name: "My videos",
          description: "Videos saved from Quick video",
        })
        .select("id")
        .single()

      if (createError || !created?.id) {
        return { error: createError?.message || "Failed to create project" }
      }
      projectId = created.id
    }
  }

  // Get or create default scene
  let sceneId: string | null = null
  const { data: scenes } = await supabase
    .from("scenes")
    .select("id")
    .eq("project_id", projectId)
    .limit(1)
    .maybeSingle()

  if (scenes?.id) {
    sceneId = scenes.id
  } else {
    const { data: created, error: createError } = await supabase
      .from("scenes")
      .insert({
        project_id: projectId,
        name: "Quick videos",
        description: "Clips saved from Quick video",
        sequence_order: 1,
      })
      .select("id")
      .single()

    if (createError || !created?.id) {
      return { error: createError?.message || "Failed to create scene" }
    }
    sceneId = created.id
  }

  // Create a shot for the clip
  const { data: shot, error: shotError } = await supabase
    .from("shots")
    .insert({
      scene_id: sceneId,
      name: input.subject.slice(0, 50) || "FastVideo Clip",
      shot_type: "fast_video",
      estimated_duration: input.durationSeconds,
      prompt_text: input.prompt,
      generation_settings: { media_references: mediaReferences, ...(hasShotFrames(shotFrames) ? { shot_frames: shotFrames } : {}) },
      sequence_order: 1,
    })
    .select("id")
    .single()

  if (shotError || !shot?.id) {
    return { error: shotError?.message || "Failed to create shot" }
  }

  // Save the generation record
  const { data: generation, error: genError } = await supabase
    .from("shot_generations")
    .insert({
      shot_id: shot.id,
      prompt: input.prompt,
      output_url: input.url,
      status: input.url ? "completed" : "processing",
      parameters: {
        output_type: "video",
        duration_seconds: input.durationSeconds,
        source: "fast_video",
        ...(input.taskId ? { task_id: input.taskId, background: true } : {}),
        media_references: mediaReferences,
        ...(hasShotFrames(shotFrames) ? { shot_frames: shotFrames } : {}),
      },
    })
    .select("id")
    .single()

  if (genError || !generation?.id) {
    return { error: genError?.message || "Failed to save to gallery" }
  }

  if (hasShotFrames(shotFrames)) await recordShotFrames(supabase, userId, shot.id, generation.id, shotFrames, input.modelFamilyId)

  revalidatePath("/dashboard/gallery")
  return { data: { generationId: generation.id, shotId: shot.id, projectId } }
}

export async function saveFastVideoClipToGallery(input: {
  url: string
  prompt: string
  subject: string
  durationSeconds: number
  projectId?: string | null
  mediaReferences?: MediaReference[]
  shotFrames?: ShotFrames | null
  modelFamilyId?: string | null
  taskId?: string | null
}) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) return { error: "Unauthorized" }

  let mediaReferences: MediaReference[]
  try { mediaReferences = validateOwnedReferences(input.mediaReferences, user.id) }
  catch { return { error: "Invalid media references." } }
  let shotFrames: ShotFrames
  try { shotFrames = validateOwnedFrames(input.shotFrames, user.id) }
  catch { return { error: "Invalid Start or End Frame." } }

  // Saved as in progress when it was made, and finished by the status check: never a second copy.
  const existing = input.taskId ? await findBackgroundTake(supabase, input.taskId, user.id) : null
  if (existing?.status === "completed") return { data: { generationId: existing.id, shotId: null, projectId: null }, error: undefined }

  const durableUrl = await persistRemoteMedia(supabase, {
    url: input.url,
    userId: user.id,
    shotId: `gallery/${crypto.randomUUID()}`,
    kind: "video",
  })
  if (!durableUrl) return { error: "The clip could not be stored yet. Retry saving this clip without regenerating it." }

  return insertGalleryTake(supabase, user.id, {
    url: durableUrl, prompt: input.prompt, subject: input.subject, durationSeconds: input.durationSeconds,
    projectId: input.projectId, mediaReferences, shotFrames, modelFamilyId: input.modelFamilyId,
  })
}

export async function compilePromptPreview(input: {
  subject: string
  sceneId?: string | null
  shotId?: string | null
  stylePresetId?: string | null
  motionPresetId?: string | null
  lightingPresetId?: string | null
  aspectRatio?: string
  variation?: string
  durationSeconds?: number
}) {
  const { supabase, user } = await ensureSession()
  if (!user) return { error: "Unauthorized" }

  const safeDuration = Math.max(MIN_FAST_TRACK_SECONDS, Math.min(MAX_FAST_TRACK_SECONDS, input.durationSeconds || 5))

  const { sceneCtx, continuityCtx } = await fetchPromptContext(supabase, input.sceneId, input.shotId)

  const payload = {
    request_type: "fast_video" as const,
    project_id: null,
    scene_id: input.sceneId || null,
    shot_id: input.shotId || null,
    prompt_inputs: {
      text_subject: input.subject,
      style_preset_id: input.stylePresetId || null,
      motion_preset_id: input.motionPresetId || null,
      lighting_preset_id: input.lightingPresetId || null,
      aspect_ratio: (FAST_VIDEO_ASPECT_RATIOS.includes(input.aspectRatio as FastVideoAspectRatio) ? input.aspectRatio : "16:9") as FastVideoAspectRatio,
      reference_image: null,
      variation_setting: (FAST_VIDEO_VARIATIONS.includes(input.variation as FastVideoVariation) ? input.variation : "balanced") as FastVideoVariation,
    },
    settings: {
      duration_seconds: safeDuration,
      model: null,
    },
  }

  const composed = assembleFastVideoPrompt(payload, safeDuration, { scene: sceneCtx, continuity: continuityCtx })

  return {
    data: {
      compiledPrompt: composed.prompt,
      negativePrompt: composed.negativePrompt,
      hasSceneContext: Boolean(sceneCtx),
      hasContinuity: Boolean(continuityCtx),
    },
  }
}
