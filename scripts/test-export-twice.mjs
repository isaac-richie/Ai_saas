// Asking for the same export twice: the second press follows the one being made, and never an older edit.
import test from "node:test"
import assert from "node:assert/strict"
import vm from "node:vm"
import ts from "typescript"
import { readFileSync } from "node:fs"

const read = (p) => readFileSync(new URL("../src/" + p, import.meta.url), "utf8")
const code = ts.transpileModule(read("app/api/timeline/render/route.ts"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
const timelineId = "11111111-1111-4111-8111-111111111111"

/** The real route over pretend tables that keep the rule of one running export for each edit. */
function server({ manifest = true } = {}) {
  const s = { user: "u1", edited: "t1", print: "p1", jobs: [], renders: 0 }
  const from = (name) => {
    const w = []; let row = null, patch = null, one = false
    const q = {
      select: () => q, order: () => q, limit: () => q, lt: () => (w.push(() => false), q),
      eq: (k, v) => (w.push((r) => r[k] === v), q), in: (k, v) => (w.push((r) => v.includes(r[k])), q),
      insert: (r) => ((row = r), q), update: (p) => ((patch = p), q), single: () => ((one = true), q), maybeSingle: () => ((one = true), q),
      then: (ok) => {
        if (name === "timeline_projects") return ok({ data: { id: timelineId, updated_at: s.edited } })
        if (name !== "timeline_render_jobs") return ok({ data: [] })
        if (row) {
          if ("manifest" in row && !manifest) return ok({ data: null, error: { code: "42703" } })
          if (s.jobs.some((j) => j.timeline_id === row.timeline_id && ["queued", "rendering"].includes(j.status))) return ok({ data: null, error: { code: "23505" } })
          const job = { id: `job${s.jobs.length + 1}`, ...row }; s.jobs.push(job); return ok({ data: job, error: null })
        }
        const found = s.jobs.filter((r) => w.every((f) => f(r)))
        if (patch) { found.forEach((r) => Object.assign(r, patch)); return ok({ data: null, error: null }) }
        return ok({ data: one ? found[0] ?? null : found, error: null })
      },
    }
    return q
  }
  const mods = {
    "next/server": { NextResponse: { json: (body, init) => ({ body, status: init?.status ?? 200 }) }, after: (f) => { s.renders++; s.finish = f } },
    "@/infrastructure/supabase/server": { createClient: async () => ({ from, auth: { getUser: async () => ({ data: { user: { id: s.user, email: "a@b.c" } } }) } }) },
    "@/core/utils/security/media-runtime": { requireMediaRuntime: async () => "ffmpeg", MediaRuntimeUnavailableError: class extends Error {} },
    "@/core/utils/security/rate-limit": { checkRateLimit: () => ({ allowed: true }) },
    "@/core/services/beta-access": { hasBetaAccess: async () => true }, "@/core/utils/security/safe-fetch": { UnsafeUrlError: class extends Error {} },
    "@/core/services/timeline-render-job": { renderTimeline: async () => ({ url: "u", storageKey: "k" }), RenderError: class extends Error {} },
    "@/core/services/long-form-audio-store": { planTimelineAudio: async () => ({ issues: [], cues: [], mutedClipIds: [], manifest: [] }), videoClipFingerprint: () => s.print },
  }
  const module = { exports: {} }
  const real = { zod: null }
  s.ready = import("zod").then((z) => { real.zod = z; vm.runInNewContext(code, { module, exports: module.exports, require: (n) => mods[n] ?? real[n], console, Date, URL, AbortSignal, fetch: async () => { throw new Error("no network") } }) })
  s.press = async () => { await s.ready; return module.exports.POST({ json: async () => ({ timeline_id: timelineId }), url: "https://x/api", headers: { get: () => "" } }) }
  return s
}

test("pressed twice: both answers follow the one export, and it is made once", async () => {
  const s = server(), a = await s.press(), b = await s.press()
  assert.deepEqual([a.status, b.status], [202, 202]); assert.equal(a.body.job_id, b.body.job_id); assert.equal(s.jobs.length, 1); assert.equal(s.renders, 1)
  await s.finish(); assert.equal(s.jobs[0].status, "completed")
  const c = await s.press(); assert.equal(c.status, 202); assert.notEqual(c.body.job_id, a.body.job_id, "once it is done, asking again makes a new one")
})
test("the edit changed while it was being made: they are told, not handed the older video", async () => {
  for (const change of [(s) => { s.edited = "t2" }, (s) => { s.print = "p2" }]) {
    const s = server(); await s.press(); change(s)
    const b = await s.press(); assert.equal(b.status, 409); assert.match(b.body.error, /already rendering/); assert.equal(s.jobs.length, 1)
  }
})
test("nobody is handed another person's export, or one whose edit isn't recorded", async () => {
  const s = server(); await s.press(); s.user = "u2"; assert.equal((await s.press()).status, 409)
  const old = server({ manifest: false }); assert.equal((await old.press()).status, 202); assert.equal((await old.press()).status, 409)
})
test("the pages drop what they read before the export began", () => {
  const board = read("interface/components/music/MusicBoard.tsx")
  assert.match(board, /const asked = starts\.current\n\s+const job = await api\.exportState\(t\)/); assert.match(board, /asked % 2 \|\| asked !== starts\.current\) return/)
  assert.match(board, /starts\.current\+\+\n\s+setExport\(made, \{ \.\.\.NO_EXPORT, state: "working" \}\)\n\s+const failed = await api\.startExport\(made\).*\n\s+starts\.current\+\+/)
  assert.equal(read("interface/components/reels/ReelStudio.tsx").match(/restarts\.current\+\+/g).length, 2)
})
