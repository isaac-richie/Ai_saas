import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import vm from "node:vm"
import ts from "typescript"

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8")
const module = { exports: {} }
vm.runInNewContext(ts.transpileModule(read("../src/core/services/visio/command.ts"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { module, exports: module.exports })
const { parseVisioCommand, parseVisioAnswer, cleanAgentName } = module.exports
const video = (text) => { const c = parseVisioCommand(text); assert.equal(c.kind, "fast_video", text); return [c.prompt, c.seconds, c.ratio] }

test("Visio pulls the idea, length and shape out of a request", () => {
  assert.deepEqual(video("Hey Visio, make me a fast video of a woman running"), ["A woman running", null, null])
  assert.deepEqual(video("hey visual I want you to make me fast video of a woman running"), ["A woman running", null, null])
  assert.deepEqual(video("Create a 10 second vertical video of a crow at dawn please"), ["A crow at dawn", 10, "9:16"])
  assert.deepEqual(video("make a clip of rain on glass, eight seconds long, in widescreen"), ["Rain on glass", 8, "16:9"])
  assert.deepEqual(video("make a square video of a cat"), ["A cat", null, "1:1"])
  assert.deepEqual(video("a lighthouse in a storm"), ["A lighthouse in a storm", null, null])
})

test("words inside the idea don't change the tool or the shape", () => {
  assert.deepEqual(video("make a video of a woman watching a movie reel"), ["A woman watching a movie reel", null, null])
  assert.deepEqual(video("make a video of a busy town square"), ["A busy town square", null, null])
  assert.deepEqual(video("make a video of a desert landscape"), ["A desert landscape", null, null])
})

test("other tools and empty asks are never turned into a quick video", () => {
  for (const text of ["make me three UGC ads for my skincare brand", "make a cartoon reel about a lost dog", "make a long film about the sea"]) assert.equal(parseVisioCommand(text).kind, "unsupported", text)
  for (const text of ["", "hey Visio", "make me a video"]) assert.equal(parseVisioCommand(text).kind, "unclear", text)
})

test("only a clear yes goes ahead", () => {
  for (const text of ["go", "Yes.", "yeah do it", "Okay, go ahead.", "Let’s go!", "yes please make it now"]) assert.equal(parseVisioAnswer(text), "go", text)
  for (const text of ["no", "don't go", "stop", "wait, not yet", "go back"]) assert.equal(parseVisioAnswer(text), "stop", text)
  for (const text of ["", "hmm", "okay", "Thank you.", "a woman running", "I need to go to the shop", "go to the store", "make it vertical"]) assert.equal(parseVisioAnswer(text), null, text)
})

test("the demo is local only and never presses the paid button", () => {
  assert.match(read("../src/app/dev/visio/page.tsx"), /NODE_ENV === 'production'\) notFound\(\)/)
  assert.doesNotMatch(read("../src/app/dev/visio/DevVisio.tsx"), /\.click\(\)|VisioDock/)
})

test("a renamed assistant answers to its name", () => {
  assert.equal(cleanAgentName("  Ma<x>!  "), "Max")
  assert.equal(cleanAgentName("***"), "Visio")
  assert.equal(parseVisioCommand("hey Max, make a video of a cat", "Max").prompt, "A cat")
  assert.equal(parseVisioCommand("hey Max", "Max").kind, "unclear")
})

test("the voice routes need a signed-in beta member, and limit size and pace", () => {
  for (const route of ["speak", "listen"]) {
    const code = read(`../src/app/api/visio/${route}/route.ts`)
    assert.match(code, /visioGate\(/)
  }
  const gate = read("../src/core/services/visio/gate.ts")
  assert.match(gate, /status: 401/); assert.match(gate, /hasBetaAccess/); assert.match(gate, /checkRateLimit/)
})

test("Visio never falls back to the browser's robotic voice", () => {
  assert.doesNotMatch(read("../src/interface/components/visio/speech.ts"), /speechSynthesis/)
  assert.match(read("../src/app/api/visio/speak/route.ts"), /style: "conversation"/)
})
