import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { loadTs } from "./load-ts.mjs"

const memory = await loadTs("core/services/visio/memory.ts")
const { parseVisioCommand } = await loadTs("core/services/visio/command.ts")
const read = (said, context = {}) => JSON.parse(JSON.stringify(parseVisioCommand(said, "Visio", context)))
const src = (file) => readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8")
const USER = "11111111-1111-4111-8111-111111111111"

test("names are said the remembered way, and captions keep the real spelling", () => {
  const say = [{ word: "Siobhan", as: "shi-vawn" }, { word: "Ada", as: "Ay-da" }]
  assert.equal(memory.sayAsRemembered("Siobhan meets Ada. ADA's café, but Adams stays.", say), "shi-vawn meets Ay-da. Ay-da's café, but Adams stays.")
  const words = memory.spellAsWritten([{ word: "Shivawn,", start_sec: 0 }, { word: "meets", start_sec: 1 }, { word: "Ayda.", start_sec: 2 }], say)
  assert.deepEqual(words.map((w) => w.word), ["Siobhan,", "meets", "Ada."])
  assert.equal(words[2].start_sec, 2)
  assert.equal(memory.sayAsRemembered("Nothing to change", []), "Nothing to change")
})

test("pronunciations and captions are read safely from storage", () => {
  const m = memory.readMemory({ say: [{ word: "Zoë", as: "zo-ee" }, { word: "zoë", as: "dup" }, { word: "two words", as: "x" }, { word: "Ok", as: "<b>" }], captions: false }, USER)
  assert.deepEqual(JSON.parse(JSON.stringify(m.say)), [{ word: "Zoë", as: "zo-ee" }])
  assert.equal(m.captions, false)
  assert.equal(memory.readMemory({ captions: "yes" }, USER).captions, null)
  const next = memory.withPronunciation(m, { word: "ZOË", as: "zoh-ay" })
  assert.deepEqual(next.say.map((p) => p.as), ["zoh-ay"])
  assert.equal(memory.withoutPronunciation(next, "zoë").say.length, 0)
})

test("Visio reads pronunciation requests", () => {
  assert.deepEqual(read("say Siobhan as shi-vawn"), { kind: "memory", action: "pronounce", name: "Siobhan", as: "shi-vawn" })
  assert.deepEqual(read("Siobhan is pronounced shi-vawn"), { kind: "memory", action: "pronounce", name: "Siobhan", as: "shi-vawn" })
  assert.deepEqual(read("forget how to say Siobhan"), { kind: "memory", action: "unpronounce", name: "Siobhan" })
  assert.notEqual(read("say it louder").kind, "memory")
})

test("UGC requests can carry a unit limit; without one nothing changes", () => {
  assert.deepEqual(read("make three UGC ads for my ceramic mug for up to 10 units"), { kind: "ugc", prompt: "my ceramic mug", count: 3, limit: 10 })
  assert.deepEqual(read("make a ugc ad for my ceramic mug spending at most 4 units"), { kind: "ugc", prompt: "my ceramic mug", limit: 4 })
  assert.deepEqual(read("make three ugc ads for my ceramic mug"), { kind: "ugc", prompt: "my ceramic mug", count: 3 })
  assert.equal(read("make a UGC ad for my mug that keeps coffee hot").limit, undefined)
})

test("a film on screen makes a plain change go to its shot", () => {
  assert.deepEqual(read("her coat should be red", { revisableShots: 4 }), { kind: "revise", note: "Her coat should be red", shot: null })
  assert.deepEqual(read("in shot two, her coat should be red"), { kind: "revise", note: "Her coat should be red", shot: 2 })
})

test("UGC and film wiring: budgets reach every ad, are cleared after, and fixes wait for a yes", () => {
  const studio = src("interface/components/fast-video/FastVideoStudio.tsx")
  assert.match(studio, /\.\.\.\(campaignBudget\.current \? \{ visio_budget: campaignBudget\.current \} : \{\}\)/)
  assert.match(studio, /finally \{\n\s+campaignBudget\.current = null/)
  assert.match(studio, /data-units=\{remainingUnits\}/)
  const ugc = src("interface/components/visio/production-show.ts")
  assert.ok(ugc.indexOf("units > limit") < ugc.indexOf("startVisioBudget(limit)"), "the cost is checked before any budget starts")
  const film = src("interface/components/visio/film-revise.ts")
  assert.ok(film.indexOf("driver.apply(n)") > film.indexOf("async submit()"), "the fix is applied only after the yes")
  const reels = src("interface/components/reels/ReelStudio.tsx")
  assert.match(reels, /job: job\?\.status === "running"/, "a running job is saved with the reel")
  assert.match(src("app/dashboard/settings/page.tsx"), /VISIO_ENABLED && \(\n\s+<section id="memory"/)
})

test("the still check only ever asks; any failure lets the change go ahead", () => {
  const look = src("core/actions/visio-look.ts")
  assert.match(look, /catch \{\n\s+return go/)
  assert.match(look, /assertPublicHttpsUrl\(parsed\.data\.stillUrl\)/)
  const steps = src("interface/components/visio/reel-steps.ts")
  assert.match(steps, /Date\.now\(\) - asked\.at < 120_000/)
})
