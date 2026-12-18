import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { loadTs } from "./load-ts.mjs"

const memory = await loadTs("core/services/visio/memory.ts")
const job = await loadTs("core/services/visio/job.ts")
const { parseVisioCommand } = await loadTs("core/services/visio/command.ts")

const USER = "11111111-1111-4111-8111-111111111111"
const OTHER = "22222222-2222-4222-8222-222222222222"
const id = (n) => `${String(n).repeat(8)}-aaaa-4aaa-8aaa-aaaaaaaaaaaa`
const member = (n, name, user = USER) => ({ id: id(n), name, look: "A woman with short grey hair and a green coat", path: `${user}/${id(n)}.png`, savedAt: "2026-12-18" })
const read = (said, context = {}) => JSON.parse(JSON.stringify(parseVisioCommand(said, "Visio", context)))

test("memory keeps only well-formed cast in the creator's own folder", () => {
  const m = memory.readMemory({ cast: [member(1, "Ada"), member(2, "Bo", OTHER), { ...member(3, "Cy"), path: "../../x.png" }, member(4, "ada"), "junk", null], voice: "stefanie" }, USER)
  assert.deepEqual(m.cast.map((c) => c.name), ["Ada"])
  assert.equal(m.voice, "stefanie")
  assert.equal(memory.readMemory({ voice: "<script>" }, USER).voice, null)
  assert.deepEqual(JSON.parse(JSON.stringify(memory.readMemory(null, USER))), { cast: [], voice: null, captions: null, say: [] })
})

test("remembering a name again replaces it, newest first, and the old portrait is dropped", () => {
  let m = { cast: [member(1, "Ada"), member(2, "Bo")], voice: null }
  const r = memory.withMember(m, member(3, " ADA "))
  assert.deepEqual(r.memory.cast.map((c) => c.id), [id(3), id(2)])
  assert.deepEqual(r.dropped, [`${USER}/${id(1)}.png`])
  m = { cast: Array.from({ length: 12 }, (_, i) => member(i % 10, `N${i}`)), voice: null }
  const full = memory.withMember(m, member(9, "New"))
  assert.equal(full.memory.cast.length, 12)
  assert.equal(full.dropped.length, 1)
  const gone = memory.withoutMember({ cast: [member(1, "Ada")], voice: null }, "ada")
  assert.equal(gone.memory.cast.length, 0)
  assert.equal(gone.dropped.length, 1)
})

test("only real images are kept", () => {
  assert.equal(memory.imageKind(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])), "png")
  assert.equal(memory.imageKind(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), "jpg")
  assert.equal(memory.imageKind(new TextEncoder().encode("RIFF1234WEBPVP8 ")), "webp")
  assert.equal(memory.imageKind(new TextEncoder().encode("<html>hello</html>")), null)
})

test("a job is priced up front, and refused when it can't fit the limit", () => {
  const state = { portraits: 2, stills: 5, clips: 5, clipUnits: 5, exported: false }
  assert.equal(job.reelJobPlan(state).units, 12)
  const ok = job.reelJobQuestion(state, 12)
  assert.match(ok.question, /2 cast portraits, 5 stills, 5 clips \(5 video units\) and the export\. That's about 12 units, and I'll never go past 12\./)
  assert.match(job.reelJobQuestion(state, 11).problem, /about 12 units, more than your limit of 11/)
  assert.match(job.reelJobQuestion(state, null).problem, /Tell me a limit, like “finish my reel for up to 14 units”/)
  assert.match(job.reelJobQuestion(state, 50).problem, /up to 20 units/)
  assert.match(job.reelJobQuestion({ portraits: 0, stills: 0, clips: 0, clipUnits: 0, exported: true }, 5).problem, /already finished/)
  assert.match(job.reelJobQuestion({ portraits: 0, stills: 0, clips: 0, clipUnits: 0, exported: false }, 1).question, /the export\. That's about 0 units/)
})

test("Visio reads jobs with a limit in words or digits", () => {
  const cases = {
    "finish my reel for up to 12 units": 12, "Hey Visio, do the rest of the reel within ten units": 10, "make the whole reel, spend at most 8 units": 8,
    "complete my reel with a budget of 10 units": 10, "finish it for 10 units": 10, "finish my reel on your own for 9 units max": 9, "finish the reel": null,
  }
  for (const [said, limit] of Object.entries(cases)) assert.deepEqual(read(said), { kind: "reel_job", limit }, said)
  for (const said of ["make the reel", "finish the reel for banana units", "make a reel about a dog", "finish the sentence"]) assert.notEqual(read(said).kind, "reel_job", said)
})

test("Visio reads memory requests and leaves look-alikes alone", () => {
  assert.deepEqual(read("remember this cast"), { kind: "memory", action: "remember", name: null })
  assert.deepEqual(read("remember Ada"), { kind: "memory", action: "remember", name: "Ada" })
  assert.deepEqual(read("save mary jane to memory"), { kind: "memory", action: "remember", name: "Mary Jane" })
  assert.deepEqual(read("forget Ada"), { kind: "memory", action: "forget", name: "Ada" })
  for (const said of ["what do you remember?", "who do you remember", "show my memory", "what's in your memory"]) assert.deepEqual(read(said), { kind: "memory", action: "list", name: null }, said)
  for (const said of ["remember to export the reel", "save the reel", "forget it", "save Ada", "keep it warm"]) assert.notEqual(read(said).kind, "memory", said)
  // On the stills, a plain change is still a change to the picked shot.
  assert.equal(read("keep it warm", { revisableShots: 3 }).kind, "revise")
})

test("the budget is enforced in one database statement, before any allowance is reserved", () => {
  const sql = readFileSync(new URL("../src/infrastructure/supabase/migrations/0066_visio_memory_and_budgets.sql", import.meta.url), "utf8")
  assert.match(sql, /spent_units \+ p_units <= max_units/)
  assert.match(sql, /user_id = auth\.uid\(\) and expires_at > now\(\)/)
  assert.match(sql, /check \(spent_units >= 0 and spent_units <= max_units\)/)
  assert.doesNotMatch(sql, /visio_budgets_update|for update to authenticated/i)
  for (const file of ["core/actions/quick-image.ts", "core/actions/fast-video.ts"]) {
    const src = readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8")
    const spend = src.indexOf("spendFromBudget(supabase"), reserve = src.indexOf("reserveUsageQuota(supabase", spend)
    assert.ok(spend > 0 && reserve > spend, `${file} spends the budget before reserving`)
    assert.ok(src.slice(spend, reserve + 400).includes("returnToBudget"), `${file} gives the budget back when the allowance says no`)
  }
})
