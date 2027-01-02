import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import vm from "node:vm"
import { loadTs } from "./load-ts.mjs"
const navigation = await loadTs("core/config/studio-navigation.ts")
const location = { href: "https://studio.test/create" }
import ts from "typescript"

function load(file, imports = {}) {
  const exports = {}
  const source = readFileSync(new URL("../src/interface/components/" + file + ".ts", import.meta.url), "utf8")
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } })
  vm.runInNewContext(outputText, { exports, require: key => imports[key], location, setTimeout, document: { querySelector: () => null } })
  return exports
}
const forms = load("fast-video/production-form")
const { prepareProduction } = load("visio/production-show", {
  "@/core/config/studio-navigation": navigation, "../fast-video/production-form": forms, "./VisioAgent": { VisioProblem: Error },
  "./outcome": { pageAlerts: () => new Set(), awaitOutcome: async () => ({ ok: "slow" }) },
})
const prompt = "A sunrise over Lagos"
function setup(kind) {
  const clicks = []
  const field = { value: "" }
  const button = { click() { clicks.push(forms.takeFilmApproval(button)) } }
  const draft = {
    brief: "", available: true, context: [3], action: "Plan",
    write(value) { field.value = draft.brief = value },
  }
  forms.productionForm(draft)(button)
  const elements = new Map([
    ["#ads-ugc", {}], ['[data-film-brief="true"]', {}],
    [`details[data-production="${kind}"]`, {}], [`details[data-production="${kind}"][open]`, {}],
    [`[role="tab"][aria-controls="create-panel-${kind === "film" ? "film" : "quick"}"]`, { getAttribute: () => "true" }],
    [{ film: "#production-brief", motion_ad: "#motion-brief", ugc: "#ugc-brief" }[kind], field],
    [`button[data-plan="${kind}"]`, button],
  ])
  const stage = {
    ready() {}, look: key => elements.get(key),
    find(key) { assert.ok(elements.has(key), key); return elements.get(key) },
    press(el, act) { stage.before?.(el); act(el) },
    onCancel(fn) { stage.cancel = fn },
  }
  return { stage, draft, button, clicks, prepare: () => prepareProduction(stage, { kind, prompt }, assert.fail) }
}

for (const kind of ["ugc", "motion_ad", "film"]) {
  test(kind + " waits for approval and only submits once", async () => {
    const f = setup(kind)
    const action = await f.prepare()
    assert.equal(f.draft.brief, prompt)
    assert.deepEqual(f.clicks, [])
    await action.submit()
    await assert.rejects(action.submit())
    assert.deepEqual(f.clicks, [kind === "film"])
    assert.equal(forms.takeFilmApproval(f.button), false)
  })
  test(kind + " replaces an old brief, puts it back on no, and protects late edits", async () => {
    const f = setup(kind)
    f.draft.write("my ceramic mug that keeps coffee hot")
    const step = await f.prepare()
    assert.equal(f.draft.brief, prompt)
    assert.match(step.question, /I replaced the old brief, “my ceramic mug that keeps coffee hot”\. Say no and I’ll put it back\./)
    f.stage.cancel()
    assert.equal(f.draft.brief, "my ceramic mug that keeps coffee hot")
    assert.deepEqual(f.clicks, [])
    const same = setup(kind)
    same.draft.write(prompt)
    assert.doesNotMatch((await same.prepare()).question, /replaced/)
    const late = setup(kind)
    late.stage.before = () => late.draft.write("late edit")
    await assert.rejects(late.prepare())
    assert.equal(late.draft.brief, "late edit")
    const busy = setup(kind)
    busy.draft.available = false
    await assert.rejects(busy.prepare(), kind === "film" ? /reference files attached or is busy/ : /already has a plan, ads or reference photos/)
  })
  test(kind + " rechecks context at click time", async () => {
    for (const change of [f => f.draft.context.push(4), f => f.draft.write("edited"), f => f.button.disabled = true, f => f.draft.available = false]) {
      const f = setup(kind)
      const action = await f.prepare()
      f.stage.before = () => change(f)
      await assert.rejects(action.submit())
      assert.deepEqual(f.clicks, [])
    }
  })
  test(kind + " cancels only its own draft", async () => {
    const f = setup(kind)
    await f.prepare()
    f.stage.cancel()
    assert.equal(f.draft.brief, "")
    await f.prepare()
    f.draft.write("mine")
    f.stage.cancel()
    assert.equal(f.draft.brief, "mine")
  })
}

test('spoken ad count reaches the confirmation and cancellation preserves manual edits', async () => {
  for (const manual of [false, true]) {
    const {stage,draft} = setup('ugc')
    draft.count = 3
    draft.setCount = n => { draft.count = n; draft.action = `Plan ${n} ads` }
    const step = await prepareProduction(stage, {kind:'ugc', prompt, count:4}, assert.fail)
    assert.match(step.question, /Plan 4 ads/)
    if (manual) draft.setCount(2)
    stage.cancel()
    assert.equal(draft.count, manual ? 2 : 3)
    assert.equal(draft.brief, manual ? prompt : '')
  }
})
test('unavailable films and impossible ad counts explain how to recover', async () => {
  const {stage,prepare} = setup('film')
  const find = stage.find
  stage.find = key => { if (key.includes('data-film-brief')) throw Error('offline'); return find(key) }
  await assert.rejects(prepare(), /saved films/)
  for (const count of [0,6,2.5]) await assert.rejects(prepareProduction(stage, {kind:'ugc', prompt, count}, assert.fail), /one to five/)
})

test('Quick image rechecks actual references, even when their IDs and count are identical', async () => {
  const {prepareImage} = load('visio/create-video-show', {'../fast-video/production-form': forms, './VisioAgent': {VisioProblem: Error}})
  const prompt = {value:''}
  let clicks = 0
  // Create shows "Making your still…" once it has really started one.
  const button = {matches:()=>false, getClientRects:()=>[{}], textContent:'Generate still', click(){ clicks++; this.textContent = 'Making your still…' }}
  const bar = {dataset:{shape:'16:9',busy:'false'},contains:el=>el===button}
  const setRef = url => forms.quickForm([{id:'same', url}])(bar)
  const stage = {ready(){},look:(selector,text)=>selector==='#fast-video-prompt'?prompt:text==='Generate still'?button:null,find:()=>bar,type:(el,text)=>{el.value=text},moveTo(){},press:(el,act)=>act(el)}
  setRef('original')
  const first = await prepareImage(stage, 'Mountain landscape', assert.fail)
  setRef('replaced')
  await assert.rejects(first.submit(), /changed/)
  assert.equal(clicks,0)
  prompt.value = ''
  const second = await prepareImage(stage, 'Mountain landscape', assert.fail)
  assert.match((await second.submit()).line, /being made/)
  await assert.rejects(second.submit())
  assert.equal(clicks,1)
})

test('Quick image says so when Create refuses or fails the still at once', async () => {
  const {prepareImage} = load('visio/create-video-show', {'../fast-video/production-form': forms, './VisioAgent': {VisioProblem: Error}})
  const prompt = {value:''}
  let clicks = 0
  const button = {matches:()=>false, getClientRects:()=>[{}], textContent:'Generate still', click(){ clicks++ }}
  const bar = {dataset:{shape:'16:9',busy:'false'},contains:el=>el===button}
  forms.quickForm([{id:'same', url:'a'}])(bar)
  const stage = {ready(){},look:(selector,text)=>selector==='#fast-video-prompt'?prompt:text==='Generate still'?button:null,find:()=>bar,type:(el,text)=>{el.value=text},moveTo(){},press:(el,act)=>act(el)}
  const next = await prepareImage(stage, 'Mountain landscape', assert.fail)
  await assert.rejects(next.submit(), /didn’t start the still/)
  assert.equal(clicks,1)
})

test("Home waits for the mounted Ads tab before preparing a spoken brief", async () => {
  const { stage, draft, clicks } = setup("ugc")
  const { look, find, press } = stage
  draft.count = 1
  draft.settings = { seconds: 10 }
  draft.fit = ({ seconds }) => ({ settings: { seconds } })
  draft.setSettings = settings => { draft.settings = settings; draft.action = "Plan one UGC ad, " + settings.seconds + " seconds" }
  let mounted = false, selected = false, adsRequested
  const ads = { getAttribute: () => String(selected) }
  stage.look = key => !mounted ? null : key === "#create-tab-ads" ? ads : look(key)
  stage.find = async key => { mounted = true; return find(key) }
  stage.press = (el, act) => {
    if (el === ads) { selected = true; return }
    assert.ok(selected)
    press(el, act)
  }
  const result = await prepareProduction(stage, { kind: "ugc", prompt: "Coca-Cola", seconds: 20, count: 1 }, ads => { adsRequested = ads })
  assert.equal(adsRequested, true)
  assert.match(result.question, /Plan one UGC ad, 20 seconds/)
  assert.equal(draft.brief, "Coca-Cola")
  assert.match(result.question, /No video will be generated/)
  assert.equal(clicks.length, 0)
})

test("a cold Create route gets extra time and a missing form never submits", async () => {
  const { stage, clicks } = setup("ugc")
  stage.look = () => null
  let waited
  stage.find = async (_, __, ms) => { waited = ms; throw Error("late mount") }
  await assert.rejects(prepareProduction(stage, { kind:"ugc", prompt:"Coca-Cola", seconds:20, count:1 }, () => {}), /couldn’t open Create/)
  assert.equal(waited,15000)
  assert.equal(clicks.length,0)
})

test("consuming the Ads shortcut between write and commit preserves the confirmation only on the same project", async () => {
  const original = location.href
  try {
    for (const target of ["?project=a", "?project=b", "?project=a&mode=film"]) {
      const f = setup("ugc")
      location.href = original + "?project=a&mode=ads"
      const write = f.draft.write
      f.draft.write = value => { write(value); location.href = original + target }
      if (target === "?project=a") assert.match((await f.prepare()).question,/Plan/)
      else await assert.rejects(f.prepare(), /changed/)
      assert.equal(f.clicks.length,0)
    }
  } finally { location.href = original }
})
