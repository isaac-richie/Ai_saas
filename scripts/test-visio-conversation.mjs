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
