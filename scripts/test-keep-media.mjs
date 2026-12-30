// Finished pictures and clips must end up in our own storage. Two pictures were lost because a failed
// copy was hidden and the provider's temporary link was kept for good (found 30 Dec 2026).
import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { loadTs } from "./load-ts.mjs"

const { copyToStorage, rescueTake, listUnsavedTakes, isTemporaryUrl, takeKind, LOST_AFTER_MS } = await loadTs("core/services/keep-media.ts")
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8")
const NOW = Date.parse("2026-12-30T12:00:00Z")
const TEMP = "https://tempfile.aiquickdraw.com/ggc/abc_17.png"
const png = (status = 200, type = "image/png", body = "picture") => new Response(status === 204 ? null : body, { status, headers: { "content-type": type } })
const quiet = async (fn) => { const { error } = console; const lines = []; console.error = (...a) => lines.push(a.join(" ")); try { return [await fn(), lines] } finally { console.error = error } }

/** One table and a bucket. `refuse` lists storage errors to give before accepting. */
function fakeDb(row, { refuse = [], beforeUpdate = null } = {}) {
  const files = new Map(), updates = [], uploads = []
  const db = {
    from: (table) => ({
      update(values) {
        const where = []
        const q = { eq: (k, v) => (where.push([k, v]), q), then: (ok) => {
          beforeUpdate?.(row)
          const hit = table === "shot_generations" ? where.every(([k, v]) => row?.[k] === v) : true
          if (hit) { updates.push({ table, values, where }); if (table === "shot_generations") Object.assign(row, values) }
          return Promise.resolve({ error: null }).then(ok)
        } }
        return q
      },
    }),
    storage: { from: () => ({
      upload: async (key, bytes, opts) => {
        uploads.push({ key, opts })
        if (refuse.length) return { error: { message: refuse.shift() } }
        if (files.has(key)) return { error: { message: "The resource already exists" } }
        files.set(key, bytes); return { error: null }
      },
      getPublicUrl: (key) => ({ data: { publicUrl: `https://db.example/storage/v1/object/public/renders/${key}` } }),
    }) },
  }
  return { db, files, updates, uploads }
}
/** Answers from a list; the last one repeats. A thrown Error is a dropped connection. */
function fetcher(...answers) {
  const calls = []
  const f = async (url) => { calls.push(url); const a = answers.length > 1 ? answers.shift() : answers[0]; const r = a(); if (r instanceof Error) throw r; return r }
  f.calls = calls
  return f
}
const input = { url: TEMP, userId: "u1", shotId: "s1", name: "t1", kind: "image" }
const wait = async () => {}

test("a good file is copied once, into the owner's folder", async () => {
  const { db, files, uploads } = fakeDb()
  const f = fetcher(() => png())
  const res = await copyToStorage(db, input, { fetcher: f, wait })
  assert.deepEqual(res, { ok: true, url: "https://db.example/storage/v1/object/public/renders/u1/shots/s1/t1.png" })
  assert.equal(f.calls.length, 1)
  assert.equal(files.get("u1/shots/s1/t1.png").toString(), "picture")
  assert.equal(uploads[0].opts.contentType, "image/png")
})

test("a dropped connection, a server error, an error page and an empty file are each tried again", async () => {
  for (const bad of [() => new Error("socket hang up"), () => png(503), () => png(200, "text/html"), () => png(200, "application/json"), () => png(200, "image/png", "")]) {
    const { db, files } = fakeDb()
    const res = await copyToStorage(db, input, { fetcher: fetcher(bad, () => png()), wait })
    assert.equal(res.ok, true)
    assert.equal(files.size, 1)
  }
})

test("when storage refuses, only the upload is repeated", async () => {
  const { db } = fakeDb(null, { refuse: ["timeout"] })
  const f = fetcher(() => png())
  assert.equal((await copyToStorage(db, input, { fetcher: f, wait })).ok, true)
  assert.equal(f.calls.length, 1)
})

test("a copy that keeps failing says why, and never stores an error page", async () => {
  const { db, files } = fakeDb()
  const [res, lines] = await quiet(() => copyToStorage(db, input, { fetcher: fetcher(() => png(200, "text/html")), wait }))
  assert.deepEqual(res, { ok: false, gone: false, reason: "download was text/html" })
  assert.equal(files.size, 0)
  assert.match(lines[0], /Media not saved \(image t1\): download was text\/html/)
  const [refused] = await quiet(() => copyToStorage(fakeDb(null, { refuse: ["too large", "too large", "too large"] }).db, input, { fetcher: fetcher(() => png()), wait }))
  assert.match(refused.reason, /storage refused 7 bytes: too large/)
})

test("two pages finishing the same take make one file", async () => {
  const { db, files } = fakeDb()
  const [a, b] = await Promise.all([1, 2].map(() => copyToStorage(db, input, { fetcher: fetcher(() => png()), wait })))
  assert.equal(a.url, b.url)
  assert.equal(files.size, 1)
})

test("file types: named by what arrived, and a clip without a type is an mp4", async () => {
  const cases = [["image/jpeg", "image", "jpg"], ["image/webp; charset=x", "image", "webp"], ["video/mp4", "video", "mp4"], ["application/octet-stream", "video", "mp4"], ["binary/octet-stream", "image", "png"]]
  for (const [type, kind, ext] of cases) {
    const res = await copyToStorage(fakeDb().db, { ...input, kind }, { fetcher: fetcher(() => png(200, type)), wait })
    assert.ok(res.url.endsWith(`/t1.${ext}`), `${type} → ${ext}`)
  }
})

test("a file that is already ours is left alone", async () => {
  const f = fetcher(() => png())
  const url = "https://db.example/storage/v1/object/public/renders/u1/x.png"
  assert.deepEqual(await copyToStorage(fakeDb().db, { ...input, url }, { fetcher: f }), { ok: true, url })
  assert.equal(f.calls.length, 0)
})

const row = (over = {}) => ({ id: "t1", output_url: TEMP, status: "completed", ...over })
const unsaved = (over = {}) => ({ id: "t1", shotId: "s1", userId: "u1", url: TEMP, createdAt: new Date(NOW - 60 * 60_000).toISOString(), parameters: { output_type: "image", model: "m" }, ...over })
const old = new Date(NOW - LOST_AFTER_MS - 60_000).toISOString()
const rescue = (db, take, f) => rescueTake(db, take, { fetcher: f, wait, now: NOW })

test("a later try saves the take and changes only its link", async () => {
  const r = row({ status: "approved" }), { db, updates } = fakeDb(r)
  const res = await rescue(db, unsaved(), fetcher(() => png()))
  assert.equal(res.state, "saved")
  assert.equal(r.output_url, res.url)
  assert.equal(r.status, "approved")
  assert.deepEqual(updates.map((u) => Object.keys(u.values)), [["output_url"]])
})

test("a file gone for over a day is marked lost, with the reason, and stops being the shot's pick", async () => {
  const r = row(), { db, updates } = fakeDb(r)
  const [res] = await quiet(() => rescue(db, unsaved({ createdAt: old }), fetcher(() => png(404, "application/json"))))
  assert.deepEqual(res, { state: "lost", url: null })
  assert.equal(r.status, "failed")
  assert.equal(r.output_url, null)
  assert.equal(r.parameters.model, "m", "the rest of the take is kept")
  assert.equal(r.parameters.lost_url, TEMP)
  assert.match(r.parameters.error, /This picture wasn't saved in time/)
  assert.deepEqual(updates[1], { table: "shots", values: { approved_take_id: null }, where: [["id", "s1"], ["approved_take_id", "t1"]] })
})

test("nothing is called lost while there is doubt", async () => {
  const cases = [
    ["new file, not found yet", unsaved(), () => png(404)],
    ["old, but the server is down", unsaved({ createdAt: old }), () => png(503)],
    ["old, but we were refused", unsaved({ createdAt: old }), () => png(403)],
    ["old, but the connection dropped", unsaved({ createdAt: old }), () => new Error("reset")],
    ["no usable date", unsaved({ createdAt: "" }), () => png(404)],
  ]
  for (const [name, take, answer] of cases) {
    const r = row(), { db, updates } = fakeDb(r)
    const [res] = await quiet(() => rescue(db, take, fetcher(answer)))
    assert.equal(res.state, "waiting", name)
    assert.equal(updates.length, 0, name)
    assert.equal(r.output_url, TEMP, name)
  }
})

test("a not-found followed by a dropped connection is not proof", async () => {
  const { db, updates } = fakeDb(row())
  const [res] = await quiet(() => rescue(db, unsaved({ createdAt: old }), fetcher(() => png(404), () => new Error("reset"))))
  assert.equal(res.state, "waiting")
  assert.equal(updates.length, 0)
})

test("a take saved by someone else meanwhile is not overwritten", async () => {
  const mine = "https://db.example/storage/v1/object/public/renders/u1/other.png"
  const r = row(), { db } = fakeDb(r, { beforeUpdate: (x) => { x.output_url = mine; x.status = "approved" } })
  await quiet(() => rescue(db, unsaved({ createdAt: old }), fetcher(() => png(404))))
  assert.equal(r.output_url, mine)
  assert.equal(r.status, "approved")
})

test("a rescue only reads from the providers' own file hosts", async () => {
  assert.ok(isTemporaryUrl(TEMP))
  for (const url of [null, "", "pending_generation", "http://tempfile.aiquickdraw.com/a.png", "https://aiquickdraw.com.evil.test/a", "https://evilaiquickdraw.com/a", "https://169.254.169.254/latest", "https://user@localhost/.aiquickdraw.com/", "https://db.example/storage/v1/object/public/renders/a.png"]) assert.equal(isTemporaryUrl(url), false, String(url))
  const f = fetcher(() => png())
  assert.equal((await rescue(fakeDb(row()).db, unsaved({ url: "https://169.254.169.254/x" }), f)).state, "waiting")
  assert.equal(f.calls.length, 0)
})

test("clips are recognised even without a file ending", () => {
  assert.equal(takeKind("https://tempfile.aiquickdraw.com/p/abc", null), "video")
  assert.equal(takeKind("https://x.aiquickdraw.com/a.mp4?x=1", null), "video")
  assert.equal(takeKind(TEMP, { output_type: "video" }), "video")
  assert.equal(takeKind(TEMP, null), "image")
})

test("the nightly list takes the owner from the project and skips other links", async () => {
  const shots = (user_id) => ({ scenes: { projects: { user_id } } })
  const rows = [
    { id: "a", shot_id: "s", output_url: TEMP, created_at: old, parameters: { user_id: "intruder" }, shots: shots("owner") },
    { id: "b", shot_id: "s", output_url: "https://evil.test/?https://x.aiquickdraw.com/", created_at: old, parameters: null, shots: shots("owner") },
    { id: "c", shot_id: "s", output_url: TEMP, created_at: old, parameters: null, shots: [{ scenes: [{ projects: [] }] }] },
  ]
  const q = { select: () => q, in: () => q, like: () => q, order: () => q, limit: async () => ({ data: rows, error: null }) }
  const list = await listUnsavedTakes({ from: () => q }, 25)
  assert.deepEqual(list.map((t) => [t.id, t.userId]), [["a", "owner"]])
  const broken = { ...q, limit: async () => ({ data: null, error: { message: "down" } }) }
  for (const k of ["select", "in", "like", "order"]) broken[k] = () => broken
  assert.deepEqual((await quiet(() => listUnsavedTakes({ from: () => broken }, 25)))[0], [])
})

test("every place that should try again does", () => {
  const generation = read("../src/core/actions/generation.ts")
  assert.ok(!generation.includes("persistRemoteMedia"), "no second, silent copy routine")
  assert.match(generation, /isTemporaryUrl\(option\.output_url\)\) \{\s+const rescue = await rescueTake\(/)
  assert.match(read("../src/app/api/usage/sweep/route.ts"), /listUnsavedTakes\(db, 25\)/)
  assert.match(read("../src/interface/components/shots/ShotList.tsx"), /useKeepUnsaved\(/)
  assert.match(read("../src/interface/components/media/MediaGallery.tsx"), /useKeepUnsaved\(unsavedIds/)
  assert.match(read("../src/app/dashboard/gallery/page.tsx"), /lost=\{result\.lost \|\| \[\]\}/)
})
