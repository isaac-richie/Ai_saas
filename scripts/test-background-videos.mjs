// Quick videos finish on the server: the provider's callback, an open page or the nightly sweep can each do it.
import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { loadTs } from "./load-ts.mjs"

const { finishBackgroundTake, findBackgroundTake, listBackgroundTakes, BACKGROUND_GIVE_UP_MS } = await loadTs("core/services/background-takes.ts")
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8")
const NOW = Date.parse("2026-12-15T12:00:00Z")

/** A tiny stand-in for Supabase: one table, plus storage that refuses to overwrite. */
function fakeDb(rows) {
  const files = new Map()
  const dig = (row, path) => {
    if (path.startsWith("parameters->>")) { const v = row.parameters[path.slice(13)]; return v === undefined ? undefined : String(v) }
    if (path === "shots.scenes.projects.user_id") return row.shots.scenes.projects.user_id
    return row[path]
  }
  const query = (patch) => {
    const filters = []
    const q = {
      eq: (k, v) => (filters.push((r) => dig(r, k) === v), q), gte: (k, v) => (filters.push((r) => r[k] >= v), q), lt: (k, v) => (filters.push((r) => r[k] < v), q),
      select: () => q, order: () => q, limit: () => q,
      then: (ok) => { const hit = rows.filter((r) => filters.every((f) => f(r))); if (patch) hit.forEach((r) => Object.assign(r, patch)); return Promise.resolve({ data: structuredClone(hit), error: null }).then(ok) },
    }
    return q
  }
  return { files, from: () => ({ select: () => query(), update: (patch) => query(patch) }), storage: { from: () => ({
    upload: async (key, bytes) => { if (files.has(key)) return { error: { message: "The resource already exists" } }; files.set(key, bytes.length); return { error: null } },
    getPublicUrl: (key) => ({ data: { publicUrl: `https://db.example/storage/v1/object/public/renders/${key}` } }),
  }) } }
}
const row = (extra = {}, params = {}) => ({ id: "t1", status: "processing", output_url: null, created_at: "2026-12-15T11:57:00Z", parameters: { task_id: "task_123456", background: true, output_type: "video", ...params }, shots: { name: "A woman running", scenes: { projects: { user_id: "owner" } } }, ...extra })
const run = async (rows, result, now = NOW) => {
  const db = fakeDb(rows), settled = []
  const deps = { db, now, checkStatus: async () => result, settle: async (...args) => { settled.push(args) } }
  const take = await findBackgroundTake(db, "task_123456")
  return { db, settled, take, deps, outcome: await finishBackgroundTake(take, deps) }
}
globalThis.fetch = async (url) => new Response(String(url).includes("gone") ? null : "video-bytes", { status: String(url).includes("gone") ? 404 : 200 })
const done = { status: "completed", content_type: "video", url: "https://kie.example/a.mp4" }

test("a finished video is saved, charged once, and shown in My videos", async () => {
  const rows = [row()]
  const { outcome, settled, db } = await run(rows, done)
  assert.equal(outcome.status, "completed")
  assert.ok(outcome.changed)
  assert.match(rows[0].output_url, /renders\/owner\/fast-video\/task_123456\/video\.mp4$/)
  assert.equal(rows[0].status, "completed")
  assert.deepEqual(settled, [["owner", "task_123456", true]])
  assert.equal(db.files.size, 1)
})

test("the callback and the open page arriving together keep one file and one result", async () => {
  const rows = [row()], db = fakeDb(rows)
  const deps = { db, now: NOW, checkStatus: async () => done, settle: async () => {} }
  const take = await findBackgroundTake(db, "task_123456")
  const both = await Promise.all([finishBackgroundTake(take, deps), finishBackgroundTake(take, deps)])
  assert.deepEqual(both.map((o) => o.status), ["completed", "completed"])
  assert.equal(both.filter((o) => o.changed).length, 1)
  assert.equal(new Set(both.map((o) => o.url)).size, 1)
  assert.equal(db.files.size, 1)
})

test("a failed video is refunded with its reason; a network blip is not a failure", async () => {
  const rows = [row()]
  const failed = await run(rows, { status: "failed", error: "Unsafe content", content_type: "video" })
  assert.equal(failed.outcome.status, "failed")
  assert.deepEqual(failed.settled, [["owner", "task_123456", false]])
  assert.ok(rows[0].parameters.error && rows[0].parameters.task_id === "task_123456")
  const blip = await run([row()], { status: "failed", transient: true, content_type: "video" })
  assert.equal(blip.outcome.status, "processing")
  assert.deepEqual(blip.settled, [])
})

test("a video whose file can't be saved yet keeps waiting instead of being lost", async () => {
  const rows = [row()]
  const { outcome } = await run(rows, { ...done, url: "https://kie.example/gone.mp4" })
  assert.equal(outcome.status, "processing")
  assert.equal(rows[0].status, "processing")
})

test("lost and never-ending videos stop and are refunded", async () => {
  const lost = { status: "processing", content_type: "video", debug: { stateRaw: "recordInfo_pending" } }
  assert.equal((await run([row()], lost)).outcome.status, "processing", "3 minutes is too soon")
  assert.equal((await run([row()], lost, NOW + 10 * 60_000)).outcome.status, "failed")
  const slow = { status: "processing", content_type: "video", debug: { stateRaw: "generating" } }
  assert.equal((await run([row()], slow, NOW + 60 * 60_000)).outcome.status, "processing")
  const over = await run([row()], slow, NOW + BACKGROUND_GIVE_UP_MS)
  assert.equal(over.outcome.status, "failed")
  assert.deepEqual(over.settled, [["owner", "task_123456", false]])
})

test("the owner comes from the project, and other people's videos are never listed", async () => {
  const rows = [row({}, { user_id: "someone-else" }), row({ id: "t2", shots: { name: "x", scenes: { projects: { user_id: "other" } } } }, { task_id: "task_abcdef" })]
  const db = fakeDb(rows)
  assert.equal((await findBackgroundTake(db, "task_123456")).userId, "owner")
  assert.equal(await findBackgroundTake(db, "task_abcdef", "owner"), null)
  assert.equal(await findBackgroundTake(db, "x' or 1=1"), null)
  assert.deepEqual((await listBackgroundTakes(db, "owner", new Date(NOW - 86_400_000))).map((t) => t.id), ["t1"])
})

test("the callback trusts only the task id, and only Create opts in", () => {
  const callback = read("../src/app/api/kie/callback/route.ts")
  assert.match(callback, /TASK_ID_PATTERN\.test\(taskId\)/)
  assert.doesNotMatch(callback, /resultJson|resultUrls|data\?\.state/)
  assert.match(read("../src/interface/components/fast-video/FastVideoStudio.tsx"), /save_to_gallery: true/)
  assert.doesNotMatch(read("../src/interface/components/reels/ReelStudio.tsx"), /save_to_gallery/)
  assert.match(read("../src/core/services/kie-callback.ts"), /VERCEL_ENV !== "production"/)
  assert.match(read("../src/core/actions/fast-video.ts"), /callback_url: payload\.settings\.save_to_gallery \? await kieCallbackUrl\(\)/)
})
