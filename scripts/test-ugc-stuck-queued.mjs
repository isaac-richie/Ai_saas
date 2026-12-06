// UGC ads stuck on "Queued" (bug report, 5 Dec 2026): an ad whose start request never came back
// had no task id, so nothing polled it and Retry stayed disabled for ever.
import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import ts from "typescript"

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8")
const model = read("../src/interface/components/fast-video/fast-video-studio.model.ts")
const studio = read("../src/interface/components/fast-video/FastVideoStudio.tsx")

// Run just the recovery rule, without the model's imports.
const start = model.indexOf("export const INTERRUPTED_START_MESSAGE")
const end = model.indexOf("export function mapCampaignRowToItems")
const js = ts.transpileModule(model.slice(start, end).replace(/export /g, ""), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText
const { recoverInterruptedItems, INTERRUPTED_START_MESSAGE } = new Function(`${js}; return { recoverInterruptedItems, INTERRUPTED_START_MESSAGE }`)()

const item = (over) => ({ id: "a", status: "queued", taskId: null, error: null, ...over })

test("a queued ad with no task id becomes failed, so Retry works", () => {
  const [out] = recoverInterruptedItems([item()])
  assert.equal(out.status, "failed")
  assert.equal(out.error, INTERRUPTED_START_MESSAGE)
})

test("a queued ad that did get a task id is polled like a rendering one", () => {
  const [out] = recoverInterruptedItems([item({ taskId: "kie-1" })])
  assert.equal(out.status, "processing")
  assert.equal(out.taskId, "kie-1")
})

test("other ads are left exactly as they were", () => {
  for (const status of ["planned", "processing", "completed", "failed"]) {
    const input = item({ status, taskId: status === "processing" ? "t" : null })
    assert.deepEqual(recoverInterruptedItems([input])[0], input, status)
  }
})

test("the message does not promise a refund for a render that may have run", () => {
  assert.match(INTERRUPTED_START_MESSAGE, /Press Retry/)
  assert.doesNotMatch(INTERRUPTED_START_MESSAGE, /nothing was charged/i)
})

test("both ways of loading ads apply the recovery", () => {
  assert.match(model, /return recoverInterruptedItems\(row\.items\.map\(/)
  assert.match(studio, /setCampaignItems\(recoverInterruptedItems\(parsed\.campaignItems\)\)/)
})

test("a start request that throws marks the ad failed instead of leaving it queued", () => {
  const body = studio.slice(studio.indexOf("const startCampaignItemGeneration"), studio.indexOf("const handleGenerateCampaign"))
  assert.match(body, /try \{\s+res = await generateFastVideo\(/)
  assert.match(body, /\} catch \{\s+updateCampaignItem\(item\.id, \{ status: "failed", error: INTERRUPTED_START_MESSAGE \}\)/)
})
