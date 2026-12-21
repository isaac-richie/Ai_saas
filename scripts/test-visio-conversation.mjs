import test from "node:test"
import assert from "node:assert/strict"
import vm from "node:vm"
import { readFileSync } from "node:fs"
import ts from "typescript"

function load(file, globals = {}) {
  const exports = {}
  const source = readFileSync(new URL(`../src/interface/components/visio/${file}.ts`, import.meta.url), "utf8")
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText, { exports, require: (key) => key.startsWith("./") ? load(key.slice(2)) : undefined, ...globals })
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
  assert.equal(turns.turnDelay("answer", 400, "and", true), 1000)
  assert.equal(turns.turnDelay("request", 400, "and", true), 4000)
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
  for(const [code,reason] of [[401,"session"],[403,"access"],[429,"limit"],[415,"format"],[413,"format"]]){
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

test("tap to talk survives long pauses and only sends at Done or the stated limit", async () => {
  for (const limit of [false,true]) {
    let time=0, tick, recording, level=0, reply, calls=0
    const {listen}=load("speech",{
      Blob, AbortController, AbortSignal, setTimeout, clearTimeout, clearInterval(){}, setInterval(fn){tick=fn},
      performance:{now:()=>time},
      navigator:{mediaDevices:{getUserMedia:async()=>({getTracks:()=>[]})}},
      AudioContext:class {
        state="running"
        createAnalyser(){return {getFloatTimeDomainData:array=>array.fill(level)}}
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
