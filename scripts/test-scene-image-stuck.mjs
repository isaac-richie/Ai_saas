// Scene Studio images stuck on "Generating your images…" (bug report and developer brief, 7 Dec 2026).
// Cause: shots.approved_take_id is a second link between shots and shot_generations, so the plain
// `shots ( scene_id )` embed was ambiguous. The status check's lookup failed every time and returned
// "Shot option not found" before it ever asked Kie or applied the time limit, so takes spun for ever.
import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import vm from "node:vm"
import ts from "typescript"

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8")
const generation = read("../src/core/actions/generation.ts")

test("every shots ↔ shot_generations embed names the shot_id link", () => {
  const files = [
    "../src/core/actions/generation.ts",
    "../src/app/dashboard/sequences/[sequenceId]/page.tsx",
    "../src/infrastructure/repositories/shot.repository.ts",
    "../src/infrastructure/repositories/scene.repository.ts",
    "../src/infrastructure/repositories/project.repository.ts",
    "../src/core/actions/gallery.ts",
    "../src/core/actions/production-review.ts",
  ]
  for (const file of files) {
    const source = read(file)
    // Embedding the takes from a shot needs the hint; so does embedding the shot from a take.
    assert.ok(!/shot_generations\s*\(/.test(source), `${file}: shot_generations embedded without !shot_generations_shot_id_fkey`)
  }
  assert.ok(!/\bshots\s*\(/.test(generation), "generation.ts only reads shots through the named link")
  assert.match(generation, /shots!shot_generations_shot_id_fkey \( scene_id \)/)
  assert.match(generation, /shots!shot_generations_shot_id_fkey \(\s+id,\s+scene_id\s+\)/)
})

// ─── Run the real pollShotStatus against a fake database and a fake Kie ─────────────────
const NOW = Date.parse("2026-12-07T11:00:00Z")
const minutesAgo = (m) => new Date(NOW - m * 60_000).toISOString()

const copyFails = { copyToStorage: async () => ({ ok: false, gone: false, reason: "offline" }), isTemporaryUrl: () => false, rescueTake: async () => { throw new Error("nothing to rescue") } }

function loadPoll({ option, lookupError = null, kie, apiKey = "kie-key", keep = copyFails }) {
  const updates = []
  const settled = []
  const db = {
    auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) },
    from(table) {
      const q = {
        _table: table, _update: null,
        select() { return q }, eq() { return q },
        update(payload) { q._update = payload; return q },
        single: async () => {
          if (table === "shot_generations") return lookupError ? { data: null, error: lookupError } : { data: option, error: null }
          if (table === "providers") return { data: { slug: "kie" }, error: null }
          if (table === "scenes") return { data: { project_id: "p1" }, error: null }
          return { data: null, error: null }
        },
        then(resolve) { if (q._update) updates.push({ table, payload: q._update }); resolve({ error: null }) },
      }
      return q
    },
  }
  const module = { exports: {} }
  const js = ts.transpileModule(generation, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const stubs = {
    "@/core/config/kie-video-models": { videoModelOffMessage: () => null },
    "@/infrastructure/supabase/server": { createClient: async () => db },
    "@/infrastructure/ai/factory": { ProviderFactory: { create: () => ({ checkStatus: kie, generate: async () => ({ status: "failed" }) }) } },
    "@/core/utils/security/encryption": { decrypt: () => null },
    "@/core/utils/prompts/builder": { assemblePrompt: () => "" },
    "next/cache": { revalidatePath() {} },
    "@/infrastructure/repositories/shot.repository": {},
    "@/core/types/db": {},
    "@/core/utils/ai/error-normalization": { normalizeGenerationError: (message, fallback) => message || fallback },
    "@/core/services/billing": {
      attachReservationToTask: async () => true, reserveUsageQuota: async () => ({ allowed: true }), settleUsageQuota: async () => true,
      settleReservationForTask: async (userId, taskId, commit) => { settled.push({ taskId, commit }) },
    },
    "@/core/utils/ai/prompt-compliance": { enforcePromptCompliance: () => ({}) },
    "@/infrastructure/ai/types": {},
    "@/core/services/keep-media": keep,
    "@/infrastructure/ai/providers/kie.models": { FALLBACK_KIE_IMAGE_MODEL: "nano-banana-pro" },
    "@/core/config/prompt-limits": { promptBudgetFor: () => 3000 },
    "@/core/services/prompt-condenser": { condensePrompt: async (p) => p },
    "@/core/utils/ai/screen-text": { withNoScreenText: (p) => p },
  }
  class FakeDate extends Date { constructor(...args) { super(...(args.length ? args : [NOW])) } static now() { return NOW } }
  vm.runInNewContext(js, {
    module, exports: module.exports, JSON, Math, Number, String, Array, Object, Promise, Error, Buffer, URL,
    Date: FakeDate, console: { log() {}, warn() {}, error() {} }, crypto: { randomUUID: () => "r" },
    fetch: async () => { throw new Error("no network in tests") },
    process: { env: { KIE_AI_API_KEY: apiKey } },
    require: (name) => { if (name in stubs) return stubs[name]; throw new Error(`Unexpected import ${name}`) },
  })
  return { poll: () => module.exports.pollShotStatus("opt-1"), updates, settled }
}

const take = (over = {}) => ({
  id: "opt-1", shot_id: "s1", prompt: "a crow", status: "processing", output_url: "pending_generation",
  parameters: { task_id: "task-1", output_type: "image", image_model: "nano-banana-pro" }, provider_id: "prov-kie",
  created_at: minutesAgo(1), shots: { scene_id: "sc1" }, ...over,
})

test("a finished Kie image completes the take and keeps the generation", async () => {
  const t = loadPoll({ option: take(), kie: async () => ({ status: "completed", url: "https://cdn.test/crow.jpg" }) })
  const res = await t.poll()
  assert.equal(res.data.status, "completed")
  assert.equal(res.data.updated, true)
  const saved = t.updates.find((u) => u.table === "shot_generations").payload
  assert.equal(saved.status, "completed")
  assert.equal(saved.output_url, "https://cdn.test/crow.jpg", "copy failed in tests, so the provider URL is kept")
  assert.deepEqual(t.settled, [{ taskId: "task-1", commit: true }])
})

test("a Kie failure fails the take and gives the generation back", async () => {
  const t = loadPoll({ option: take(), kie: async () => ({ status: "failed", error: "Content policy" }) })
  const res = await t.poll()
  assert.equal(res.data.status, "failed")
  assert.equal(t.updates[0].payload.parameters.error, "Content policy", "the reason is kept for the screen")
  assert.deepEqual(t.settled, [{ taskId: "task-1", commit: false }])
})

test("an image still running after 3 minutes is stopped and refunded", async () => {
  const t = loadPoll({ option: take({ created_at: minutesAgo(3.5) }), kie: async () => ({ status: "processing" }) })
  const res = await t.poll()
  assert.equal(res.data.status, "failed")
  assert.equal(t.updates[0].payload.parameters.timed_out, true)
  assert.match(t.updates[0].payload.parameters.error, /took too long/)
  assert.deepEqual(t.settled, [{ taskId: "task-1", commit: false }])
})

test("under the limit, a running image is left running", async () => {
  const t = loadPoll({ option: take({ created_at: minutesAgo(2) }), kie: async () => ({ status: "processing" }) })
  const res = await t.poll()
  assert.equal(res.data.status, "processing")
  assert.equal(t.updates.length, 0)
  assert.equal(t.settled.length, 0)
})

test("videos keep their 20-minute limit", async () => {
  const option = take({ created_at: minutesAgo(10), parameters: { task_id: "v1", output_type: "video" } })
  const res = await loadPoll({ option, kie: async () => ({ status: "processing" }) }).poll()
  assert.equal(res.data.status, "processing")
})

test("an expired take ends even when Kie can't be asked", async () => {
  const noKey = loadPoll({ option: take({ created_at: minutesAgo(30) }), apiKey: "", kie: async () => ({ status: "processing" }) })
  assert.equal((await noKey.poll()).data.status, "failed")
  const throws = loadPoll({ option: take({ created_at: minutesAgo(30) }), kie: async () => { throw new Error("socket hang up") } })
  assert.equal((await throws.poll()).data.status, "failed")
  // Not yet expired: a transient problem is reported and polling carries on.
  const early = loadPoll({ option: take(), apiKey: "", kie: async () => ({ status: "processing" }) })
  assert.ok((await early.poll()).error)
})

test("a failed lookup is reported, not hidden", () => {
  assert.match(generation, /if \(error\) console\.error\("Shot take lookup failed:", error\.message\)/)
})

test("a fallback retry keeps the reservation's original task id", () => {
  assert.match(generation, /task_id: retry\.provider_check_id,\s+reservation_task_id: reservationTaskId,/)
})

test("a running image holds its generation until the status check sees how it ended", () => {
  assert.match(generation, /result\.status === "processing" && result\.provider_check_id\s+\? await attachReservationToTask\(user\.id, quota\.reservationId, result\.provider_check_id\)/)
  assert.match(generation, /quotaSettled = held \|\| await settleUsageQuota\(user\.id, quota\.reservationId, true\)/)
})

test("one image by default, and the screen shows only as many placeholders as images", () => {
  const builder = read("../src/interface/components/shots/ShotBuilder.tsx")
  assert.equal((builder.match(/variations: 1,/g) || []).length, 2)
  assert.ok(!/variations: 2,/.test(builder))
  assert.match(generation, /Number\(settings\.variations \?\? 1\)/, "the server default is one too")
  const panel = read("../src/interface/components/shots/ShotFlowPanel.tsx")
  assert.ok(!panel.includes("[0, 1].map"), "no fixed pair of placeholders")
  assert.match(panel, /Array\.from\(\{ length: pendingImages \}/)
  assert.match(panel, /\{failureReason \?\? "The image didn\\u2019t come through\."\}/)
})

test("a finished take still on a temporary link is saved again when the page checks it", async () => {
  const option = take({ status: "approved", output_url: "https://tempfile.aiquickdraw.com/a.png" })
  const asked = []
  const keep = (outcome) => ({ copyToStorage: async () => { throw new Error("not here") }, isTemporaryUrl: (url) => url.includes("tempfile"), rescueTake: async (_db, t) => { asked.push(t); return outcome } })
  const never = async () => { throw new Error("Kie must not be asked") }
  const saved = await loadPoll({ option, kie: never, keep: keep({ state: "saved", url: "https://ours/a.png" }) }).poll()
  assert.deepEqual({ ...saved.data }, { status: "approved", url: "https://ours/a.png", updated: true })
  assert.equal(asked[0].userId, "u1")
  assert.equal((await loadPoll({ option, kie: never, keep: keep({ state: "waiting", url: option.output_url }) }).poll()).data.updated, false)
  const lost = await loadPoll({ option, kie: never, keep: keep({ state: "lost", url: null }) }).poll()
  assert.equal(lost.data.status, "failed")
  assert.equal(lost.data.updated, true)
  const ours = await loadPoll({ option: { ...option, output_url: "https://ours/a.png" }, kie: never, keep: keep(null) }).poll()
  assert.equal(ours.data.updated, undefined, "a saved take is left alone")
})

test("the copy's link is what gets saved and returned", async () => {
  const keep = { isTemporaryUrl: () => false, rescueTake: async () => null, copyToStorage: async (_db, input) => ({ ok: true, url: `https://ours/${input.name}.png` }) }
  const t = loadPoll({ option: take(), keep, kie: async () => ({ status: "completed", url: "https://cdn.test/crow.jpg" }) })
  const res = await t.poll()
  assert.equal(res.data.url, "https://ours/opt-1-task-1.png")
  assert.equal(t.updates.find((u) => u.table === "shot_generations").payload.output_url, res.data.url)
})
