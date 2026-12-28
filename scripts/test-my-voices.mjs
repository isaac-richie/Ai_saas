// Voice Studio: describing, keeping, renaming, deleting and using a creator's own voices.
import test, { before } from "node:test"
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { readFileSync } from "node:fs"
import { PGlite } from "@electric-sql/pglite"
import { loadTs } from "./load-ts.mjs"

const D = await loadTs("core/services/speech/voice-design.ts")
const M = await loadTs("core/services/speech/my-voices.ts")
const { voiceTake } = await loadTs("core/services/speech/voice-studio.ts")
const { speak } = await loadTs("core/services/speech/speak.ts")
console.error = () => {}
const SAYS = D.VOICE_SAYS
const WORDS = "A calm British narrator, mid 40s, warm and slightly dry"

test("the sample is always 100 to 150 characters and opens with the creator's words", () => {
  const long = "The last train had gone. ".repeat(40)
  for (const s of ["", "Hi", "One night.", "The last train had gone. Then the station clock began to run backwards.", "a".repeat(99), "word ".repeat(19) + "abc", "b".repeat(100), "c".repeat(150), "d".repeat(151), "x ".repeat(74), long, "🌊".repeat(400), "夜の駅。".repeat(60), "  spaced \n\n out  ", "e".repeat(140) + " " + "f".repeat(50)]) {
    const n = Array.from(D.sampleText(s)).length
    assert.ok(n >= 100 && n <= 150, `${n} for ${s.slice(0, 20)}`)
  }
  for (let n = 0; n <= 200; n++) { const got = Array.from(D.sampleText("word ".repeat(60).slice(0, n))).length; assert.ok(got >= 100 && got <= 150, `${got} at ${n}`) }
  assert.match(D.sampleText("One night."), /^One night\. This is/)
  assert.match(D.sampleText("One night"), /^One night\. This is/)
  assert.ok(long.startsWith(D.sampleText(long)) && D.sampleText(long).endsWith("."))
})

test("real people are refused, ordinary descriptions are not", () => {
  for (const s of ["Sound like Morgan Freeman please", "a man who talks like Donald Trump", "Morgan Freeman's voice but younger", "clone my brother and his voice", "an impression of the president", "Sounds exactly like the actor Tom Hanks"]) assert.equal(D.namesSomeone(s), true, s)
  for (const s of [WORDS, "Sounds like a warm grandmother from Lagos", "A Nigerian accent, just like a village storyteller", "A man’s voice, deep and low"]) {
    assert.equal(D.namesSomeone(s), false, s)
  }
})

test("chips add, swap and remove their words without touching the creator's own", () => {
  let t = D.toggleWords("", "a woman’s voice")
  assert.equal(t, "A woman’s voice")
  t = D.toggleWords(t, "British accent"); assert.equal(t, "A woman’s voice, British accent")
  t = D.toggleWords(t, "a man’s voice"); assert.equal(t, "A man’s voice, British accent")
  t = D.toggleWords(t, "Nigerian accent"); assert.equal(t, "A man’s voice, Nigerian accent")
  t = D.toggleWords(t, "a man’s voice"); assert.equal(t, "Nigerian accent")
  assert.equal(D.toggleWords(t, "Nigerian accent"), "")
  assert.equal(D.toggleWords("Old sailor.", "deep and low"), "Old sailor. Deep and low")
  assert.equal(D.hasWords("a woman's voice", "a man’s voice"), false)
  assert.equal(D.hasWords("a woman's voice", "a woman’s voice"), true, "a typed straight quote counts")
  for (const g of D.VOICE_CHIPS) for (const w of g.words) for (const o of g.words) if (o !== w) assert.equal(D.hasWords(w, o), false, `${o} inside ${w}`)
})

test("only complete, bounded requests are accepted", () => {
  const ok = (c) => D.voiceCommand.safeParse(c).success
  const id = randomUUID()
  assert.equal(ok({ op: "design", description: WORDS, script: "" }), true)
  assert.equal(ok({ op: "design", description: "x".repeat(1000), script: "" }), true)
  for (const bad of [{ op: "design", description: "short", script: "" }, { op: "design", description: " ".repeat(40), script: "" }, { op: "design", description: "x".repeat(1001), script: "" }, { op: "design", description: WORDS, script: "", reference_audio: "x" }, { op: "save", design: id, voice: "g", name: "  " }, { op: "save", design: id, voice: "g", name: "n".repeat(33) }, { op: "delete", id: "1" }, { op: "clone" }, null]) assert.equal(ok(bad), false)
  assert.equal(D.voiceCommand.safeParse({ op: "design", description: "short", script: "" }).error.issues[0].message, SAYS.length)
  const take = { voice: id, text: "Here we go.", speed: 1, mode: "full" }
  assert.equal(voiceTake.safeParse(take).success, true)
  assert.equal(voiceTake.safeParse({ ...take, voice: "eleven-id" }).success, false, "a provider id is never accepted")
})

// ── On a real database, with a stand-in for ElevenLabs ──
const pg = new PGlite()
const sql = readFileSync(new URL("../src/infrastructure/supabase/migrations/0071_my_voices.sql", import.meta.url), "utf8")
const owner = randomUUID(), other = randomUUID()
before(async () => {
  await pg.exec("create role anon; create role authenticated; create role service_role; create schema auth; create table auth.users(id uuid primary key);")
  await pg.exec(sql); await pg.exec(sql)
  await pg.query("insert into auth.users values ($1),($2)", [owner, other])
})
function db(broken = {}) {
  const from = (name) => {
    const args = [], where = []; let head = `select * from ${name}`, tail = "", kind = "select"
    const arg = (v) => (args.push(v), `$${args.length}`)
    const q = {
      select: () => q, order: (k, o) => ((tail = ` order by ${k} ${o?.ascending === false ? "desc" : "asc"}`), q),
      eq: (k, v) => (where.push(`${k} = ${arg(v)}`), q),
      insert: (r) => ((kind = "insert"), (head = `insert into ${name}(${Object.keys(r)}) values (${Object.values(r).map(arg)})`), (tail = " returning *"), q),
      update: (r) => ((kind = "update"), (head = `update ${name} set ${Object.entries(r).map(([k, v]) => `${k} = ${arg(v)}`)}`), (tail = " returning *"), q),
      delete: () => ((kind = "delete"), (head = `delete from ${name}`), q),
      then: (ok, no) => (broken[`${kind} ${name}`] ? Promise.resolve({ data: null, error: broken[`${kind} ${name}`] }) : pg.query(head + (where.length ? ` where ${where.join(" and ")}` : "") + tail, args).then((r) => ({ data: r.rows, error: null }), (e) => ({ data: null, error: { code: e.code, message: e.message } }))).then(ok, no),
    }
    return q
  }
  const rpc = async (f, p) => pg.query(`select ${f}(${Object.keys(p).map((k, i) => `${k} => $${i + 1}`)}) as r`, Object.values(p)).then((r) => ({ data: r.rows[0].r, error: null }), (e) => ({ data: null, error: { code: e.code, message: e.message } }))
  return { from, rpc }
}
/** `answers` replaces a reply by "METHOD path". */
function service(answers = {}, broken) {
  const calls = []; let n = 0
  const fetcher = async (url, init) => {
    const path = new URL(url).pathname.replace("/v1/", ""), key = `${init.method} ${path.replace(/^voices\/.*/, "voices")}`
    calls.push({ key, path, body: init.body ? JSON.parse(init.body) : null })
    if (answers[key]) return answers[key]()
    if (key === "POST text-to-voice/design") return Response.json({ text: "t", previews: [1, 2, 3].map(() => ({ audio_base_64: "AAAA", generated_voice_id: `g-${randomUUID()}`, media_type: "audio/mpeg", duration_secs: 7.5, language: "en" })) })
    if (key === "POST text-to-voice") return Response.json({ voice_id: `v-${++n}-${randomUUID()}` })
    return Response.json({ status: "ok" })
  }
  return { db: db(broken), key: "k", check: async () => "ok", fetcher, calls }
}
const run = (d, who, c) => M.runVoiceCommand(d, who, c)
const design = async (d, who = owner) => (await run(d, who, { op: "design", description: WORDS, script: "One night." })).data
const count = async (t) => Number((await pg.query(`select count(*) from ${t}`)).rows[0].count)
const refuse = (status, body) => () => new Response(body, { status })

test("describe, save, list, use, rename and delete one voice", async () => {
  const d = service()
  const made = await design(d)
  assert.equal(made.voices.length, 3)
  assert.deepEqual(d.calls[0].body, { voice_description: WORDS, model_id: "eleven_ttv_v4", text: made.text }, "our own short sample, never auto text")
  const saved = (await run(d, owner, { op: "save", design: made.design, voice: made.voices[1].id, name: "Ada" })).data
  assert.deepEqual([saved.name, saved.description], ["Ada", WORDS])
  assert.deepEqual(d.calls[1].body, { voice_name: "Ada", voice_description: WORDS, generated_voice_id: made.voices[1].id })
  assert.deepEqual(await M.myVoices(d, owner), { voices: [saved], canCreate: true })
  assert.deepEqual(await M.myVoices(d, other), { voices: [], canCreate: true })
  const use = await M.voiceToSpeak(d, owner, saved.id)
  assert.match(use.eleven, /^v-1-/)
  assert.equal(await M.voiceToSpeak(d, owner, "kevin"), "kevin")
  assert.equal(await M.voiceToSpeak(null, owner, "kevin"), "kevin")
  // Nobody else can use, rename, delete or save it.
  assert.equal(await M.voiceToSpeak(d, other, saved.id), null)
  assert.equal((await run(d, other, { op: "rename", id: saved.id, name: "Mine" })).status, 404)
  assert.equal((await run(d, other, { op: "delete", id: saved.id })).status, 404)
  assert.equal((await run(d, other, { op: "save", design: made.design, voice: made.voices[0].id, name: "Mine" })).problem, SAYS.expired)
  assert.equal((await run(d, owner, { op: "save", design: made.design, voice: "someone-elses", name: "X" })).problem, SAYS.expired)
  assert.equal((await run(d, owner, { op: "save", design: made.design, voice: made.voices[1].id, name: "Again" })).problem, SAYS.saved)
  assert.equal(d.calls.length, 2, "refusals never reach the voice service")
  assert.equal((await run(d, owner, { op: "rename", id: saved.id, name: "Ngozi" })).data.name, "Ngozi")
  assert.deepEqual((await run(d, owner, { op: "delete", id: saved.id })).data, { id: saved.id })
  assert.equal(d.calls.at(-1).path, `voices/${use.eleven}`)
  assert.equal(await M.voiceToSpeak(d, owner, saved.id), null)
})

test("blocked, unchecked and unprepared requests spend nothing", async () => {
  const say = async (d, description = WORDS, script = "") => (await run(d, owner, { op: "design", description, script })).problem
  const d = service()
  assert.equal(await say(d, "Sound like Morgan Freeman, slow and wise"), SAYS.person)
  assert.equal(await say({ ...d, check: async () => "person" }), SAYS.person)
  assert.equal(await say({ ...d, check: async () => "unsafe" }), SAYS.unsafe)
  assert.equal(await say(d, "a sexual voice of a teen, breathy"), SAYS.unsafe)
  assert.equal(await say({ ...d, check: async () => { throw new Error("down") } }), SAYS.unchecked)
  assert.equal(await say(null), SAYS.off)
  assert.equal(await say({ ...d, db: db({ "insert voice_designs": { code: "PGRST205", message: "no table" } }) }), SAYS.off)
  assert.equal(d.calls.length, 0)
  assert.deepEqual(await M.myVoices({ ...d, db: db({ "select user_voices": { code: "PGRST205", message: "no table" } }) }, owner), { voices: [], canCreate: false })
  await assert.rejects(M.myVoices({ ...d, db: db({ "select user_voices": { code: "500", message: "down" } }) }, owner))
})

test("each failure while making voices has its own plain message", async () => {
  for (const [answer, message] of [[refuse(402, "x"), SAYS.busy], [refuse(429, "x"), SAYS.busy], [refuse(400, "blocked"), SAYS.refused], [refuse(422, "x"), SAYS.refused], [refuse(401, "bad key"), SAYS.failed], [refuse(500, "x"), SAYS.failed], [() => Response.json({ previews: [] }), SAYS.failed], [() => { throw new Error("timeout") }, SAYS.failed]])
    assert.equal((await run(service({ "POST text-to-voice/design": answer }), owner, { op: "design", description: WORDS, script: "" })).problem, message)
})

test("a save that fails leaves nothing behind, and can be tried again", async () => {
  for (const [answer, message] of [[refuse(400, '{"detail":{"status":"voice_limit_reached","message":"You have reached your maximum amount of custom voices"}}'), SAYS.full], [refuse(404, "x"), SAYS.expired], [refuse(500, "x"), SAYS.unsaved], [() => Response.json({}), SAYS.unsaved]]) {
    const made = await design(service())
    const save = { op: "save", design: made.design, voice: made.voices[0].id, name: "Ada" }
    assert.equal((await run(service({ "POST text-to-voice": answer }), owner, save)).problem, message)
    assert.equal(await count("user_voices"), 0)
  }
  // Our database failing after the service saved it: the stray voice is removed there too.
  const made = await design(service())
  const save = { op: "save", design: made.design, voice: made.voices[0].id, name: "Ada" }
  const d = service({}, { "update user_voices": { code: "x", message: "down" } })
  assert.equal((await run(d, owner, save)).problem, SAYS.unsaved)
  assert.deepEqual(d.calls.map((c) => c.key), ["POST text-to-voice", "DELETE voices"])
  const good = service(), kept = (await run(good, owner, save)).data
  assert.equal(kept.name, "Ada")
  // Deleting: a voice already gone at the service still leaves the list; any other failure keeps it.
  assert.equal((await run(service({ "DELETE voices": refuse(500, "x") }), owner, { op: "delete", id: kept.id })).status, 502)
  assert.equal(await count("user_voices"), 1)
  assert.ok("data" in (await run(service({ "DELETE voices": refuse(400, '{"detail":{"status":"voice_does_not_exist"}}') }), owner, { op: "delete", id: kept.id })))
  assert.equal(await count("user_voices"), 0)
})

test("ten voices each, even when saves arrive together; a stuck save frees its place", async () => {
  const d = service(), tries = await Promise.all([1, 2, 3, 4].map(() => design(d)))
  const all = tries.flatMap((t) => t.voices.map((v) => ({ op: "save", design: t.design, voice: v.id, name: "V" })))
  const got = await Promise.all(all.map((c) => run(d, owner, c)))
  assert.equal(got.filter((r) => "data" in r).length, 10)
  assert.deepEqual([...new Set(got.filter((r) => "problem" in r).map((r) => r.problem))], [SAYS.limit])
  const [first] = (await M.myVoices(d, owner)).voices
  await pg.query("update user_voices set provider_voice_id = null, created_at = now() - interval '11 minutes' where id = $1", [first.id])
  assert.equal((await M.myVoices(d, owner)).voices.length, 9)
  const spare = all[got.findIndex((r) => "problem" in r)]
  assert.ok("data" in (await run(d, owner, spare)))
})

test("the browser can't read or write these tables, or hold a place", async () => {
  for (const role of ["anon", "authenticated"]) {
    await pg.exec(`set role ${role}`)
    for (const q of ["select * from user_voices", "select * from voice_designs", "delete from user_voices", `select reserve_user_voice('${owner}','${owner}','x','y',10)`]) await assert.rejects(pg.query(q), /permission denied/)
    await pg.exec("reset role")
  }
})

test("a creator's own voice speaks as itself, and never borrows a stand-in", async () => {
  const calls = [], voice = { eleven: "mine" }, ask = { text: "Hi.", voice, style: "narration" }
  await speak(ask, { elevenKey: "k", openAiKey: "o", fetcher: async (url) => (calls.push(url), new Response(new Uint8Array([1]))), backup: async () => assert.fail("no") })
  assert.match(calls[0], /text-to-speech\/mine\?/)
  await assert.rejects(speak(ask, { elevenKey: "k", openAiKey: "o", fetcher: refuse(500, "x"), backup: async () => assert.fail("no stand-in") }), { status: 500 })
})
