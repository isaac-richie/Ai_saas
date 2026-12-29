// Quick video "Generate image" (developer brief, 7 Dec 2026, issue 1): with the Assistant Director's
// Output Type on Image, the main button makes one still on Kie, shown in the canvas, which can then
// be animated as the clip's Start Frame.
import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import vm from "node:vm"
import crypto from "node:crypto"
import ts from "typescript"
import { loadTs } from "./load-ts.mjs"
const pictures = await loadTs("core/services/private-pictures.ts")

const same = (a, b) => assert.equal(JSON.stringify(a), JSON.stringify(b))
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8")
const transpile = (source) => ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText

const configModule = () => {
  const module = { exports: {} }
  vm.runInNewContext(transpile(read("../src/core/config/quick-image.ts")), { module, exports: module.exports })
  return module.exports
}
const config = configModule()

function loadActions({ user = { id: "u1" }, generate, checkStatus, quota = { allowed: true, reservationId: "res-1" }, attach = true, env = {} } = {}) {
  const calls = { settleQuota: [], settleTask: [], attach: [], generate: [] }
  const module = { exports: {} }
  const stubs = {
    crypto,
    zod: require_zod(),
    "@/infrastructure/supabase/server": { createClient: async () => ({ auth: { getUser: async () => ({ data: { user } }) }, storage: { from: () => ({ createSignedUrl: async (path) => (path.includes("gone") || path.includes("00000000-0000") ? { data: null, error: "missing" } : { data: { signedUrl: `https://signed.example/${path}` }, error: null }) }) } }) },
    "@/core/services/visio/budget": { spendFromBudget: async () => ({ ok: true }), returnToBudget: async () => {} },
    "@/infrastructure/ai/factory": { ProviderFactory: { create: () => ({
      generate: async (request) => { calls.generate.push(request); return generate ? generate(request) : { status: "processing", provider_check_id: "task123" } },
      checkStatus: async (taskId) => checkStatus ? checkStatus(taskId) : { status: "processing" },
    }) } },
    "@/core/services/billing": {
      reserveUsageQuota: async () => { calls.reserved = (calls.reserved ?? 0) + 1; return quota },
      attachReservationToTask: async (u, r, t) => { calls.attach.push([u, r, t]); return attach },
      settleUsageQuota: async (u, r, commit) => { calls.settleQuota.push([r, commit]); return true },
      settleReservationForTask: async (u, t, commit) => { calls.settleTask.push([t, commit]) },
    },
    "@/core/utils/ai/prompt-compliance": { enforcePromptCompliance: ({ prompt }) => (/forbidden/.test(prompt) ? { blocked: true, reason: "Blocked." } : { prompt, negativePrompt: "" }) },
    "@/core/utils/ai/error-normalization": { normalizeGenerationError: (message, fallback) => message || fallback },
    "@/core/config/prompt-limits": { promptBudgetFor: () => 3000 },
    "@/core/services/prompt-condenser": { condensePrompt: async (p) => ({ prompt: p }) },
    "@/core/config/quick-image": config,
    "@/core/services/private-pictures": pictures,
  }
  vm.runInNewContext(transpile(read("../src/core/actions/quick-image.ts")), {
    module, exports: module.exports, Buffer, JSON, Math, String, Number, Promise, Error, Object, Array, RegExp,
    process: { env: { KIE_AI_API_KEY: "kie", ENCRYPTION_KEY: "secret", ...env } },
    require: (name) => { if (name in stubs) return stubs[name]; throw new Error(`Unexpected import ${name}`) },
  })
  return { actions: module.exports, calls }
}

import { createRequire } from "node:module"
const require = createRequire(import.meta.url)
function require_zod() { return require("zod") }

test("OpenAI as the target means GPT Image; anything else Nano Banana Pro; 3-minute limit", () => {
  assert.equal(config.quickImageModel("openai"), "gpt-image/1.5")
  assert.equal(config.quickImageModel("kie"), "nano-banana-pro")
  assert.equal(config.quickImageModel(undefined), "nano-banana-pro")
  assert.equal(config.QUICK_IMAGE_TIME_LIMIT_MS, 180_000)
})

test("starting an image holds one generation against its Kie task and returns a signed ticket", async () => {
  const { actions, calls } = loadActions()
  const res = await actions.startQuickImage({ prompt: "A crow on a fence at dawn", aspectRatio: "9:16", provider: "openai" })
  assert.equal(res.data.taskId, "task123")
  assert.match(res.data.ticket, /^[a-f0-9]{64}$/)
  assert.equal(calls.generate[0].model, "gpt-image/1.5")
  assert.equal(calls.generate[0].output_type, "image")
  assert.equal(calls.generate[0].aspect_ratio, "9:16")
  assert.deepEqual(calls.attach, [["u1", "res-1", "task123"]])
  assert.equal(calls.settleQuota.length, 0, "held, not spent yet")
})

test("if the hold can't be linked, the generation is spent at once rather than lost", async () => {
  const { actions, calls } = loadActions({ attach: false })
  await actions.startQuickImage({ prompt: "A crow" })
  assert.deepEqual(calls.settleQuota, [["res-1", true]])
})

test("a refused start gives the generation back and says why", async () => {
  const { actions, calls } = loadActions({ generate: () => ({ status: "failed", error: "Kie is busy" }) })
  const res = await actions.startQuickImage({ prompt: "A crow" })
  assert.equal(res.error, "Kie is busy")
  assert.deepEqual(calls.settleQuota, [["res-1", false]])
})

test("nothing is reserved or sent for an empty, blocked or signed-out request", async () => {
  for (const [options, input] of [[{}, { prompt: " " }], [{}, { prompt: "forbidden thing" }], [{ user: null }, { prompt: "A crow" }], [{ quota: { allowed: false, message: "No generations left." } }, { prompt: "A crow" }]]) {
    const { actions, calls } = loadActions(options)
    const res = await actions.startQuickImage(input)
    assert.ok(res.error, JSON.stringify(input))
    assert.equal(calls.generate.length, 0)
    assert.equal(calls.attach.length, 0)
  }
})

test("polling: finished commits, failed refunds, a network blip keeps waiting", async () => {
  const ticketFor = async (options) => {
    const loaded = loadActions(options)
    const { data } = await loaded.actions.startQuickImage({ prompt: "A crow" })
    return { ...loaded, job: data }
  }
  let t = await ticketFor({ checkStatus: () => ({ status: "completed", url: "https://tempfile.aiquickdraw.com/a.jpg" }) })
  same((await t.actions.pollQuickImage(t.job)).data, { status: "completed", url: "https://tempfile.aiquickdraw.com/a.jpg" })
  assert.deepEqual(t.calls.settleTask, [["task123", true]])

  t = await ticketFor({ checkStatus: () => ({ status: "failed", error: "Content policy" }) })
  same((await t.actions.pollQuickImage(t.job)).data, { status: "failed", error: "Content policy" })
  assert.deepEqual(t.calls.settleTask, [["task123", false]])

  t = await ticketFor({ checkStatus: () => ({ status: "failed", transient: true, error: "socket" }) })
  same((await t.actions.pollQuickImage(t.job)).data, { status: "processing" })
  assert.equal(t.calls.settleTask.length, 0)
})

test("a status check needs the ticket for this person and this task", async () => {
  const { actions } = loadActions({ checkStatus: () => ({ status: "completed", url: "https://x/a.jpg" }) })
  const { data } = await actions.startQuickImage({ prompt: "A crow" })
  assert.ok((await actions.pollQuickImage({ taskId: data.taskId, ticket: "0".repeat(64) })).error)
  assert.ok((await actions.pollQuickImage({ taskId: "other-task", ticket: data.ticket })).error)
  assert.ok((await actions.pollQuickImage({ taskId: "../../x", ticket: data.ticket })).error)
  const someoneElse = loadActions({ user: { id: "u2" }, checkStatus: () => ({ status: "completed", url: "https://x/a.jpg" }) })
  assert.ok((await someoneElse.actions.pollQuickImage(data)).error, "another account can't read it")
})

test("giving up after the limit refunds an unfinished image but counts a finished one", async () => {
  let loaded = loadActions({ checkStatus: () => ({ status: "processing" }) })
  let { data } = await loaded.actions.startQuickImage({ prompt: "A crow" })
  await loaded.actions.abandonQuickImage(data)
  assert.deepEqual(loaded.calls.settleTask, [["task123", false]])
  loaded = loadActions({ checkStatus: () => ({ status: "completed", url: "https://x/a.jpg" }) })
  ;({ data } = await loaded.actions.startQuickImage({ prompt: "A crow" }))
  await loaded.actions.abandonQuickImage(data)
  assert.deepEqual(loaded.calls.settleTask, [["task123", true]])
})

test("the studio: Image in the Assistant Director turns the main button into Generate image", () => {
  const studio = read("../src/interface/components/fast-video/FastVideoStudio.tsx")
  const panel = read("../src/interface/components/shots/StudioAdPanel.tsx")
  assert.match(studio, /initialOutputType="image"\s+outputType=\{createKind\}\s+onOutputTypeChange=\{setCreateKind\}\s+onProviderChange=\{setAdProvider\}/)
  assert.match(panel, /useState<'image' \| 'video'>\(initialOutputType\)/)
  assert.match(panel, /const outputType = controlledOutputType \?\? localOutputType/, "the select follows the main button")
  assert.match(panel, /setOutputType\(value as 'image' \| 'video'\); onOutputTypeChange\?\.\(value as 'image' \| 'video'\);/)
  assert.match(studio, /\{createKind === "image" \? \(\s+<Button[\s\S]*?else handleGenerateImage\(\)[\s\S]*?"Generate still"/)
  assert.match(studio, /Skip to video/)
  assert.match(studio, /setCreateKind\(outputType\)/, "applying an Image prompt switches the button too")
  assert.ok(!studio.includes("Tip: describe movement and action, since this makes a video."))
})

test("the studio: the still shows in the canvas and animates as the Start Frame", () => {
  const studio = read("../src/interface/components/fast-video/FastVideoStudio.tsx")
  assert.match(studio, /<QuickImageCard\s+state=\{quickImage\.state\}/)
  const animate = studio.slice(studio.indexOf("const animateStill"), studio.indexOf("const renderStatusText"))
  assert.match(animate, /uploadFrameImage\(await fetchImageBlob\(url\)\)/)
  assert.match(animate, /start: \{ id: crypto\.randomUUID\(\), assetPath,/)
  assert.match(animate, /setAnimatedStillUrl\(url\)\s+setGenerateAfterStill/)
  assert.ok(!animate.includes('setCreateKind("video")'), "animating keeps the 4 steps")
  assert.match(studio, /if \(generateAfterStill\) void handleGenerateRef\.current\(\)/)
  const card = read("../src/interface/components/fast-video/QuickImage.tsx")
  assert.match(card, /"Approve & animate"/)
  assert.match(card, /Try again/)
  assert.match(card, /abandonQuickImage\(job\)/, "the time limit stops the wait and settles the hold")
  assert.match(card, /filename=visiowave-image\.jpg/)
})

test("a private picture reaches Kie as a signed link; a missing or borrowed one costs nothing", async () => {
  const me = "11111111-2222-3333-4444-555555555555"
  const mine = pictures.privatePictureUrl(`${me}/reels/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.jpg`)
  const ok = loadActions({ user: { id: me } })
  assert.ok((await ok.actions.startQuickImage({ prompt: "A calm street", references: [mine, "https://pics.example/b.jpg"] })).data)
  same(ok.calls.generate[0].reference_image_urls, [`https://signed.example/${me}/reels/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.jpg`, "https://pics.example/b.jpg"])
  for (const [user, picture] of [["99999999-2222-3333-4444-555555555555", mine], [me, pictures.privatePictureUrl(`${me}/reels/00000000-0000-cccc-dddd-eeeeeeeeeeee.jpg`)]]) {
    const no = loadActions({ user: { id: user } })
    assert.match((await no.actions.startQuickImage({ prompt: "A calm street", references: [picture] })).error, /Nothing was charged/)
    same([no.calls.generate.length, no.calls.reserved ?? 0], [0, 0])
  }
})
