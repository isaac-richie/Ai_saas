import { z } from "zod"
import { enabledVideoModels, getKieVideoModelFamily } from "@/core/config/kie-video-models"

/**
 * Optional Character and Product references for the Campaign Director.
 * Additive to the generic UGC workflow: a campaign with neither reference
 * behaves exactly as before.
 */
export const CAMPAIGN_REFERENCE_TYPES = ["character", "product"] as const
export const CHARACTER_ROLES = ["presenter", "customer", "influencer", "actor", "background character"] as const
export const REFERENCE_INFLUENCES = ["low", "medium", "high"] as const

export const CAMPAIGN_STYLES = [
  // Default: lets the planner vary formats across assets, as generic UGC always has.
  { id: "mixed", label: "Mixed formats" },
  { id: "ugc_testimonial", label: "UGC testimonial" },
  { id: "unboxing_reaction", label: "Unboxing & reaction" },
  { id: "demo_tutorial", label: "Demo / how-to" },
  { id: "day_in_life", label: "Day in the life" },
  { id: "problem_solution", label: "Problem → solution" },
  { id: "founder_selfie", label: "Founder selfie" },
] as const

export const PRODUCT_RELATIONSHIPS = [
  { id: "holding", label: "Holding product" },
  { id: "using", label: "Using product" },
  { id: "applying", label: "Applying product" },
  { id: "reacting", label: "Reacting to product" },
  { id: "demonstrating", label: "Demonstrating product" },
  { id: "product_hero", label: "Product-only hero shot" },
  { id: "testimonial_visible", label: "Testimonial with product visible" },
  { id: "intro_then_closeup", label: "Introduces product, then close-up" },
] as const

export const DEFAULT_PRODUCT_FORBIDDEN_CHANGES = ["altered logo", "changed cap or lid", "missing label", "distorted shape"]

const assetPath = z.string().regex(/^[a-f0-9-]{36}\/[a-f0-9-]{36}\.(jpg|jpeg|png|webp)$/, "Reference images must be stored in your private reference library.")
const note = (max: number) => z.string().trim().max(max).nullish()

export const characterLocksSchema = z.object({
  identity: z.boolean().default(true),
  wardrobe: z.boolean().default(true),
  expression: z.boolean().default(false),
  movement: z.boolean().default(false),
})
export const productLocksSchema = z.object({
  shape: z.boolean().default(true),
  logoText: z.boolean().default(true),
  colour: z.boolean().default(true),
  packaging: z.boolean().default(true),
})

export const characterReferenceSchema = z.object({
  id: z.string().uuid(),
  type: z.literal("character"),
  name: z.string().trim().min(1).max(80),
  assetPaths: z.array(assetPath).min(1).max(4),
  role: z.enum(CHARACTER_ROLES).default("presenter"),
  ageRange: note(60),
  appearance: note(300),
  wardrobe: note(300),
  voice: note(200),
  expressionAction: note(200),
  locks: characterLocksSchema.default({ identity: true, wardrobe: true, expression: false, movement: false }),
  influence: z.enum(REFERENCE_INFLUENCES).default("medium"),
  rightsConfirmed: z.boolean(),
})
export type CharacterReference = z.infer<typeof characterReferenceSchema>

export const productReferenceSchema = z.object({
  id: z.string().uuid(),
  type: z.literal("product"),
  name: z.string().trim().min(1).max(80),
  assetPaths: z.array(assetPath).min(1).max(4),
  variant: note(120),
  logoText: note(160),
  colourMaterial: note(200),
  packaging: note(200),
  keyFeatures: note(300),
  forbiddenChanges: z.array(z.string().trim().min(2).max(80)).max(8).default(DEFAULT_PRODUCT_FORBIDDEN_CHANGES),
  locks: productLocksSchema.default({ shape: true, logoText: true, colour: true, packaging: true }),
  influence: z.enum(REFERENCE_INFLUENCES).default("medium"),
  rightsConfirmed: z.boolean(),
})
export type ProductReference = z.infer<typeof productReferenceSchema>

/** One line of the saved reference map: which label points at which reference and files. */
export const referenceMapEntrySchema = z.object({
  label: z.string().max(20),
  referenceId: z.string().uuid(),
  type: z.enum(CAMPAIGN_REFERENCE_TYPES),
  name: z.string().max(80),
  assetPaths: z.array(z.string().max(200)).max(4),
})
export type ReferenceMapEntry = z.infer<typeof referenceMapEntrySchema>

export const campaignReferencesSchema = z.object({
  // Slot 1 of each kind keeps its original key, so ad sets saved before numbering still load.
  character: characterReferenceSchema.nullish(),
  character2: characterReferenceSchema.nullish(),
  product: productReferenceSchema.nullish(),
  product2: productReferenceSchema.nullish(),
  style: z.enum(CAMPAIGN_STYLES.map((style) => style.id) as [string, ...string[]]).default("mixed"),
  relationship: z.enum(PRODUCT_RELATIONSHIPS.map((item) => item.id) as [string, ...string[]]).default("testimonial_visible"),
  /** Saved with the ad set: label -> reference and files, as sent to the video model. */
  referenceMap: z.array(referenceMapEntrySchema).max(4).nullish(),
})
export type CampaignReferences = z.infer<typeof campaignReferencesSchema>

export const EMPTY_CAMPAIGN_REFERENCES: CampaignReferences = { character: null, character2: null, product: null, product2: null, style: "mixed", relationship: "testimonial_visible" }

// ── Numbered references (Character 1-2, Product 1-2) ─────────────────────────

/** Each slot's label never changes, so a tag in a prompt always means the same file. */
export const CAMPAIGN_SLOTS = [
  { key: "character", type: "character", label: "Character 1", tag: "@Character1" },
  { key: "character2", type: "character", label: "Character 2", tag: "@Character2" },
  { key: "product", type: "product", label: "Product 1", tag: "@Product1" },
  { key: "product2", type: "product", label: "Product 2", tag: "@Product2" },
] as const
export type CampaignSlot = (typeof CAMPAIGN_SLOTS)[number]
export type CampaignSlotKey = CampaignSlot["key"]

export type LabelledCampaignReference = { slot: CampaignSlot; label: string; tag: string; ref: CharacterReference | ProductReference }

/** The references that are present, in model order: characters first, then products. */
export function labelledCampaignReferences(refs: CampaignReferences | null | undefined): LabelledCampaignReference[] {
  if (!refs) return []
  return CAMPAIGN_SLOTS.flatMap((slot) => {
    const ref = refs[slot.key]
    return ref ? [{ slot, label: slot.label, tag: slot.tag, ref }] : []
  })
}

export const campaignCharacters = (refs: CampaignReferences | null | undefined) => labelledCampaignReferences(refs).filter((item) => item.ref.type === "character").map((item) => item.ref as CharacterReference)
export const campaignProducts = (refs: CampaignReferences | null | undefined) => labelledCampaignReferences(refs).filter((item) => item.ref.type === "product").map((item) => item.ref as ProductReference)

/** The explicit label -> files map sent with every generation and saved with the ad set. */
export function buildReferenceMap(refs: CampaignReferences | null | undefined): ReferenceMapEntry[] {
  return labelledCampaignReferences(refs).map(({ label, ref }) => ({ label, referenceId: ref.id, type: ref.type, name: ref.name, assetPaths: [...ref.assetPaths] }))
}

/**
 * "@Character1", "#product2", "Character 1", "character-2", "PRODUCT 1": every way a creator might
 * name a slot. The number must be 1 or 2 and stand alone (so "product 12" is not Product 1).
 */
const MENTION = /(^|[^\p{L}\p{N}_@#.])([@#]?)(character|product)[\s_-]?([12])(?![\p{N}])/giu

/** Every label a text refers to, in first-seen order. */
export function referenceMentions(text: string, options: { tagsOnly?: boolean } = {}): string[] {
  const found: string[] = []
  for (const match of text.matchAll(MENTION)) {
    if (options.tagsOnly && !match[2]) continue
    const label = `${match[3][0].toUpperCase()}${match[3].slice(1).toLowerCase()} ${match[4]}`
    if (!found.includes(label)) found.push(label)
  }
  return found
}

/** Rewrites every tag or plain mention to its canonical label ("@product2" -> "Product 2"). */
export function canonicalReferenceMentions(text: string): string {
  return text.replace(MENTION, (_all, before: string, _sigil: string, kind: string, number: string) => `${before}${kind[0].toUpperCase()}${kind.slice(1).toLowerCase()} ${number}`)
}

/** Labels the text names that have no image attached: these must be fixed before spending. */
export function missingReferenceMentions(text: string, refs: CampaignReferences | null | undefined): string[] {
  const present = new Set(labelledCampaignReferences(refs).map((item) => item.label))
  // With nothing attached, plain words ("our product 1 launch") are just words; only @ or # tags count.
  return referenceMentions(text, { tagsOnly: present.size === 0 }).filter((label) => !present.has(label))
}

export function missingReferenceMessage(missing: string[]): string {
  return `Your prompt mentions ${missing.join(" and ")}, but ${missing.length === 1 ? "that reference has" : "those references have"} no image. Add ${missing.length === 1 ? "it" : "them"} or remove the tag.`
}

/**
 * Model-facing map, e.g. "Character 1 = Maya (reference images 1-2); Product 1 = Glow serum
 * (reference images 3-4)". Seedance numbers the images in the order they are sent; Kling gets one
 * named element per reference.
 */
export function referenceMapDirective(refs: CampaignReferences | null | undefined, familyId?: string | null): string {
  const items = labelledCampaignReferences(refs)
  if (!items.length) return ""
  let next = 1
  const parts = items.map(({ label, ref }) => {
    if (familyId === "kling") return `${label} = ${ref.name} (element ${klingElementName(label)})`
    const first = next
    next += ref.assetPaths.length
    const range = ref.assetPaths.length === 1 ? `reference image ${first}` : `reference images ${first}-${next - 1}`
    return `${label} = ${ref.name} (${range})`
  })
  return `Reference map: ${parts.join("; ")}`
}

/** Kling element names: "character_1", "product_2". */
export const klingElementName = (label: string) => label.toLowerCase().replace(/\s+/g, "_")

export type CampaignMode = "generic" | "character" | "product" | "character_product"

export function campaignMode(refs: CampaignReferences | null | undefined): CampaignMode {
  const character = Boolean(refs?.character || refs?.character2)
  const product = Boolean(refs?.product || refs?.product2)
  if (character && product) return "character_product"
  if (character) return "character"
  if (product) return "product"
  return "generic"
}

export const CAMPAIGN_MODE_LABELS: Record<CampaignMode, string> = {
  generic: "Generic UGC",
  character: "Character-led UGC",
  product: "Product-led UGC",
  character_product: "Character + Product campaign",
}

export type ReferenceCapability = {
  supported: boolean
  characterReference: boolean
  productReference: boolean
  imageReference: boolean
  videoReference: boolean
  maxReferences: number
  maxImageMb: number
  durations: string
  /** How references are delivered, in plain words for the UI. */
  method: string
  maxImagesPerReference: number
  minImagesPerReference: number
  note: string
}

/**
 * Verified against Kie's docs. Seedance 2 accepts up to 9 reference images in
 * multimodal mode. Kling 3.0 "elements" need 2-4 JPG/PNG images each, at most
 * three elements, and require an opening image alongside them.
 */
export const REFERENCE_CAPABILITIES: Record<string, ReferenceCapability> = {
  seedance: {
    supported: true, characterReference: true, productReference: true, imageReference: true, videoReference: true,
    maxReferences: 9, maxImageMb: 30, durations: "4 to 30 s", method: "reference images", minImagesPerReference: 1, maxImagesPerReference: 4,
    note: "Seedance receives every character and product image as a reference.",
  },
  happywan: {
    supported: true, characterReference: true, productReference: true, imageReference: true, videoReference: true,
    maxReferences: 20, maxImageMb: 30, durations: "3 to 45 s", method: "reference images", minImagesPerReference: 1, maxImagesPerReference: 4,
    note: "HappyWan receives every character and product image as a reference.",
  },
  muse: {
    supported: true, characterReference: true, productReference: true, imageReference: true, videoReference: true,
    maxReferences: 20, maxImageMb: 30, durations: "4 to 30 s", method: "reference images", minImagesPerReference: 1, maxImagesPerReference: 4,
    note: "Muse receives every character and product image as a reference.",
  },
  magi: {
    supported: true, characterReference: true, productReference: true, imageReference: true, videoReference: true,
    maxReferences: 10, maxImageMb: 30, durations: "4 to 30 s", method: "reference images", minImagesPerReference: 1, maxImagesPerReference: 4,
    note: "MAGI-2 receives every character and product image as a reference.",
  },
  kling: {
    supported: true, characterReference: true, productReference: true, imageReference: true, videoReference: false,
    maxReferences: 3, maxImageMb: 10, durations: "3 to 15 s", method: "identity elements", minImagesPerReference: 2, maxImagesPerReference: 4,
    note: "Kling needs 2 to 4 JPG or PNG images per reference and opens each video on the lead reference's first image.",
  },
}

export function referenceCapability(familyId: string | null | undefined): ReferenceCapability {
  return REFERENCE_CAPABILITIES[familyId ?? ""] ?? {
    supported: false, characterReference: false, productReference: false, imageReference: false, videoReference: false,
    maxReferences: 0, maxImageMb: 0, durations: "", method: "none", minImagesPerReference: 0, maxImagesPerReference: 0,
    note: "This model cannot take character or product references.",
  }
}

/** Problems that must be fixed before planning or spending credits. Never drops references silently. */
export function campaignReferenceIssues(refs: CampaignReferences | null | undefined, familyId: string | null | undefined): string[] {
  const active = labelledCampaignReferences(refs).map((item) => item.ref)
  if (!active.length) return []
  const issues: string[] = []
  const capability = referenceCapability(familyId)
  for (const ref of active) {
    if (!ref.rightsConfirmed) issues.push(ref.type === "character"
      ? `Confirm you have permission to use ${ref.name}'s likeness.`
      : `Confirm you own or are authorised to use the ${ref.name} images and branding.`)
  }
  if (!capability.supported) {
    issues.push(`${capability.note} Choose Auto, or remove the references.`)
    return issues
  }
  if (active.length > capability.maxReferences) {
    issues.push(`${familyId === "kling" ? "Kling" : "This model"} takes up to ${capability.maxReferences} references and you have ${active.length}. Switch to Seedance or remove one.`)
  }
  const images = active.reduce((sum, ref) => sum + ref.assetPaths.length, 0)
  if (capability.method === "reference images" && images > capability.maxReferences) {
    issues.push(`${getKieVideoModelFamily(familyId).label} takes up to ${capability.maxReferences} reference images in all and these references have ${images}. Remove ${images - capability.maxReferences}.`)
  }
  for (const ref of active) {
    if (ref.assetPaths.length < capability.minImagesPerReference) {
      issues.push(`${ref.name}: ${capability.note} Add ${capability.minImagesPerReference - ref.assetPaths.length} more image${capability.minImagesPerReference - ref.assetPaths.length === 1 ? "" : "s"} or switch to Seedance.`)
    }
    if (familyId === "kling" && ref.assetPaths.some((path) => path.endsWith(".webp"))) {
      issues.push(`${ref.name}: Kling references must be JPG or PNG. Replace the WebP images or switch to Seedance.`)
    }
  }
  return issues
}

const STYLE_LABEL = Object.fromEntries(CAMPAIGN_STYLES.map((style) => [style.id, style.label]))
const RELATIONSHIP_LABEL = Object.fromEntries(PRODUCT_RELATIONSHIPS.map((item) => [item.id, item.label]))

/** Structured, model-facing statement of the locks. Empty for generic UGC. */
export function campaignLockDirective(refs: CampaignReferences | null | undefined): string {
  const mode = campaignMode(refs)
  if (mode === "generic") return ""
  const parts: string[] = []
  for (const { label, ref } of labelledCampaignReferences(refs)) {
    if (ref.type === "character") {
      const locked = [ref.locks.identity && "identity", ref.locks.wardrobe && "wardrobe", ref.locks.expression && "expression", ref.locks.movement && "movement"].filter(Boolean)
      parts.push(`${label}: ${ref.name} (${ref.role})${locked.length ? `, locked: ${locked.join(", ")}` : ""}`)
    } else {
      const locked = [ref.locks.shape && "shape", ref.locks.logoText && "logo and label text", ref.locks.colour && "colour", ref.locks.packaging && "packaging"].filter(Boolean)
      parts.push(`${label}: ${ref.name}${ref.variant ? ` (${ref.variant})` : ""}${locked.length ? `, locked: ${locked.join(", ")}` : ""}`)
    }
  }
  if (mode === "character_product") parts.push(`Interaction: ${RELATIONSHIP_LABEL[refs!.relationship] ?? refs!.relationship}`)
  if (refs!.style !== "mixed") parts.push(`Style: ${STYLE_LABEL[refs!.style] ?? refs!.style}`)
  return parts.join(". ")
}

/** Negative constraints implied by the active locks. */
export function campaignLockNegatives(refs: CampaignReferences | null | undefined): string[] {
  const negatives: string[] = []
  for (const character of campaignCharacters(refs)) {
    if (character.locks.identity) negatives.push("face drift", "different person")
    if (character.locks.wardrobe) negatives.push("wardrobe change")
  }
  for (const product of campaignProducts(refs)) {
    if (product.locks.logoText) negatives.push("changed product label", "invented logos", "unreadable text")
    if (product.locks.shape) negatives.push("distorted product shape")
    if (product.locks.colour) negatives.push("wrong product colour")
    if (product.locks.packaging) negatives.push("changed packaging")
    negatives.push("product replaced by another object", "competitor logos", ...product.forbiddenChanges)
  }
  if (campaignCharacters(refs).length > 1) negatives.push("characters swapping faces")
  if (campaignProducts(refs).length > 1) negatives.push("products swapping labels")
  return [...new Set(negatives)]
}

export function validateOwnedCampaignReferences(input: unknown, userId: string): CampaignReferences {
  const refs = campaignReferencesSchema.parse(input ?? EMPTY_CAMPAIGN_REFERENCES)
  for (const { ref } of labelledCampaignReferences(refs)) {
    if (ref.assetPaths.some((path) => !path.startsWith(`${userId}/`))) throw new Error("A campaign reference belongs to another account. Re-add it from your library.")
  }
  const ids = labelledCampaignReferences(refs).map((item) => item.ref.id)
  if (new Set(ids).size !== ids.length) throw new Error("The same reference is in two slots. Remove one, then try again.")
  // The saved map is always rebuilt from the references, never trusted from the browser.
  return { ...refs, referenceMap: buildReferenceMap(refs) }
}

/** Short lock summary for asset cards, e.g. "Character lock · Product lock". */
export function lockSummary(refs: CampaignReferences | null | undefined) {
  return {
    characterLock: campaignCharacters(refs).some((character) => character.locks.identity),
    // Same rule as the card badge: the product is locked only when shape and logo/text both are.
    productLock: campaignProducts(refs).some((product) => product.locks.shape && product.locks.logoText),
  }
}

/** The review checklist from the spec; results are recorded per asset by the user. */
export const QUALITY_CHECKS = [
  { id: "character_identity", label: "Character face / identity recognisable", needs: "character" },
  { id: "character_wardrobe", label: "Character wardrobe matches lock", needs: "character" },
  { id: "product_shape", label: "Product shape matches reference", needs: "product" },
  { id: "product_text", label: "Product logo / text not changed or invented", needs: "product" },
  { id: "product_not_replaced", label: "Product not replaced by another object", needs: "product" },
  { id: "hands_clear", label: "Hands do not obscure the product unnecessarily", needs: "product" },
  { id: "product_visible", label: "Product visible for the requested action", needs: "product" },
  { id: "lighting_consistent", label: "Lighting and colour consistent", needs: null },
  { id: "no_competitor_logos", label: "No accidental competitor logos", needs: null },
  { id: "no_unapproved_claims", label: "No unapproved claims or captions", needs: null },
  { id: "style_match", label: "Output matches selected UGC style", needs: null },
] as const

export const qualityFlagsSchema = z.record(z.string(), z.enum(["pass", "flag"]))
export type QualityFlags = z.infer<typeof qualityFlagsSchema>

export function applicableQualityChecks(refs: CampaignReferences | null | undefined) {
  return QUALITY_CHECKS.filter((check) => check.needs === null || (check.needs === "character" ? campaignCharacters(refs).length > 0 : campaignProducts(refs).length > 0))
}

/**
 * The model a reference campaign uses unless the creator overrides it in
 * Advanced. Seedance is the confirmed default because it works with a single
 * image per reference; Kling needs 2 to 4 JPG/PNG images each.
 */
export function recommendedCampaignModel(refs: CampaignReferences | null | undefined, override?: string | null): string | null {
  if (enabledVideoModels().some((family) => family.id === override)) return override!
  return campaignMode(refs) === "generic" ? null : "seedance"
}

const RELATIONSHIP_HINTS: [RegExp, string][] = [
  [/\b(apply|applies|applying|rub|spray|spritz|put on)\b/i, "applying"],
  [/\b(unbox|unboxing|react|reaction|reacting|surprised)\b/i, "reacting"],
  [/\b(demo|demonstrat|show(s|ing)? how|tutorial|how to)\b/i, "demonstrating"],
  [/\b(hold|holds|holding)\b/i, "holding"],
  [/\b(use|uses|using|try|tries|trying)\b/i, "using"],
  [/\b(hero shot|product only|packshot|product shot)\b/i, "product_hero"],
  [/\b(introduc|then (a )?close.?up)\b/i, "intro_then_closeup"],
]

/** Sensible default interaction from the campaign prompt; testimonial otherwise. */
export function inferRelationship(prompt: string): string {
  for (const [pattern, relationship] of RELATIONSHIP_HINTS) if (pattern.test(prompt)) return relationship
  return "testimonial_visible"
}

/** Plain-language plan summary for the default view (no technical metadata). */
export function campaignPlanSummary(input: {
  title: string
  refs: CampaignReferences | null | undefined
  assetCount: number
  aspectRatio: string
}) {
  const orientation = input.aspectRatio === "9:16" ? "vertical" : input.aspectRatio === "1:1" ? "square" : input.aspectRatio === "16:9" ? "widescreen" : input.aspectRatio
  return [
    { label: "Campaign", value: input.title },
    { label: "Character", value: attachedCount(campaignCharacters(input.refs).length) },
    { label: "Product", value: attachedCount(campaignProducts(input.refs).length) },
    { label: "Assets", value: `${input.assetCount} ${orientation} video${input.assetCount === 1 ? "" : "s"}` },
    { label: "Style", value: CAMPAIGN_STYLES.find((style) => style.id === input.refs?.style)?.label ?? "Mixed formats" },
  ]
}

const attachedCount = (count: number) => count === 0 ? "None" : count === 1 ? "Attached" : `${count} attached`

/** Brand-safety checks that need a human review before an asset is used. */
export const BRAND_SAFETY_CHECKS = ["no_competitor_logos", "no_unapproved_claims"] as const

export function brandSafetyReviewed(flags: QualityFlags | null | undefined) {
  return BRAND_SAFETY_CHECKS.every((id) => flags?.[id] === "pass")
}

/** Campaign metadata carried by assets that leave the campaign (Use / Add / Add All). */
export const campaignProvenanceSchema = z.object({
  campaignId: z.string().max(80).nullish(),
  campaignItemId: z.string().max(80).nullish(),
  characterReferenceId: z.string().uuid().nullish(),
  productReferenceId: z.string().uuid().nullish(),
  style: z.string().max(40).nullish(),
  relationship: z.string().max(40).nullish(),
  model: z.string().max(120).nullish(),
})
export type CampaignProvenance = z.infer<typeof campaignProvenanceSchema>
