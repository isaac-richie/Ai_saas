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
