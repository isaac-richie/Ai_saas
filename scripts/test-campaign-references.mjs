import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import vm from "node:vm"
import ts from "typescript"

// Pure module with no imports; the real lock-manifest check, never a stub.
const longFormLocksModule = { exports: {} }
vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../src/core/services/long-form-locks.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, { module: longFormLocksModule, exports: longFormLocksModule.exports })


// The real avoid-clause helper (no imports of its own), so provider tests follow its rules.
const avoidClauseModule = { exports: {} }
vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../src/core/utils/ai/avoid-clause.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, { module: avoidClauseModule, exports: avoidClauseModule.exports })


const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8")
const transpile = (code) => ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText
const kieModelsModule = { exports: {} }
vm.runInNewContext(transpile(read("../src/core/config/kie-video-models.ts")), { module: kieModelsModule, exports: kieModelsModule.exports, process: { env: {} } })
const kieModels = kieModelsModule.exports
const nodeRequire = createRequire(import.meta.url)
const refsModule = { exports: {} }
vm.runInNewContext(transpile(read("../src/core/validation/campaign-references.ts")), { module: refsModule, exports: refsModule.exports, require: (id) => id === "@/core/config/kie-video-models" ? kieModels : nodeRequire(id) })
const {
  campaignReferencesSchema, campaignMode, campaignReferenceIssues, campaignLockDirective, campaignLockNegatives,
  validateOwnedCampaignReferences, applicableQualityChecks, referenceCapability, EMPTY_CAMPAIGN_REFERENCES, lockSummary,
  labelledCampaignReferences, buildReferenceMap, referenceMentions, canonicalReferenceMentions, missingReferenceMentions, referenceMapDirective, klingElementName,
} = refsModule.exports

const user = "123e4567-e89b-42d3-a456-426614174000"
const path = (n, ext = "jpg") => `${user}/123e4567-e89b-42d3-a456-4266141745${String(n).padStart(2, "0")}.${ext}`
const character = (extra = {}) => ({
  id: "123e4567-e89b-42d3-a456-426614174601", type: "character", name: "Maya", assetPaths: [path(1), path(2)], role: "presenter",
  locks: { identity: true, wardrobe: true, expression: false, movement: false }, influence: "high", rightsConfirmed: true, ...extra,
})
const product = (extra = {}) => ({
  id: "123e4567-e89b-42d3-a456-426614174602", type: "product", name: "Glow Serum", variant: "30 ml", assetPaths: [path(3), path(4)],
  forbiddenChanges: ["altered logo", "changed cap"], locks: { shape: true, logoText: true, colour: true, packaging: true },
  influence: "high", rightsConfirmed: true, ...extra,
})
const refs = (extra = {}) => campaignReferencesSchema.parse({ character: null, product: null, ...extra })

// ─── Generic UGC stays exactly as before ──────────────────────────────────
test("generic UGC has no references, no directive, no extra negatives and no blocking issues", () => {
  const generic = refs()
  assert.equal(campaignMode(generic), "generic")
  assert.equal(campaignLockDirective(generic), "")
  assert.equal(campaignLockNegatives(generic).length, 0)
  for (const family of ["kling", "seedance", "unknown"]) assert.equal(campaignReferenceIssues(generic, family).length, 0)
  assert.equal(campaignMode(EMPTY_CAMPAIGN_REFERENCES), "generic")
  assert.equal(campaignMode(null), "generic")
})

test("the four campaign modes follow which references are present", () => {
  assert.equal(campaignMode(refs({ character: character() })), "character")
  assert.equal(campaignMode(refs({ product: product() })), "product")
  assert.equal(campaignMode(refs({ character: character(), product: product() })), "character_product")
})

// ─── Rights, ownership and model capability ───────────────────────────────
test("unconfirmed rights block planning and generation for each reference", () => {
  const issues = campaignReferenceIssues(refs({ character: character({ rightsConfirmed: false }), product: product({ rightsConfirmed: false }) }), "seedance")
  assert.ok(issues.some((issue) => /permission to use Maya's likeness/.test(issue)))
  assert.ok(issues.some((issue) => /authorised to use the Glow Serum images and branding/.test(issue)))
})

test("references from another account are refused", () => {
  const other = "923e4567-e89b-42d3-a456-426614174000"
  assert.throws(() => validateOwnedCampaignReferences(refs({ product: product({ assetPaths: [`${other}/123e4567-e89b-42d3-a456-426614174599.jpg`] }) }), user), /another account/)
  assert.equal(validateOwnedCampaignReferences(refs({ character: character() }), user).character.name, "Maya")
})

test("Seedance accepts single-image references; Kling explains its 2-image and JPG/PNG rules instead of dropping them", () => {
  const single = refs({ character: character({ assetPaths: [path(1)] }) })
  assert.equal(campaignReferenceIssues(single, "seedance").length, 0)
  const kling = campaignReferenceIssues(single, "kling")
  assert.equal(kling.length, 1)
  assert.match(kling[0], /Add 1 more image or switch to Seedance/)
  const webp = campaignReferenceIssues(refs({ product: product({ assetPaths: [path(3, "webp"), path(4)] }) }), "kling")
  assert.ok(webp.some((issue) => /must be JPG or PNG/.test(issue)))
  assert.equal(campaignReferenceIssues(refs({ character: character(), product: product() }), "kling").length, 0)
})

test("an unsupported model gives a clear warning rather than silently removing references", () => {
  const issues = campaignReferenceIssues(refs({ product: product() }), "veo")
  assert.ok(issues.some((issue) => /cannot take character or product references/.test(issue)))
  assert.equal(referenceCapability("veo").supported, false)
})

test("schema rejects oversized or malformed references", () => {
  assert.equal(campaignReferencesSchema.safeParse({ character: character({ assetPaths: [path(1), path(2), path(3), path(4), path(5)] }) }).success, false)
  assert.equal(campaignReferencesSchema.safeParse({ character: character({ assetPaths: [] }) }).success, false)
  assert.equal(campaignReferencesSchema.safeParse({ product: product({ assetPaths: ["https://evil.example/a.jpg"] }) }).success, false)
  assert.equal(campaignReferencesSchema.safeParse({ character: character({ role: "villain" }) }).success, false)
  assert.equal(campaignReferencesSchema.safeParse({ character: character(), relationship: "juggling" }).success, false)
})

// ─── Locks reach the model ────────────────────────────────────────────────
test("the lock directive names locks, interaction and style", () => {
  const directive = campaignLockDirective(refs({ character: character(), product: product(), relationship: "demonstrating", style: "demo_tutorial" }))
  assert.match(directive, /Character 1: Maya \(presenter\), locked: identity, wardrobe/)
  assert.match(directive, /Product 1: Glow Serum \(30 ml\), locked: shape, logo and label text, colour, packaging/)
  assert.match(directive, /Interaction: Demonstrating product/)
  assert.match(directive, /Style: Demo \/ how-to/)
  assert.doesNotMatch(campaignLockDirective(refs({ product: product() })), /Interaction/, "interaction only applies with both references")
})

test("locked products carry protective negatives; removing the lock removes those guarantees", () => {
  const locked = campaignLockNegatives(refs({ character: character(), product: product() }))
  for (const term of ["face drift", "changed product label", "distorted product shape", "competitor logos", "altered logo", "changed cap"]) assert.ok(locked.includes(term), term)
  const unlocked = campaignLockNegatives(refs({ product: product({ locks: { shape: false, logoText: false, colour: false, packaging: false } }) }))
  assert.ok(!unlocked.includes("changed product label"))
  assert.equal(lockSummary(refs({ product: product({ locks: { shape: false, logoText: true, colour: true, packaging: true } }) })).productLock, false)
  assert.equal(lockSummary(refs({ character: character(), product: product() })).characterLock, true)
})

test("the review checklist only asks about references that exist", () => {
  const generic = applicableQualityChecks(refs()).map((check) => check.id)
  assert.ok(generic.includes("no_unapproved_claims") && !generic.includes("product_shape") && !generic.includes("character_identity"))
  const both = applicableQualityChecks(refs({ character: character(), product: product() }))
  assert.equal(both.length, 11, "the spec's full checklist")
})

// ─── Provider mapping ────────────────────────────────────────────────────
const kieModule = { exports: {} }
vm.runInNewContext(transpile(read("../src/infrastructure/ai/providers/kie.provider.ts")), {
  module: kieModule, exports: kieModule.exports,
  require: (id) => {
    if (id === "../base.provider") return { BaseProvider: class { constructor(config) { this.config = config } } }
    if (id === "./kie.models") return { DEFAULT_KIE_IMAGE_MODEL: "x", DEFAULT_KIE_VIDEO_MODEL_I2V: "kling-3.0/video", DEFAULT_KIE_VIDEO_MODEL_T2V: "t2v", inferKieOutputType: () => "video", currentKieModel: (model) => model }
    if (id === "@/core/utils/ai/avoid-clause") return avoidClauseModule.exports
    if (id === "@/core/utils/ai/error-normalization") return { normalizeGenerationError: (message) => message }
    if (id === "@/core/config/kie-video-models") return kieModels
    if (id === "@/core/services/long-form-locks") return longFormLocksModule.exports
    throw new Error(`Unexpected import: ${id}`)
  },
})
const provider = new kieModule.exports.KieProvider({ apiKey: "test" })

test("Seedance receives every reference image, capped at its documented 9", () => {
  const urls = Array.from({ length: 11 }, (_, index) => `https://s/${index}.jpg`)
  const input = provider.buildMarketInput({ prompt: "A UGC ad", output_type: "video", duration_seconds: 5, reference_image_urls: urls }, "bytedance/seedance-2")
  assert.equal(input.reference_image_urls.length, 9)
  assert.equal(input.first_frame_url, undefined)
})

test("Seedance 2.5 takes up to its documented 30 reference images", () => {
  const urls = Array.from({ length: 31 }, (_, index) => `https://s/${index}.jpg`)
  const input = provider.buildMarketInput({ prompt: "A UGC ad", output_type: "video", duration_seconds: 5, reference_image_urls: urls }, "bytedance/seedance-2-5")
  assert.equal(input.reference_image_urls.length, 30)
})

test("Seedance references are never mixed with a first frame", () => {
  const input = provider.buildMarketInput({ prompt: "A UGC ad", output_type: "video", duration_seconds: 5, image_prompt: "https://s/start.jpg", reference_image_urls: ["https://s/a.jpg"] }, "bytedance/seedance-2")
  assert.equal(input.first_frame_url, "https://s/start.jpg")
  assert.equal(input.reference_image_urls, undefined)
  assert.equal(provider.buildMarketInput({ prompt: "x", output_type: "video", reference_image_urls: ["https://s/a.jpg"] }, "kling-3.0/video").reference_image_urls, undefined, "Kling uses elements, not reference_image_urls")
})

// ─── Generation request, credits and persistence ─────────────────────────
const action = read("../src/core/actions/fast-video.ts")
const generate = action.slice(action.indexOf("export async function generateFastVideo"), action.indexOf("export async function pollFastVideoStatus"))

test("references are validated, rights-checked and signed before credits are reserved", () => {
  const reserve = generate.indexOf("reserveUsageQuota(")
  for (const step of ["validateOwnedCampaignReferences(", "campaignReferenceIssues(campaign, family?.id)", "signReference", "cannot combine character / product references"]) {
    const at = generate.indexOf(step)
    assert.ok(at > 0 && at < reserve, `${step} must run before credits are reserved`)
  }
  assert.match(generate, /Nothing was charged/)
})

test("both references go into every request, by model", () => {
  assert.match(generate, /for \(const ref of ordered\) for \(const path of ref\.assetPaths\) referenceImageUrls\.push/)
  assert.match(generate, /reference_elements = await Promise\.all\(labelled\.map/)
  assert.match(generate, /payload\.prompt_inputs\.reference_image = payload\.prompt_inputs\.reference_elements\[0\]\.image_urls\[0\]/, "Kling opens on the lead reference")
  assert.match(generate, /reference_image_urls: locked\?\.reference_image_urls\?\.length \? locked\.reference_image_urls : referenceImageUrls/)
  assert.match(generate, /campaignLockDirective\(campaign\)/)
  assert.match(generate, /campaignLockNegatives\(campaignRefs\)/)
  assert.match(generate, /characterReferenceId: campaignCharacters\(campaignRefs\)\[0\]\?\.id \|\| null/)
  assert.match(generate, /productReferenceId: campaignProducts\(campaignRefs\)\[0\]\?\.id \|\| null/)
})

test("planning sees reference details but never image paths, and rights are checked first", () => {
  const service = read("../src/core/services/studio-ad/studio-ad.service.ts")
  assert.match(service, /input: \{ \.\.\.input, userIntent: [^}]*, references: undefined \}/)
  assert.doesNotMatch(service.slice(service.indexOf("function campaignReferenceBrief"), service.indexOf("function buildCampaignUserPrompt")), /assetPaths/)
  assert.match(service, /Fill productInteraction, shotSequence and callToAction/)
  const route = read("../src/app/api/ad/direct-campaign/route.ts")
  assert.match(route, /before planning/)
})

test("campaign item updates never wipe a finished clip's URL or task", () => {
  const source = read("../src/core/actions/studio-ad-campaigns.ts")
  const tree = ts.createSourceFile("c.ts", source, ts.ScriptTarget.Latest, true)
  const fn = tree.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === "updateStudioAdCampaignItem").getText(tree)
  const writes = []
  const db = { from: () => {
    const query = { update: (value) => { writes.push(value); return query }, eq: () => query, select: () => query, single: async () => ({ data: { campaign_id: null }, error: null }), then: (resolve) => resolve({ error: null }) }
    return query
  } }
  const loaded = { exports: {} }
  vm.runInNewContext(transpile(`${fn}\nmodule.exports = { updateStudioAdCampaignItem }`), {
    module: loaded, exports: loaded.exports, revalidatePath: () => {}, refreshCampaignStatus: async () => {},
    ensureSession: async () => ({ supabase: db, error: null }), MISSING_COLUMN: [],
    qualityFlagsSchema: { safeParse: (value) => ({ success: true, data: value }) },
  })
  return loaded.exports.updateStudioAdCampaignItem({ itemId: "i", status: "completed", taskId: undefined, traceId: undefined, outputUrl: undefined, error: undefined, qualityFlags: { product_shape: "pass" } }).then(() => {
    const main = writes.find((value) => "status" in value)
    assert.ok(main, "the main update ran")
    for (const value of writes) {
      assert.equal("output_url" in value, false, "an undefined URL must not be written as null")
      assert.equal("task_id" in value, false)
    }
    assert.equal(main.status, "completed")
    assert.ok(writes.some((value) => value.quality_flags?.product_shape === "pass"), "review flags are saved")
  })
})

test("references, plan fields and review flags persist; a missing migration degrades gracefully", () => {
  const actions = read("../src/core/actions/studio-ad-campaigns.ts")
  assert.match(actions, /await recordCampaignReferences\(supabase, user\.id, campaign\.id, withReferences, input\.plan, createdItems \|\| \[\]\)/)
  assert.match(actions, /apply migration 0035/)
  const model = read("../src/interface/components/fast-video/fast-video-studio.model.ts")
  assert.match(model, /export function campaignRowReferences/)
  assert.match(model, /characterReferenceId: item\.character_reference_id \?\? null/)
  const sql = read("../src/infrastructure/supabase/migrations/0035_campaign_references.sql")
  assert.match(sql, /create table if not exists public\.campaign_references/)
  assert.match(sql, /rights_confirmed boolean not null check \(rights_confirmed\)/)
  for (const column of ["character_reference_id", "product_reference_id", "quality_flags", "product_interaction", "call_to_action"]) assert.match(sql, new RegExp(`add column if not exists ${column}`))
  assert.doesNotMatch(sql, /\bdrop table\b|\bdrop column\b|delete from/i)
})

// ─── UI is additive ──────────────────────────────────────────────────────
test("Campaign References sits between the brief and the asset controls; actions keep references", () => {
  const studio = read("../src/interface/components/fast-video/FastVideoStudio.tsx")
  const brief = studio.indexOf('placeholder="Describe your product or idea')
  const panel = studio.indexOf("<CampaignReferencesPanel")
  const assets = studio.indexOf("[1, 2, 3, 4, 5].map((count)")
  assert.ok(brief > 0 && brief < panel && panel < assets)
  assert.match(studio, /\.\.\.\(activeReferences \? \{ campaign_references: activeReferences \} : \{\}\)/, "Generate and Retry send the references")
  assert.match(studio, /\.\.\.\(activeReferences \? \{ references: activeReferences \} : \{\}\)/, "Plan sends the references")
  assert.match(studio, /references: activeReferences,\n\s+\}\)/, "the saved campaign records the references")
  assert.match(studio, /setCampaignReferences\(campaignRowReferences\(campaign\)\)/, "reopening restores references")
  assert.match(studio, /Prompt and ad settings copied/)
  assert.match(studio, /Review likeness, product details and any claims before publishing/)
  const panelSource = read("../src/interface/components/fast-video/CampaignReferencesPanel.tsx")
  assert.match(panelSource, /\{label\} lock is off: its shape and label consistency are no longer guaranteed/)
  assert.match(panelSource, /I have permission to use this person's likeness/)
  assert.match(panelSource, /I own or am authorised to use these product images and branding/)
})

// ─── Revised spec: simple by default ──────────────────────────────────────
const { recommendedCampaignModel, inferRelationship, campaignPlanSummary, brandSafetyReviewed } = refsModule.exports

test("new-user path: one character photo and one product photo work on the default settings", () => {
  const firstTimer = refs({ character: character({ assetPaths: [path(1)] }), product: product({ assetPaths: [path(3)] }) })
  const model = recommendedCampaignModel(firstTimer, null)
  assert.equal(model, "seedance", "the confirmed default works with a single image per reference")
  assert.equal(campaignReferenceIssues(firstTimer, model).length, 0, "no model, lock or provider decisions required")
})

test("defaults: locks on, medium influence, mixed formats, generic model unchanged", () => {
  const parsed = campaignReferencesSchema.parse({ character: { ...character(), locks: undefined, influence: undefined } })
  assert.equal(parsed.character.locks.identity, true)
  assert.equal(parsed.character.influence, "medium")
  assert.equal(parsed.style, "mixed", "generic campaigns keep varied UGC formats")
  assert.equal(recommendedCampaignModel(refs(), null), null, "generic UGC keeps the planner's per-asset model")
  assert.equal(recommendedCampaignModel(refs({ character: character() }), "kling"), "kling", "Advanced override is honoured")
  assert.doesNotMatch(campaignLockDirective(refs({ product: product() })), /Style:/, "mixed adds no style constraint")
})

test("the interaction defaults sensibly from the prompt", () => {
  assert.equal(inferRelationship("She applies the serum before bed"), "applying")
  assert.equal(inferRelationship("Unboxing reaction to the new headphones"), "reacting")
  assert.equal(inferRelationship("Show how the blender works"), "demonstrating")
  assert.equal(inferRelationship("A creator holding the perfume bottle"), "holding")
  assert.equal(inferRelationship("Three natural creator videos recommending this perfume"), "testimonial_visible")
})

test("the plan summary is plain language, not metadata", () => {
  const rows = campaignPlanSummary({ title: "Perfume creator testimonial", refs: refs({ character: character(), product: product(), style: "ugc_testimonial" }), assetCount: 3, aspectRatio: "9:16" })
  assert.equal(JSON.stringify(rows.map((row) => `${row.label}: ${row.value}`)), JSON.stringify(["Campaign: Perfume creator testimonial", "Character: Attached", "Product: Attached", "Assets: 3 vertical videos", "Style: UGC testimonial"]))
})

test("brand safety needs both checks passed by a person", () => {
  assert.equal(brandSafetyReviewed({}), false)
  assert.equal(brandSafetyReviewed({ no_competitor_logos: "pass" }), false)
  assert.equal(brandSafetyReviewed({ no_competitor_logos: "pass", no_unapproved_claims: "flag" }), false)
  assert.equal(brandSafetyReviewed({ no_competitor_logos: "pass", no_unapproved_claims: "pass" }), true)
})

test("technical controls live only under Advanced; the default view stays simple", () => {
  const panel = read("../src/interface/components/fast-video/CampaignReferencesPanel.tsx")
  const visible = panel.slice(panel.indexOf("export function CampaignReferencesPanel"), panel.indexOf("function ReferenceSlot"))
  for (const advancedOnly of ["<LockChip", "<Influence", "Campaign model", "Campaign aspect ratio", "role`}"]) {
    assert.ok(!visible.includes(advancedOnly), `${advancedOnly} must not be on the default screen`)
    assert.ok(panel.slice(panel.indexOf("function AdvancedSettings")).includes(advancedOnly.replace("<", "<").trim()) || panel.includes(advancedOnly), advancedOnly)
  }
  assert.match(panel, /<details className="group rounded-xl[^"]*">\s*<summary[^>]*>\s*Advanced/, "Advanced is collapsed by default")
  assert.match(visible, /aria-label="Campaign style"/, "Style stays visible")
  assert.match(panel, /label="My videos"/)
  assert.match(panel, /label="Saved"/)
  assert.match(panel, /not pixel-perfect/, "honest about consistency")
})

test("Use, Add and Add All wait for brand safety and carry campaign provenance", () => {
  const studio = read("../src/interface/components/fast-video/FastVideoStudio.tsx")
  assert.equal((studio.match(/if \(needsBrandSafetyReview\(item\)\)/g) || []).length, 2, "Use and Add are gated")
  assert.match(studio, /finished\.filter\(\(item\) => !needsBrandSafetyReview\(item\)\)/, "Add All skips unreviewed assets")
  assert.equal((studio.match(/campaignProvenance: provenanceFor\(item\)/g) || []).length, 2, "Add and Add All keep provenance")
  assert.match(studio, /campaignHasReferences && item\.status === "completed" && !brandSafetyReviewed/, "generic campaigns are not gated")
  const storyboard = read("../src/core/actions/fast-video-storyboard.ts")
  assert.match(storyboard, /campaign_provenance: campaignProvenanceSchema\.parse/)
  assert.match(storyboard, /\["campaign_provenance"\], \/\/ 0036/, "storyboards still save before migration 0036")
  const actions = read("../src/core/actions/studio-ad-campaigns.ts")
  assert.match(actions, /extras\.capability_snapshot = \{ model: input\.generationModel, family, frames: frameCapability\(family\), references: referenceCapability\(family\) \}/)
  const sql = read("../src/infrastructure/supabase/migrations/0036_campaign_provenance.sql")
  assert.match(sql, /add column if not exists campaign_provenance jsonb/)
  assert.match(sql, /add column if not exists capability_snapshot jsonb/)
})

test("campaigns default to 9:16 and 5 seconds and use the campaign model", () => {
  const studio = read("../src/interface/components/fast-video/FastVideoStudio.tsx")
  assert.match(studio, /useState<CampaignOutputSettings>\(\{ aspectRatio: "9:16", durationSeconds: 5, modelOverride: null \}\)/)
  assert.match(studio, /aspectRatio: campaignSettings\.aspectRatio,\s+durationSeconds: campaignSettings\.durationSeconds,\s+campaignStyle: campaignReferences\.style/)
  assert.match(studio, /recommendedCampaignModel\(activeReferences, campaignSettings\.modelOverride\)/)
})

// ─── Numbered references: Character 1-2, Product 1-2 (beta brief, section 3) ──
const id = (n) => `123e4567-e89b-42d3-a456-4266141740${String(n).padStart(2, "0")}`
const four = () => refs({
  character: character({ id: id(1), assetPaths: [path(1), path(2)] }),
  character2: character({ id: id(2), name: "Leo", assetPaths: [path(3)] }),
  product: product({ id: id(3), assetPaths: [path(4)] }),
  product2: product({ id: id(4), name: "Night Cream", assetPaths: [path(5), path(6)] }),
})

test("references get fixed labels, characters first, and old single-reference sets still load", () => {
  assert.equal(labelledCampaignReferences(four()).map((item) => `${item.label}=${item.ref.name}`).join(", "), "Character 1=Maya, Character 2=Leo, Product 1=Glow Serum, Product 2=Night Cream")
  const old = campaignReferencesSchema.parse({ character: character(), product: product(), style: "mixed", relationship: "holding" })
  assert.equal(labelledCampaignReferences(old).map((item) => item.label).join(","), "Character 1,Product 1")
  assert.equal(campaignMode(refs({ character2: character() })), "character", "a Character 2 alone still counts")
})

test("tags and plain words map to the same label; other numbers never match", () => {
  const text = "@Character1 hands #product2 to character 2, then Product-1 and PRODUCT_2 again. Not product 12 or character 3."
  assert.equal(referenceMentions(text).join(","), "Character 1,Product 2,Character 2,Product 1")
  assert.equal(canonicalReferenceMentions("@Character1 hands #product2 over"), "Character 1 hands Product 2 over")
  assert.equal(canonicalReferenceMentions("email me@character1.com"), "email me@character1.com", "an @ inside a word is not a tag")
  assert.equal(missingReferenceMentions("@Character1 holds @Product2", refs({ character: character(), product: product() })).join(","), "Product 2")
  assert.equal(missingReferenceMentions("no tags here", refs()).length, 0)
  assert.equal(missingReferenceMentions("Ads for our product 1 launch", refs()).length, 0, "plain words never block a set with no references")
  assert.equal(missingReferenceMentions("Ads with @Product1", refs()).join(","), "Product 1", "a real tag with nothing attached is flagged")
})

test("the reference map numbers Seedance images in send order and names Kling elements", () => {
  const all = four()
  assert.equal(referenceMapDirective(all, "seedance"),
    "Reference map: Character 1 = Maya (reference images 1-2); Character 2 = Leo (reference image 3); Product 1 = Glow Serum (reference image 4); Product 2 = Night Cream (reference images 5-6)")
  assert.match(referenceMapDirective(all, "kling"), /Character 2 = Leo \(element character_2\)/)
  assert.equal(klingElementName("Product 2"), "product_2")
  const map = buildReferenceMap(all)
  assert.equal(JSON.stringify(map.map((entry) => [entry.label, entry.referenceId, entry.assetPaths.length])), JSON.stringify([["Character 1", id(1), 2], ["Character 2", id(2), 1], ["Product 1", id(3), 1], ["Product 2", id(4), 2]]))
})

test("four references need Seedance; Kling's three-reference limit is explained, never dropped", () => {
  const kling = campaignReferenceIssues(refs({
    character: character({ assetPaths: [path(1), path(2)] }), character2: character({ id: id(2), assetPaths: [path(3), path(4)] }),
    product: product({ assetPaths: [path(5), path(6)] }), product2: product({ id: id(4), assetPaths: [path(7), path(8)] }),
  }), "kling")
  assert.ok(kling.some((issue) => /takes up to 3 references and you have 4/.test(issue)), kling.join(" | "))
  assert.equal(campaignReferenceIssues(four(), "seedance").length, 0)
  const tooMany = refs({
    character: character({ assetPaths: [path(1), path(2), path(3), path(4)] }), character2: character({ id: id(2), assetPaths: [path(5), path(6), path(7)] }),
    product: product({ assetPaths: [path(8), path(9), path(10)] }),
  })
  assert.ok(campaignReferenceIssues(tooMany, "seedance").some((issue) => /up to 9 reference images in all and these references have 10/.test(issue)))
})

test("validation checks every slot, rejects a reference used twice, and rebuilds the saved map", () => {
  const stranger = refs({ character: character(), product2: product({ assetPaths: ["123e4567-e89b-42d3-a456-426614179999/123e4567-e89b-42d3-a456-426614174501.jpg"] }) })
  assert.throws(() => validateOwnedCampaignReferences(stranger, user), /another account/)
  const twice = refs({ character: character({ id: id(1) }), character2: character({ id: id(1) }) })
  assert.throws(() => validateOwnedCampaignReferences(twice, user), /two slots/)
  const forged = { ...four(), referenceMap: [{ label: "Product 1", referenceId: id(9), type: "product", name: "Forged", assetPaths: [] }] }
  const saved = validateOwnedCampaignReferences(forged, user)
  assert.equal(saved.referenceMap.map((entry) => entry.label).join(","), "Character 1,Character 2,Product 1,Product 2")
  assert.ok(!saved.referenceMap.some((entry) => entry.name === "Forged"))
})

test("negatives, locks and review checks cover second references too", () => {
  const onlySecond = refs({ product2: product() })
  assert.ok(campaignLockNegatives(onlySecond).includes("changed product label"))
  assert.equal(lockSummary(onlySecond).productLock, true)
  assert.ok(applicableQualityChecks(onlySecond).some((check) => check.id === "product_shape"))
  assert.ok(campaignLockNegatives(four()).includes("characters swapping faces"))
})

test("generation sends the map and labelled prompt, and blocks tags with no image before charging", () => {
  assert.match(generate, /missingReferenceMentions\(payload\.prompt_inputs\.text_subject, campaign\)/)
  assert.ok(generate.indexOf("missingReferenceMentions(") < generate.indexOf("reserveUsageQuota("), "checked before any allowance is reserved")
  assert.match(generate, /referenceMapDirective\(campaign, family!\.id\)\}\. \$\{campaignLockDirective\(campaign\)\}\. \$\{canonicalReferenceMentions\(/)
  assert.match(generate, /name: klingElementName\(label\)/)
  const route = read("../src/app/api/ad/direct-campaign/route.ts")
  assert.ok(route.indexOf("missingReferenceMentions(") < route.indexOf("const resolvedKey = resolveStudioAdOpenAIKey()"), "planning refuses missing tags before calling the planner")
})
