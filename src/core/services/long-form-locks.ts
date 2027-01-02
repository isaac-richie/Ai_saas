/**
 * Long Form mandatory image locks (spec v1.2): resolve scene + shot bindings, count them, check them
 * against the exact deployed endpoint, and map EVERY binding to a real image field of the request.
 *
 * Pure functions only, so each rule is testable without a database or a provider. Nothing here
 * truncates, substitutes, describes-instead-of-sends or switches models: when a set cannot be sent
 * whole, planning returns issues and generation is blocked.
 *
 * Video references (long-form-video-refs.ts) are planned here too, because what a model accepts beside
 * images and frames is one decision. This file imports types only, so it loads anywhere.
 */
import type { ResolvedVideoRef, VideoPurpose } from "./long-form-video-refs"

export const LOCK_ROLES = ["character", "wardrobe", "location", "prop", "start_frame", "end_frame"] as const
export type LockRole = (typeof LOCK_ROLES)[number]
export const LOCK_ROLE_LABELS: Record<LockRole, string> = {
  character: "Character", wardrobe: "Wardrobe", location: "Location", prop: "Prop", start_frame: "Start frame", end_frame: "End frame",
}

/** One saved binding (a row of long_form_reference_bindings). */
export type LockBinding = {
  id?: string
  scopeType: "scene" | "shot"
  shotNumber: number | null
  assetId: string
  /** The pinned version: an immutable storage object plus its checksum. */
  assetUrl: string
  sha256: string
  assetName: string
  contentType: "image/jpeg" | "image/png" | "image/webp"
  byteSize: number
  width: number
  height: number
  role: LockRole
  entityLabel: string
  viewLabel: string
  /** Shot scope: the shot's title when the lock was saved. A later re-plan may rename the shot; that is noted, never blocked. */
  anchorTitle?: string
  /** Shot scope: the permanent shot this lock belongs to, once the film's shots exist (migration 0058). */
  shotId?: string | null
}

/** A required binding after scene + shot are combined; `scopes` says where it came from. */
export type ResolvedBinding = LockBinding & { key: string; scopes: ("scene" | "shot")[] }

export type ResolvedLocks = {
  bindings: ResolvedBinding[]
  /** Distinct pinned image versions (asset url + checksum). */
  imageKeys: string[]
  requiredImageCount: number
  bindingCount: number
}

const norm = (value: string) => value.replace(/\s+/g, " ").trim().toLowerCase()
export const imageKey = (b: Pick<LockBinding, "assetUrl" | "sha256">) => `${b.assetUrl}#${b.sha256}`
/** Identical binding = same image version + role + entity (spec §4). Distinct roles/entities stay. */
export const bindingKey = (b: Pick<LockBinding, "assetUrl" | "sha256" | "role" | "entityLabel">) => `${imageKey(b)}|${b.role}|${norm(b.entityLabel)}`

/**
 * required_bindings = scene ∪ shot (deduplicated by version + role + entity, scope attribution kept);
 * required_images = distinct asset versions. Shot locks add to scene locks; they never remove them.
 */
export function resolveLocks(sceneBindings: LockBinding[], shotBindings: LockBinding[]): ResolvedLocks {
  const byKey = new Map<string, ResolvedBinding>()
  for (const binding of [...sceneBindings, ...shotBindings]) {
    const key = bindingKey(binding)
    const existing = byKey.get(key)
    if (existing) {
      if (!existing.scopes.includes(binding.scopeType)) existing.scopes.push(binding.scopeType)
      // Keep the more specific view label if the scene copy had none.
      if (!existing.viewLabel && binding.viewLabel) existing.viewLabel = binding.viewLabel
      continue
    }
    byKey.set(key, { ...binding, key, scopes: [binding.scopeType] })
  }
  const bindings = [...byKey.values()]
  const imageKeys = [...new Set(bindings.map(imageKey))]
  return { bindings, imageKeys, requiredImageCount: imageKeys.length, bindingCount: bindings.length }
}

/**
 * Locks belong to a permanent shot. Re-planning updates that shot in place, so its locks stay valid
 * whatever the crew renames it to. Generation waits only when a lock really belongs to another shot:
 * it carries a shot id and the shot now at this place is a different one.
 */
export function movedLockIssues(shotBindings: Pick<LockBinding, "shotId">[], shotNumber: number, currentShotId: string | null | undefined, what = "images"): string[] {
  if (!currentShotId) return []
  const elsewhere = shotBindings.some(b => b.shotId && b.shotId !== currentShotId)
  return elsewhere ? [`Some locked ${what} on shot ${shotNumber} were set on a different shot that has since moved. Open Locked on shot ${shotNumber} to check them, then save.`] : []
}

/**
 * Not a problem, just worth knowing: the shot was re-planned since these locks were saved, and they
 * stayed on it. Shown beside the shot's locks until the creator keeps them (which updates the title).
 */
export function replannedLockNotes(shotBindings: Pick<LockBinding, "anchorTitle">[], shotNumber: number, currentTitle: string | undefined): string[] {
  if (currentTitle === undefined) return []
  const earlier = [...new Set(shotBindings.map(b => b.anchorTitle ?? "").filter(Boolean))].find(title => title !== currentTitle)
  return earlier ? [`Shot ${shotNumber} was re-planned (it was "${earlier}"). Its locked media stayed on it.`] : []
}

// ── Capability registry ──────────────────────────────────────────────────────────────────────────
// Exact Kie endpoints and modes, from docs.kie.ai (checked 2026-11-08). Nothing is inferred from a
// family label: an endpoint not listed here fails closed for locked generation.

type Format = LockBinding["contentType"]
/** What an endpoint accepts as reference videos: how many, and how long each and all together. */
export type VideoCapability = { max: number; minMs: number; maxMs: number; totalMs: number }
export type EndpointCapability = {
  key: string
  label: string
  /** Start frame / end frame support (end needs a start). */
  frames: { start: boolean; end: boolean; formats: Format[] }
  references:
    | { kind: "elements"; maxElements: number; minPerElement: number; maxPerElement: number; formats: Format[]; maxBytes: number; withFrames: true }
    | { kind: "images"; max: number; formats: Format[]; maxBytes: number; minSide: number; maxSide: number; minAspect: number; maxAspect: number; withFrames: false; /** The request fields the pictures and videos go in. */ field: string; videoField: string }
  /** Reference videos, or null when the endpoint has no documented video-reference input. */
  videos: VideoCapability | null
}

const MB = 1024 * 1024
export const ENDPOINT_CAPABILITIES: Record<string, EndpointCapability> = {
  // docs.kie.ai/market/kling/kling-3-0 — single-shot pro (what the app sends).
  "kie:kling-3.0/video:pro": {
    key: "kie:kling-3.0/video:pro",
    label: "Kling 3.0 Pro",
    frames: { start: true, end: true, formats: ["image/jpeg", "image/png", "image/webp"] },
    references: { kind: "elements", maxElements: 3, minPerElement: 2, maxPerElement: 4, formats: ["image/jpeg", "image/png"], maxBytes: 10 * MB, withFrames: true },
    videos: null,
  },
  // docs.kie.ai/market/bytedance/seedance-2-5 — references are exclusive with first/last frames.
  "kie:bytedance/seedance-2-5": {
    key: "kie:bytedance/seedance-2-5",
    label: "Seedance 2.5",
    frames: { start: true, end: true, formats: ["image/jpeg", "image/png", "image/webp"] },
    references: { kind: "images", max: 30, formats: ["image/jpeg", "image/png", "image/webp"], maxBytes: 30 * MB, minSide: 300, maxSide: 6000, minAspect: 0.4, maxAspect: 2.5, withFrames: false, field: "reference_image_urls", videoField: "reference_video_urls" },
    // reference_video_urls: up to 10 clips, 2–30 s each, 30 s in total; like reference images, never
    // beside a first or last frame.
    videos: { max: 10, minMs: 2_000, maxMs: 30_000, totalMs: 30_000 },
  },
  // docs.kie.ai/market/happywan/video (checked 2026-12-28): references are exclusive with first/last frames.
  "kie:happywan/video": {
    key: "kie:happywan/video",
    label: "HappyWan",
    frames: { start: true, end: true, formats: ["image/jpeg", "image/png", "image/webp"] },
    references: { kind: "images", max: 20, formats: ["image/jpeg", "image/png", "image/webp"], maxBytes: 30 * MB, minSide: 240, maxSide: 8000, minAspect: 0.125, maxAspect: 8, withFrames: false, field: "reference_image_urls", videoField: "reference_video_urls" },
    videos: { max: 10, minMs: 2_000, maxMs: 45_000, totalMs: 45_000 },
  },
  // docs.kie.ai/market/muse/video-2-0 (checked 2026-12-28): references only, no frame fields. The page
  // gives no picture size limits, so Seedance's stricter ones are kept.
  "kie:muse/video-2-0": {
    key: "kie:muse/video-2-0",
    label: "Muse 2.0",
    frames: { start: false, end: false, formats: [] },
    references: { kind: "images", max: 20, formats: ["image/jpeg", "image/png", "image/webp"], maxBytes: 30 * MB, minSide: 300, maxSide: 6000, minAspect: 0.4, maxAspect: 2.5, withFrames: false, field: "reference_images", videoField: "reference_videos" },
    videos: { max: 5, minMs: 2_000, maxMs: 30_000, totalMs: 30_000 },
  },
  // docs.kie.ai/market/magi-2 (checked 2026-12-29): a first frame, with or without a last one, or references.
  // No picture size limits are given beyond 30 MB, so Seedance's stricter ones are kept.
  "kie:magi-2/video": {
    key: "kie:magi-2/video",
    label: "MAGI-2",
    frames: { start: true, end: true, formats: ["image/jpeg", "image/png", "image/webp"] },
    references: { kind: "images", max: 10, formats: ["image/jpeg", "image/png", "image/webp"], maxBytes: 30 * MB, minSide: 300, maxSide: 6000, minAspect: 0.4, maxAspect: 2.5, withFrames: false, field: "reference_image_urls", videoField: "reference_video_urls" },
    videos: { max: 5, minMs: 2_000, maxMs: 30_000, totalMs: 30_000 },
  },
}

/** The capability key for what the app would submit, or null when it is not a verified endpoint. */
export function endpointKeyFor(model: string): string | null {
  const slug = model.trim().toLowerCase()
  if (slug === "kling-3.0/video") return "kie:kling-3.0/video:pro"
  if (slug === "bytedance/seedance-2-5") return "kie:bytedance/seedance-2-5"
  if (slug === "happywan/video") return "kie:happywan/video"
  if (slug === "muse/video-2-0") return "kie:muse/video-2-0"
  if (slug === "magi-2/video") return "kie:magi-2/video"
  return null
}

/** Submission copies only. The film keeps the original file, hash and binding.
 * Use the exact reference limits where available. Other image/frame inputs
 * use a conservative studio envelope (including Kling's 10 MB limit). */
export function referenceLimits(model: string) {
  const key = endpointKeyFor(model)
  const refs = key && ENDPOINT_CAPABILITIES[key].references
  if (refs && refs.kind === "images") return { minSide: refs.minSide, maxSide: refs.maxSide, maxBytes: refs.maxBytes }
  return { minSide: 1, maxSide: 6000, maxBytes: 10 * MB }
}

export function referenceFit(image: { width: number; height: number; byteSize: number }, model: string) {
  const { minSide, maxSide, maxBytes } = referenceLimits(model)
  const { width, height } = image
  const scale = Math.min(maxSide / Math.max(width, height), Math.max(1, minSide / Math.min(width, height)))
  if (scale === 1 && image.byteSize <= maxBytes) return null
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

// ── Reference videos ─────────────────────────────────────────────────────────────────────────────

/** The wording for a model that can't take the references, followed by what would work. */
export const UNSUPPORTED_VIDEO_REFS = "This model does not support the selected video-reference inputs. Choose a compatible model or remove the incompatible references."

const secs = (ms: number) => `${Number((ms / 1000).toFixed(1))} s`

/** Checks the effective clips against one endpoint. Empty means every clip can be sent. */
export function videoRefIssues(videos: ResolvedVideoRef[], cap: VideoCapability | null, label: string): string[] {
  if (!videos.length) return []
  if (!cap) return [`${UNSUPPORTED_VIDEO_REFS} ${label} can't take reference videos; Seedance 2.5 can.`]
  const issues: string[] = []
  if (videos.length > cap.max) issues.push(`${videos.length} reference videos; ${label} accepts ${cap.max}. Remove ${videos.length - cap.max}.`)
  for (const video of videos) {
    if (video.clipDurationMs < cap.minMs) issues.push(`${video.assetName}: ${secs(video.clipDurationMs)} is selected; ${label} needs at least ${secs(cap.minMs)} of reference video.`)
    if (video.clipDurationMs > cap.maxMs) issues.push(`${video.assetName}: ${secs(video.clipDurationMs)} is selected; ${label} takes at most ${secs(cap.maxMs)} per reference video.`)
  }
  const total = videos.reduce((sum, video) => sum + video.clipDurationMs, 0)
  if (total > cap.totalMs) issues.push(`The reference videos add up to ${secs(total)}; ${label} takes ${secs(cap.totalMs)} in total. Shorten a range or remove a video.`)
  return issues
}

/** How each purpose is written for the model. Purposes are the creator's intent, sent as words. */
const PURPOSE_PROMPTS: Record<VideoPurpose, string> = {
  camera_movement: "its camera movement", subject_movement: "how its subject moves and acts", composition: "its framing and composition",
  visual_style: "its visual style", continuity: "continuity with it",
}

/** One line for the prompt saying what each clip is for. Intent is stated, not guaranteed. */
export function videoPromptNote(videos: ResolvedVideoRef[]): string {
  if (!videos.length) return ""
  const parts = videos.map((video, index) => {
    const purposes = [...new Set(video.guidance.map(g => PURPOSE_PROMPTS[g.purpose]))].join(" and ")
    const texts = [...new Set(video.guidance.map(g => g.text).filter(Boolean))].join(" ")
    return `reference video ${index + 1} guides ${purposes} only${texts ? ` (${texts.replace(/[.\s]+$/, "")})` : ""}`
  })
  return `Reference videos: ${parts.join("; ")}. Take only that guidance from each video; people, places and objects come from this prompt and the reference images.`
}

/** Where one reference clip goes in the provider payload. */
export type VideoManifestEntry = { key: string; clipUrl: string; sha256: string; assetId: string; trimStartMs: number; trimEndMs: number; clipDurationMs: number; purposes: VideoPurpose[]; field: string }

// ── Planning: every binding → an actual request field ────────────────────────────────────────────

/** Where one binding goes in the provider payload. `field` is a path into the provider input. */
export type ManifestEntry = { fit?: { width: number; height: number }; bindingKey: string; assetUrl: string; sha256: string; role: LockRole; entityLabel: string; viewLabel: string; field: string }

export type LockedRequestPlan = {
  endpoint: string
  startFrameUrl: string | null
  endFrameUrl: string | null
  /** Kling elements (each one subject, 2–4 images). */
  elements: { name: string; description: string; image_urls: string[] }[]
  /** Seedance reference images. */
  referenceImageUrls: string[]
  /** Seedance reference videos: the pinned clips, in order. */
  referenceVideoUrls: string[]
  videoManifest: VideoManifestEntry[]
  manifest: ManifestEntry[]
  /** One line for the prompt naming what each reference is. */
  promptNote: string
  /**
   * Seedance only: the shot continues from the previous shot, but first frames can't ride with
   * reference images, so the previous shot's last frame is sent as reference image 1 instead.
   */
  continuityAsReference: boolean
}

export type PlanResult = { ok: true; plan: LockedRequestPlan } | { ok: false; issues: string[] }

/**
 * Builds the exact inputs for one shot, or says why it cannot be sent whole. `continuityStartUrl` is
 * the previous take's last frame the app normally opens a continued shot on (not a lock).
 */
export function planLockedRequest(resolved: ResolvedLocks, model: string, options: { continuityStartUrl?: string | null; videos?: ResolvedVideoRef[] } = {}): PlanResult {
  const endpointKey = endpointKeyFor(model)
  const videos = options.videos ?? []
  if (!endpointKey) {
    return { ok: false, issues: [resolved.bindingCount || !videos.length
      ? `Locked images can't be sent to ${model || "this model"}: it isn't a verified endpoint. Choose Kling 3.0 Pro or Seedance 2.5.`
      : `${UNSUPPORTED_VIDEO_REFS} ${model || "This model"} isn't a verified endpoint for reference videos; Seedance 2.5 is.`] }
  }
  const cap = ENDPOINT_CAPABILITIES[endpointKey]
  const issues: string[] = videoRefIssues(videos, cap.videos, cap.label)
  // Reference videos put the request in reference mode, exactly as reference images do.
  const sendVideos = videos.length > 0 && cap.videos !== null
  const starts = resolved.bindings.filter(b => b.role === "start_frame")
  const ends = resolved.bindings.filter(b => b.role === "end_frame")
  const refs = resolved.bindings.filter(b => b.role !== "start_frame" && b.role !== "end_frame")

  const distinct = (list: ResolvedBinding[]) => [...new Map(list.map(b => [imageKey(b), b])).values()]
  const startImages = distinct(starts)
  const endImages = distinct(ends)
  if (startImages.length > 1) issues.push(`${startImages.length} different start frames are locked. A shot can open on only one; keep one start frame.`)
  if (endImages.length > 1) issues.push(`${endImages.length} different end frames are locked. A shot can end on only one; keep one end frame.`)
  const framed = cap.frames.start
  if (!framed && (startImages.length || endImages.length)) issues.push(`${cap.label} can't open or end on an exact picture. Remove the frame locks, or switch to Kling 3.0 Pro.`)
  else for (const frame of [...startImages, ...endImages]) {
    if (!cap.frames.formats.includes(frame.contentType)) issues.push(`${frame.assetName} is a ${frame.contentType.replace("image/", "").toUpperCase()} file, which ${cap.label} can't take as a frame.`)
  }
  const startUrl = startImages[0]?.assetUrl ?? null
  const endUrl = endImages[0]?.assetUrl ?? null
  const opening = startUrl ?? options.continuityStartUrl ?? null
  if (framed && endUrl && !opening) issues.push(`An end frame needs a start frame on ${cap.label}. Lock a start frame too, or remove the end frame.`)

  const manifest: ManifestEntry[] = []
  const entry = (b: ResolvedBinding, field: string): ManifestEntry => {
    const fit = referenceFit(b, model)
    return { bindingKey: b.key, assetUrl: b.assetUrl, sha256: b.sha256, role: b.role, entityLabel: b.entityLabel, viewLabel: b.viewLabel, field, ...(fit ? { fit } : {}) }
  }
  for (const b of starts) if (startUrl) manifest.push(entry(b, cap.references.kind === "elements" ? "image_urls[0]" : "first_frame_url"))
  for (const b of ends) if (endUrl) manifest.push(entry(b, cap.references.kind === "elements" ? "image_urls[1]" : "last_frame_url"))

  const elements: LockedRequestPlan["elements"] = []
  const referenceImageUrls: string[] = []
  let continuityAsReference = false
  const describe = (b: ResolvedBinding) => [b.entityLabel || null, b.viewLabel || null].filter(Boolean).join(" / ")
  const noteParts: string[] = []

  if (refs.length && cap.references.kind === "elements") {
    const r = cap.references
    // One element per subject: role + entity. An image without an entity is its own subject.
    const groups = new Map<string, ResolvedBinding[]>()
    for (const b of refs) {
      const gk = `${b.role}|${norm(b.entityLabel) || `#${imageKey(b)}`}`
      groups.set(gk, [...(groups.get(gk) ?? []), b])
    }
    const used = new Map<string, string>()
    for (const b of refs) {
      if (!r.formats.includes(b.contentType) && b.contentType !== "image/webp") issues.push(`${b.assetName} is a ${b.contentType.replace("image/", "").toUpperCase()} file. ${cap.label} references must be JPG or PNG.`)
      if (b.byteSize > 30 * MB) issues.push(`${b.assetName} is over 30 MB.`)
    }
    if (groups.size > r.maxElements) issues.push(`${groups.size} locked subjects need ${groups.size} reference elements; ${cap.label} accepts ${r.maxElements}. Remove subjects or switch to Seedance 2.5.`)
    let index = 0
    for (const group of groups.values()) {
      const images = distinct(group)
      const head = group[0]
      const subject = `${LOCK_ROLE_LABELS[head.role]}${head.entityLabel ? ` ${head.entityLabel}` : ` (${head.assetName})`}`
      if (images.length < r.minPerElement) issues.push(`${subject} has ${images.length} image; ${cap.label} needs ${r.minPerElement} to ${r.maxPerElement} images of the same subject for each reference. Add another view with the same entity label, or switch to Seedance 2.5.`)
      if (images.length > r.maxPerElement) issues.push(`${subject} has ${images.length} images; ${cap.label} takes at most ${r.maxPerElement} per subject.`)
      for (const img of images) {
        const k = imageKey(img)
        if (used.has(k) && used.get(k) !== subject) issues.push(`${img.assetName} is locked for two subjects (${used.get(k)} and ${subject}). ${cap.label} can't verify one image serving two references; give each subject its own images.`)
        used.set(k, subject)
      }
      // Kling binds elements by @name; the app's element names are reference_set_1..3.
      const name = `reference_set_${index + 1}`
      elements.push({ name, description: `${subject}: ${images.map(describe).filter(Boolean).join(", ") || "reference views"}`.slice(0, 500), image_urls: images.map(img => img.assetUrl) })
      for (const b of group) manifest.push(entry(b, `kling_elements[${index}].element_input_urls[${images.findIndex(img => imageKey(img) === imageKey(b))}]`))
      noteParts.push(`@${name} is ${subject}${images.length > 1 ? ` (${images.length} views of the same ${head.role === "character" ? "person" : "subject"})` : ""}`)
      index += 1
    }
  }

  if ((refs.length || sendVideos) && cap.references.kind === "images") {
    const r = cap.references
    if (framed && (startUrl || endUrl) && refs.length) issues.push(`${cap.label} can't combine locked reference images with a locked start or end frame. Remove the frame locks, or switch to Kling 3.0 Pro.`)
    if (framed && (startUrl || endUrl) && sendVideos) issues.push(`${cap.label} can't combine reference videos with a locked start or end frame. Remove the frame locks or the video references.`)
    // A continued shot normally opens on the previous shot's last frame, but Seedance can't take a
    // first frame beside reference images or videos. Locks are required and continuity is not, so the
    // last frame rides as reference image 1 and the prompt asks the model to open on it.
    if (!startUrl && !endUrl && options.continuityStartUrl) continuityAsReference = true
    const images = distinct(refs)
    if (continuityAsReference && images.length + 1 > r.max) issues.push(`${images.length} required images plus the previous shot's last frame; ${cap.label} accepts ${r.max} reference images. Remove ${images.length + 1 - r.max} locked image${images.length + 1 - r.max === 1 ? "" : "s"}.`)
    else if (images.length > r.max) issues.push(`${images.length} required images; ${cap.label} accepts ${r.max} reference images.`)
    if (continuityAsReference) referenceImageUrls.push(options.continuityStartUrl!)
    for (const img of images) {
      if (!r.formats.includes(img.contentType)) issues.push(`${img.assetName} is a format ${cap.label} can't take as a reference.`)
      if (img.byteSize > r.maxBytes) issues.push(`${img.assetName} is over ${r.maxBytes / MB} MB.`)
      if (Math.min(img.width, img.height) < 1) issues.push(`${img.assetName} has invalid image dimensions.`)
      const aspect = img.width / img.height
      if (aspect <= r.minAspect || aspect >= r.maxAspect) issues.push(`${img.assetName} is too ${aspect < 1 ? "tall" : "wide"} for ${cap.label} (shape must be between ${r.minAspect} and ${r.maxAspect}).`)
      referenceImageUrls.push(img.assetUrl)
    }
    // Seedance references are role-free inputs, so one image can serve several bindings at one index.
    for (const b of refs) manifest.push(entry(b, `${r.field}[${referenceImageUrls.indexOf(b.assetUrl)}]`))
    const offset = continuityAsReference ? 1 : 0
    if (continuityAsReference) noteParts.push("reference image 1 is the previous shot's final frame: open on it, matching its framing, lighting and positions")
    images.forEach((img, i) => noteParts.push(`reference image ${i + 1 + offset} is ${refs.filter(b => imageKey(b) === imageKey(img)).map(b => `${LOCK_ROLE_LABELS[b.role].toLowerCase()}${b.entityLabel ? ` ${b.entityLabel}` : ""}${b.viewLabel ? ` (${b.viewLabel})` : ""}`).join(" and ")}`))
  }

  const referenceVideoUrls: string[] = []
  const videoManifest: VideoManifestEntry[] = []
  if (sendVideos && cap.references.kind === "images") {
    const { videoField } = cap.references
    videos.forEach((video, index) => {
      referenceVideoUrls.push(video.clipUrl)
      videoManifest.push({ key: video.key, clipUrl: video.clipUrl, sha256: video.sha256, assetId: video.assetId, trimStartMs: video.trimStartMs, trimEndMs: video.trimEndMs, clipDurationMs: video.clipDurationMs, purposes: [...new Set(video.guidance.map(g => g.purpose))], field: `${videoField}[${index}]` })
    })
  }

  if (issues.length) return { ok: false, issues: [...new Set(issues)] }
  // Every binding must have a place. If one does not, that is a bug: fail closed.
  const placed = new Set(manifest.map(m => m.bindingKey))
  const unplaced = resolved.bindings.filter(b => !placed.has(b.key))
  if (unplaced.length) return { ok: false, issues: [`${unplaced.length} locked image${unplaced.length === 1 ? "" : "s"} could not be placed in the request. Nothing was submitted.`] }

  const people = new Set(refs.filter(b => b.role === "character" && b.entityLabel).map(b => norm(b.entityLabel)))
  const promptNote = [
    noteParts.length ? `Reference images: ${noteParts.join("; ")}.` : "",
    people.size > 1 ? `Show exactly one of each named person (${[...people].join(", ")}).` : "",
    videoPromptNote(sendVideos ? videos : []),
  ].filter(Boolean).join(" ")
  return { ok: true, plan: { endpoint: endpointKey, startFrameUrl: startUrl, endFrameUrl: endUrl, elements, referenceImageUrls, referenceVideoUrls, videoManifest, manifest, promptNote, continuityAsReference } }
}

// ── Final payload check (the adapter's last line of defence) ─────────────────────────────────────

/** Reads a path like `kling_elements[1].element_input_urls[0]` from a provider input. */
export function readField(input: Record<string, unknown>, path: string): unknown {
  let value: unknown = input
  for (const part of path.split(".")) {
    const m = /^([a-z_]+)(?:\[(\d+)\])?$/i.exec(part)
    if (!m || value === null || typeof value !== "object") return undefined
    value = (value as Record<string, unknown>)[m[1]]
    if (m[2] !== undefined) value = Array.isArray(value) ? value[Number(m[2])] : undefined
  }
  return value
}

/**
 * Every manifest entry must be present at its field with its (possibly re-hosted) URL. Returns the
 * entries that are missing or substituted; an empty list is the only passing result.
 */
export function missingFromPayload(input: Record<string, unknown>, required: { field: string; url: string }[]): { field: string; url: string }[] {
  return required.filter(r => readField(input, r.field) !== r.url)
}
