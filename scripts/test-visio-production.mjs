import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import vm from "node:vm"
import ts from "typescript"

function load(file, imports = {}) {
  const exports = {}
  const source = readFileSync(new URL("../src/interface/components/" + file + ".ts", import.meta.url), "utf8")
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } })
  vm.runInNewContext(outputText, { exports, require: key => imports[key], location: { href: "/create" }, setTimeout, document: { querySelector: () => null } })
  return exports
}
const forms = load("fast-video/production-form")
const { prepareProduction } = load("visio/production-show", {
  "../fast-video/production-form": forms, "./VisioAgent": { VisioProblem: Error },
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
  for (const count of [0,1,6,2.5]) await assert.rejects(prepareProduction(stage, {kind:'ugc', prompt, count}, assert.fail), /two and five/)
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
