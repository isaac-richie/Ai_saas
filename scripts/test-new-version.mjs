import test from "node:test"
import assert from "node:assert/strict"
import { loadTs } from "./load-ts.mjs"

const { VersionWatch, liveBuild } = await loadTs("interface/lib/new-version.ts")
const MIN = 60_000
const watching = (mine, answer) => {
  const state = { now: 0, asked: 0, answer }
  state.watch = new VersionWatch(mine, async () => { state.asked++; if (state.answer instanceof Error) throw state.answer; return state.answer }, () => state.now)
  return state
}

test("an open tab hears about a newer version, and only then", async () => {
  const s = watching("a", "a")
  assert.equal(await s.watch.check(), false)
  s.now = 5 * MIN; s.answer = "b"
  assert.equal(await s.watch.check(), true)
})

test("no message when the answer can't be trusted", async () => {
  for (const answer of ["", undefined, new Error("offline")]) assert.equal(await watching("a", answer).watch.check(), false)
  const local = watching("", "b")
  assert.equal(await local.watch.check(), false)
  assert.equal(local.asked, 0, "a local copy has no version and never asks")
})

test("a failed check doesn't stop later ones", async () => {
  const s = watching("a", new Error("offline"))
  await s.watch.check()
  s.now = 2 * MIN; s.answer = "b"
  assert.equal(await s.watch.check(), true)
})

test("switching tabs quickly doesn't ask over and over", async () => {
  const s = watching("a", "a")
  await Promise.all([s.watch.check(), s.watch.check()])
  s.now = 30_000; await s.watch.check()
  assert.equal(s.asked, 1)
  s.now = MIN; await s.watch.check()
  assert.equal(s.asked, 2)
})

test("closing the message quiets it for an hour, not for good", async () => {
  const s = watching("a", "b")
  assert.equal(await s.watch.check(), true)
  s.watch.dismissed()
  s.now = 30 * MIN; assert.equal(await s.watch.check(), false)
  s.now = 61 * MIN; assert.equal(await s.watch.check(), true)
})

test("the live version is read safely", async (t) => {
  const reply = (body, status = 200) => t.mock.method(globalThis, "fetch", async () => new Response(body, { status }))
  reply('{"build":"b"}'); assert.equal(await liveBuild(), "b")
  reply('{"build":5}'); assert.equal(await liveBuild(), "")
  reply("null"); assert.equal(await liveBuild(), "")
  reply("busy", 503); assert.equal(await liveBuild(), "")
})
