// Music Video: how a song is cut, what is charged, and that nothing is started twice, lost or left unpaid.
// The engine runs against a real Postgres (PGlite) with the real migration; only the providers are pretend.
import test, { before } from "node:test"
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { existsSync, readFileSync } from "node:fs"
import { PGlite } from "@electric-sql/pglite"
import { loadTs } from "./load-ts.mjs"

const P = await loadTs("core/services/music/phrases.ts")
const D = await loadTs("core/services/music/director.ts")
const K = await loadTs("core/services/music/kie-tasks.ts")
const W = await loadTs("core/services/music/wav.ts")
const E = await loadTs("core/services/music/engine.ts")
const F = await loadTs("core/services/music/face.ts")
const A = await loadTs("core/services/music/assemble.ts")
const S = await loadTs("core/services/music/section.ts")
const C = await loadTs("core/config/music.ts")
const { KieProvider } = await loadTs("infrastructure/ai/providers/kie.provider.ts")
const read = (p) => readFileSync(new URL("../src/" + p, import.meta.url), "utf8")

// ── Helpers ──
let seed = 7
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648)
const wav = (seconds, rate = 8000) => {
  const b = Buffer.alloc(44 + Math.round(seconds * rate) * 2)
  b.write("RIFF", 0); b.writeUInt32LE(b.length - 8, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22)
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(b.length - 44, 40)
  for (let i = 0; i < seconds * rate; i++) b.writeInt16LE((i % 30000) + 1, 44 + i * 2)
  return b
}
/** Lines of singing with breaths, over a whole song. */
const song = (seconds) => {
  const words = []
  for (let t = 2; t < seconds - 1;) {
    for (let i = 0; i < 6 && t < seconds - 0.5; i++) { const d = 0.25 + rand() * 0.3; words.push({ word: `w${words.length}`, start: t, end: t + d }); t += d + 0.05 }
    t += 0.7
  }
  return words
}

// ── Cutting ──
test("300 random songs: shots cover the song exactly, 3 to 10 s each, and never cut a word", () => {
  for (let n = 0; n < 300; n++) {
    const seconds = 12 + Math.floor(rand() * 481) / 10
    const words = []
    for (let t = rand() * 6; t < seconds;) { const d = 0.08 + rand() * (rand() < 0.05 ? 7 : 0.7); words.push({ word: "la", start: t, end: t + d }); t += d + (rand() < 0.15 ? rand() * 5 : rand() * 0.25) }
    const beats = Array.from({ length: Math.floor(seconds * 2) }, (_, i) => i / 2)
    const shots = P.cutSong({ words, seconds, beats, hasSinger: true })
    assert.equal(shots[0].start, 0); assert.equal(shots.at(-1).end, seconds)
    const clean = P.cleanWords(words, seconds)
    shots.forEach((s, i) => {
      if (i) assert.equal(s.start, shots[i - 1].end)
      assert.ok(s.end - s.start >= 3 - 1e-6 && s.end - s.start <= 10 + 1e-6, `${s.start}-${s.end}`)
      assert.ok(Math.abs(s.start * 10 - Math.round(s.start * 10)) < 1e-6)
      const cut = clean.find((w) => w.start < s.start - 0.051 && w.end > s.start + 0.051)
      assert.ok(!cut, `cut at ${s.start} inside ${JSON.stringify(cut)}`)
    })
    assert.ok(shots.length <= 20)
    assert.equal(shots.map((s) => s.lyric).filter(Boolean).join(" ").split(" ").filter(Boolean).length, clean.length, "every word belongs to one shot")
  }
})
test("a normal song gets shots of 4 s or more, with a scene after two singing shots", () => {
  const shots = P.cutSong({ words: song(60), seconds: 60, hasSinger: true })
  assert.ok(shots.every((s) => s.end - s.start >= 4))
  assert.ok(shots.some((s) => s.sing) && shots.some((s) => !s.sing))
  shots.forEach((s, i) => assert.ok(!(s.sing && shots[i - 1]?.sing && shots[i - 2]?.sing)))
})
test("no words, or no singer, means scenes only", () => {
  assert.ok(P.cutSong({ words: [], seconds: 30, hasSinger: true }).every((s) => !s.sing))
  assert.ok(P.cutSong({ words: song(30), seconds: 30, hasSinger: false }).every((s) => !s.sing))
  for (const seconds of [12, 12.1, 29.9, 30, 59.9, 60]) assert.equal(P.cutSong({ words: [], seconds, hasSinger: false }).at(-1).end, seconds)
})
test("messy transcripts are cleaned: overlaps, backwards times, blanks and words past the end", () => {
  const w = P.cleanWords([{ word: "b", start: 1, end: 3 }, { word: "a", start: 0, end: 2 }, { word: " ", start: 3, end: 4 }, { word: "c", start: 5, end: 4 }, { word: "z", start: 40, end: 41 }, { word: "n", start: NaN, end: 2 }], 30)
  assert.deepEqual(w.map((x) => x.word), ["a", "b", "c"])
  w.forEach((x, i) => assert.ok(x.end > x.start && (!i || x.start >= w[i - 1].end)))
})
test("corrected lyrics keep their timing; a line with more words shares the line's time; an emptied line is unsung", () => {
  const words = song(30), lines = P.lyricLines(words)
  const same = P.correctLyrics(words, lines.map((l) => l.text.toUpperCase()))
  assert.deepEqual(same.map((w) => [w.start, w.end]), words.map((w) => [w.start, w.end]))
  const texts = lines.map((l) => l.text); texts[0] = "one two three four five six seven eight nine"; texts[1] = ""
  const fixed = P.correctLyrics(words, texts)
  const first = fixed.slice(0, 9)
  assert.equal(first[0].start, lines[0].start); assert.ok(Math.abs(first[8].end - lines[0].end) < 1e-6)
  assert.equal(fixed.length, words.length - lines[0].words.length - lines[1].words.length + 9)
  assert.equal(P.correctLyrics(words, ["too few"]), null)
})

// ── Audio ──
test("a slice is exactly as long as asked, starts at the right sample, and is silent past the end", () => {
  const w = W.readWav(wav(10))
  assert.equal(w.seconds, 10)
  const s = W.readWav(W.sliceWav(w, 2, 3.4))
  assert.equal(s.seconds, 3.4)
  assert.equal(s.data.readInt16LE(4000 * 2), w.data.readInt16LE((16000 + 4000) * 2))
  assert.equal(s.data.readInt16LE(0), 0)
  const end = W.readWav(W.sliceWav(w, 9, 2)); assert.equal(end.seconds, 2); assert.equal(end.data.readInt16LE(12000 * 2), 0)
})
test("files that aren't a 16-bit WAV are refused, and truncated ones never crash", () => {
  assert.equal(W.readWav(Buffer.from("ID3 not a wav file at all, really not one, honest")), null)
  const good = wav(1)
  for (let n = 0; n < 200; n++) W.readWav(good.subarray(0, Math.floor(rand() * 200)))
  const streamed = Buffer.from(good); streamed.writeUInt32LE(0xffffffff, 40)
  assert.equal(W.readWav(streamed).seconds, 1)
})

// ── Director ──
test("each style has a picture, a look and a world, and older videos keep the look they began with", () => {
  assert.equal(C.MUSIC_STYLES.length, 10)
  for (const s of C.MUSIC_STYLES) {
    assert.ok(existsSync(new URL(`../public/music/${s.id}.webp`, import.meta.url)), `a picture for ${s.id}`)
    assert.ok(s.label && s.suits && s.look && C.musicWorld(s.id) === s.world && C.musicLook(s.id) === s.look, s.id)
  }
  for (const id of ["cinematic", "neon", "dreamy", "seventies", "noir", "underwater", "wasteland"]) {
    assert.ok(C.MUSIC_STYLE_IDS.includes(id), "a tab open since before the change can still start"); assert.equal(C.musicWorld(id), null)
    assert.ok(C.MUSIC_STYLES.every((s) => s.look !== C.musicLook(id)), id); assert.ok(C.MUSIC_STYLES.includes(C.musicStyle(id)))
  }
  assert.match(C.musicLook("noir"), /Black and white/)
  const told = JSON.parse(D.musicDirectorInput({ ...brief, style: "choir" }))
  assert.match(told.world, /church/); assert.match(told.style, /morning light/)
  assert.equal(JSON.parse(D.musicDirectorInput({ ...brief, style: "noir" })).world, null)
  assert.match(D.MUSIC_DIRECTOR_INSTRUCTIONS, /the idea wins over both/)
  // The world shapes the plan. A single picture gets only its light and colour, or every close-up would be a crowd.
  const still = D.musicStillPrompt({ sing: true, visual: "The singer by the window" }, "choir", true)
  assert.match(still, /morning light/); assert.doesNotMatch(still, /congregation/)
})
const brief = { idea: "", style: "club", hasSinger: true, scenePictures: 1, shots: [{ start: 0, end: 5, lyric: "hey", sing: true }, { start: 5, end: 10, lyric: "", sing: false }] }
const shot = (idx, extra = {}) => ({ idx, visual: "A rooftop above a rainy city at night", motion: "slow push in", picture: null, people: [], ...extra })
test("the director's mistakes are caught, sent back once, and never charged", async () => {
  const ok = { title: "Rain", shots: [shot(1), shot(2, { picture: 1 })] }
  assert.ok("plan" in D.musicPlanProblems(ok, brief))
  for (const bad of [
    { title: "Rain", shots: [shot(1)] }, { title: "Rain", shots: [shot(2), shot(1)] }, { title: "Rain", shots: [shot(1, { picture: 1 }), shot(2)] },
    { title: "Rain", shots: [shot(1), shot(2, { picture: 3 })] }, { title: "Rain", shots: [shot(1), shot(2, { visual: "Rihanna walks through the rain alone" })] }, null, "no",
  ]) assert.ok("problems" in D.musicPlanProblems(bad, brief), JSON.stringify(bad))
  let calls = 0
  const plan = await D.directMusic(async (_, input) => (++calls === 1 ? { title: "Rain", shots: [shot(1)] } : (assert.match(input, /exactly 2 shots/), ok)), brief)
  assert.equal(plan.title, "Rain"); assert.equal(calls, 2)
  assert.equal(await D.directMusic(async () => null, brief), null)
})

// ── Kie ──
test("only a finished task counts as finished: our own links echoed back are not a result", () => {
  const param = JSON.stringify({ callBackUrl: "https://www.example.com/api/kie/callback", input: { image_url: "https://x.co/a.png" } })
  for (const state of ["waiting", "queuing", "generating"]) assert.equal(K.readKieTask({ code: 200, data: { state, param, resultJson: "" } }).state, "running")
  assert.deepEqual(K.readKieTask({ code: 200, data: { state: "success", param, resultJson: '{"resultUrls":["https://f.co/v.mp4"]}' } }), { state: "done", urls: ["https://f.co/v.mp4"] })
  assert.equal(K.readKieTask({ code: 200, data: { state: "fail", failMsg: "No face" } }).error, "No face")
  assert.equal(K.readKieTask({ code: 200, data: { state: "success", param, resultJson: "" } }).state, "failed")
  assert.equal(K.readKieTask({ code: 422, msg: "recordInfo is null" }).state, "missing")
  assert.equal(K.readKieTask({ code: 500, msg: "busy" }).state, "unknown")
  for (const junk of [null, undefined, "", [], 4]) assert.notEqual(K.readKieTask(junk).state, "done")
})
test("the singing is picked by name, never the backing track", () => {
  assert.equal(K.vocalsUrl(["https://f.co/s_Instrumental.mp3", "https://f.co/s_Vocals.mp3"]), "https://f.co/s_Vocals.mp3")
  assert.equal(K.vocalsUrl(["https://f.co/vocals/s_Instrumental.mp3"]), null)
  assert.equal(K.vocalsUrl(["https://f.co/Backing_Vocals.mp3"]), null)
})
test("Quick video too: a task still generating is never read as finished from its own request", async () => {
  const real = globalThis.fetch
  const answer = (data) => { globalThis.fetch = async () => Response.json({ code: 200, data: { taskId: "task_1", model: "kling-3.0/video", ...data } }) }
  try {
    const p = new KieProvider({ apiKey: "x" })
    const param = JSON.stringify({ callBackUrl: "https://www.example.com/api/kie/callback", input: { image_url: "https://x.co/a.png" } })
    answer({ state: "generating", resultJson: "", param }); assert.equal((await p.checkStatus("task_1")).status, "processing")
    answer({ state: "success", resultJson: '{"resultUrls":["https://f.co/v.mp4"]}', param }); assert.equal((await p.checkStatus("task_1")).url, "https://f.co/v.mp4")
  } finally { globalThis.fetch = real }
})
test("each singing model gets exactly a face, the audio and a prompt", async () => {
  const real = globalThis.fetch, sent = []
  globalThis.fetch = async (_, o) => { sent.push(JSON.parse(o.body)); return Response.json({ code: 200, data: { taskId: "task_9" } }) }
  try {
    for (const model of C.SING_MODELS) assert.equal((await new KieProvider({ apiKey: "x" }).generate({ prompt: "sing", output_type: "video", model, image_prompt: "https://x.co/a.png", audio_url: "https://x.co/a.wav" })).provider_check_id, "task_9", model)
  } finally { globalThis.fetch = real }
  assert.deepEqual(sent.map((s) => s.model), [...C.SING_MODELS])
  assert.deepEqual(sent[0].input, { image_url: "https://x.co/a.png", audio_url: "https://x.co/a.wav", prompt: "sing" })
  assert.deepEqual(sent[2].input, { ...sent[0].input, resolution: "720p" })
})
test("the switch: off in production unless opened, on in previews; an unknown model falls back", () => {
  assert.equal(C.musicVideoOn({ VERCEL_ENV: "production", NODE_ENV: "production" }), false)
  assert.equal(C.musicVideoOn({ NODE_ENV: "production" }), false)
  assert.equal(C.musicVideoOn({ VERCEL_ENV: "preview", NODE_ENV: "production" }), true)
  assert.equal(C.musicVideoOn({ VERCEL_ENV: "production", NEXT_PUBLIC_MUSIC_VIDEO: "true" }), true)
  assert.equal(C.singModel({ MUSIC_SING_MODEL: "nope" }), "kling/ai-avatar-pro")
  assert.equal(C.singModel({ MUSIC_SING_MODEL: "infinitalk/from-audio" }), "infinitalk/from-audio")
})

// ── The engine on a real database ──
const pg = new PGlite()
const owner = randomUUID(), other = randomUUID()
before(async () => {
  await pg.exec(`create role anon; create role authenticated; create role service_role; create schema auth; create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$; grant usage on schema auth to authenticated;`)
  await pg.exec(read("infrastructure/supabase/migrations/0069_music_videos.sql")); await pg.exec(read("infrastructure/supabase/migrations/0069_music_videos.sql"))
  for (let i = 0; i < 2; i++) await pg.exec(read("infrastructure/supabase/migrations/0070_music_full_songs.sql"))
  for (let i = 0; i < 2; i++) await pg.exec(read("infrastructure/supabase/migrations/0073_music_cast.sql"))
  await pg.query("insert into auth.users values ($1),($2)", [owner, other])
})
/** Just enough of Supabase's client, speaking SQL to the real tables. */
function client(files) {
  const json = (v) => (v !== null && typeof v === "object" ? JSON.stringify(v) : v)
  const table = (name) => {
    const args = [], where = []; let head = `select * from ${name}`, tail = "", limit = ""
    const arg = (v) => (args.push(json(v)), `$${args.length}`)
    const q = {
      select: () => q, order: (k, o) => ((tail = ` order by ${k} ${o?.ascending === false ? "desc" : "asc"}`), q), limit: (n) => ((limit = ` limit ${n}`), q),
      eq: (k, v) => (where.push(`${k} = ${arg(v)}`), q), lt: (k, v) => (where.push(`${k} < ${arg(v)}`), q), in: (k, v) => (where.push(`${k} in (${v.map(arg)})`), q),
      or: (s) => (where.push(`(${s.split(",").map((p) => { const [k, op, ...v] = p.split("."); return op === "is" ? `${k} is null` : `${k} < ${arg(v.join("."))}` }).join(" or ")})`), q),
      insert: (rows) => { const list = [rows].flat(), keys = Object.keys(list[0]); head = `insert into ${name}(${keys}) values ${list.map((r) => `(${keys.map((k) => arg(r[k]))})`)} returning *`; return q },
      update: (c) => ((head = `update ${name} set ${Object.entries(c).map(([k, v]) => `${k} = ${arg(v)}`)}`), (tail = " returning *"), q), delete: () => ((head = `delete from ${name}`), q),
      then: (ok, no) => pg.query(head + (where.length ? ` where ${where.join(" and ")}` : "") + tail + limit, args).then(
        (r) => ({ data: r.rows.map((row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, v instanceof Date ? v.toISOString() : v]))), error: null }), (e) => ({ data: null, error: { code: e.code, message: e.message } })).then(ok, no),
    }
    return q
  }
  return { from: table, storage: { from: (bucket) => ({
    upload: async (p, b) => { const k = `${bucket}/${p}`; if (files.has(k)) return { error: { message: "The resource already exists" } }; files.set(k, Buffer.from(b)); return { error: null } },
    download: async (p) => ({ data: files.has(`${bucket}/${p}`) ? new Blob([files.get(`${bucket}/${p}`)]) : null }),
    copy: async (from, to) => { const f = files.get(`${bucket}/${from}`); if (!f || files.stuck) return { error: { message: "Object not found" } }; files.set(`${bucket}/${to}`, f); return { error: null } },
    createSignedUrl: async (p) => (files.has(`${bucket}/${p}`) ? { data: { signedUrl: `https://signed/${p}` }, error: null } : { data: null, error: { message: "Object not found" } }),
    getPublicUrl: (p) => ({ data: { publicUrl: `https://public/${bucket}/${p}` } }), remove: async (l) => (files.stuck ? { error: { message: "storage down" } } : (l.forEach((p) => files.delete(`${bucket}/${p}`)), { error: null })),
  }) } }
}
const png = Buffer.from([0x89, 0x50, 1, 2]), mp4 = Buffer.from("0000ftypisom")
/** A studio with a pretend Kie and a real ledger: what is held, spent and given back. */
async function studio({ brief = {}, seconds = 30, singer = true, scenes = 0, words = song(seconds), units = 1000 } = {}) {
  const files = new Map(), sent = [], ledger = new Map(), w = { clock: Date.now(), outcome: {}, refuse: null, paused: false, units, transcripts: 0, plans: 0, sent, ledger, files }
  const path = (ext) => { const p = `${owner}/${randomUUID()}.${ext}`; files.set(`media-references/${p}`, ext === "wav" ? wav(seconds) : png); return p }
  const start = (kind) => async (input) => {
    await new Promise((r) => setTimeout(r, 1))
    if (w.refuse?.(kind, sent.length)) return { error: "Kie said no" }
    const task = `task_${randomUUID()}`; sent.push({ kind, input, task }); return { task }
  }
  w.engine = E.musicEngine({
    db: client(files), now: () => w.clock,
    kie: { separate: start("vocals"), still: start("still"), clip: start("clip"), check: async (task) => {
      const { kind } = sent.find((s) => s.task === task)
      const o = w.outcome[task] ?? w.outcome[kind]
      return typeof o === "object" ? o : o ? { state: o } : { state: "done", urls: kind === "vocals" ? ["https://k/x_Instrumental.mp3", "https://k/x_Vocals.mp3"] : [`https://k/${kind}`] }
    } },
    units: {
      reserve: async (id, feature, n) => { if (w.units < n) return { error: "You've used all your units." }; w.units -= n; ledger.set(id, { feature, n, state: "held" }); return { ok: true } },
      attach: async () => true, paused: async () => w.paused,
      settle: async (_, id, spent) => { const r = ledger.get(id); if (r?.state !== "held") return; r.state = spent ? "spent" : "returned"; if (!spent) w.units += r.n },
    },
    download: async (url) => { if (w.broken) throw new Error("network"); return url.endsWith("still") ? png : url.endsWith("clip") ? mp4 : Buffer.from("mp3") },
    toWav: async () => wav(seconds), beats: async () => [1, 2, 3], transcribe: async (_, voices) => { w.transcripts++; await new Promise((r) => setTimeout(r, 5)); if (w.deaf) throw new Error("deaf"); return voices ? words : words.map(({ speaker, ...x }) => x) },
    direct: async (b) => { w.plans++; w.asked = b; await new Promise((r) => setTimeout(r, 5)); if (w.noPlan) return null; let p = 0; return { title: "Rain", shots: b.shots.map((s, i) => shot(i + 1, { picture: !s.sing && p < b.scenePictures ? ++p : null, people: w.people?.(s, i) ?? [] })) } },
  })
  w.id = await w.engine.create(owner, { songPath: path("wav"), brief: { style: "club", ...brief, idea: "", singer: singer ? path("jpg") : null, scenes: Array.from({ length: scenes }, () => path("jpg")) } })
  w.path = path
  w.look = async () => E.musicView(await w.engine.load(owner, w.id), w.engine.link, w.clock)
  w.go = () => w.engine.advance(owner, w.id)
  w.spent = (f) => [...ledger.values()].filter((r) => r.feature === f && r.state === "spent").reduce((s, r) => s + r.n, 0)
  w.board = async () => { await w.go(); await w.engine.plan(owner, w.id, null); return w.look() }
  w.pictures = async () => { await w.board(); await w.engine.makePictures(owner, w.id); await w.go(); await w.engine.approve(owner, w.id, (await w.look()).shots.map((s) => s.still.id)); return w.look() }
  return w
}
const refused = (work, words) => assert.rejects(work, (e) => (assert.ok(e instanceof E.MusicError, e.stack), assert.match(e.message, words), true))

test("start to finish: one listen, every picture and clip charged once, price equals charge", async () => {
  const w = await studio({ scenes: 1 })
  const board = await w.board()
  assert.equal(board.stage, "storyboard"); assert.equal(w.transcripts, 1)
  const own = board.shots.filter((s) => s.still.url).length
  assert.equal(own, 1, "their own picture is used free"); assert.equal(board.price.pictures, board.shots.length - 1)
  await w.engine.makePictures(owner, w.id); await w.go()
  let v = await w.look()
  assert.equal(w.spent("studio"), board.price.pictures)
  await refused(w.engine.makeClips(owner, w.id, v.price.units), /Approve the picture/)
  await w.engine.approve(owner, w.id, v.shots.map((s) => s.still.id))
  await w.engine.makeClips(owner, w.id, v.price.units); await w.go()
  assert.equal(w.spent("fast_video"), v.price.units)
  v = await w.look()
  assert.ok(v.shots.every((s) => s.clip.url)); assert.deepEqual(v.price, { pictures: 0, units: 0, clips: 0 })
  assert.ok([...w.ledger.values()].every((r) => r.state === "spent"))
  const clips = w.sent.filter((s) => s.kind === "clip")
  for (const c of clips.filter((c) => c.input.sing)) {
    const audio = W.readWav(w.files.get(`media-references/${c.input.audio.slice(15)}`))
    assert.ok(v.shots.some((s) => s.sing && Math.abs(s.end - s.start + 0.4 - audio.seconds) < 0.01), "singing audio covers its shot and a little more")
  }
  for (const c of clips.filter((c) => !c.input.sing)) assert.ok(Number.isInteger(c.input.seconds) && c.input.seconds >= 3 && c.input.seconds <= 10)
})
test("clicking twice, in two tabs, starts and charges everything once", async () => {
  const w = await studio()
  await Promise.all([w.go(), w.go(), w.go()]); assert.equal(w.transcripts, 1)
  await Promise.allSettled([w.engine.plan(owner, w.id, null), w.engine.plan(owner, w.id, null)]); assert.equal(w.plans, 1)
  const n = (await w.look()).shots.length
  await Promise.allSettled([1, 2, 3].map(() => w.engine.makePictures(owner, w.id)))
  assert.equal(w.sent.filter((s) => s.kind === "still").length, n)
  await Promise.all([w.go(), w.go()]); assert.equal(w.spent("studio"), n)
  const v = await w.look(); await w.engine.approve(owner, w.id, v.shots.map((s) => s.still.id))
  await Promise.allSettled([1, 2, 3].map(() => w.engine.makeClips(owner, w.id, v.price.units)))
  assert.equal(w.sent.filter((s) => s.kind === "clip").length, n)
  await Promise.all([w.go(), w.go(), w.go()]); assert.equal(w.spent("fast_video"), v.price.units); assert.equal(w.units, 1000 - n - v.price.units)
})
test("not enough units for the whole set: nothing is sent and every unit comes back", async () => {
  const w = await studio(); const v = await w.pictures(); w.units = v.price.units - 1
  const before = w.sent.length
  await refused(w.engine.makeClips(owner, w.id, v.price.units), /used all/)
  assert.equal(w.sent.length, before); assert.equal(w.units, v.price.units - 1)
  w.units = 50; await w.engine.makeClips(owner, w.id, v.price.units); await w.go()
  assert.ok((await w.look()).shots.every((s) => s.clip.url), "and it can be tried again")
})
test("a clip Kie refuses or fails is refunded, and only that one is left to pay for", async () => {
  const w = await studio(); const v = await w.pictures(), start = w.units
  let k = 0; w.refuse = (kind) => kind === "clip" && k++ === 0
  await w.engine.makeClips(owner, w.id, v.price.units); w.refuse = null
  w.outcome[w.sent.at(-1).task] = { state: "failed", error: "No face found" }
  await w.go()
  const now = await w.look(), failed = now.shots.filter((s) => s.clip.state === "failed")
  assert.equal(failed.length, 2); assert.equal(now.price.clips, 2); assert.equal(w.units, start - (v.price.units - now.price.units))
  await w.engine.makeClips(owner, w.id, now.price.units); await w.go()
  assert.equal((await w.look()).price.clips, 0)
})
const dropped = { state: "failed", error: "Internal error, please try again later." }
test("a dropped job is sent once more, exactly the same, for no extra units", async () => {
  const w = await studio(); await w.board()
  w.outcome.still = dropped
  await w.engine.makePictures(owner, w.id); const first = w.sent.filter((s) => s.kind === "still"), held = w.units
  await w.go()
  let v = await w.look()
  assert.ok(v.shots.every((s) => s.still.state === "working" && s.still.again && !s.still.error)); assert.equal(w.units, held)
  const second = w.sent.filter((s) => s.kind === "still").slice(first.length)
  assert.equal(second.length, first.length)
  assert.deepEqual(second.map((s) => s.input.prompt).sort(), first.map((s) => s.input.prompt).sort()); assert.deepEqual(second[0].input.references, first[0].input.references)
  w.outcome.still = undefined; await w.go(); v = await w.look()
  assert.ok(v.shots.every((s) => s.still.url && !s.still.again)); assert.equal(w.spent("studio"), first.length); assert.equal(w.units, held)

  await w.engine.approve(owner, w.id, v.shots.map((s) => s.still.id)); v = await w.look()
  await w.engine.makeClips(owner, w.id, v.price.units); const clips = w.sent.filter((s) => s.kind === "clip")
  for (const c of clips) w.outcome[c.task] = dropped
  await w.go()
  const redone = w.sent.filter((s) => s.kind === "clip").slice(clips.length), key = (c) => JSON.stringify(c.input)
  assert.deepEqual(redone.map(key).sort(), clips.map(key).sort(), "same picture, same words, same singing")
  await w.go(); assert.ok((await w.look()).shots.every((s) => s.clip.url)); assert.equal(w.spent("fast_video"), v.price.units)
  assert.ok([...w.ledger.values()].every((r) => r.state === "spent"))
})
test("it is tried again twice, never more, then everything is given back", async () => {
  const w = await studio(); const v = await w.pictures(), start = w.units; w.outcome.clip = dropped
  await w.engine.makeClips(owner, w.id, v.price.units); await w.go(); await w.go()
  assert.ok((await w.look()).shots.every((s) => s.clip.again)); for (let i = 0; i < 3; i++) await w.go()
  assert.equal(w.sent.filter((s) => s.kind === "clip").length, v.shots.length * 3)
  const n = await w.look(); assert.ok(n.shots.every((s) => s.clip.state === "failed" && !s.clip.again)); assert.equal(w.units, start)
})
test("two pages and the callback seeing the same failure send it once", async () => {
  const w = await studio(); const v = await w.pictures(); await w.engine.redoClip(owner, w.id, 1, v.shots[0].units)
  const task = w.sent.at(-1).task, sent = w.sent.length; w.outcome[task] = dropped
  await Promise.all([w.go(), w.go(), w.engine.finishByTask(task), w.engine.finishByTask(task)])
  assert.equal(w.sent.length, sent + 1); assert.equal(await w.engine.finishByTask(task), null, "the old number is forgotten")
  assert.equal(await w.engine.finishByTask(w.sent.at(-1).task), true); assert.equal(w.spent("fast_video"), v.shots[0].units)
})
test("a changed picture is tried again from the same picture and the same words", async () => {
  const w = await studio(); await w.pictures(); await w.engine.changePicture(owner, w.id, 1, "make it rain")
  const first = w.sent.at(-1); w.outcome[first.task] = dropped; await w.go()
  assert.notEqual(w.sent.at(-1).task, first.task); assert.deepEqual(w.sent.at(-1).input, first.input); assert.match(first.input.prompt, /make it rain/)
})
test("the singing is separated once more by itself", async () => {
  const w = await studio(); w.outcome[w.sent[0].task] = dropped; await w.go()
  assert.equal((await w.look()).problem, null); assert.deepEqual(w.sent[1].input, w.sent[0].input)
  await w.go(); assert.equal((await w.look()).stage, "lyrics")
})
test("no second try when it can't help, when paused, or when it is too old to be safe", async () => {
  for (const error of ["Your credits are insufficient", "Blocked by our content policy", "No face detected", "Invalid image format", "NSFW content"]) {
    const w = await studio(); const v = await w.pictures(), units = w.units; await w.engine.redoClip(owner, w.id, 1, v.shots[0].units)
    const sent = w.sent.length; w.outcome.clip = { state: "failed", error }; await w.go()
    assert.equal(w.sent.length, sent, error); assert.equal((await w.look()).shots[0].clip.error, error); assert.equal(w.units, units)
  }
  for (const late of [(w) => { w.paused = true }, (w) => { w.clock += 26 * 60_000 }]) {
    const w = await studio(); const v = await w.pictures(), units = w.units; await w.engine.redoClip(owner, w.id, 1, v.shots[0].units)
    const sent = w.sent.length; w.outcome.clip = dropped; late(w); await w.go()
    assert.equal(w.sent.length, sent); assert.equal(w.units, units)
  }
})
test("a second try that can't start, or is lost, gives the units back", async () => {
  const w = await studio(); const v = await w.pictures(), units = w.units
  await w.engine.redoClip(owner, w.id, 1, v.shots[0].units); w.outcome[w.sent.at(-1).task] = dropped; w.refuse = () => true; await w.go(); w.refuse = null
  assert.equal((await w.look()).shots[0].clip.state, "failed"); assert.equal(w.units, units)
  await w.engine.redoClip(owner, w.id, 1, v.shots[0].units); w.outcome[w.sent.at(-1).task] = dropped; w.clock += 20 * 60_000; await w.go()
  w.outcome[w.sent.at(-1).task] = "missing"; await w.go()
  assert.equal((await w.look()).shots[0].clip.state, "working", "a job sent a moment ago isn't lost yet")
  w.clock += 11 * 60_000; await w.go(); assert.equal((await w.look()).shots[0].clip.state, "failed"); assert.equal(w.units, units)
})
test("one free redo for a singing shot, then it is charged; scenes always are; a failed free redo isn't used up", async () => {
  const w = await studio(); const v = await w.pictures()
  await w.engine.makeClips(owner, w.id, v.price.units); await w.go()
  const sing = v.shots.find((s) => s.sing).n, scene = v.shots.find((s) => !s.sing), left = w.units
  await refused(w.engine.redoClip(owner, w.id, sing, 1), /price changed/)
  await w.engine.redoClip(owner, w.id, sing, 0)
  assert.equal((await w.look()).shots[sing - 1].clip.url !== null, true, "the earlier clip stays until the new one is ready")
  await refused(w.engine.redoClip(owner, w.id, sing, 0), /already being made/)
  w.outcome.clip = { state: "failed", error: "x" }; await w.go(); await w.go(); await w.go(); w.outcome.clip = undefined
  assert.ok((await w.look()).shots[sing - 1].clip.freeRedo)
  await Promise.allSettled([w.engine.redoClip(owner, w.id, sing, 0), w.engine.redoClip(owner, w.id, sing, 0)]); await w.go()
  assert.equal(w.units, left); assert.equal((await w.look()).shots[sing - 1].clip.freeRedo, false)
  await refused(w.engine.redoClip(owner, w.id, sing, 0), /price changed/)
  await w.engine.redoClip(owner, w.id, sing, 1); await w.engine.redoClip(owner, w.id, scene.n, 1); await w.go()
  assert.equal(w.units, left - 2)
})
test("a new picture needs approving again, and its old clip no longer counts", async () => {
  const w = await studio(); const v = await w.pictures(); await w.engine.makeClips(owner, w.id, v.price.units); await w.go()
  await w.engine.changePicture(owner, w.id, 1, "make it rain")
  await refused(w.engine.makeClips(owner, w.id, 0), /Approve the picture for shot 1/)
  await refused(w.engine.replacePicture(owner, w.id, 1, w.path("jpg")), /Wait/)
  await w.go()
  let n = await w.look(); assert.equal(n.shots[0].still.approved, false); assert.equal(n.shots[0].clip.url, null); assert.equal(n.price.clips, 1)
  await w.engine.approve(owner, w.id, v.shots.map((s) => s.still.id))
  assert.equal((await w.look()).shots[0].still.approved, false, "approving the picture they saw doesn't approve the new one")
})
test("a change that fails leaves the approved picture and its clip alone", async () => {
  const w = await studio(); const v = await w.pictures(); w.outcome.still = { state: "failed", error: "x" }
  const units = w.units; await w.engine.changePicture(owner, w.id, 1, "make it rain"); await w.go(); await w.go(); await w.go()
  const n = await w.look(); assert.equal(n.shots[0].still.id, v.shots[0].still.id); assert.ok(n.shots[0].still.approved); assert.equal(w.units, units)
})
test("switching a shot asks for a new picture; singing needs words and a singer", async () => {
  const w = await studio(); const v = await w.pictures(), i = v.shots.findIndex((s) => s.sing)
  await w.engine.switchShot(owner, w.id, i + 1, false)
  let n = await w.look(); assert.equal(n.shots[i].sing, false); assert.equal(n.shots[i].still.id, null); assert.equal(n.price.pictures, 1)
  await w.engine.switchShot(owner, w.id, i + 1, true)
  assert.equal((await w.look()).shots[i].still.id, v.shots[i].still.id, "switching back finds the old picture")
  const quiet = await studio({ words: [] }); await quiet.board(); await refused(quiet.engine.switchShot(owner, quiet.id, 1, true), /Nobody sings/)
  const none = await studio({ singer: false }); assert.equal((await none.board()).shots.some((s) => s.sing), false); assert.equal(none.sent.length, 0)
  await refused(none.engine.switchShot(owner, none.id, 1, true), /Add a singer/)
})
test("a song that can't be separated or heard says so, and can be retried or made with scenes only", async () => {
  const w = await studio(); w.outcome.vocals = { state: "failed", error: "x" }; await w.go(); await w.go(); await w.go()
  assert.match((await w.look()).problem, /couldn't be separated/)
  for (let i = 0; i < 2; i++) { await w.engine.retrySong(owner, w.id); await w.go(); await w.go(); await w.go() }
  await refused(w.engine.retrySong(owner, w.id), /scenes only/)
  await w.engine.scenesOnly(owner, w.id); await w.engine.plan(owner, w.id, []); assert.equal((await w.look()).stage, "storyboard")
  const d = await studio(); d.deaf = true; await d.go(); assert.match((await d.look()).problem, /couldn't be heard/); await d.go(); assert.equal(d.transcripts, 1, "it doesn't loop")
  d.deaf = false; await d.engine.retrySong(owner, d.id); await d.go(); assert.equal((await d.look()).stage, "lyrics"); assert.equal(d.sent.length, 1)
})
test("a plan that fails can be tried again and leaves nothing locked", async () => {
  const w = await studio(); await w.go(); w.noPlan = true; await refused(w.engine.plan(owner, w.id, null), /couldn't be planned/)
  w.noPlan = false; await w.engine.plan(owner, w.id, null); assert.equal((await w.look()).stage, "storyboard")
})
test("Kie out of reach changes nothing; lost and endless jobs end with a refund; an unsaved result is tried again", async () => {
  const w = await studio(); const v = await w.pictures(), units = w.units
  await w.engine.makeClips(owner, w.id, v.price.units)
  w.outcome.clip = "unknown"; w.clock += 60 * 60_000; await w.go(); assert.ok((await w.look()).shots.every((s) => s.clip.state === "working"))
  w.outcome.clip = undefined; w.broken = true; await w.go(); assert.ok((await w.look()).shots.every((s) => s.clip.state === "working"))
  w.broken = false; await w.go(); assert.ok((await w.look()).shots.every((s) => s.clip.url)); assert.equal(w.units, units - v.price.units)
  const l = await studio(); await l.pictures(); const lv = await l.look(), left = l.units; await l.engine.makeClips(owner, l.id, lv.price.units)
  l.outcome.clip = "missing"; await l.go(); assert.equal((await l.look()).shots[0].clip.state, "working"); l.clock += 11 * 60_000; await l.go()
  assert.ok((await l.look()).shots.every((s) => s.clip.state === "failed")); assert.equal(l.units, left)
  await l.engine.makeClips(owner, l.id, lv.price.units); l.outcome.clip = "running"; l.clock += 25 * 60 * 60_000; await l.go(); assert.equal(l.units, left)
})
test("the callback, the page and the nightly check together finish a job once; unknown ids are ignored", async () => {
  const w = await studio(); const v = await w.pictures(), units = w.units; await w.engine.makeClips(owner, w.id, v.price.units)
  const t = w.sent.at(-1).task
  await Promise.all([w.engine.finishByTask(t), w.go(), w.engine.finishStale(new Date(w.clock + 1000), 50), w.engine.finishByTask(t)])
  assert.equal(w.units, units - v.price.units); assert.ok((await w.look()).shots.every((s) => s.clip.url))
  assert.equal(await w.engine.finishByTask("task_nobody"), null)
})
test("paused generation stops new work, including free redos", async () => {
  const w = await studio(); const v = await w.pictures(); await w.engine.makeClips(owner, w.id, v.price.units); await w.go(); w.paused = true
  await refused(w.engine.redoClip(owner, w.id, v.shots.find((s) => s.sing).n, 0), /paused/)
})
test("nobody else can see or touch it, even signed in to the database", async () => {
  const w = await studio(); await w.board()
  for (const act of ["advance", "retrySong", "makePictures", "remove", "scenesOnly"]) await refused(w.engine[act](other, w.id), /wasn't found/)
  await refused(w.engine.plan(other, w.id, null), /wasn't found/)
  const as = async (uid, sql) => pg.transaction(async (tx) => { await tx.exec(`set local role authenticated; set local test.uid = '${uid}'`); return tx.query(sql) })
  assert.equal((await as(owner, "select id from music_videos")).rows.length > 0, true)
  for (const t of ["music_videos", "music_tasks"]) {
    assert.equal((await as(other, `select id from ${t}`)).rows.length, 0)
    await assert.rejects(as(owner, `delete from ${t}`), /permission denied/); await assert.rejects(as(owner, `update ${t} set id = id`), /permission denied/)
  }
})
test("deleting waits for open jobs, then removes the private song, vocals and pictures", async () => {
  const w = await studio(); await w.board(); await w.engine.makePictures(owner, w.id); await refused(w.engine.remove(owner, w.id), /Wait/)
  await w.go(); await w.engine.remove(owner, w.id)
  assert.equal([...w.files.keys()].filter((k) => k.startsWith("media-references/")).length, 0); await refused(w.engine.load(owner, w.id), /wasn't found/)
})
test("bad songs are refused before anything is sent", async () => {
  await assert.rejects(studio({ seconds: 5 }), /at least 12 seconds/)
  await assert.rejects(studio({ seconds: 10 }), /This song is too short\. Add one that is at least 12 seconds long\./)
  await assert.rejects(studio({ seconds: 250 }), /can be up to 4 minutes/)
})
test("the view never shows private paths or provider ids", async () => {
  const w = await studio(); await w.pictures(); const text = JSON.stringify(await w.look())
  assert.doesNotMatch(text, /task_/); assert.equal(text.replaceAll(/https:\/\/signed\/[^"]+/g, "").includes(owner), false)
})

// ── Full songs, shapes and modes ──
test("a full four minute song goes all the way: every shot drawn, filmed and paid once", async () => {
  const w = await studio({ seconds: 240 }); const v = await w.pictures()
  assert.ok(v.shots.length > 25 && v.shots.length <= C.MAX_MUSIC_SHOTS, `${v.shots.length} shots`)
  assert.equal(v.shots.at(-1).end, 240)
  await w.engine.makeClips(owner, w.id, v.price.units); await w.go()
  const done = await w.look()
  assert.ok(done.shots.every((s) => s.clip.url)); assert.equal(done.price.units, 0); assert.equal(w.spent("fast_video"), v.price.units)
  const guess = C.musicEstimate(240)
  assert.ok(Math.abs(guess.units - v.price.units) <= v.price.units * 0.3, `guessed ${guess.units}, was ${v.price.units}`)
})
test("300 long songs never need more shots than the database and export allow", () => {
  for (let n = 0; n < 300; n++) {
    const words = []
    for (let t = rand() * 6; t < 240;) { const d = 0.08 + rand() * 0.7; words.push({ word: "la", start: t, end: t + d }); t += d + (rand() < 0.1 ? rand() * 4 : rand() * 0.2) }
    assert.ok(P.cutSong({ words, seconds: 240, hasSinger: true }).length <= C.MAX_MUSIC_SHOTS)
  }
})
test("the shape reaches every picture and clip, and an older video stays vertical", async () => {
  for (const [brief, shape] of [[{ shape: "16:9" }, "16:9"], [{ shape: "1:1" }, "1:1"], [{}, "9:16"]]) {
    const w = await studio({ brief, scenes: 0 }); const v = await w.pictures()
    assert.equal(v.shape, shape)
    await w.engine.makeClips(owner, w.id, v.price.units); await w.engine.changePicture(owner, w.id, 1, "make it rain").catch(() => {})
    const stills = w.sent.filter((s) => s.kind === "still"), scenes = w.sent.filter((s) => s.kind === "clip" && !s.input.sing)
    assert.ok(stills.length && scenes.length)
    for (const s of [...stills, ...scenes]) assert.equal(s.input.shape, shape)
    for (const s of stills) assert.ok(s.input.prompt.includes(`${shape} frame`))
  }
})
test("performance sings whenever there are words; story never sings but keeps the singer and the lyrics", async () => {
  const words = song(60)
  const perform = P.cutSong({ words, seconds: 60, hasSinger: true, mode: "performance" }), both = P.cutSong({ words, seconds: 60, hasSinger: true })
  assert.ok(perform.filter((s) => s.sing).length > both.filter((s) => s.sing).length)
  const w = await studio({ brief: { mode: "story" } }); const v = await w.board()
  assert.ok(v.shots.every((s) => !s.sing) && v.shots.some((s) => s.lyric) && v.hasSinger)
  await w.engine.makePictures(owner, w.id)
  const still = w.sent.find((s) => s.kind === "still").input
  assert.equal(still.references.length, 1); assert.match(still.prompt, /match their face.*never sing/)
  assert.equal(JSON.parse(D.musicDirectorInput({ ...brief, mode: "story", shape: "16:9" })).mode, "story")
})
test("no singer: the words are still heard from the song, free and with nothing sent; not hearing them doesn't stop it", async () => {
  const w = await studio({ singer: false })
  assert.equal((await w.look()).stage, "listening")
  await w.go()
  const v = await w.look()
  assert.equal(v.stage, "lyrics"); assert.ok(v.lines.length > 1); assert.equal(w.sent.length, 0); assert.equal(w.ledger.size, 0)
  await w.engine.plan(owner, w.id, null); assert.ok((await w.look()).shots.every((s) => !s.sing))
  const deaf = await studio({ singer: false }); deaf.deaf = true; await deaf.go()
  assert.deepEqual([(await deaf.look()).stage, (await deaf.look()).problem, (await deaf.look()).lines.length], ["lyrics", null, 0])
})
test("one approved shot can be filmed on its own, before paying for the rest", async () => {
  const w = await studio(); const v = await w.pictures(), n = 2
  await w.engine.redoClip(owner, w.id, n, v.shots[n - 1].units); await w.go()
  const after = await w.look()
  assert.ok(after.shots[n - 1].clip.url); assert.equal(after.price.clips, v.price.clips - 1); assert.equal(w.spent("fast_video"), v.shots[n - 1].units)
})
test("a fresh private link never restarts the song or reloads a picture; a new picture shows at once", async () => {
  const { steadyLinks } = await loadTs("interface/components/music/steady.ts")
  let clock = 0; const steady = steadyLinks(() => clock)
  const view = (sig, still = "s1") => ({ id: "v", songUrl: `song?${sig}`, cast: [{ id: 1, photoUrl: `ben?${sig}`, looks: [{ picture: `l${still}`, url: `coat?${sig}` }] }], shots: [{ still: { id: still, url: `${still}?${sig}` } }, { still: { id: null, url: null } }] })
  steady(view("a"))
  const later = steady(view("b")); assert.equal(later.songUrl, "song?a"); assert.equal(later.shots[0].still.url, "s1?a"); assert.equal(later.cast[0].photoUrl, "ben?a"); assert.equal(later.cast[0].looks[0].url, "coat?a")
  assert.equal(steady(view("c", "s2")).shots[0].still.url, "s2?c")
  clock = 91 * 60_000; assert.equal(steady(view("d")).songUrl, "song?d", "renewed before it runs out")
})

// ── The edit ──
test("the edit runs shot to shot under one song from 0, captions inside it", () => {
  const words = song(30), shots = P.cutSong({ words, seconds: 30, hasSinger: true }).map((s) => ({ ...s, visual: "v", motion: "m" }))
  const input = { shots, clipUrls: shots.map((_, i) => `u${i}`), seconds: 30, words, captions: true, song: { url: "s", path: "p", name: "Rain" } }
  const t = A.buildMusicTimeline(input, { video: "v", audio: "a", caption: "c" })
  assert.equal(t.video[0].start_ms, 0); assert.equal(t.video.at(-1).end_ms, 30000)
  t.video.forEach((c, i) => i && assert.equal(c.start_ms, t.video[i - 1].end_ms))
  assert.equal(t.audio.length, 1); assert.deepEqual([t.audio[0].start_ms, t.audio[0].end_ms, t.audio[0].volume], [0, 30000, 1])
  assert.ok(t.captions.length > 3 && t.captions.every((c) => c.end_ms <= 30000 && c.end_ms > c.start_ms))
  const both = A.buildMusicTimeline({ ...input, vocals: { url: "v2", path: "p2" } }, { video: "v", audio: "a", caption: "c", vocals: "a2" })
  assert.deepEqual(both.audio.map((c) => [c.track_id, c.asset_url, c.start_ms, c.end_ms, c.metadata.storage_path]), [["a", "s", 0, 30000, "p"], ["a2", "v2", 0, 30000, "p2"]])
  for (const [vocals, id] of [[null, "a2"], [{ url: "v2", path: "p2" }, null]]) assert.equal(A.buildMusicTimeline({ ...input, vocals }, { video: "v", audio: "a", caption: "c", vocals: id }).audio.length, 1, "no singing, no second track")
  assert.equal(A.buildMusicTimeline({ ...input, captions: false }, { video: "v", audio: "a", caption: null }).captions.length, 0)
})
test("every action checks the switch, the sign-in and beta access before anything else", () => {
  const s = read("core/actions/music-video.ts"), at = ["musicVideoOn()", "auth.getUser()", "hasBetaAccess(", "musicReady()"].map((t) => s.indexOf(t, s.indexOf("async function open")))
  assert.deepEqual(at, [...at].sort((a, b) => a - b)); assert.ok(at.every((n) => n > 0))
  for (const body of s.split("\nexport async function ").slice(1)) assert.match(body, /await open\(\)|return change\(/)
})
test("what the live site needs: ffmpeg ships with every route that reads the singing, and private storage takes every file we save", () => {
  const config = readFileSync(new URL("../next.config.ts", import.meta.url), "utf8")
  for (const route of ["/dashboard/music", "/api/kie/callback", "/api/usage/sweep"]) assert.ok(config.includes(`"${route}": ["./node_modules/ffmpeg-static/ffmpeg"]`), route)
  const bucket = read("infrastructure/supabase/migrations/0027_media_references.sql")
  for (const type of ["audio/wav", "image/jpeg", "image/png", "audio/mpeg"]) assert.ok(bucket.includes(type), type)
  const raised = read("infrastructure/supabase/migrations/0070_music_full_songs.sql")
  assert.ok(44 + C.MAX_SONG_SECONDS * 44100 * 4 < Number(raised.match(/file_size_limit, (\d+)/)[1]), "the longest stereo song fits")
  assert.ok(44 + C.MAX_SONG_SECONDS * 44100 * 4 < C.MAX_SONG_WAV_BYTES)
  assert.ok(raised.includes(`between 0 and ${C.MAX_MUSIC_SHOTS}`))
})

// ── Clean-up ──
const DAY = 86_400_000
const privateFiles = (w) => [...w.files.keys()].filter((k) => k.startsWith("media-references/"))
/** The nightly clean-up as the live site runs it: 30 days and one of grace. */
const nightly = (w, days = 30) => w.engine.expire(days === null ? null : new Date(w.clock - (days + 1) * DAY), 1000)
const exists = async (w) => (await pg.query("select 1 from music_videos where id = $1", [w.id])).rows.length === 1
const filmed = async () => { const w = await studio({ scenes: 1 }); const v = await w.pictures(); await w.engine.makeClips(owner, w.id, v.price.units); await w.go(); return w }

test("a video nobody opened for 30 days goes, with every private file: song, vocals, pictures and the voice cuts", async () => {
  const w = await filmed(), film = [...w.files.keys()].filter((k) => k.startsWith("renders/")).length
  assert.ok(privateFiles(w).length > 5); assert.ok(w.sent.some((s) => s.input.sing), "voice cuts were made")
  w.clock += 30 * DAY; await nightly(w); assert.ok(await exists(w), "day 30 is still kept")
  w.clock += 2 * DAY; await nightly(w)
  assert.equal(await exists(w), false); assert.deepEqual(privateFiles(w), [])
  assert.equal([...w.files.keys()].filter((k) => k.startsWith("renders/")).length, film, "clips a finished edit may use stay")
  await refused(w.engine.load(owner, w.id), /wasn't found/)
})
test("opening a video keeps it; a newer one is never touched", async () => {
  const w = await studio(); w.clock += 29 * DAY; await w.look(); w.clock += 29 * DAY; await nightly(w); assert.ok(await exists(w))
  const fresh = await studio(); await nightly(fresh); assert.ok(await exists(fresh)); assert.ok(privateFiles(fresh).length)
})
test("a job still open is left alone until it ends", async () => {
  const w = await studio(); await w.board(); await w.engine.makePictures(owner, w.id); w.clock += 40 * DAY
  await nightly(w); assert.ok(await exists(w)); assert.ok(privateFiles(w).length)
  await w.engine.finishStale(new Date(w.clock), 1000); await nightly(w); assert.equal(await exists(w), false); assert.deepEqual(privateFiles(w), [])
})
test("opened while the clean-up runs: either it is kept whole or gone whole", async () => {
  for (let i = 0; i < 15; i++) {
    const w = await studio(); w.clock += 40 * DAY; const files = privateFiles(w).length
    await Promise.allSettled([nightly(w), (async () => { await new Promise((r) => setTimeout(r, i % 5)); await w.look() })()])
    if (await exists(w)) assert.equal(privateFiles(w).length, files); else assert.deepEqual(privateFiles(w), [])
  }
})
test("storage down: nothing is forgotten, and the next night finishes it, even with clean-up switched off", async () => {
  const w = await filmed(), before = privateFiles(w).length
  w.files.stuck = true; await w.engine.remove(owner, w.id)
  await refused(w.engine.load(owner, w.id), /wasn't found/); assert.equal(privateFiles(w).length, before); assert.ok(await exists(w))
  w.files.stuck = false; await nightly(w, null); assert.equal(await exists(w), false); assert.deepEqual(privateFiles(w), [])
  const kept = await studio(); kept.clock += 400 * DAY; await nightly(kept, null); assert.ok(await exists(kept), "off keeps the rest")
  await pg.query("delete from music_videos where id = $1", [kept.id])
})
test("deleting by hand removes the voice cuts too", async () => {
  const w = await filmed(); await w.engine.remove(owner, w.id); assert.deepEqual(privateFiles(w), []); assert.equal(await exists(w), false)
})
test("a refused song leaves no files behind; a paused start can be tried again", async () => {
  const files = new Map(); const song = `${owner}/${randomUUID()}.wav`; files.set(`media-references/${song}`, wav(5))
  const engine = E.musicEngine({ db: client(files) })
  await refused(engine.create(owner, { songPath: song, brief: { style: "club", ...brief, idea: "", singer: null, scenes: [] } }), /at least 12 seconds/)
  assert.equal(files.size, 0)
  const w = await studio(); w.paused = true
  const p = `${owner}/${randomUUID()}.wav`; w.files.set(`media-references/${p}`, wav(30))
  w.id = await w.engine.create(owner, { songPath: p, brief: { style: "club", ...brief, idea: "", singer: w.path("jpg"), scenes: [] } })
  assert.match((await w.look()).problem, /paused/); w.paused = false
  await w.engine.retrySong(owner, w.id); await w.go(); assert.equal((await w.look()).stage, "lyrics")
})
test("the number of days: 30 unless set from 7 to 365, or off", () => {
  for (const [set, days] of [[undefined, 30], ["", 30], ["14", 14], ["365", 365], ["0", 30], ["1", 30], ["-5", 30], ["9999", 30], ["7.5", 30], ["soon", 30], [" OFF ", null]]) assert.equal(C.musicKeepDays({ MUSIC_KEEP_DAYS: set }), days, String(set))
  assert.match(read("app/api/usage/sweep/route.ts"), /expireMusicVideos\(50\)/)
  assert.match(read("core/services/music/live.ts"), /\(days \+ 1\) \* DAY_MS/)
})

// ── Cutting by hand, on the real tables ──
const allFilmed = async (o) => { const w = await studio(o); await w.pictures(); await w.engine.makeClips(owner, w.id, (await w.look()).price.units); await w.go(); return w }

test("split, film the new half, undo: only the new half is ever paid for, and undo pays nothing", async () => {
  const w = await allFilmed({ singer: false, words: [], seconds: 32 })
  const v = await w.look(), n = v.shots.find((s) => s.can.splits.length)?.n
  assert.ok(n); const shot = v.shots[n - 1], count = v.shots.length, spent = w.spent("fast_video"), drawn = w.spent("studio")
  assert.equal(v.canUndo, false); await refused(w.engine.undoEdit(owner, w.id), /nothing to undo/i)
  await w.engine.editShot(owner, w.id, shot.key, { do: "split", at: shot.can.splits[0] })
  let now = await w.look()
  assert.equal(now.shots.length, count + 1); assert.equal(now.price.pictures, 1); assert.equal(now.price.clips, 1); assert.equal(now.canUndo, true)
  assert.deepEqual(now.shots.filter((s) => s.n !== n + 1).map((s) => s.clip.url), v.shots.map((s) => s.clip.url), "every clip stays with its shot")
  const half = now.shots[n]
  assert.ok(!v.shots.some((s) => s.key === half.key)); assert.equal(half.still.id, null)
  await w.engine.makePictures(owner, w.id, half.key); await refused(w.engine.undoEdit(owner, w.id), /finish, then undo/); await refused(w.engine.editShot(owner, w.id, shot.key, { do: "join" }), /finish first/)
  await w.go(); now = await w.look(); await w.engine.approve(owner, w.id, [now.shots[n].still.id])
  now = await w.look(); assert.equal(now.price.units, now.shots[n].units)
  await w.engine.makeClips(owner, w.id, now.price.units); await w.go(); now = await w.look()
  assert.equal(now.price.clips, 0); assert.equal(w.spent("fast_video"), spent + half.units); assert.equal(w.spent("studio"), drawn + 1)
  await w.engine.undoEdit(owner, w.id); now = await w.look()
  assert.deepEqual(now.shots.map((s) => [s.key, s.start, s.end, s.clip.url]), v.shots.map((s) => [s.key, s.start, s.end, s.clip.url])); assert.equal(now.price.clips, 0); assert.equal(now.canUndo, false)
  // The number of the shot that was undone still has pictures, so it is never given to another.
  await w.engine.editShot(owner, w.id, shot.key, { do: "split", at: shot.can.splits[0] })
  assert.notEqual((await w.look()).shots[n].key, half.key); assert.equal((await w.look()).shots[n].still.id, null)
})

test("an out-of-date page never changes the wrong shot: a joined shot is gone, the others keep their number", async () => {
  const w = await studio({ singer: false, words: [], seconds: 32 }); const v = await w.pictures()
  const i = v.shots.findIndex((s) => s.can.splits.length), s = v.shots[i], last = v.shots.at(-1)
  await w.engine.editShot(owner, w.id, s.key, { do: "split", at: s.can.splits[0] })
  await w.engine.changePicture(owner, w.id, last.key, "make it rain"); await w.go()
  const now = await w.look()
  assert.equal(now.shots.at(-1).key, last.key); assert.notEqual(now.shots.at(-1).still.id, last.still.id)
  const half = now.shots[i + 1]
  await w.engine.editShot(owner, w.id, s.key, { do: "join" })
  await refused(w.engine.changePicture(owner, w.id, half.key, "make it rain"), /isn't there any more/); await refused(w.engine.redoClip(owner, w.id, half.key, 1), /isn't there any more/)
  assert.equal((await pg.query("select count(*)::int n from music_tasks where video_id=$1 and shot=$2", [w.id, half.key])).rows[0].n, 0)
})

test("two changes at once: one wins whole, or the other is told", async () => {
  const w = await studio({ singer: false, words: [], seconds: 32 }); const v = await w.pictures(), s = v.shots.find((x) => x.can.splits.length)
  await pg.query("update music_videos set updated_at = now() - interval '1 hour' where id=$1", [w.id])
  const r = await Promise.allSettled([1, 2].map(() => w.engine.editShot(owner, w.id, s.key, { do: "split", at: s.can.splits[0] })))
  assert.equal(r.filter((x) => x.status === "fulfilled").length, 1); assert.equal((await w.look()).shots.length, v.shots.length + 1)
})

test("a video from before shots had numbers keeps its pictures, clips and finished video through a change", async () => {
  const w = await allFilmed({ singer: false, words: [], seconds: 32 })
  await pg.query("update music_videos set shots = (select jsonb_agg(s - 'key' - 'first') from jsonb_array_elements(shots) s) where id=$1", [w.id])
  await pg.query("update music_tasks set made_from = made_from - 'cut' where video_id=$1", [w.id])
  const old = await w.look(); assert.equal(old.price.clips, 0); assert.deepEqual(old.shots.map((s) => s.key), old.shots.map((s) => s.n))
  const { tasks } = await w.engine.load(owner, w.id), clips = old.shots.map((s) => tasks.find((t) => t.kind === "clip" && t.shot === s.n).id)
  await w.engine.save({ id: w.id }, { finished: { project: "p", timeline: "t", clips, captions: false } })
  assert.equal((await w.look()).finished.current, true)
  const s = old.shots.find((x) => x.can.end.earlier); await w.engine.editShot(owner, w.id, s.key, { do: "trim", edge: "end", to: s.can.end.earlier })
  let now = await w.look(); assert.equal(now.finished.current, false); assert.equal(now.price.pictures, 0); assert.equal(now.price.clips, 1, "only the shot that got longer")
  await w.engine.undoEdit(owner, w.id); now = await w.look(); assert.equal(now.finished.current, true); assert.equal(now.price.clips, 0)
})

test("undo goes back five changes, including singing or scene, and nobody else can change or undo", async () => {
  const w = await studio(); const v = await w.pictures(), s = v.shots.find((x) => x.sing)
  await w.engine.switchShot(owner, w.id, s.key, false); await w.engine.undoEdit(owner, w.id)
  assert.deepEqual((await w.look()).shots.map((x) => [x.sing, x.still.id]), v.shots.map((x) => [x.sing, x.still.id]))
  for (let i = 0; i < 7; i++) await w.engine.switchShot(owner, w.id, s.key, i % 2 === 1)
  for (let i = 0; i < 5; i++) await w.engine.undoEdit(owner, w.id)
  await refused(w.engine.undoEdit(owner, w.id), /nothing to undo/i)
  await refused(w.engine.editShot(other, w.id, s.key, { do: "join" }), /wasn't found/); await refused(w.engine.undoEdit(other, w.id), /wasn't found/)
})

test("a full song's shots can all be approved and changed: the actions allow as many shots as a video can have", () => {
  const code = read("core/actions/music-video.ts")
  assert.match(code, /shotNumber = z\.number\(\)\.int\(\)\.min\(1\)\.max\(MAX_MUSIC_SHOTS\)/); assert.match(code, /uuid\(\)\)\.max\(MAX_MUSIC_SHOTS\)/); assert.doesNotMatch(code, /\.max\(20\)/)
})
test("the photo check speaks up only for a real problem, and never when it can't tell", () => {
  assert.equal(F.faceProblem({ faces: "one", view: "clear" }), null)
  assert.equal(F.faceProblem({ faces: "none", view: "clear" }), "none"); assert.equal(F.faceProblem({ faces: "several", view: "clear" }), "many")
  assert.equal(F.faceProblem({ faces: "one", view: "hidden" }), "hidden"); assert.equal(F.faceProblem({ faces: "one", view: "small" }), "small")
  for (const odd of [null, "", {}, "sorry", { faces: 3, view: "clear" }]) assert.equal(F.faceProblem(odd), null)
  assert.ok(F.FACE_PHOTO.test("data:image/jpeg;base64,/9j/4AAQ")); for (const bad of ["https://x.co/a.jpg", "data:text/html;base64,/9j/4A", "data:image/jpeg;base64,/9j/4A\nhttps://x"]) assert.ok(!F.FACE_PHOTO.test(bad))
})

// ── Trimming the song ──
test("a new song starts on the right part, and only lengths it has are offered", () => {
  assert.deepEqual(S.firstSection(19), { start: 0, end: 19 }); assert.equal(S.sectionLabel(S.firstSection(19)), "0:00 to 0:19 \u00b7 19 seconds")
  assert.deepEqual(S.firstSection(26.04), { start: 0, end: 26 }); assert.deepEqual(S.firstSection(180), { start: 0, end: 30 }); assert.deepEqual(S.firstSection(12), { start: 0, end: 12 })
  const labels = (t) => S.quickLengths(t).map((q) => q.label)
  assert.deepEqual(labels(12), ["12 seconds"]); assert.deepEqual(labels(19), ["12 seconds", "15 seconds", "Full song"]); assert.deepEqual(labels(30), ["12 seconds", "15 seconds", "20 seconds", "30 seconds"])
  assert.deepEqual(labels(130).slice(-3), ["1 minute", "2 minutes", "Full song"]); assert.equal(labels(300).at(-1), "4 minutes"); assert.equal(labels(240).at(-1), "Full song")
})
test("ends stop at the shortest and longest part; the middle and quick lengths keep the song's edges", () => {
  const s = { start: 42, end: 60 }
  assert.deepEqual(S.moveEdge(s, "end", 50, 130), { section: { start: 42, end: 54 }, limit: "min" })
  assert.deepEqual(S.moveEdge(s, "start", 58, 130), { section: { start: 48, end: 60 }, limit: "min" })
  assert.deepEqual(S.moveEdge(s, "end", 72.34, 130), { section: { start: 42, end: 72.3 }, limit: null })
  assert.deepEqual(S.moveEdge({ start: 0, end: 200 }, "end", 299, 300), { section: { start: 0, end: 240 }, limit: "max" })
  assert.deepEqual(S.slide(s, 500, 130), { start: 112, end: 130 }); assert.deepEqual(S.slide(s, -9, 130), { start: 0, end: 18 })
  assert.deepEqual(S.withLength({ start: 120, end: 132 }, 30, 130), { start: 100, end: 130 }); assert.deepEqual(S.withLength(s, 15, 130), { start: 42, end: 57 })
  assert.deepEqual(S.withLength(s, 240, 130), { start: 0, end: 130 })
})
test("typed times", () => {
  for (const [t, v] of [["1:10", 70], ["1:10.5", 70.5], ["70", 70], ["70,5", 70.5], [" 0:42 ", 42], ["1:75", null], ["abc", null], ["", null], ["-5", null], ["1:1", null]]) assert.equal(S.parseTime(t), v, t)
  const now = { start: 0, end: 30 }
  assert.deepEqual(S.typedSection(now, "1:10", "1:30", 180), { start: 70, end: 90 })
  assert.deepEqual(S.typedSection(now, "1:10", "0:30", 180), { start: 70, end: 100 }, "a new start alone brings the part with it")
  for (const [a, b] of [["0:00", "0:10"], ["0:00", "3:01"], ["2:55", "0:30"], ["x", "0:30"], ["0:30", "0:10"]]) assert.equal(S.typedSection(now, a, b, 180), null, a + " " + b)
  assert.equal(S.typedSection({ start: 0, end: 240 }, "0:00", "4:30", 300), null)
})
test("whatever is dragged, the part is always one the server accepts", () => {
  for (let i = 0; i < 20_000; i++) {
    const total = 12 + rand() * 320; let s = S.firstSection(total)
    for (let k = 0; k < 4; k++) {
      const to = rand() * 400 - 40, n = Math.floor(rand() * 4)
      s = n === 0 ? S.moveEdge(s, "start", to, total).section : n === 1 ? S.moveEdge(s, "end", to, total).section : n === 2 ? S.slide(s, to, total) : S.withLength(s, to, total)
      const length = S.lengthOf(s)
      assert.ok(s.start >= 0 && s.end <= total + 1e-9 && length >= 12 && length <= 240, JSON.stringify({ s, total, n, to }))
      assert.deepEqual(S.typedSection(s, S.timeLabel(s.start), S.timeLabel(s.end), total), s, "what is shown can be typed back")
    }
  }
})
test("every length from 12 to 30 seconds is planned to exactly its end", () => {
  for (let t = 120; t <= 300; t++) for (const mode of ["mix", "performance", "story"]) {
    const shots = P.cutSong({ words: song(t / 10), seconds: t / 10, hasSinger: true, mode })
    assert.equal(shots[0].start, 0); assert.ok(Math.abs(shots.at(-1).end - t / 10) < 1e-6, `${t} ${mode}`)
  }
})
test("1:10 to 1:30 of a song is exactly that sound, and that is what is planned and kept", async () => {
  const { cutSongFile } = await loadTs("interface/components/music/music-files.ts")
  const rate = 8000, data = Float32Array.from({ length: 180 * rate }, (_, i) => ((i % 20011) / 20011) * 0.9)
  const cut = W.readWav(new Uint8Array(await cutSongFile({ sampleRate: rate, length: data.length, numberOfChannels: 1, getChannelData: () => data }, 70, 20).arrayBuffer()))
  assert.equal(cut.seconds, 20)
  for (const i of [0, 1, 79_999, 159_999]) assert.ok(Math.abs(cut.data.readInt16LE(i * 4) / 0x7fff - data[70 * rate + i]) < 1e-3, String(i))
  const w = await studio({ seconds: 20, brief: { section: { start: 70, end: 90 } } }); const v = await w.board()
  assert.equal(v.seconds, 20); assert.deepEqual(v.section, { start: 70, end: 90 }); assert.equal(v.shots.at(-1).end, 20)
  const wrong = await studio({ seconds: 20, brief: { section: { start: 0, end: 60 } } }); assert.equal((await wrong.look()).section, null, "times that don't match the sound aren't kept")
})

// ── Cast and scene controls ──
const G = await loadTs("core/services/music/cast.ts")
const M = await loadTs("core/services/music/edit.ts")
const add = (w, name, role = "dancer") => w.engine.changeCast(owner, w.id, { do: "add", name, role, photo: w.path("jpg"), at: "now" })
const person = async (w, name) => (await w.look()).cast.find((p) => p.name === name)
const stills = (w) => w.sent.filter((s) => s.kind === "still")

test("a video with only its singer is drawn exactly as before there was a cast", async () => {
  const w = await studio(); await w.board(); await w.engine.makePictures(owner, w.id)
  const v = await w.look()
  assert.equal(w.asked.cast, undefined); assert.deepEqual(v.cast.map((p) => [p.name, p.role, p.looks.length]), [["Your singer", "lead", 1]])
  for (const s of stills(w)) { assert.equal(s.input.references.length, 1); assert.doesNotMatch(s.input.prompt, /reference image \d/) }
  assert.ok(stills(w).some((s) => /match their face, hair, skin and clothes exactly\. Medium close-up, facing the camera/.test(s.input.prompt)))
  assert.ok(stills(w).some((s) => /seen from behind, in profile or far away/.test(s.input.prompt)))
  await w.go(); assert.ok((await w.look()).shots.every((s) => !s.still.old && !s.still.changes))
})
test("people added before planning are written into the shots, and each picture gets the right faces in order", async () => {
  const w = await studio(); await w.go(); await add(w, "Ben", "second"); await add(w, "The Crew", "group")
  w.people = (s) => (s.sing ? [3, 2] : [1, 2, 3, 3, 9]) // a group can't sing; repeats and strangers are dropped
  await w.engine.plan(owner, w.id, null)
  assert.deepEqual(w.asked.cast, [{ name: "Your singer", role: "Lead singer", group: false }, { name: "Ben", role: "Second singer", group: false }, { name: "The Crew", role: "Group", group: true }])
  const v = await w.look(), [singer, ben, crew] = v.cast
  for (const s of v.shots) assert.deepEqual(s.who, s.sing ? [ben.looks[0].id] : [singer, ben, crew].map((p) => p.looks[0].id))
  await w.engine.makePictures(owner, w.id)
  const { video } = await w.engine.load(owner, w.id), at = (p) => `https://signed/${video.brief.cast.find((c) => c.name === p.name).photo}`
  for (const s of stills(w)) {
    const sing = /The singer is the person/.test(s.input.prompt)
    assert.deepEqual(s.input.references, (sing ? [ben] : [singer, ben, crew]).map(at))
    if (!sing) { assert.match(s.input.prompt, /Ben is the person in reference image 2/); assert.match(s.input.prompt, /The Crew are the group in reference image 3/) }
  }
  assert.ok(!JSON.stringify(v).includes(owner + "/") || !JSON.stringify(v.cast).includes("rights"), "paths and permissions stay on the server")
})
test("an outfit picture costs one, is refunded when it fails, and is then used wherever the outfit is worn", async () => {
  const w = await studio(); await w.board(); await add(w, "Ben")
  let ben = await person(w, "Ben")
  await w.engine.changeCast(owner, w.id, { do: "outfit", person: ben.id, words: "long red coat" }); ben = await person(w, "Ben")
  const coat = ben.looks[1].id, scene = (await w.look()).shots.find((s) => !s.sing).key
  w.outcome.still = { state: "failed", error: "No face" }; const units = w.units
  await w.engine.makeLook(owner, w.id, coat); assert.equal((await person(w, "Ben")).looks[1].state, "working"); await w.go()
  assert.equal((await person(w, "Ben")).looks[1].error, "No face"); assert.equal(w.units, units); w.outcome.still = undefined
  await Promise.allSettled([w.engine.makeLook(owner, w.id, coat), w.engine.makeLook(owner, w.id, coat)]); await w.go()
  assert.equal(w.spent("studio"), 1, "clicked twice, paid once"); assert.match(w.sent.at(-1).input.prompt, /long red coat/)
  await w.engine.changeScene(owner, w.id, scene, { do: "who", who: [coat] }); await w.engine.makePictures(owner, w.id, scene)
  const { prompt, references } = w.sent.at(-1).input
  assert.equal(references.length, 2); assert.match(prompt, /whole body in reference image 2.*wearing long red coat/)
  await w.go(); await w.engine.changeCast(owner, w.id, { do: "drop", look: coat })
  const v = await w.look(), s = v.shots.find((x) => x.key === scene)
  assert.deepEqual(s.who, [ben.looks[0].id], "still in the shot, in their own clothes"); assert.equal(s.still.old, true)
})
test("four people with full-length pictures and the shot before: eight pictures at most, every face among them, numbers right", async () => {
  const w = await studio(); await w.board(); for (const n of ["Ann", "Ben", "Cy"]) await add(w, n)
  let v = await w.look(); const looks = v.cast.map((p) => p.looks[0].id)
  for (const l of looks) await w.engine.makeLook(owner, w.id, l)
  await w.engine.makePictures(owner, w.id); await w.go(); v = await w.look()
  const s = v.shots.find((x) => !x.sing && x.n > 1)
  await w.engine.changeScene(owner, w.id, s.key, { do: "same" }); await w.engine.changeScene(owner, w.id, s.key, { do: "who", who: looks })
  await w.engine.makePictures(owner, w.id, s.key)
  const { prompt, references } = w.sent.at(-1).input, { video, tasks } = await w.engine.load(owner, w.id)
  assert.equal(references.length, 8); assert.deepEqual(references.slice(0, 4), video.brief.cast.map((p) => `https://signed/${p.photo}`))
  assert.equal(references[7], `https://signed/${E.currentStill(video.shots, tasks, s.n - 2).result}`); assert.match(prompt, /Reference image 8 is the moment just before/)
  assert.equal((prompt.match(/whole body in reference image/g) ?? []).length, 3); assert.doesNotMatch(prompt, /whole body in reference image 8/)
})
test("choices are free, mark the picture as out of date, and never throw it away or charge by themselves", async () => {
  const w = await studio(); const v = await w.pictures(), units = w.units, s = v.shots.find((x) => !x.sing), sent = w.sent.length
  const now = async () => (await w.look()).shots.find((x) => x.key === s.key)
  for (const c of [{ do: "size", size: "wide" }, { do: "place", place: "  Empty beach   at dawn. " }, { do: "look", look: "anime" }]) {
    await w.engine.changeScene(owner, w.id, s.key, c); assert.ok((await now()).still.old, c.do)
  }
  let n = await now(); assert.equal(n.still.id, s.still.id); assert.ok(n.still.approved); assert.equal(n.place, "Empty beach at dawn."); assert.equal(w.units, units); assert.equal(w.sent.length, sent); assert.equal((await w.look()).price.pictures, 0)
  // Filmed as it is: the words no longer describe the picture, so they aren't sent.
  await w.engine.redoClip(owner, w.id, s.key, s.units); assert.doesNotMatch(w.sent.at(-1).input.prompt, /Scene:|beach/); await w.go()
  await w.engine.makePictures(owner, w.id, s.key); const p = w.sent.at(-1).input.prompt
  assert.match(p, /Wide shot/); assert.match(p, /Empty beach at dawn\./); assert.ok(p.includes(C.musicLook("anime"))); assert.doesNotMatch(p, /Seen|undefined|null/)
  await w.go(); n = await now(); assert.equal(n.still.old, false); assert.equal(n.still.approved, false); assert.equal(w.units, units - s.units - 1)
  await w.engine.undoEdit(owner, w.id); assert.equal((await now()).look, null); assert.ok((await now()).still.old)
})
test("a new look for the whole video marks every picture but the creator's own, and going back clears it", async () => {
  const w = await studio({ scenes: 1 }); await w.pictures()
  await w.engine.setStyle(owner, w.id, "choir"); let v = await w.look()
  assert.equal(v.shots.filter((s) => !s.still.old).length, 1); await w.engine.setStyle(owner, w.id, "club"); assert.ok((await w.look()).shots.every((s) => !s.still.old))
  // Pictures from before settings were saved.
  await pg.query("update music_tasks set made_from = made_from - 'as' where video_id = $1", [w.id]); assert.ok((await w.look()).shots.every((s) => !s.still.old))
  await w.engine.setStyle(owner, w.id, "choir"); assert.equal((await w.look()).shots.filter((s) => !s.still.old).length, 1)
})
test("after many changes the first picture comes back free, and still knows what it was made for", async () => {
  const w = await studio(); const v = await w.pictures(), key = v.shots[0].key, one = async () => (await w.look()).shots[0]
  await refused(w.engine.freshPicture(owner, w.id, key), /hasn't been changed/)
  for (let i = 0; i < 5; i++) { await w.engine.changePicture(owner, w.id, key, `change ${i} please`); await w.go() }
  assert.equal((await one()).still.changes, 5); const units = w.units
  await w.engine.freshPicture(owner, w.id, key); const s = await one()
  assert.equal(s.still.changes, 0); assert.equal(s.still.url, v.shots[0].still.url); assert.equal(s.still.old, false); assert.equal(s.still.approved, false); assert.equal(w.units, units)
  await w.engine.setStyle(owner, w.id, "choir"); assert.equal((await one()).still.old, true)
})
test("singing: another singer can take a shot, wide framing is refused, and switching keeps only what fits", async () => {
  const w = await studio(); await w.board(); await add(w, "Ben", "second"); await add(w, "Crew", "group")
  const ben = (await person(w, "Ben")).looks[0].id, crew = (await person(w, "Crew")).looks[0].id, v = await w.look(), sing = v.shots.find((s) => s.sing), scene = v.shots.find((s) => !s.sing && s.lyric)
  for (const who of [[], [crew], [ben, 2]]) await refused(w.engine.changeScene(owner, w.id, sing.key, { do: "who", who }), /one singer/)
  await refused(w.engine.changeScene(owner, w.id, sing.key, { do: "size", size: "wide" }), /mouth/)
  await w.engine.changeScene(owner, w.id, sing.key, { do: "who", who: [ben] }); await w.engine.makePictures(owner, w.id, sing.key)
  assert.deepEqual(w.sent.at(-1).input.references, [`https://signed/${(await w.engine.load(owner, w.id)).video.brief.cast[1].photo}`])
  if (scene) {
    await w.engine.changeScene(owner, w.id, scene.key, { do: "who", who: [crew, ben] }); await w.engine.changeScene(owner, w.id, scene.key, { do: "size", size: "wide" })
    await w.engine.switchShot(owner, w.id, scene.key, true); const s = (await w.look()).shots.find((x) => x.key === scene.key)
    assert.deepEqual(s.who, [ben]); assert.equal(s.size, null)
  }
})
test("the cast's rules: names, places, limits, and there is always somebody to sing", async () => {
  const w = await studio(); await w.board(); await add(w, "Ben", "second")
  for (const [name, why] of [["ben", /already has that name/], ["", /name/], ["x".repeat(25), /name/], ["<b>", /name/], ["Rihanna", /famous/]]) {
    const photo = w.path("jpg"); await refused(w.engine.changeCast(owner, w.id, { do: "add", name, role: "extra", photo, at: "now" }), why); assert.ok(!w.files.has(`media-references/${photo}`), "a refused photo isn't kept")
  }
  await add(w, "Zoë O’Neil Jr.", "lead"); let v = await w.look(); assert.deepEqual(v.cast.map((p) => p.role), ["second", "second", "lead"], "one lead at a time")
  const [first, ben, zoe] = v.cast
  assert.deepEqual(v.shots.find((s) => s.sing).who, [zoe.looks[0].id]); const { video } = await w.engine.load(owner, w.id); assert.equal(video.brief.singer, video.brief.cast[2].photo)
  const gone = video.brief.cast[0].photo
  await w.engine.changeCast(owner, w.id, { do: "remove", person: first.id }); assert.ok(!w.files.has(`media-references/${gone}`))
  await w.engine.changeCast(owner, w.id, { do: "remove", person: zoe.id }); await refused(w.engine.changeCast(owner, w.id, { do: "remove", person: ben.id }), /someone to sing/)
  await refused(w.engine.changeCast(owner, w.id, { do: "change", person: ben.id, role: "group" }), /needs one person/)
  for (let i = 0; i < 7; i++) await add(w, `Extra ${i}`, "extra"); await refused(add(w, "One More"), /8 people/)
  v = await w.look(); assert.equal(new Set(v.cast.flatMap((p) => [p.id, ...p.looks.map((l) => l.id)])).size, 16, "a number is never used twice")
  const scene = v.shots.find((s) => !s.sing).key, all = v.cast.map((p) => p.looks[0].id)
  await refused(w.engine.changeScene(owner, w.id, scene, { do: "who", who: all.slice(0, 5) }), /More than 4/); await refused(w.engine.changeScene(owner, w.id, scene, { do: "who", who: [zoe.looks[0].id] }), /isn't in this video/)
  await refused(w.engine.changeScene(owner, w.id, scene, { do: "place", place: "Rihanna at the beach" }), /famous/); await refused(w.engine.changeScene(owner, w.id, 1, { do: "same" }), /no shot before/)
  for (const words of ["one coat", "two coats", "three coats"]) await w.engine.changeCast(owner, w.id, { do: "outfit", person: ben.id, words }); await refused(w.engine.changeCast(owner, w.id, { do: "outfit", person: ben.id, words: "four coats" }), /4 outfits/)
  const looks = (await person(w, "Ben")).looks.map((l) => l.id); await refused(w.engine.changeScene(owner, w.id, scene, { do: "who", who: looks.slice(0, 2) }), /one outfit/)
  await assert.rejects(w.engine.changeCast(other, w.id, { do: "remove", person: ben.id })); await assert.rejects(w.engine.changeScene(other, w.id, scene, { do: "size", size: "wide" })); await assert.rejects(w.engine.makeLook(other, w.id, looks[0]))
})
test("nobody is removed from a picture being made, and a dropped job is sent again unchanged", async () => {
  const w = await studio(); await w.board(); await add(w, "Ben"); const ben = await person(w, "Ben"), scene = (await w.look()).shots.find((s) => !s.sing).key
  await w.engine.changeScene(owner, w.id, scene, { do: "who", who: [ben.looks[0].id] }); await w.engine.makePictures(owner, w.id, scene)
  await refused(w.engine.changeCast(owner, w.id, { do: "remove", person: ben.id }), /Wait/); await refused(w.engine.changeScene(owner, w.id, scene, { do: "size", size: "wide" }), /Wait/); await refused(w.engine.setStyle(owner, w.id, "choir"), /Wait/)
  await w.engine.makeLook(owner, w.id, ben.looks[0].id); const first = w.sent.slice(-2); for (const s of first) w.outcome[s.task] = dropped
  await w.go(); assert.deepEqual(w.sent.slice(-2).map((s) => s.input.prompt).sort(), first.map((s) => s.input.prompt).sort()); await w.go()
  assert.ok((await person(w, "Ben")).looks[0].url); assert.equal(w.spent("studio"), 2)
  await w.engine.changeCast(owner, w.id, { do: "remove", person: ben.id }); assert.deepEqual((await w.look()).shots.find((s) => s.key === scene).who, [])
  await w.engine.undoEdit(owner, w.id).catch(() => {}); assert.ok((await w.look()).shots.every((s) => !s.who?.includes(ben.looks[0].id)), "undo doesn't bring them back")
})
test("writing people into the shots changes only shots without a picture, is free, and can be undone", async () => {
  const w = await studio(); await w.board(); await refused(w.engine.replan(owner, w.id), /Add someone/); await add(w, "Ben"); await w.engine.makePictures(owner, w.id, 1); await w.go()
  const before = await w.look(), units = w.units; assert.ok(before.canReplan); w.people = () => [2]
  await Promise.allSettled([w.engine.replan(owner, w.id), w.engine.replan(owner, w.id)])
  const v = await w.look(), ben = v.cast[1].looks[0].id
  assert.deepEqual(v.shots[0].who, before.shots[0].who); assert.ok(v.shots.slice(1).every((s) => s.who[0] === ben)); assert.deepEqual(v.shots.map((s) => [s.start, s.end, s.lyric, s.sing]), before.shots.map((s) => [s.start, s.end, s.lyric, s.sing])); assert.equal(w.units, units)
  w.noPlan = true; await refused(w.engine.replan(owner, w.id), /Nothing was charged/); assert.equal((await w.look()).busy, false); w.noPlan = false
  await w.engine.undoEdit(owner, w.id); assert.deepEqual((await w.look()).shots.map((s) => s.who), before.shots.map((s) => s.who))
  await w.engine.makePictures(owner, w.id); await w.go(); assert.equal((await w.look()).canReplan, false); await refused(w.engine.replan(owner, w.id), /has a picture already/)
})
test("same as the shot before: its place, look and people, seen differently, and its picture sent along", async () => {
  const w = await studio({ words: [], singer: false }); await w.board(); await add(w, "Ben"); const ben = (await person(w, "Ben")).looks[0].id
  await w.engine.changeScene(owner, w.id, 1, { do: "who", who: [ben] }); await w.engine.changeScene(owner, w.id, 1, { do: "place", place: "Empty beach" }); await w.engine.makePictures(owner, w.id, 1); await w.go()
  await w.engine.changeScene(owner, w.id, 2, { do: "same" }); const { video, tasks } = await w.engine.load(owner, w.id), [a, b] = video.shots
  assert.deepEqual([b.who, b.place, b.like], [[ben], "Empty beach", 1]); assert.ok(b.visual.startsWith(a.visual) && b.visual !== a.visual)
  await w.engine.makePictures(owner, w.id, 2); assert.equal(w.sent.at(-1).input.references.at(-1), `https://signed/${E.currentStill(video.shots, tasks, 0).result}`)
  await w.go(); await w.engine.editShot(owner, w.id, 1, { do: "remove" }).catch(() => {}); await w.engine.makePictures(owner, w.id, 2); assert.match(w.sent.at(-1).input.prompt, /Empty beach/, "it still works when that shot is gone")
})
test("deleting the video removes every photo and outfit picture; the database keeps the numbers it allows", async () => {
  const w = await studio(); await w.board(); await add(w, "Ben"); await add(w, "Cy"); const ben = await person(w, "Ben"), cy = await person(w, "Cy")
  await w.engine.makeLook(owner, w.id, ben.looks[0].id); await w.go(); await w.engine.changeCast(owner, w.id, { do: "remove", person: cy.id })
  await w.engine.remove(owner, w.id); assert.deepEqual([...w.files.keys()].filter((k) => k.startsWith("media-references/")), [])
  const w2 = await studio(); const row = (kind, shot) => pg.query("insert into music_tasks(video_id,user_id,kind,shot,attempt,status,task) values ($1,$2,$3,$4,9,'running',$5)", [w2.id, owner, kind, shot, randomUUID()])
  await row("look", 500); await assert.rejects(row("look", 501)); await row("still", 60); await assert.rejects(row("still", 61)); await assert.rejects(row("other", 1))
})
test("without the database update, an outfit picture says so and charges nothing", async () => {
  const w = await studio(); await w.board(); const units = w.units
  await pg.exec("alter table music_tasks drop constraint music_tasks_kind_check; alter table music_tasks add constraint music_tasks_kind_check check (kind in ('vocals','still','clip')) not valid")
  try { await refused(w.engine.makeLook(owner, w.id, 2), /aren't switched on yet/); assert.equal(w.units, units) } finally { await pg.exec(read("infrastructure/supabase/migrations/0073_music_cast.sql")) }
})
test("random choices never leave a shot that can't be drawn", async () => {
  const names = ["Ann", "Ben", "Cy", "Di"], roles = ["lead", "second", "dancer", "extra", "group"], pick = (l) => l[Math.floor(rand() * l.length)]
  for (let round = 0; round < 60; round++) {
    let v = { brief: { style: "club", idea: "", singer: round % 3 ? "u/s.jpg" : null, scenes: [] }, shots: Array.from({ length: 6 }, (_, i) => ({ start: i * 5, end: i * 5 + 5, lyric: "la", sing: Boolean(round % 3) && i % 2 === 0, visual: "A rooftop at night", motion: "push", key: i + 1 })) }
    for (let i = 0; i < 60; i++) {
      const cast = G.castOf(v.brief), looks = cast.flatMap((p) => p.outfits.map((o) => o.id)), who = pick([...cast, { id: 99 }]).id
      const c = pick([{ do: "add", name: `${pick(names)} ${i}`, role: pick(roles), photo: `u/${round}-${i}.jpg`, at: "" }, { do: "change", person: who, role: pick(roles) }, { do: "remove", person: who }, { do: "outfit", person: who, words: "red coat" }, { do: "drop", look: pick([...looks, 99]) }])
      const done = G.castCommand(v, c); if (!("error" in done)) v = done
      const key = 1 + Math.floor(rand() * 6), s = pick([{ do: "who", who: looks.filter(() => rand() < 0.3) }, { do: "size", size: pick(["close", "medium", "wide", "push", null]) }, { do: "same" }, { do: "place", place: pick(["", "beach"]) }])
      const changed = G.sceneCommand(v, key, s); if (!("error" in changed)) v = { ...v, shots: changed.shots }
      if (v.brief.singer && rand() < 0.2) v = { ...v, shots: v.shots.map((x, k) => (k === key - 1 ? G.switched(x, !x.sing, G.castOf(v.brief)) : x)) }
      const after = G.castOf(v.brief)
      assert.ok(after.length <= 8 && after.filter((p) => p.role === "lead").length <= 1); if (v.brief.singer) assert.equal(v.brief.singer, G.leadOf(after).photo)
      for (const x of v.shots) {
        const seen = G.whoOf(x, after)
        if (x.sing) { assert.equal(seen.length, 1); assert.notEqual(G.wearing(after, seen[0]).person.role, "group"); assert.ok(!["wide", "push"].includes(x.size)) }
        else if (seen) { assert.ok(seen.length <= 4); assert.equal(new Set(seen.map((l) => G.wearing(after, l).person.id)).size, seen.length) }
      }
    }
  }
})

// ── Two singers ──
/** A song where two people take turns, as the transcriber returns it. */
const duet = (seconds = 40, turn = 12) => song(seconds).map((w, i) => ({ ...w, speaker: Math.floor(i / turn) % 2 ? "speaker_0" : "speaker_7" }))

test("voices become singer 1 and 2 in the order they come in; stray words and thin second voices are ignored", () => {
  const words = duet(), by = P.labelVoices(words)
  assert.deepEqual(by.map((w) => w.by), words.map((_, i) => (Math.floor(i / 12) % 2 ? 2 : 1))); assert.ok(by.every((w) => !("speaker" in w)))
  const stray = duet().map((w, i) => (i === 5 ? { ...w, speaker: "speaker_0" } : i === 8 ? { ...w, speaker: undefined } : w))
  assert.deepEqual(P.labelVoices(stray).slice(0, 12).map((w) => w.by), Array(12).fill(1))
  for (const one of [song(40), song(40).map((w) => ({ ...w, speaker: "a" })), song(40).map((w, i) => ({ ...w, speaker: i > 20 && i < 24 ? "b" : "a" }))]) assert.ok(P.labelVoices(one).every((w) => !("by" in w)), "one singer")
  assert.ok(P.labelVoices(duet().map((w, i) => (i === 30 ? { ...w, speaker: "third" } : w))).every((w) => w.by === 1 || w.by === 2))
  assert.deepEqual(P.labelVoices([]), [])
})
test("a line belongs to one singer; corrected words keep theirs; labels can be changed or dropped", () => {
  const words = P.labelVoices(duet()), lines = P.lyricLines(words), texts = lines.map((l) => l.text)
  assert.ok(lines.every((l) => l.words.every((w) => w.by === l.by))); assert.equal(lines.flatMap((l) => l.words).length, words.length)
  assert.deepEqual(P.correctLyrics(words, texts), words)
  const more = P.correctLyrics(words, texts.map((t, i) => (i ? t : `${t} oh yeah`))); assert.ok(more.slice(0, 5).every((w) => w.by === 1))
  const flipped = P.correctLyrics(words, texts, lines.map((l) => 3 - l.by)); assert.deepEqual(flipped.map((w) => w.by), words.map((w) => 3 - w.by))
  for (const none of [null, lines.map(() => 1), lines.map(() => 2)]) assert.ok(P.correctLyrics(words, texts, none).every((w) => !("by" in w)))
  assert.equal(P.correctLyrics(words, texts, [1]), null)
})
test("cuts prefer to land where the other singer takes over, and stay legal over random duets", () => {
  let changes = 0, met = 0, luck = 0
  for (let n = 0; n < 120; n++) {
    const seconds = 25 + Math.floor(rand() * 60), words = P.cleanWords(P.labelVoices(duet(seconds, 6 * (1 + Math.floor(rand() * 4)))), seconds), shots = P.cutSong({ words, seconds, hasSinger: true, mode: "performance" }), plain = P.cutSong({ words: words.map(({ by, ...w }) => w), seconds, hasSinger: true, mode: "performance" })
    assert.equal(shots.at(-1).end, seconds); shots.forEach((s, i) => { if (i) assert.equal(s.start, shots[i - 1].end); assert.ok(s.end - s.start >= 3 - 1e-6 && s.end - s.start <= 10 + 1e-6); assert.ok(!words.some((w) => w.start < s.start - 0.051 && w.end > s.start + 0.051)) })
    words.forEach((w, i) => { if (i && w.by !== words[i - 1].by) { changes++; if (shots.some((s) => s.start >= words[i - 1].end - 0.06 && s.start <= w.start + 0.06)) met++; if (plain.some((s) => s.start >= words[i - 1].end - 0.06 && s.start <= w.start + 0.06)) luck++ } })
  }
  assert.ok(met > luck * 1.15 && met / changes > 0.6, `${met} of ${changes}, ${luck} without labels`)
})
test("the other singer's part is silent, and what the one on screen sings is untouched", () => {
  for (let n = 0; n < 200; n++) {
    const words = P.cleanWords(P.labelVoices(duet(30, 1 + Math.floor(rand() * 9))), 30); if (!P.twoVoices(words)) continue
    const start = Math.floor(rand() * 200) / 10, end = start + 3 + Math.floor(rand() * 70) / 10, mine = 1 + Math.floor(rand() * 2), quiet = P.othersIn(words, mine, start, end)
    quiet.forEach(([a, b], i) => { assert.ok(a >= start - 1e-6 && b <= end + 1e-6 && b > a); if (i) assert.ok(a >= quiet[i - 1][1]) })
    const heard = words.filter((w) => w.end > start && w.start < end)
    if (!heard.some((w) => w.by === mine)) { assert.deepEqual(quiet, []); continue }
    for (const w of heard) {
      const a = Math.max(w.start, start), b = Math.min(w.end, end), covered = quiet.some(([x, y]) => x <= a + 0.002 && y >= b - 0.002), touched = quiet.some(([x, y]) => x < b - 0.002 && y > a + 0.002)
      if (w.by === mine) assert.ok(!touched); else assert.ok(covered)
    }
  }
  const w = W.readWav(wav(10)), s = W.readWav(W.sliceWav(w, 2, 4, [[3, 4], [5.5, 9]])), at = (t) => s.data.readInt16LE(Math.round((t - 2) * 8000) * 2), was = (t) => w.data.readInt16LE(Math.round(t * 8000) * 2)
  assert.equal(s.seconds, 4); for (const t of [3.02, 3.5, 3.98, 5.6, 5.9]) assert.equal(at(t), 0, String(t)); for (const t of [2.5, 2.99, 4.01, 5, 5.49]) assert.equal(at(t), was(t), String(t))
})
test("two singers: each singing shot shows whoever sings it, the right voice is sent, and it costs the same", async () => {
  const w = await studio({ words: duet(40), seconds: 40, brief: { mode: "performance" } }); await w.go()
  let v = await w.look(); assert.equal(v.voices.two, true); assert.deepEqual(v.voices.singers, [1, 1]); assert.ok(v.lines.some((l) => l.by === 1) && v.lines.some((l) => l.by === 2))
  await add(w, "Ben", "second"); v = await w.look(); const [lead, ben] = v.cast; assert.deepEqual(v.voices.singers, [lead.id, ben.id])
  w.people = () => [1] // the planner is overruled by the song
  await w.engine.plan(owner, w.id, null); v = await w.look()
  const { video } = await w.engine.load(owner, w.id), face = (id) => `https://signed/${video.brief.cast.find((p) => p.id === id).photo}`
  const sings = v.shots.filter((s) => s.sing); assert.ok(sings.some((s) => s.voice === 1) && sings.some((s) => s.voice === 2))
  for (const s of sings) assert.deepEqual(s.who, [(s.voice === 2 ? ben : lead).looks[0].id])
  assert.ok(w.asked.shots.every((s, i) => s.singer === (v.shots[i].sing ? (v.shots[i].voice === 2 ? "Ben" : "Your singer") : undefined)))
  await w.engine.makePictures(owner, w.id); assert.ok(stills(w).filter((s) => /The singer is/.test(s.input.prompt)).some((s) => s.input.references[0] === face(ben.id))); await w.go()
  await w.engine.approve(owner, w.id, (await w.look()).shots.map((s) => s.still.id)); v = await w.look(); const units = w.units
  await w.engine.makeClips(owner, w.id, v.price.units); await w.go(); assert.equal(w.units, units - v.price.units)
  const { tasks } = await w.engine.load(owner, w.id), voices = W.readWav(wav(40))
  for (const s of v.shots.filter((x) => x.sing)) {
    const clip = tasks.find((t) => t.kind === "clip" && t.shot === s.key), quiet = P.othersIn(video.words, s.voice, s.start, s.end + 0.4)
    assert.deepEqual(clip.made_from.quiet ?? [], quiet); assert.deepEqual(w.files.get(`media-references/${owner}/${clip.id}.wav`), W.sliceWav(voices, s.start, Math.round((s.end - s.start) * 10) / 10 + 0.4, quiet))
  }
})
test("choosing who a voice is: moves only that voice, marks pictures, and never overrules a choice made for one shot", async () => {
  const w = await studio({ words: duet(40), seconds: 40, brief: { mode: "performance" } }); await w.go(); await add(w, "Ben", "second"); await add(w, "Cy"); await add(w, "Crew", "group"); await w.engine.plan(owner, w.id, null)
  await w.engine.makePictures(owner, w.id)
  const v0 = await w.look(), [lead, ben, cy, crew] = v0.cast, voice = (n, person) => w.engine.changeCast(owner, w.id, { do: "voice", voice: n, person })
  await refused(voice(2, cy.id), /Wait for the singing/); await w.go(); await refused(voice(2, crew.id), /group/); await refused(voice(2, 499), /aren't in/)
  const own = v0.shots.find((s) => s.sing && s.voice === 2); await w.engine.changeScene(owner, w.id, own.key, { do: "who", who: [ben.looks[0].id] })
  await voice(2, cy.id); let v = await w.look(); assert.deepEqual(v.voices.singers, [lead.id, cy.id])
  for (const s of v.shots.filter((x) => x.sing)) { assert.deepEqual(s.who, [(s.key === own.key ? ben : s.voice === 2 ? cy : lead).looks[0].id]); assert.equal(s.still.old, s.voice === 2 && s.key !== own.key) }
  await voice(1, cy.id); assert.deepEqual((await w.look()).voices.singers, [cy.id, cy.id], "one person may sing both")
  await voice(1, lead.id); assert.deepEqual((await w.look()).voices.singers, [lead.id, cy.id])
  await w.engine.changeCast(owner, w.id, { do: "remove", person: cy.id }); v = await w.look(); assert.deepEqual(v.voices.singers, [lead.id, ben.id], "somebody always sings"); assert.ok(v.shots.filter((s) => s.sing).every((s) => s.who.length === 1))
  await assert.rejects(w.engine.changeCast(other, w.id, { do: "voice", voice: 1, person: lead.id }))
})
test("labels follow the words when shots are cut, traded and undone", async () => {
  const w = await studio({ words: duet(40), seconds: 40, brief: { mode: "performance" } }); await w.go(); await add(w, "Ben", "second"); await w.engine.plan(owner, w.id, null)
  const right = async () => { const { video } = await w.engine.load(owner, w.id); for (const s of video.shots) assert.equal(s.voice, P.voicesIn(video.words, s.start, s.end).voice) }
  await right(); let v = await w.look()
  const s = v.shots.find((x) => x.can.splits.length); await w.engine.editShot(owner, w.id, s.key, { do: "split", at: s.can.splits[0] }); await right()
  v = await w.look(); const a = v.shots.find((x) => x.sing && x.voice === 1), b = v.shots.find((x) => x.sing && x.voice === 2)
  await w.engine.editShot(owner, w.id, a.key, { do: "swap", with: b.key }); await right(); v = await w.look()
  assert.deepEqual(v.shots.find((x) => x.start === a.start).who, a.who, "the voice stays with its words")
  await w.engine.undoEdit(owner, w.id); await right(); await w.engine.undoEdit(owner, w.id); await right()
})
test("one singer after all, or no second person: nothing is silenced and nobody else is shown", async () => {
  for (const voices of [undefined, null]) {
    const w = await studio({ words: duet(40), seconds: 40, brief: { mode: "performance" } }); await w.go()
    await w.engine.plan(owner, w.id, (await w.look()).lines.map((l) => l.text), voices); const v = await w.look(); assert.equal(v.voices.two, voices === undefined); assert.ok(v.shots.filter((s) => s.sing).every((s) => s.who[0] === 2))
    await w.engine.makePictures(owner, w.id); assert.ok(stills(w).every((s) => s.input.references.length === 1 && !/reference image \d/.test(s.input.prompt))); await w.go()
    await w.engine.approve(owner, w.id, (await w.look()).shots.map((s) => s.still.id)); await w.engine.makeClips(owner, w.id, v.price.units)
    assert.ok((await w.engine.load(owner, w.id)).tasks.every((t) => !t.made_from.quiet))
  }
  const w = await studio({ words: duet(40), seconds: 40, singer: false }); await w.board(); const v = await w.look(); assert.equal(v.voices.two, false); assert.deepEqual(v.voices.singers, [null, null])
})

// ── The last touches: the first seconds, dragging cuts, correcting words ──

test("the first seconds: only those shots are made and charged, and never paid for twice", async () => {
  const w = await studio(); let v = await w.board(); const { opening } = v, k = opening.shots
  assert.ok(k > 0 && k < v.shots.length); assert.ok(opening.end >= 8.5 && opening.end <= 18.5 && v.shots[k - 1].start < 8.5); assert.equal(opening.pictures, k); assert.ok(opening.units < v.price.units)
  await w.engine.makePictures(owner, w.id, undefined, true); assert.equal(stills(w).length, k); await w.go()
  await refused(w.engine.makeClips(owner, w.id, opening.units, true), /Approve the picture for shot 1/)
  await w.engine.approve(owner, w.id, (await w.look()).shots.flatMap((s) => (s.still.id ? [s.still.id] : [])))
  await refused(w.engine.makeClips(owner, w.id, v.price.units), /Approve the picture/); await refused(w.engine.makeClips(owner, w.id, v.price.units, true), /price changed/)
  await w.engine.makeClips(owner, w.id, opening.units, true); await w.go(); v = await w.look()
  assert.deepEqual(v.shots.map((s) => Boolean(s.clip.url)), v.shots.map((_, i) => i < k)); assert.equal(w.spent("fast_video"), opening.units); assert.deepEqual([v.opening.pictures, v.opening.clips, v.opening.units], [0, 0, 0])
  const sent = w.sent.length; await w.engine.makePictures(owner, w.id, undefined, true); await w.engine.makeClips(owner, w.id, 0, true); assert.equal(w.sent.length, sent, "nothing left to make")
  const rest = v.price.units; await w.engine.makePictures(owner, w.id); await w.go(); await w.engine.approve(owner, w.id, (await w.look()).shots.map((s) => s.still.id)); await w.engine.makeClips(owner, w.id, rest); await w.go()
  v = await w.look(); assert.ok(v.shots.every((s) => s.clip.url)); assert.equal(w.spent("fast_video"), opening.units + rest); assert.equal(w.spent("studio"), v.shots.length)
})
test("a job already sent again before this update still gets its second try, and no third", async () => {
  const w = await studio(); const v = await w.pictures(), units = w.units; w.outcome.clip = dropped; await w.engine.redoClip(owner, w.id, 1, v.shots[0].units); await w.go()
  const t = (await w.engine.load(owner, w.id)).tasks.find((x) => x.kind === "clip"); assert.equal(t.made_from.tries, 1)
  await pg.query("update music_tasks set made_from = made_from - 'tries' where id = $1", [t.id]); const sent = w.sent.length
  await w.go(); assert.equal(w.sent.length, sent + 1); await w.go(); await w.go(); assert.equal(w.sent.length, sent + 1); assert.equal(w.units, units)
})
test("every place a cut can be dragged to is one the server accepts, and nothing else is offered", async () => {
  const w = await studio({ seconds: 40 }); const v = await w.board(), start = JSON.stringify(v.shots.map((s) => s.end)); let moved = 0
  assert.deepEqual(v.shots.at(-1).can.ends, [])
  for (const [i, s] of v.shots.slice(0, -1).entries()) {
    const { ends } = s.can; assert.ok(ends.includes(s.end)); assert.deepEqual(ends, [...new Set(ends)].sort((a, b) => a - b))
    for (const way of ["earlier", "later"]) if (s.can.end[way] !== null) assert.ok(ends.includes(s.can.end[way]))
    for (const to of [ends[0], ends.at(-1)]) {
      if (to === s.end) continue
      await w.engine.editShot(owner, w.id, s.key, { do: "trim", edge: "end", to }); const n = await w.look(); moved++
      assert.equal(n.shots[i].end, to); assert.equal(n.shots[i + 1].start, to); assert.ok([n.shots[i], n.shots[i + 1]].every((x) => x.end - x.start >= 3 - 1e-6 && x.end - x.start <= 10 + 1e-6))
      await w.engine.undoEdit(owner, w.id); assert.equal(JSON.stringify((await w.look()).shots.map((x) => x.end)), start)
    }
  }
  assert.ok(moved > 3)
})
test("correcting words after planning is free, keeps every clip, and the finished video is put together again", async () => {
  const w = await studio({ words: duet(30), brief: { mode: "performance" } }); const v = await w.pictures(); await w.engine.makeClips(owner, w.id, v.price.units); await w.go()
  let { video } = await w.engine.load(owner, w.id); await w.engine.save(video, { finished: { project: "p", timeline: "t", captions: true, clips: (await w.engine.load(owner, w.id)).tasks.filter((t) => t.kind === "clip").sort((a, b) => a.shot - b.shot).map((t) => t.id), cuts: v.shots.map((s) => s.end).join() } })
  const before = await w.look(); assert.equal(before.finished.current, true); const sent = w.sent.length, units = w.units, texts = before.lines.map((l) => l.text)
  await w.engine.fixWords(owner, w.id, texts.map((t, i) => (i === 1 ? "completely different words were really sung here" : t)))
  const n = await w.look(); assert.ok(n.shots.some((s) => /different/.test(s.lyric))); assert.deepEqual(n.shots.map((s) => [s.key, s.start, s.end, s.sing, s.voice, s.clip.url, s.still.id]), before.shots.map((s) => [s.key, s.start, s.end, s.sing, s.voice, s.clip.url, s.still.id]))
  assert.equal(n.finished.current, false); assert.equal(n.price.units, 0); assert.equal(w.sent.length, sent); assert.equal(w.units, units)
  await refused(w.engine.fixWords(owner, w.id, ["one"]), /lyrics changed/); await assert.rejects(w.engine.fixWords(other, w.id, texts))
  await w.engine.fixWords(owner, w.id, n.lines.map(() => "")); const none = await w.look(); assert.ok(none.shots.every((s) => s.clip.url && s.lyric === ""), "filmed shots stay as they are")
})
test("a line nobody sings turns an unfilmed shot into a scene; undo never brings the old words back", async () => {
  const w = await studio({ brief: { mode: "performance" } }); let v = await w.board(); const n = v.shots.findIndex((s) => s.sing && s.can.splits.length), key = v.shots[n].key
  await w.engine.editShot(owner, w.id, key, { do: "split", at: v.shots[n].can.splits[0] }); v = await w.look()
  await w.engine.fixWords(owner, w.id, v.lines.map(() => "")); v = await w.look(); assert.ok(v.shots.every((s) => !s.sing && !s.lyric))
  await w.engine.undoEdit(owner, w.id); v = await w.look(); assert.ok(v.shots.every((s) => !s.lyric), "the corrected words stay")
  const busy = await studio(); const b = await busy.board(); await busy.engine.makePictures(owner, busy.id); await refused(busy.engine.fixWords(owner, busy.id, b.lines.map((l) => l.text)), /Wait/)
  const early = await studio(); await early.go(); await refused(early.engine.fixWords(owner, early.id, []), /Plan the shots/)
})

test("Advanced can be chosen before there is a song, and a failed clip keeps its reason on screen", async () => {
  const { readFileSync } = await import("node:fs")
  const read = (p) => readFileSync(new URL(`../src/interface/components/${p}`, import.meta.url), "utf8")
  const studio = read("music/MusicStudio.tsx")
  assert.match(studio, /\{!opening && \(/, "the switch shows on the first screen")
  assert.match(studio, /\n\s+<ModeSwitch advanced=\{advanced\} set=\{setAdvanced\} \/>/)
  assert.match(studio, /<Start api=\{api\} advanced=\{advanced\}/)
  assert.match(studio, /const more = opened \?\? advanced/)
  assert.match(read("fast-video/FastVideoStudio.tsx"), /status === "failed" \? \([\s\S]{0,700}statusMessage/)
})

// ── Going back to the first screen ──
const setupOf = async (w, change = {}) => { const { video: { brief: b } } = await w.engine.load(owner, w.id); return { style: b.style, shape: C.musicShape(b.shape).id, mode: C.musicMode(b.mode), model: b.model ?? "auto", idea: b.idea, singer: b.singer ? "keep" : null, scenes: b.scenes.map((_, i) => i), ...change } }
const rows = async () => (await pg.query("select id from music_videos where user_id = $1 and used_at is not null", [owner])).rows.length
const mediaOf = (w) => [...w.files.keys()].filter((k) => k.startsWith("media-references/")).length

test("going back and changing nothing does nothing, at every step", async () => {
  const w = await studio({ scenes: 1 })
  const same = async () => { const before = JSON.stringify(await w.engine.load(owner, w.id)); assert.equal(await w.engine.revise(owner, w.id, await setupOf(w)), w.id); assert.equal(JSON.stringify({ ...(await w.engine.load(owner, w.id)) }), before) }
  await same(); await w.go(); await same(); await w.engine.plan(owner, w.id, null); await same(); await w.engine.makePictures(owner, w.id); await same(); await w.go(); await same()
})
test("before any picture is made, the same video changes, free, and the song isn't heard twice", async () => {
  const w = await studio({ scenes: 1 }); await w.board(); const n = await rows(), units = w.units
  assert.equal(await w.engine.revise(owner, w.id, await setupOf(w, { style: "home" })), w.id)
  let v = await w.look(); assert.equal(v.stage, "storyboard", "a new look keeps the shots"); assert.equal(v.style, "home")
  await w.engine.editShot(owner, w.id, v.shots.find((s) => s.can.split)?.key ?? v.shots[0].key, { do: "trim", edge: "end", to: v.shots[0].end }).catch(() => {})
  assert.equal(await w.engine.revise(owner, w.id, await setupOf(w, { idea: "a rooftop", mode: "story" })), w.id)
  v = await w.look(); assert.equal(v.stage, "lyrics"); assert.equal(v.shots.length, 0); assert.ok(v.lines.length)
  await w.engine.plan(owner, w.id, null); v = await w.look()
  assert.equal(v.stage, "storyboard"); assert.equal(w.asked.idea, "a rooftop"); assert.ok(v.shots.every((s) => !s.sing)); assert.equal(v.setup.idea, "a rooftop")
  assert.equal(v.shots.filter((s) => s.still.url).length, 1, "their own scene is placed once, on the new shots")
  assert.equal(w.transcripts, 1); assert.equal(w.sent.filter((s) => s.kind === "vocals").length, 1); assert.equal(w.units, units); assert.equal(await rows(), n)
})
test("once pictures are made they are never lost: what they can't follow becomes a new video beside them", async () => {
  const w = await studio({ scenes: 1 }); const v = await w.pictures(), n = await rows(), units = w.units, ids = v.shots.map((s) => s.still.id)
  assert.equal(v.setup.made, true)
  for (const change of [{ style: "home" }, { model: "seedance" }]) assert.equal(await w.engine.revise(owner, w.id, await setupOf(w, change)), w.id)
  assert.deepEqual((await w.look()).shots.map((s) => s.still.id), ids, "a look or a model keeps the shots"); assert.equal(await rows(), n)
  for (const change of [{ shape: "16:9" }, { idea: "the sea" }, { mode: "performance" }, { singer: null }, { scenes: [] }, { singer: w.path("jpg") }]) {
    const made = await w.engine.revise(owner, w.id, await setupOf(w, change))
    assert.notEqual(made, w.id, JSON.stringify(change))
    const next = await E.musicView(await w.engine.load(owner, made), w.engine.link, w.clock)
    assert.equal(next.stage, "lyrics"); assert.equal(next.title, "Rain"); assert.equal(next.lines.length, v.lines.length); assert.equal(next.setup.made, false)
    assert.ok(next.songUrl && next.vocalsUrl)
    // Deleting the new one leaves every file of the first.
    await w.engine.plan(owner, made, null); await w.engine.remove(owner, made)
    const old = await w.look(); assert.deepEqual(old.shots.map((s) => s.still.id), ids); assert.ok(old.shots.every((s) => s.still.url && s.still.approved)); assert.ok(old.songUrl && old.vocalsUrl && old.singerUrl)
  }
  assert.equal(w.transcripts, 1); assert.equal(w.units, units); assert.equal(await rows(), n)
  await w.engine.makeClips(owner, w.id, (await w.look()).price.units); await w.go(); assert.ok((await w.look()).shots.every((s) => s.clip.url), "and it can still be filmed")
})
test("another song replaces a video with nothing made, and sits beside one with pictures", async () => {
  const w = await studio(); await w.go(); const n = await rows(), first = w.id
  let next = await w.engine.revise(owner, first, await setupOf(w, { song: { path: w.path("wav"), section: { start: 5, end: 35 } } }))
  assert.notEqual(next, first); assert.equal(await rows(), n, "the wrong pick is gone"); await assert.rejects(w.engine.load(owner, first))
  w.id = next; let v = await w.look(); assert.equal(v.stage, "listening"); assert.deepEqual(v.section, { start: 5, end: 35 })
  assert.equal(mediaOf(w), 2, "one song and one singer: nothing is left behind")
  await w.pictures(); next = await w.engine.revise(owner, w.id, await setupOf(w, { song: { path: w.path("wav") } }))
  assert.equal(await rows(), n + 1); assert.ok((await w.look()).shots.every((s) => s.still.url))
})
test("a wrong song changed while it is still being listened to leaves the list, and its files go once it ends", async () => {
  const w = await studio(); const n = await rows(), old = w.id; w.outcome.vocals = "working"
  w.id = await w.engine.revise(owner, old, await setupOf(w, { song: { path: w.path("wav") } }))
  assert.equal(await rows(), n); w.outcome.vocals = undefined; w.clock += 3600_000
  await w.engine.finishStale(new Date(w.clock), 5000); await w.engine.expire(null, 5000)
  assert.equal((await pg.query("select 1 from music_videos where id = $1", [old])).rows.length, 0)
  await w.go(); assert.equal((await w.look()).stage, "lyrics"); assert.ok((await w.look()).singerUrl === null && (await w.look()).setup.singer.url)
})
test("adding a singer later listens again; taking one away and bringing one back doesn't", async () => {
  const w = await studio({ singer: false }); await w.board(); assert.equal(w.sent.length, 0)
  await w.engine.revise(owner, w.id, await setupOf(w, { singer: w.path("jpg") }))
  assert.equal((await w.look()).stage, "listening"); assert.equal(w.sent.filter((s) => s.kind === "vocals").length, 1)
  await w.board(); assert.ok((await w.look()).shots.some((s) => s.sing))
  await w.engine.revise(owner, w.id, await setupOf(w, { singer: null })); assert.equal((await w.look()).stage, "lyrics")
  await w.engine.plan(owner, w.id, null); assert.ok((await w.look()).shots.every((s) => !s.sing))
  await w.engine.revise(owner, w.id, await setupOf(w, { singer: w.path("jpg") })); assert.equal((await w.look()).stage, "lyrics"); assert.equal(w.sent.length, 1)
})
test("while something is being made, a picture on its way still arrives and is charged once", async () => {
  const w = await studio(); await w.board(); await w.engine.makePictures(owner, w.id); const held = w.units, count = (await w.look()).shots.length
  const beside = await w.engine.revise(owner, w.id, await setupOf(w, { idea: "the sea" })); assert.notEqual(beside, w.id)
  await refused(w.engine.revise(owner, w.id, await setupOf(w, { style: "home" })), /Wait for the pictures/)
  await w.go(); assert.ok((await w.look()).shots.every((s) => s.still.url)); assert.equal(w.units, held); assert.equal(w.spent("studio"), count)
})
test("saved twice at once, only one change happens; a failure leaves the video and no stray files", async () => {
  const w = await studio(); await w.pictures(); const n = await rows(), change = await setupOf(w, { idea: "the sea" })
  const done = await Promise.allSettled([1, 2, 3].map(() => w.engine.revise(owner, w.id, change)))
  assert.equal(done.filter((d) => d.status === "fulfilled").length, 1); assert.equal(await rows(), n + 1)
  const files = mediaOf(w), before = JSON.stringify((await w.look()).shots.map((s) => s.still.id))
  const bad = `${owner}/${randomUUID()}.wav`; w.files.set(`media-references/${bad}`, wav(3))
  await assert.rejects(w.engine.revise(owner, w.id, await setupOf(w, { song: { path: bad } })), /too short/)
  assert.equal(mediaOf(w), files); assert.equal(JSON.stringify((await w.look()).shots.map((s) => s.still.id)), before); assert.equal(await rows(), n + 1)
  await assert.rejects(w.engine.revise(owner, w.id, await setupOf(w, { scenes: [4] })), /isn't there any more/)
  assert.equal((await w.look()).busy, false)
  await assert.rejects(w.engine.revise(randomUUID(), w.id, change), /wasn't found/, "and nobody else's video can be changed")
})
test("a cast is kept, with its own copies of every photo", async () => {
  const w = await studio(); await w.go(); await w.engine.changeCast(owner, w.id, { do: "add", name: "Mara", role: "second", photo: w.path("jpg"), at: "now" })
  await w.engine.plan(owner, w.id, null); await w.engine.makePictures(owner, w.id); await w.go()
  const made = await w.engine.revise(owner, w.id, await setupOf(w, { idea: "the sea", singer: w.path("jpg") }))
  const old = (await w.engine.load(owner, w.id)).video.brief, next = (await w.engine.load(owner, made)).video.brief
  assert.deepEqual(next.cast.map((p) => p.name), old.cast.map((p) => p.name)); assert.ok(next.cast.every((p, i) => p.photo !== old.cast[i].photo && w.files.has(`media-references/${p.photo}`)))
  assert.equal(next.singer, next.cast[0].photo, "who leads is chosen in Cast, so a photo sent here isn't used")
})
