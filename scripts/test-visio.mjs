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
  for (const text of ["make a branded campaign for skincare", "make another episode about the sea"]) assert.equal(parseVisioCommand(text).kind, "unsupported", text)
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

test("Reels and edits have separate destinations", () => {
  const reel = parseVisioCommand("Hey Visio, make a fifteen-second cartoon reel about a lost puppy")
  assert.deepEqual([reel.kind, reel.genre, reel.seconds, reel.prompt], ["reel","cartoon",15,"a lost puppy"])
  assert.equal(parseVisioCommand("make a reel").kind, "unclear")
  assert.equal(parseVisioCommand("make a reel about travel for sixty seconds").seconds, 60)
  assert.equal(parseVisioCommand("edit this video, fade in the first clip").prompt, "fade in the first clip")
  assert.equal(parseVisioCommand("trim the first clip").kind, "edit")
})

test("Studio requests protect existing drafts, recheck changes and submit only once", async () => {
  const exports = {}
  const location = { pathname: "/dashboard/editor", href: "/dashboard/editor?project=test" }
  let clicks = 0
  const button = { isConnected: true, click: () => clicks++ }
  const draft = { isConnected: true, value: "unfinished", form: { querySelector: () => button } }
  const stage = { look: () => draft, find: async () => draft, type: async (el, text) => { el.value = text }, moveTo: async () => {}, press: async (_, act) => act() }
  const source = read("../src/interface/components/visio/studio-show.ts")
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { exports, location, document: { querySelectorAll: () => [], querySelector: () => null }, require: () => ({ VisioProblem: Error, REEL_LENGTHS: [15,30,60], pageAlerts: () => new Set(), awaitOutcome: async () => ({ ok: "slow" }), plainProblem: (m) => m }) })
  const show = exports.studioShow(() => {})
  const prepare = () => show.prepare(stage, parseVisioCommand("trim the last clip"), () => {})
  await assert.rejects(prepare(), /existing draft/)
  assert.equal(draft.value, "unfinished")
  draft.value = ""
  await prepare()
  draft.value = "different"
  await assert.rejects(show.finish(stage, () => {}), /changed/)
  draft.value = ""
  await prepare()
  assert.equal(clicks, 0)
  await show.finish(stage, () => {})
  await assert.rejects(show.finish(stage, () => {}), /changed/)
  assert.equal(clicks, 1)
  location.pathname = "/dashboard/reels"
  await assert.rejects(show.prepare(stage, parseVisioCommand("make a 45 second reel about cats"), () => {}), /15, 30 or 60/)
})

test("Done talking and permission timeout both release a late microphone", async () => {
  for (const manual of [true, false]) {
    let grant, timeout, stopped = 0
    const results = []
    const exports = {}
    const navigator = { mediaDevices: { getUserMedia: () => new Promise(resolve => { grant = resolve }) } }
    const source = read("../src/interface/components/visio/speech.ts")
    vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
      { exports, navigator, MediaRecorder: class {}, AbortController, clearInterval, clearTimeout, setTimeout: fn => { timeout = fn }, require: speechImports })
    const ears = exports.listen("studio", { onDone: result => results.push(result.error), onLevel: () => {} })
    if (manual) ears.finish()
    else timeout()
    assert.deepEqual(results, ["unavailable"])
    grant({ getTracks: () => [{ stop: () => stopped++ }] })
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(stopped, 1)
    assert.equal(results.length, 1)
  }
})

test("realistic commands route to the right pipeline, including spoken names", () => {
  const cases = {
    ugc: ["make me three UGC ads for my skincare brand", "make a U G C video for fresh coffee", "create an ad for a film festival", "draft a campaign for running shoes"],
    motion_ad: ["create a motion ad for an AI editor"],
    film: ["make a long film about the sea", "make a 2 minute movie about a village", "build a long-form video about forests"],
    mimic: ["mimic this performance with a sunset backdrop", "mimic: change my shirt to blue"],
    reel: ["make a cartoon reel about a film crew", "make a product ad reel about shoes", "make a reel about a movie"],
    edit: ["edit this video, add captions", "split the second clip"],
    image: ["create a still of a hummingbird", "make an image of a film set"],
    fast_video: ["make a video of a movie premiere", "make a quick video of a dog watching a reel"],
    unclear: ["cancel", "not yet", "go", "yes", "make it longer", "delete the project", "post to TikTok", "upload my movie", "make an ad", "make a reel about", "make a photo"],
  }
  for (const [kind, phrases] of Object.entries(cases)) for (const phrase of phrases) {
    assert.equal(parseVisioCommand("Hey Visual, " + phrase).kind, kind, phrase)
  }
  for (const [phrase, step] of [["make the cast","cast"],["generate the stills","stills"],["animate my reel","clips"],["export the reel","export"]]) {
    assert.equal(parseVisioCommand(phrase).step, step)
  }
  for (const [phrase, step] of [["make the stills now","stills"],["make the cast please","cast"],["export the reel now","export"]]) {
    assert.equal(parseVisioCommand(phrase).step, step, phrase)
  }
  assert.equal(parseVisioCommand("draw me a picture of a cat").kind, "image")
  assert.equal(parseVisioCommand("draw me a picture of a cat").prompt, "a cat")
  assert.equal(parseVisioCommand("mimic this performance at sunset").prompt, "at sunset")
  assert.equal(parseVisioCommand("mimic this with a beach backdrop").prompt, "with a beach backdrop")
  assert.equal(parseVisioCommand("mimic: change my shirt to blue").prompt, "change my shirt to blue")
  for (const text of ["go?", "go 3", "yes $200", "go and change the shot", "go now or wait", "yes but no"]) {
    assert.notEqual(parseVisioAnswer(text), "go", text)
  }
})

const actions = {
  'Generate the UGC campaign': 'ugc_generate', 'Preview motion ad': 'motion_preview',
  'Render the final motion ad': 'motion_final', 'Generate my Mimic take': 'mimic_generate',
  'Approve the film direction': 'film_approve', 'Create the film workspace': 'film_workspace',
  'Open the takes': 'film_takes', 'Generate the next film take': 'film_generate', 'Export this timeline': 'editor_export',
}
const controls = {}
const page = { href: '/studio' }
vm.runInNewContext(ts.transpileModule(read('../src/interface/components/visio/continuation.ts'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { exports: controls, location: page })
for (const [phrase, action] of Object.entries(actions)) {
  test(`${action}: routes, checks approval and blocks stale or concurrent submits`, async () => {
    assert.equal(parseVisioCommand('Hey Visio, ' + phrase + '.').action, action)
    for (const change of ['rights','disabled','cost','draft','project','button','duplicate']) {
      let clicks = 0
      const button = { matches: () => false, click() { clicks++ } }
      let current = button
      const register = (question = 'Ready?', id = 1, allowed = true) => controls.voiceAction(action, question, [id], allowed).ref(button)
      const stage = { look: selector => selector.includes(action) ? current : null, moveTo() {}, press(el, act) {
        if (change === 'rights') register('Ready?', 1, false)
        if (change === 'disabled') button.matches = () => true
        if (change === 'cost') register('Ready for 10 units?')
        if (change === 'draft') register('Ready?', 2)
        if (change === 'project') page.href += '/other'
        if (change === 'button') current = {...button}
        act(el)
      } }
      const prepare = () => controls.prepareContinuation(stage, action, message => new Error(message))
      await assert.rejects(prepare())
      register()
      const step = await prepare()
      assert.equal(step.question, 'Ready?')
      assert.equal(clicks, 0)
      const result = await Promise.allSettled([step.submit(), step.submit()])
      const expected = change === 'duplicate' ? 1 : 0
      assert.equal(result.filter(r => r.status === 'fulfilled').length, expected, change)
      assert.equal(clicks, expected, change)
    }
  })
}
test('spoken numbers and unrelated subjects stay in their own tools', () => {
  for (const [n, word] of [[2,'two'], [3,'3'], [4,'four'], [5,'five']]) {
    const cmd = parseVisioCommand(`Make me ${word} UGC ads for our new coffee mug`)
    assert.equal(cmd.count, n)
    assert.equal(cmd.prompt, 'our new coffee mug')
  }
  assert.equal(parseVisioCommand('Make a video of someone taking a photo').kind, 'fast_video')
  for (const answer of ['yes 别', 'go нет', 'yes?','go 2','no go','yes, but wait']) assert.notEqual(parseVisioAnswer(answer), 'go')
})

function speechImports(key) {
  if (key !== "./turn-taking") return undefined
  const exports = {}
  vm.runInNewContext(ts.transpileModule(read("../src/interface/components/visio/turn-taking.ts"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { exports })
  return exports
}

test('no browser speech recognition leaves typing available without throwing', () => {
  const exports = {}
  vm.runInNewContext(ts.transpileModule(read('../src/interface/components/visio/speech.ts'), {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText, {exports,window:{},clearTimeout,require:speechImports})
  let error
  exports.listen('browser', {onDone: result => { error = result.error }}).cancel()
  assert.equal(error, 'unavailable')
})
