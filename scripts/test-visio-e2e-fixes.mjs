import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { loadTs } from "./load-ts.mjs"

const { parseVisioCommand, VISIO_PLACES } = await loadTs("core/services/visio/command.ts")
const outcome = await loadTs("interface/components/visio/outcome.ts")
const read = (said, context = {}) => JSON.parse(JSON.stringify(parseVisioCommand(said, "Visio", context)))
const src = (file) => readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8")

test("Visio opens pages by name", () => {
  const cases = {
    "open mimic": "mimic", "Visio, go to my videos": "videos", "take me to scene studio": "studio", "open the editor": "editor",
    "open film": "film", "go to the reels page": "reels", "show me my projects": "projects", "open settings": "settings",
    "open my last video": "videos", "go back to home": "home", "open downloads": "downloads", "switch to create": "create",
  }
  for (const [said, place] of Object.entries(cases)) assert.deepEqual(read(said), { kind: "open", place }, said)
  for (const place of Object.values(VISIO_PLACES)) assert.match(place.path, /^\/dashboard/)
})

test("opening is only for page names, not new work or memory", () => {
  assert.notEqual(read("show me a cat on a beach").kind, "open")
  assert.notEqual(read("open the door slowly in shot two", { revisableShots: 3 }).kind, "open")
  assert.equal(read("open memory").kind, "memory")
  assert.equal(read("open takes").kind, "continue")
  assert.equal(read("make a fast video of a woman running").kind, "fast_video")
})

test("server and network jargon is never read out", () => {
  const plain = outcome.plainProblem
  for (const raw of ["An unexpected response was received from the server.", "Failed to fetch", "TypeError: NetworkError when attempting to fetch resource.", "500 Internal Server Error", "An error occurred in the Server Components render. digest: 123"]) {
    assert.match(plain(raw), /couldn’t reach the server/i, raw)
  }
  assert.equal(plain("You don't have enough units for this."), "You don't have enough units for this.")
  assert.ok(plain("x".repeat(500)).length <= 240)
})

test("a plan's outcome is watched: done, a new page error, or still going", async () => {
  const alerts = []
  globalThis.document = { querySelectorAll: () => alerts.map((text) => ({ textContent: text, closest: () => null, getClientRects: () => [1] })) }
  const stage = { ready: async () => {} }
  let ready = false
  setTimeout(() => { ready = true }, 30)
  assert.deepEqual(await outcome.awaitOutcome(stage, { before: new Set(), done: () => ready, timeoutMs: 2000, every: 10 }), { ok: true })
  alerts.push("Old problem")
  const before = outcome.pageAlerts()
  setTimeout(() => alerts.push("Couldn't reach the Director. Check your connection and try again."), 30)
  const failed = await outcome.awaitOutcome(stage, { before, done: () => false, timeoutMs: 2000, every: 10 })
  assert.equal(failed.ok, false)
  assert.match(failed.reason, /Director/)
  assert.deepEqual(await outcome.awaitOutcome(stage, { before: outcome.pageAlerts(), done: () => false, timeoutMs: 40, every: 10 }), { ok: "slow" })
  assert.equal((await outcome.awaitOutcome(stage, { before: new Set(["x"]), done: () => false, failed: () => "The crew paused.", timeoutMs: 500, every: 10 })).reason, "The crew paused.")
  let stopped = false
  const stopping = { ready: async () => { if (stopped) throw new Error("stopped") } }
  setTimeout(() => { stopped = true }, 30)
  await assert.rejects(outcome.awaitOutcome(stopping, { before: outcome.pageAlerts(), done: () => false, timeoutMs: 5000, every: 10 }), /stopped/)
  delete globalThis.document
})

test("reels, film and ad plans report their real result", () => {
  const studio = src("interface/components/visio/studio-show.ts")
  assert.match(studio, /awaitOutcome\(stage, \{ before, timeoutMs: 3 \* 60_000, done: \(\) => root\(\)\?\.dataset\.reelReady === "true" \}\)/)
  assert.doesNotMatch(studio, /I’ve requested the plan/)
  const production = src("interface/components/visio/production-show.ts")
  assert.match(production, /if \(kind === "film"\) return followFilm\(stage, before, filmBefore\)/)
  assert.match(production, /return followAds\(stage, kind, before, limit\)/)
  assert.doesNotMatch(production, /I requested planning/)
  const desk = src("interface/components/fast-video/ProductionDesk.tsx")
  assert.match(desk, /data-film-desk data-film-id=\{selectedRevision\?\.id \?\? ""\} data-film-status=\{selectedRevision\?\.status \?\? ""\}/)
  assert.match(src("interface/components/visio/VisioAgent.tsx"), /known \? plainProblem\(error\.message\)/)
})

test("the memory page follows changes Visio makes by voice", () => {
  assert.match(src("interface/components/settings/VisioMemoryCard.tsx"), /return onMemoryChange\(\(view\) => \{ setMemory\(view\); setProblem\(null\) \}\)/)
  const steps = src("interface/components/visio/reel-steps.ts")
  assert.equal(steps.match(/announceMemory\(done\.data\)/g)?.length, 3)
  assert.match(src("interface/components/reels/ReelStudio.tsx"), /announceMemory\(r\.data\)/)
})

test("asking for another studio's button says where it is", () => {
  const c = src("interface/components/visio/continuation.ts")
  assert.match(c, /That’s in Mimic\. Say “open Mimic”/)
  assert.match(c, /Say “open the editor”/)
  assert.match(src("interface/components/visio/VisioDock.tsx"), /\(path\) => router\.push\(path\)/)
})

test("error pop-ups count as a failed step, and a UGC plan that ends empty is reported", () => {
  assert.match(src("interface/components/visio/outcome.ts"), /'\[role="alert"\], \[data-sonner-toast\]\[data-type="error"\]'/)
  assert.match(src("interface/components/fast-video/FastVideoStudio.tsx"), /disabled=\{isPlanningCampaign\}\n\s+aria-busy=\{isPlanningCampaign\}/)
  const production = src("interface/components/visio/production-show.ts")
  assert.match(production, /The plan didn’t come back\. Check the page, then try again\./)
  assert.match(production, /failed: stalled \}\)/)
})
