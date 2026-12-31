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

test("saved brand survives cast and pronunciation edits, rejecting broken or private fields", () => {
  const brand = {product:"Tea", palette:"Amber", audience:"Runners", tone:"Warm", avoid:"Health claims"}
  const m = memory.readMemory({brand,cast:[member(1,"A")]},USER)
  assert.deepEqual(memory.withPronunciation(m,{word:"Tea",as:"Tee"}).brand,brand)
  assert.deepEqual(memory.withMember(m,member(2,"B")).memory.brand,brand)
  for (const product of [" ", "a".repeat(121), "https://example.org", "a@example.org", "123456789", true]) {
    assert.equal(memory.readMemory({brand:{...brand,product}},USER).brand,undefined)
  }
})

test("review caps cover only the approved stage and never include implicit animation", () => {
  for(let images=1;images<=20;images++){
    const s={portraits:1,stills:images-1,clips:10,clipUnits:10,exported:false,review:true}
    assert.match(job.reelJobQuestion(s,images).question,/stop for your approval/)
    assert.ok(job.reelJobQuestion(s,images-1).problem)
    assert.ok(job.reelJobQuestion({...s,review:false},images).problem)
  }
  assert.equal(job.reviewStop("stills",true),null)
  for(const step of ["clips","export"]){
    assert.equal(job.reviewStop(step,false),null)
    assert.ok(job.reviewStop(step,true))
  }
  assert.match(job.reelAdvice({portraits:0,stills:3,clips:2,clipUnits:2,exported:false}),/save up to 3/)
})

test("a lost submission cannot silently restart or discard the earlier take", async () => {
  const flow=await loadTs("interface/components/reels/reel-flow.ts")
  const original="https://example.org/take"
  const saved=flow.sanitizeRuns([{still:{status:"working",budgeted:true},clip:{status:"working",previous:original}}])[0]
  assert.equal(saved.still.status,"failed")
  assert.equal(saved.clip.url,original)
  assert.equal(flow.replacementFailure(original,"Failed").url,original)
  assert.equal(flow.replacementFailure(null,"Failed").status,"failed")
  const active=flow.sanitizeRuns([{clip:{status:"working",budgeted:true,taskId:"task"}}])[0]
  assert.equal(active.clip.budgeted,true)
})

test("only an ordinary failed clip can auto-retry once", async () => {
  const flow=await loadTs("interface/components/reels/reel-flow.ts")
  const failed={status:"failed",attempts:1}
  assert.equal(flow.shouldRetryClip(failed),true)
  assert.equal(flow.shouldRetryClip({...failed,budgeted:true}),false)
  assert.equal(flow.shouldRetryClip({...failed,previous:"original"}),false)
  assert.equal(flow.shouldRetryClip({...failed,attempts:2}),false)
})
