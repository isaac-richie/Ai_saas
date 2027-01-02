import test from "node:test"
import assert from "node:assert/strict"
import vm from "node:vm"
import { readFileSync } from "node:fs"
import ts from "typescript"
import { loadTs } from "./load-ts.mjs"

/** Shared with the server, so it is loaded from its own folder. */
const SHARED = { "@/core/services/visio/ad-details": await loadTs("core/services/visio/ad-details.ts") }
function load(file, globals = {}) {
  const exports = {}
  const source = readFileSync(new URL(`../src/interface/components/visio/${file}.ts`, import.meta.url), "utf8")
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText, { exports, require: (key) => key.startsWith("./") ? load(key.slice(2)) : SHARED[key], ...globals })
  return exports
}
const { Conversation, endsConversation } = load("conversation")

test("only an opted-in, completed, current reply opens the mic", async () => {
  const session = new Conversation()
  let count = 0
  const listen = () => count++
  await session.reply(async () => {}, listen)
  session.setActive(true)
  let resolve
  const pending = () => session.reply(() => new Promise(done => { resolve = done }), listen)
  const stale = pending()
  assert.equal(count, 0)
  await session.reply(async () => {}, listen)
  resolve()
  await stale
  const stopped = pending()
  session.setActive(false)
  session.setActive(true)
  resolve()
  await stopped
  assert.equal(count, 1)
  const confirmation = session.turn()
  session.invalidate()
  assert.equal(confirmation(), false)
})

test("stop and cancel are standalone controls", () => {
  for (const text of ["Stop.", "Hey Ava, stop listening!", "Cancel", "Never mind"]) {
    assert.ok(endsConversation(text, "Ava"))
  }
  assert.equal(endsConversation("a bus at a stop", "Ava"), false)
})

for (const action of ["cancel", "timeout", "interim", "final"]) {
  test(`browser speech closes once and ignores late go after ${action}`, () => {
    let rec, timeout, aborted = 0
    const replies = []
    const { listen } = load("speech", {
      navigator: {}, clearTimeout() {}, setTimeout(fn) { timeout = fn },
      window: { SpeechRecognition: class {
        constructor() { rec = this }
        start() {}
        abort() { aborted++; this.onend() }
      } },
    })
    const ears = listen("browser", { onInterim() {}, onDone: r => replies.push(r.text ?? r.error) })
    const go = isFinal => rec.onresult({ results: [Object.assign([{ transcript: "go" }], { isFinal })] })
    go(action === "final")
    if (action === "cancel") ears.cancel()
    else if (action === "timeout") timeout()
    else rec.onend()
    go(true)
    rec.onend()
    timeout()
    assert.deepEqual(replies, action === "cancel" ? [] : [action === "final" ? "go" : "silent"])
    assert.equal(aborted, Number(["cancel", "timeout"].includes(action)))
  })
}

const turns = load("turn-taking")
const dialogue = load("conversation")

test("tap-to-talk stops for edits, hands-free continues and truncated transcripts always stop", () => {
  assert.equal(turns.routeTranscript("a forest", false, true), "review")
  assert.equal(turns.routeTranscript("a forest", true, true), "run")
  assert.equal(turns.routeTranscript("a forest", false, false), "run")
  assert.equal(turns.routeTranscript("x".repeat(500), true, false), "review")
  assert.equal(turns.routeTranscript("  ", true, false), "empty")
})

test("listening preferences affect briefs without stretching confirmations", () => {
  assert.equal(turns.readSensitivity("unknown"), null)
  assert.ok(turns.voiceThreshold(.01, "quiet") < turns.voiceThreshold(.01))
  assert.ok(turns.voiceThreshold(.01) < turns.voiceThreshold(.01, "noisy"))
  assert.equal(turns.turnDelay("answer", "and", true), 2000)
  assert.equal(turns.turnDelay("request", "and", true), 4400)
})

test("repeating a question never implies approval and a recent brief expires", () => {
  assert.equal(dialogue.asksToRepeat("Say that again, please"), true)
  assert.equal(dialogue.asksToRepeat("go and repeat that"), false)
  const previous = { at: 10, value: "draft" }
  assert.equal(dialogue.recentBrief(previous, 120009), "draft")
  assert.equal(dialogue.recentBrief(previous, 120010), null)
  assert.equal(dialogue.recentBrief(null), null)
})

function transcriber(codes) {
  const calls = []
  const { transcribeTurn } = load("speech", {
    AbortSignal, navigator: {onLine:true}, setTimeout(fn) { fn() },
    fetch: async (url, options) => {
      calls.push({url,options})
      const status=codes.shift()
      if(status===0)throw Error("offline")
      return {status,ok:status===200,json:async()=>({text:"  blue sky  "})}
    }
  })
  const controller=new AbortController()
  return {calls,controller,run:retry=>transcribeTurn(new Blob(["voice"], {type:"audio/webm"}),controller.signal,retry)}
}

test("only brief transcription gets one bounded retry, never an approval or cancelled turn", async () => {
  for(const fault of [502,504,0]){
    const t = transcriber([fault,200])
    let retries=0
    assert.equal((await t.run(()=>retries++)).text,"blue sky")
    assert.equal(retries,1)
    assert.equal(t.calls[0].options.body,t.calls[1].options.body)
    assert.ok(t.calls.every(c=>c.url==="/api/visio/listen"))
  }
  const answer=transcriber([502,200])
  assert.equal((await answer.run()).error,"busy")
  assert.equal(answer.calls.length,1)
  const cancelled=transcriber([502,200])
  await cancelled.run(()=>cancelled.controller.abort())
  assert.equal(cancelled.calls.length,1)
  const outage=transcriber([502,502,200])
  assert.equal((await outage.run(()=>{})).error,"busy")
  assert.equal(outage.calls.length,2)
})

test("permission, authentication and rate errors have separate recovery messages without replay",async()=>{
  for(const [code,reason] of [[401,"session"],[402,"quota"],[503,"busy"],[403,"access"],[429,"limit"],[415,"format"],[413,"format"]]){
    const t=transcriber([code,200])
    assert.equal((await t.run(()=>{})).error,reason)
    assert.equal(t.calls.length,1)
  }
  for(const [name,expected] of [["NotAllowedError","blocked"],["NotReadableError","inUse"],["NotFoundError","device"]]){
    const {listen}=load("speech",{navigator:{mediaDevices:{getUserMedia:async()=>{throw new DOMException("denied",name)}}},DOMException,MediaRecorder:class{},AbortController,setTimeout,clearTimeout,clearInterval})
    const heard=await new Promise(resolve=>listen("studio",{onDone:resolve,onLevel(){}}))
    assert.equal(heard.error,expected)
  }
})

test("preparing and saying an identical line shares one in-flight speech request",async()=>{
  let calls=0
  const {prepareLine}=load("speech",{AbortSignal,fetch:async()=>{calls++;return {ok:false}}})
  prepareLine("Got it.","kevin")
  prepareLine("Got it.","kevin")
  assert.equal(calls,1)
  prepareLine("Got it.","luana")
  assert.equal(calls,2)
})

/** Syllables with short dips between them, over a room's steady hum. Returns when each reading counted as talking. */
function hear(loudness, room, { sensitivity = "auto", lead = 400, talk = 3500, tail = 2000 } = {}) {
  const meter = turns.speechMeter(sensitivity)
  let quiet = 0, longestGap = 0
  for (let t = 0; t < lead + talk + tail; t += 60) {
    const speaking = t >= lead && t < lead + talk
    const syllable = speaking ? loudness * Math.abs(Math.sin((t - lead) / 130)) : 0
    const talking = meter.add(Math.hypot(room, syllable), 60)
    if (!speaking || t < lead + 300) { quiet = 0; continue }
    quiet = talking ? 0 : quiet + 60
    longestGap = Math.max(longestGap, quiet)
  }
  return { meter, longestGap }
}

test("a soft voice is heard to the end, and a room on its own is not a voice", () => {
  for (const loudness of [0.2, 0.05, 0.02, 0.012]) {
    const { meter, longestGap } = hear(loudness, 0.0012)
    assert.ok(meter.speechMs >= 1800, `${loudness}: ${meter.speechMs}ms counted`)
    // Silences this short never end a request.
    assert.ok(longestGap < 1000, `${loudness}: a ${longestGap}ms gap mid-sentence`)
  }
  for (const room of [0.0005, 0.004, 0.02, 0.035]) assert.ok(hear(0, room).meter.speechMs < 180, `room ${room}`)
  // Someone already talking when the microphone opens still counts.
  assert.ok(hear(0.05, 0.0012, { lead: 0 }).meter.speechMs >= 1800)
  // A voice over a loud fan.
  assert.ok(hear(0.15, 0.02).meter.speechMs >= 1200)
})

test("a dead microphone is told apart from missed words, and the server records why without the words", () => {
  assert.equal(hear(0, 0.0004).meter.tooQuiet, true)
  assert.equal(hear(0.02, 0.0012).meter.tooQuiet, false)
  const route = readFileSync(new URL("../src/app/api/visio/listen/route.ts", import.meta.url), "utf8")
  assert.match(route, /if \(!text && !interim\) console\.warn/)
  assert.doesNotMatch(route, /console\.\w+\([^\n]*\$\{(?:text|heard)/)
})

test("quiet recovery preserves both ends, caps gain and rejects silence and oversize clips", () => {
  assert.equal(turns.recoveryWav(new Float32Array(16000)), null)
  assert.equal(turns.recoveryWav(new Float32Array(46 * 16000 + 1)), null)
  const wav = new DataView(turns.recoveryWav(new Float32Array([0.01,0,-0.01])))
  assert.equal(wav.getUint32(24,true),16000)
  assert.equal(wav.getUint32(40,true),6)
  assert.equal(wav.getInt16(44,true),3932)
  assert.equal(wav.getInt16(48,true),-3932)
})

/** One reading of the microphone: a voice repeats 120 times a second, a room is only noise. */
let grain = 5
function sound(array, voice, room = 0) {
  for (let i = 0; i < array.length; i++) {
    const phase = (i / 48000 * 120) % 1
    grain = (grain * 16807) % 2147483647
    array[i] = voice * 2.6 * (Math.exp(-phase * 5) - 0.2) + room * 3.4 * (grain / 2147483647 - 0.5)
  }
}

test("tap to talk survives long pauses and only sends at Done or the stated limit", async () => {
  for (const limit of [false,true]) {
    let time=0, tick, recording, level=0, reply, calls=0
    const {listen}=load("speech",{
      Blob, AbortController, AbortSignal, setTimeout, clearTimeout, clearInterval(){}, setInterval(fn){tick=fn},
      performance:{now:()=>time},
      navigator:{mediaDevices:{getUserMedia:async()=>({getTracks:()=>[]})}},
      AudioContext:class {
        state="running"
        createAnalyser(){return {getFloatTimeDomainData:array=>sound(array,level)}}
        createMediaStreamSource(){return {connect(){},disconnect(){}}}
      },
      MediaRecorder:class {
        static isTypeSupported(){return true}
        start(){this.state="recording";recording=this}
        stop(){this.state="inactive";this.ondataavailable({data:new Blob(["end"])});void this.onstop()}
      },
      fetch:async(url,options)=>{calls++;assert.equal(await options.body.text(),"end");return {ok:true,json:async()=>({text:"open voice studio"})}}
    })
    const ears=listen("studio",{manual:true,onInterim(){},onLevel(){},onThinking(){},onDone:r=>{reply=r}})
    await new Promise(resolve=>setImmediate(resolve))
    for(time=60;time<=12000;time+=60){level=time>8500&&time<9000?0.04:0;tick()}
    assert.equal(recording.state,"recording")
    if(limit){time=45000;tick()}else ears.finish()
    await new Promise(resolve=>setImmediate(resolve))
    assert.equal(calls,1)
    assert.equal(reply.text,"open voice studio")
    assert.equal(Boolean(reply.atLimit),limit)
  }
})

/** Plays a turn on a pretend clock. `loud(t)` is the room, `words(t)` what a recording cut at t contains. */
async function playTurn({ quick=false, conversational = false, flush = false, finalWords, holdAt, finishAt, loud, words, reads = 1500, interimOk = true, interimStatus = 429, extraPause = false, until = 46000, engine = "running" }) {
  let time = 0, tick, level = 0, reply, doneAt
  const waiting = [], calls = { interim: 0, full: 0 }
  const settle = async () => { for (let i = 0; i < 6; i++) await new Promise(resolve => setImmediate(resolve)) }
  const { listen } = load("speech", {
    Blob, AbortController, AbortSignal, setTimeout, clearTimeout, clearInterval() { tick = () => {} }, setInterval(fn) { tick = fn },
    performance: { now: () => time },
    navigator: { onLine: true, mediaDevices: { getUserMedia: async () => ({ getTracks: () => [] }) } },
    AudioContext: class {
      state = engine === "suspended" ? "suspended" : "running"
      resume() { return Promise.resolve() }
      createAnalyser() { if (engine === "broken") throw Error("Analyser unavailable"); return { getFloatTimeDomainData: array => engine === "dead" ? array.fill(0) : (typeof level === "number" ? sound(array, level) : sound(array, level.voice, level.room)) } }
      createMediaStreamSource() { return { connect() {}, disconnect() {} } }
    },
    MediaRecorder: class {
      requestData = flush ? () => this.ondataavailable({ data: new Blob(["sample"]) }) : undefined
      static isTypeSupported() { return true }
      start() { this.state = "recording" }
      stop() { this.state = "inactive"; this.ondataavailable({ data: new Blob(["end"]) }); void this.onstop() }
    },
    fetch: (url, options) => {
      const interim = url.includes("interim"), text = !interim && finalWords ? finalWords : words(time)
      calls[interim ? "interim" : "full"]++
      return new Promise((resolve, reject) => {
        options.signal.addEventListener("abort", () => reject(new Error("aborted")))
        const ok = !interim || interimOk
        waiting.push({ at: time + reads, go: () => resolve({ ok, status: ok ? 200 : interimStatus, json: async () => ({ text }) }) })
      })
    },
  })
  let end, resumed = 0
  const recording = listen("studio", { onCaptureEnd: e => { end = e }, onResume: () => resumed++, quick, conversational, extraPause, onInterim() {}, onLevel() {}, onThinking() {}, onDone: r => { reply = r; doneAt = time } })
  await settle()
  for (time = 60; time <= until && !reply; time += 60) {
    if (time === holdAt) recording.hold()
    if (time === finishAt) recording.finish()
    level = loud(time)
    tick()
    for (const one of waiting.filter(w => w.at <= time)) { waiting.splice(waiting.indexOf(one), 1); one.go() }
    await settle()
  }
  return { reply, doneAt, calls, end, resumed }
}
// Speech dips between words; a steady level is a fan.
const talk = (...spans) => t => spans.some(([a, b]) => t >= a && t < b) ? (t % 420 < 90 ? 0.004 : 0.06) : 0.0005

test("a tapped request ends by itself and is read during the pause, not after it", async () => {
  const { reply, doneAt, calls } = await playTurn({ loud: talk([500, 3000]), words: () => "A dog surfing at sunset." })
  assert.equal(reply.text, "A dog surfing at sunset.")
  assert.ok(doneAt - 3000 >= 2000 && doneAt - 3000 <= 2700, `waited ${doneAt - 3000} ms`)
  assert.equal(calls.full, 0, "the same recording is never sent twice")
})

test("stopping mid-sentence keeps the turn open and nothing said later is lost", async () => {
  const full = "A woman running with her dog on the beach."
  const { reply, doneAt } = await playTurn({ loud: talk([500, 3000], [5500, 7500]), words: t => t < 5600 ? "A woman running with" : full })
  assert.equal(reply.text, full)
  assert.ok(doneAt > 7500)
})

test("someone who carries on while the pause is being read is not cut off", async () => {
  const { reply } = await playTurn({ loud: talk([500, 3000], [4000, 6000]), words: t => t < 4100 ? "Make a reel." : "Make a reel. Nine by sixteen." })
  assert.equal(reply.text, "Make a reel. Nine by sixteen.")
})

test("a last word said softly, after the early read, is not lost", async () => {
  // "... in the rain" trails off: too quiet to count as talking, too steady to be the room.
  const speech = talk([500, 3000])
  const { reply, calls } = await playTurn({ loud: t => t >= 3700 && t < 4100 ? 0.009 : speech(t), words: t => t < 3950 ? "A dog surfing in the city." : "A dog surfing in the city rain.", reads: 700 })
  assert.equal(reply.text, "A dog surfing in the city rain.")
  assert.equal(calls.full, 1)
})

test("a guessed transcript is passed on as one", async () => {
  const { transcribeTurn } = load("speech", { AbortSignal, navigator: { onLine: true }, setTimeout, fetch: async (url, options) => { sent = options.headers; return { status: 200, ok: true, json: async () => ({ text: "go", unsure: true }) } } })
  let sent
  const heard = await transcribeTurn(new Blob(["voice"], { type: "audio/webm" }), new AbortController().signal, undefined, "", ["Visio", "Tolú"])
  assert.equal(heard.unsure, true)
  assert.equal(decodeURIComponent(sent["X-Visio-Words"]), "Visio|Tolú")
})

test("music in the room no longer holds the turn open until the limit", async () => {
  // Swings enough to pass for speech the whole time.
  const { reply, doneAt } = await playTurn({ loud: t => (Math.floor(t / 240) % 2 ? 0.07 : 0.004), words: t => t < 3000 ? "A perfume" : "A perfume bottle on marble." })
  assert.equal(reply.text, "A perfume bottle on marble.")
  assert.ok(doneAt < 12000, `took ${doneAt} ms`)
})

test("when the early read fails the turn still ends and is read once in full", async () => {
  const { reply, doneAt, calls } = await playTurn({ loud: talk([500, 3000]), words: () => "A dog surfing.", interimOk: false })
  assert.equal(reply.text, "A dog surfing.")
  assert.equal(calls.full, 1)
  assert.ok(doneAt - 3000 <= 4500, `waited ${doneAt - 3000} ms`)
})

test("a slow read never holds the turn for long, and longer pauses are respected", async () => {
  const slow = await playTurn({ loud: talk([500, 3000]), words: () => "A dog surfing.", reads: 6000 })
  assert.equal(slow.reply.text, "A dog surfing.")
  assert.ok(slow.doneAt - 3000 <= 9000, `waited ${slow.doneAt - 3000} ms`)
  const patient = await playTurn({ loud: talk([500, 3000]), words: () => "A dog surfing.", extraPause: true })
  assert.ok(patient.doneAt - 3000 >= 2200, `waited ${patient.doneAt - 3000} ms`)
})

test("starting again while the same words are read back is never cut off", async () => {
  // A cough mid-pause asks for the same words twice; the person then carries on.
  const { reply, doneAt } = await playTurn({
    loud: talk([500, 2400], [3600, 3800], [5000, 7200]),
    words: t => t < 5200 ? "A woman running with" : "A woman running with a red umbrella.",
  })
  assert.equal(reply.text, "A woman running with a red umbrella.")
  assert.ok(doneAt > 7200)
})

/** Rooms that kept a real turn open to its limit: sound that comes and goes, unlike a steady fan. */
const seeded = () => { let s = 7; return () => (s = (s * 16807) % 2147483647) / 2147483647 }
const ROOMS = {
  "noise a microphone keeps switching off": r => () => r() < 0.15 ? 0.0005 : 0.003 + r() * 0.006,
  "a room the microphone turns up": r => () => 0.004 + r() * r() * 0.03,
  "small bumps": () => t => t % 900 < 120 ? 0.03 : 0.0015,
  "single clicks": () => t => t % 700 < 60 ? 0.05 : 0.0008,
  "chatter next door": () => t => 0.004 + Math.abs(Math.sin(t / 300)) * 0.02,
}
/** What a recording cut at `t` contains when `text` is spoken evenly over the given spans. */
const spoken = (text, ...spans) => t => {
  const total = spans.reduce((sum, [a, b]) => sum + b - a, 0), all = text.split(" ")
  const said = spans.reduce((sum, [a, b]) => sum + Math.max(0, Math.min(t, b) - a), 0)
  return all.slice(0, Math.floor(said / total * all.length + 0.01)).join(" ")
}
const inRoom = (name, loudness, ...spans) => {
  const r = seeded(), room = ROOMS[name](r)
  return t => {
    const speaking = spans.some(([a, b]) => t >= a && t < b), noise = room(t)
    return { voice: speaking && t % 420 >= 90 ? loudness * (0.6 + r() * 0.8) : 0, room: noise }
  }
}

test("a real, uneven room never holds a finished request open", async () => {
  for (const name of Object.keys(ROOMS)) for (const loudness of [0.04, 0.12]) for (const reads of [1300, 2600]) {
    let n = 0
    // Noise makes a reading waver: a word is sometimes heard differently.
    const early = spoken("Make a video of a dog surfing on big waves at sunset", [600, 4600])
    const words = t => t < 4600 ? early(t) : `Make a video of a dog ${n++ % 2 ? "surfing" : "surfin"} on big waves at sunset.`
    const { reply, doneAt, calls } = await playTurn({ loud: inRoom(name, loudness, [600, 4600]), words, reads })
    assert.match(reply.text, /at sunset/, name)
    assert.ok(doneAt - 4600 <= (reads > 2000 ? 15000 : 8000), `${name}, voice ${loudness}, reads ${reads}: ${doneAt - 4600} ms`)
    assert.ok(calls.interim <= 12, `${name}: ${calls.interim} early reads`)
    if (process.env.SHOW) console.log(name.padEnd(40), loudness, reads, doneAt - 4600, "ms", calls)
  }
})

test("someone who pauses to think in an uneven room still gets to finish", async () => {
  for (const name of Object.keys(ROOMS)) for (const loudness of [0.04, 0.12]) {
    const { reply, doneAt } = await playTurn({
      loud: inRoom(name, loudness, [600, 3000], [5000, 8000]),
      words: t => t < 5000 ? spoken("A woman running with", [600, 3000])(t) : `A woman running with ${spoken("a small white dog and a big red umbrella.", [5000, 8000])(t)}`.trim(),
    })
    assert.match(reply.text, /umbrella/, name)
    assert.ok(doneAt > 8000, name)
  }
})

test("starting again at any moment of a long pause never loses the rest", async () => {
  const lost = []
  for (const name of [null, ...Object.keys(ROOMS)]) for (let back = 3400; back <= 5600; back += 200) for (const reads of [1300, 2600]) {
    // A silence of 2.5 seconds is the longest a slow read can keep the turn open for.
    if (reads > 2000 && back > 5200) continue
    const spans = [[600, 3000], [back, back + 2500]]
    const { reply } = await playTurn({
      loud: name ? inRoom(name, 0.08, ...spans) : talk(...spans), reads,
      words: t => t < back ? spoken("A woman running with", [600, 3000])(t) : `A woman running with ${spoken("a dog and a red umbrella.", [back, back + 2500])(t)}`.trim(),
    })
    if (reply?.text !== "A woman running with a dog and a red umbrella.") lost.push(`${name ?? "quiet"} back at ${back}, reads ${reads}: ${reply?.text}`)
  }
  assert.deepEqual(lost, [])
})

test("a finished sentence still leaves two seconds to add something", async () => {
  const first = "Make a UGC ad for Coca-Cola, just 20 seconds.", more = "And make it vertical."
  for (const name of [null, ...Object.keys(ROOMS)]) for (const gap of [1000, 1500, 2000]) for (const reads of [500, 1300]) {
    const back = 3600 + gap, spans = [[600, 3600], [back, back + 1500]]
    const { reply, doneAt } = await playTurn({
      loud: name ? inRoom(name, 0.08, ...spans) : talk(...spans), reads,
      words: t => t < back ? spoken(first, [600, 3600])(t) : `${first} ${spoken(more, [back, back + 1500])(t)}`.trim(),
    })
    assert.equal(reply?.text, `${first} ${more}`, `${name ?? "quiet"}, ${gap} ms, reads ${reads}`)
    assert.ok(doneAt - back - 1500 >= 1900, `${name ?? "quiet"}: went ahead after ${doneAt - back - 1500} ms`)
  }
})

test("sound that never stops can't hold a finished request open", async () => {
  // Nearly as loud as the person: wind, typing, a fan that swells.
  for (const [name, room] of Object.entries({ steady: () => 0.03, swelling: t => 0.004 + Math.abs(Math.sin(t / 300)) * 0.04, knocking: t => t % 700 < 120 ? 0.06 : 0.002 })) {
    const said = spoken("Make a video of a dog surfing on big waves at sunset.", [600, 4600])
    const { reply, doneAt } = await playTurn({ loud: t => ({ voice: t >= 600 && t < 4600 && t % 420 >= 90 ? 0.08 : 0, room: room(t) }), words: said })
    assert.match(reply.text, /at sunset/, name)
    assert.ok(doneAt - 4600 <= 3600, `${name}: waited ${doneAt - 4600} ms`)
  }
})

test("when the browser's sound engine is off, the words show when someone has finished", async () => {
  const said = spoken("Make a video of a dog surfing on big waves at sunset.", [600, 4600])
  for (const engine of ["suspended", "dead", "broken"]) {
    const { reply, doneAt } = await playTurn({ engine, loud: () => 0, words: said })
    assert.match(reply.text, /at sunset/, engine)
    assert.ok(doneAt - 4600 <= 6000, `${engine}: waited ${doneAt - 4600} ms`)
  }
})

test("a pitch is told from noise at every microphone rate, for deep and high voices", () => {
  for (const rate of [16000, 44100, 48000]) {
    const size = rate > 32000 ? 2048 : 1024
    const wave = f => Float32Array.from({ length: size }, (_, i) => { const p = (i / rate * f) % 1; return 0.1 * (Math.exp(-p * 5) - 0.2) })
    for (const f of [85, 120, 210, 330]) assert.equal(turns.hasPitch(wave(f), rate), true, `${f} Hz at ${rate}`)
    let s = 9, smooth = 0, hits = 0
    const r = () => (s = (s * 16807) % 2147483647) / 2147483647 - 0.5
    for (let n = 0; n < 200; n++) hits += turns.hasPitch(Float32Array.from({ length: size }, () => n % 2 ? r() : (smooth = smooth * 0.97 + r() * 0.1)), rate) ? 1 : 0
    assert.ok(hits <= 6, `${hits} of 200 noises passed for a voice at ${rate}`)
    assert.equal(turns.hasPitch(new Float32Array(size), rate), false)
  }
})

test("a voice that drops towards the end of a sentence is still heard", () => {
  const meter = turns.speechMeter("auto")
  let gap = 0, longest = 0
  for (let t = 0; t < 6000; t += 60) {
    const fade = t < 3000 ? 1 : 0.35
    gap = meter.add(Math.hypot(0.001, 0.08 * fade * Math.abs(Math.sin(t / 130))), 60) ? 0 : gap + 60
    longest = Math.max(longest, gap)
  }
  assert.ok(longest < 450, `${longest} ms gap`)
})

test("a wavering reading is the same request; one more word is not", () => {
  const said = (...texts) => { const done = turns.wordsStopped(); return texts.map((text, i) => done(text, i * 2500, 1200)).at(-1) }
  assert.equal(said("A dog surfing on big waves at sunset", "A dog surfin' on big waves, at sunset."), true)
  assert.equal(said("Make a reel", "Make a reel big"), false)
  assert.equal(said("A woman with a red umbr", "A woman with a red umbrella"), false)
  assert.equal(said("Go", "No"), false)
  assert.equal(said("", ""), false)
})

test("conversation waits through a thinking pause and keeps the next phrase", async () => {
  const full = "Open with a quiet shot of the harbour"
  const r = await playTurn({ conversational: true, extraPause: true, loud: talk([500, 2700], [7800, 9800]),
    words: t => t < 7900 ? "Open with" : full })
  assert.equal(r.reply.text, full)
  assert.ok(r.doneAt >= 18200 && r.doneAt < 18700)
})

test("hands-free allows a delayed follow-up and gives short replies the full grace period", async () => {
  const r = await playTurn({ conversational: true, loud: talk([11000, 12300]), reads: 300, words: () => "Okay." })
  assert.equal(r.reply.text, "Okay.")
  assert.ok(r.doneAt >= 17200 && r.doneAt < 18100)
})

test("keep listening overrides automatic turn endings until Done", async () => {
  const r = await playTurn({ conversational: true, holdAt: 2400, finishAt: 15000,
    loud: talk([500, 2100], [12100, 14000]), words: t => t < 12200 ? "Rain" : "Rain at dawn" })
  assert.equal(r.reply.text, "Rain at dawn")
  assert.ok(r.doneAt >= 15000)
})

test("UGC brief survives a late restart and stale previews, including brand and duration", async () => {
  const finalWords = "I'm thinking about a UGC ad for Coca-Cola, twenty seconds."
  const r = await playTurn({ conversational: true, flush: true, loud: talk([500, 2500], [6100, 8100]),
    words: () => "I'm thinking about a UCG.", finalWords, reads: 250 })
  assert.equal(r.reply.text, finalWords)
  assert.equal(r.calls.full, 2)
  // Last voiced sample is at 7920 ms, followed by a dip in the simulated voice.
  assert.ok(r.doneAt >= 12920 && r.doneAt < 13400, String(r.doneAt))
})

test("five seconds of quiet sends automatically and matching reads avoid another network trip", async () => {
  const r = await playTurn({ conversational: true, flush: true, loud: talk([500, 2500]),
    words: () => "A twenty-second ad", reads: 1000 })
  assert.equal(r.reply.text, "A twenty-second ad")
  assert.equal(r.calls.full, 1)
  assert.ok(r.doneAt >= 7400 && r.doneAt < 7700, String(r.doneAt))
})

test("speaking during the last second invalidates verified words and restarts the clock", async () => {
  const r = await playTurn({ conversational: true, flush: true, loud: talk([500, 2500], [7000, 8400]),
    words: t => t < 7100 ? "An ad" : "An ad for Coca-Cola", reads: 500 })
  assert.equal(r.reply.text, "An ad for Coca-Cola")
  assert.equal(r.end.reason, "Automatic")
  assert.equal(r.resumed, 1)
  assert.ok(r.end.stopped - r.end.lastVoice >= 5000 && r.end.stopped - r.end.lastVoice < 5060)
  assert.ok(r.doneAt >= 13300 && r.doneAt < 13600, String(r.doneAt))
})

test("persistent room noise cannot hold an unchanged conversation until 45 seconds", async () => {
  const r = await playTurn({ conversational: true, loud: t => Math.floor(t / 240) % 2 ? 0.07 : 0.004,
    words: t => t < 3000 ? "A perfume" : "A perfume bottle on marble.", reads: 500 })
  assert.equal(r.reply.text, "A perfume bottle on marble.")
  assert.ok(r.doneAt >= 8000 && r.doneAt < 12000, String(r.doneAt))
})

test("tapping Done records a manual finish and does not claim five seconds", async () => {
  const r = await playTurn({ conversational: true, finishAt: 3000, loud: talk([500,2400]), words: () => "An ad" })
  assert.equal(r.end.reason, "Tapped")
  assert.equal(r.end.stopped, 3000)
  assert.ok(r.end.stopped - r.end.lastVoice < 1000)
})

test("voice timing separates detection, waiting and playback, with no words saved", () => {
  let now = 6000
  const store = new Map()
  const {voiceTimer} = load("voice-timing", { performance: {now: () => now}, sessionStorage: {
    getItem: k => store.get(k), setItem: (k,v) => store.set(k,v),
  }})
  const clock = voiceTimer("one")
  clock.begin({reason:"Automatic", lastVoice:1000, stopped:6000, prepared:true, said:"private words"})
  clock.mark("transcript")
  now += 5
  clock.mark("sent")
  now += 350
  clock.mark("response")
  now += 200
  clock.mark("playback")
  now += 2100
  clock.finish("Completed")
  clock.finish("Stopped")
  const rows = Object.fromEntries(voiceTimer("one").read())
  assert.equal(rows["Reply playback"], "Completed")
  assert.equal(rows["Audio played"], "2100 ms")
  assert.equal(rows["Detected pause"], "5000 ms")
  assert.equal(rows["Submission to reply or action"], "350 ms")
  assert.equal(rows["Last speech to reply audio"], "5555 ms")
  assert.equal(voiceTimer("two").read().length, 0)
  assert.ok(![...store.values()][0].includes("private words"))
})

test("early interpretation is reused only for matching words, page and context", async () => {
  let calls = 0
  const location = {pathname:"/dashboard", search:""}
  const {previewIntent} = load("understand-client", {location, URLSearchParams, AbortController, AbortSignal,
    fetch: async () => { calls++; return {ok:true,json:async()=>({say:"Ready"})} }})
  const ctx = {editing:false,previous:null}
  const first = previewIntent()
  first.prepare("make an ad",ctx)
  first.prepare("make an ad",ctx)
  assert.equal((await first.take("make an ad",ctx)).say,"Ready")
  assert.equal(calls,1)
  const second = previewIntent()
  second.prepare("make an ad",ctx)
  assert.equal(second.take("make an ad for tea",ctx),null)
  const third = previewIntent()
  third.prepare("make an ad",ctx)
  location.pathname = "/dashboard/editor"
  assert.equal(third.take("make an ad",ctx),null)
  const last = previewIntent()
  last.prepare("make an ad",ctx)
  last.cancel()
  assert.equal(last.take("make an ad",ctx),null)
})

test("playback reports natural completion or cancellation exactly once even with a late end event", async () => {
  const results = []
  let source
  const {unlockSound, say, hush} = load("speech", {
    AbortSignal, setTimeout, clearTimeout,
    fetch: async () => ({ok:true, arrayBuffer:async () => new ArrayBuffer(1)}),
    AudioContext: class {
      state = "running"
      async decodeAudioData(){ return {duration:1} }
      createBufferSource(){ return source = {connect(){}, start(){}, stop(){}} }
    },
  })
  unlockSound()
  for (const cancel of [false,true]) {
    let started
    const playing = new Promise(resolve => {started = resolve})
    const line = say("Confirm?", {voice:"test",muted:false,onPlayback:started,onFinish:r=>results.push(r)})
    await playing
    if (cancel) hush()
    source.onended()
    await line
  }
  assert.deepEqual(results, ["Completed","Stopped"])
})

test("hands-free hands the beginning of an interruption to the recorder and releases both tracks", async () => {
  let tick, stopped = 0, volume = 0.01, channels = 0, delay
  const stream = () => {
    const tracks = [{readyState:"live",stop(){ stopped++ }}]
    return {getTracks:()=>tracks,getAudioTracks:()=>tracks}
  }
  const node = {connect(){}, disconnect(){}}
  let armed
  const watching = new Promise(resolve => {armed = resolve})
  const {unlockSound,say,releaseWarmMic} = load("speech", {
    AbortSignal, setTimeout, clearTimeout, clearInterval(){}, performance,
    setInterval(fn){tick=fn;armed();return 1},
    navigator:{permissions:{query:async()=>({state:"granted"})},mediaDevices:{getUserMedia: async()=>stream()}},
    fetch:async()=>({ok:true,arrayBuffer:async()=>new ArrayBuffer(1)}),
    AudioContext:class {
      state="running"
      async decodeAudioData(){return {duration:2}}
      createBufferSource(){return {...node,start(){},stop(){}}}
      createMediaStreamSource(){return node}
      createMediaStreamDestination(){return {stream:stream()}}
      createDelay(){return delay={...node,delayTime:{}}}
      createAnalyser(){
        const output = channels++ === 0
        return {...node,getFloatTimeDomainData(data){data.fill(output?0.1:volume)}}
      }
    },
  })
  unlockSound()
  let result
  const line=say("Ready?",{muted:false,voice:"test",bargeIn:true,onFinish:r=>result=r})
  await watching
  for(let i=0;i<20;i++)tick()
  assert.equal(result,undefined)
  volume=0.3
  for(let i=0;i<4;i++)tick()
  await line
  assert.equal(result,"Interrupted")
  assert.equal(delay.delayTime.value,0.35)
  assert.equal(stopped,0)
  releaseWarmMic()
  assert.equal(stopped,2)
})

test("quick mode keeps unfinished phrases and extra pauses, speeds up complete turns",async()=>{
 for(const [words,extraPause,delay] of [["A twenty second ad",false,3000],["An ad for",false,5000],["A twenty second ad",true,7000]]){
 const r=await playTurn({conversational:true,quick:true,extraPause,flush:true,loud:talk([500,2500]),words:()=>words,reads:500})
 assert.equal(r.end.reason,"Automatic")
 assert.ok(Math.abs(r.doneAt-2500-delay)<250,JSON.stringify(r))
 }
 const r=await playTurn({conversational:true,quick:true,flush:true,loud:talk([500,2500],[5150,6000]),words:t=>t<5150?"Make an ad":"Make an ad for Coca-Cola",reads:500})
 assert.equal(r.reply.text,"Make an ad for Coca-Cola")
 assert.ok(r.doneAt>8800)
})

test("two-part speech starts before the tail arrives and interruption never restarts the tail",async()=>{
 const text="Start with a close shot of the bottle opening on ice. Hold this moment while the sound of the crowd rises and reveal the stadium in one move."
 for(const interrupt of [false,true]){
 let release,starts=0
 const sources=[],results=[]
 const audio={ok:true,arrayBuffer:async()=>new ArrayBuffer(1)}
 const {say,speechParts,hush,unlockSound}=load("speech",{AbortSignal,setTimeout,clearTimeout,
 fetch:async(_,opts)=>JSON.parse(opts.body).text.startsWith("Start")?audio:new Promise(r=>{release=r}),
 AudioContext:class{state="running";async decodeAudioData(){return {duration:5}} createBufferSource(){const s={start(){},stop(){},connect(){},disconnect(){}};sources.push(s);return s}}})
 assert.equal(speechParts(text).join(" "),text)
 assert.equal(speechParts("Ready?").length,1)
 unlockSound()
 const line=say(text,{muted:false,voice:"test",onPlayback:()=>starts++,onFinish:r=>results.push(r)})
 await new Promise(r=>setImmediate(r))
 assert.equal(sources.length,1)
 sources[0].onended()
 if(interrupt)hush()
 release(audio)
 await new Promise(r=>setImmediate(r))
 if(!interrupt)sources[1].onended()
 await line
 assert.equal(starts,1)
 assert.equal(sources.length,interrupt?1:2)
 assert.deepEqual(results,[interrupt?"Stopped":"Completed"])
 }
})

test("exhausted studio credits end the current turn without resending audio or accepting a command", async () => {
  const { reply, calls } = await playTurn({ loud: talk([500, 7000]), words: () => "go", interimOk: false, interimStatus: 402, reads: 100 })
  assert.equal(reply.error, "quota")
  assert.equal(reply.text, undefined)
  assert.equal(calls.interim, 1)
  assert.equal(calls.full, 0)
})

test("only explicit provider billing failures are reported as exhausted credits", async () => {
  const { loadTs } = await import("./load-ts.mjs")
  const { providerFailure } = await loadTs("core/services/provider-failure.ts")
  for (const cause of [{ error: { code: "insufficient_quota" } }, new Error("429 You have no credits remaining."), { code: "credit_balance_exhausted" }])
    assert.equal(providerFailure(cause), "quota")
  assert.equal(providerFailure({ status: 429 }), "throttled")
  assert.equal(providerFailure({ status: 502 }), "unavailable")
  assert.equal(providerFailure(null), "unavailable")
})

test("the listen route separates credit, throttle and transport failures without leaking provider text", async () => {
  const { loadTs } = await import("./load-ts.mjs")
  const failure = await loadTs("core/services/provider-failure.ts")
  const source = readFileSync("src/app/api/visio/listen/route.ts", "utf8")
  let error, calls = 0, backups = 0
  class Client {
    static APIError = Error
    static BadRequestError = class extends Error {}
    constructor(options) { assert.equal(options.maxRetries, 0) }
    audio = { transcriptions: { create() { calls++; throw error } } }
  }
  const imports = {
    "openai": { default: Client, toFile: async () => ({}) },
    "next/server": { NextResponse: Response },
    "@/core/services/health/store": {recordHealth() {}},
    "@/core/services/speech/transcribe": {async transcribeWords(){backups++;return {text:"go"}}},
    "@/core/services/provider-failure": failure,
    "@/core/services/visio/gate": { visioGate: async () => null },
    "@/core/utils/security/bounded-body": { readBoundedBytes: async () => new Uint8Array(600) },
    "@/core/services/visio/heard": { hearingKeywords() {}, hearingLanguages() {}, readHeard(text){return {text}} },
    "@/core/config/speech-models": { plainTranscriptionModel() {} },
  }
  const exports = {}, logs = []
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    { exports, require: name => imports[name], URL, AbortSignal, process: { env: {OPENAI_API_KEY:"test",ELEVENLABS_API_KEY:"test"} }, console: { error: (...args) => logs.push(args) } })
  for (const [status, code, expected] of [[429, "insufficient_quota", 402], [429, "rate_limit_exceeded", 503], [500, "", 502]]) {
    error = Object.assign(new Error("private details"), { status, code })
    const response = await exports.POST(new Request("https://example.test/listen", { method: "POST", headers: { "content-type": "audio/webm" } }))
    assert.equal(response.status, expected)
    assert.doesNotMatch(await response.text(), /private details/)
  }
  assert.equal(calls, 3)
  assert.equal(backups,0)
  const headers={"content-type":"audio/webm","x-visio-backup":"elevenlabs"}
  await exports.POST(new Request("https://example.test/listen?interim=1",{method:"POST",headers}))
  assert.equal(backups,0)
  const final=await exports.POST(new Request("https://example.test/listen",{method:"POST",headers}))
  assert.deepEqual(await final.json(),{text:"go",backup:true,unsure:true})
  assert.equal(backups,1)
  assert.doesNotMatch(JSON.stringify(logs), /private details/)
})

test("a throttled interim read waits for the final recording and keeps later words", async () => {
  const { reply, calls } = await playTurn({ loud: talk([500, 8200]), words: () => "Make an ad for twenty seconds.", interimOk: false, interimStatus: 503, reads: 100 })
  assert.equal(reply.text, "Make an ad for twenty seconds.")
  assert.equal(calls.interim, 1)
  assert.equal(calls.full, 1)
})

test("browser dictation can only create an editable draft, never approve or execute a request", () => {
  const agent = readFileSync("src/interface/components/visio/VisioAgent.tsx", "utf8")
  const draft = agent.slice(agent.indexOf("function dictateDraft("), agent.indexOf("function startListening("))
  assert.match(draft, /listen\("browser"[\s\S]*editTranscript\(/)
  assert.doesNotMatch(draft, /\b(?:submit|run|finish|answer)\(/)
  assert.match(agent, /onClick=\{dictateDraft\}>Dictate with browser/)
})

test("long spoken replies preserve the whole script within the speech route limit", () => {
  const {speechParts} = load("speech")
  const script = "First, open Create. Then choose the vertical shot. ".repeat(24).trim()
  const parts = speechParts(script)
  assert.equal(parts.join(" "), script)
  assert.ok(parts.every(p => p.length <= 400))
  const word = "x".repeat(399) + "🔥" + "x".repeat(440)
  const chunks = speechParts(word)
  assert.equal(chunks.join(""), word)
  assert.ok(chunks.every(p => p.length <= 400 && p.isWellFormed()))
})

test("stream fallback is limited to transient failures before playback", async () => {
  const {loadTs} = await import("./load-ts.mjs")
  const stream = await loadTs("interface/components/visio/stream.ts")
  for (const mode of ["network","after-start","denied","cancel"]) {
    const results = []
    let buffers = 0, starts = 0
    const {say,unlockSound,hush} = load("speech", {
      require: key => key === "./stream" ? {...stream, playStream:async (...args)=>{
        if(mode==="after-start") args[5]()
        if(mode==="denied") args[7]()
        if(mode==="cancel") hush()
        throw Error("Disconnected")
      }} : SHARED[key] ?? load(key.slice(2)),
      AbortSignal,AbortController,setTimeout,clearTimeout,
      fetch: async () => { buffers++;return {ok:true,arrayBuffer:async()=>new ArrayBuffer(1)} },
      AudioContext:class {
        state="running"
        createBuffer(){}
        createGain(){}
        async decodeAudioData(){ return {duration:1} }
        createBufferSource(){return {connect(){},start(){this.onended()},disconnect(){}}}
      }
    })
    unlockSound()
    await say("Confirm?",{muted:false,voice:"test",onPlayback:()=>starts++,onFinish:r=>results.push(r)})
    assert.equal(buffers,mode==="network"?1:0,mode)
    assert.equal(starts,["network","after-start"].includes(mode)?1:0,mode)
    assert.deepEqual(results,[mode==="network"?"Completed":"Stopped"])
  }
})

test("losing a microphone ends the turn once without sending the interrupted recording",async()=>{
  let lost, stopped=0
  const replies=[]
  const track={stop(){stopped++},addEventListener(event,fn){if(event==="ended")lost=fn}}
  const {listen}=load("speech",{
    AbortController,setTimeout,clearTimeout,clearInterval,setInterval,
    navigator:{mediaDevices:{getUserMedia:async()=>({getAudioTracks:()=>[track],getTracks:()=>[track]})}},
    performance,MediaRecorder:class{
      static isTypeSupported(){return true}
      start(){this.state="recording"}
    }
  })
  listen("studio",{onDone:v=>replies.push(v.error),onLevel(){},onThinking(){},onInterim(){}})
  await new Promise(resolve=>setImmediate(resolve))
  lost()
  lost()
  assert.deepEqual(replies,["device"])
  assert.equal(stopped,1)
})

test("repeated short background bursts cannot keep the Coca-Cola request recording", async () => {
  const text = "Create a 20-second UGC ad for Coca-Cola."
  const r = await playTurn({ conversational: true, flush: true, reads: 450,
    loud: t => t < 3000 ? {voice: 0.13, room: 0.001} : {voice: 0, room: t % 1800 < 330 ? 0.08 : 0.002},
    words: t => t < 3000 ? "Create a 20-second" : text })
  assert.equal(r.reply.text, text)
  assert.ok(r.doneAt >= 7900 && r.doneAt < 12000, String(r.doneAt))
})

test("Coca-Cola standard voice sends at five seconds with the verified full request", async () => {
  const text = "Hey Visio, create a 20-second UGC ad for Coca-Cola."
  const r = await playTurn({ conversational: true, flush: true, reads: 900,
    loud: talk([500,4500]), words: spoken(text, [500,4500]) })
  assert.equal(r.reply.text, text)
  assert.equal(r.end.reason, "Automatic")
  assert.ok(r.end.stopped - r.end.lastVoice >= 5000 && r.end.stopped - r.end.lastVoice < 5060)
  assert.ok(r.end.prepared)
  assert.ok(r.doneAt - r.end.stopped < 100)
})

test("disputed brand names need review even if the final transcript sounds confident", async () => {
  const finalWords = "Hey Visio, let's make a 20-second ad for Quackula."
  const r = await playTurn({conversational:true,flush:true,loud:talk([500,3500]),reads:500,
    words: () => "Hey Visio, let's make a 20-second ad for Coca-Cola.",finalWords})
  assert.equal(r.reply.text,finalWords)
  assert.equal(r.reply.unsure,true)
  assert.equal(r.end.reason,"Automatic")
  assert.equal(r.end.prepared,false)
})

test("the same ad written two ways is accepted without a second question", async () => {
  const finalWords = "Hey Visio, let us make a twenty-second ad for Coca Cola."
  const r = await playTurn({conversational:true,flush:true,loud:talk([500,3500]),reads:500,
    words: () => "Um, hey Visio, let's make a 20 second ad for Coca-Cola.",finalWords})
  assert.equal(r.reply.text,finalWords)
  assert.ok(!r.reply.unsure)
})
