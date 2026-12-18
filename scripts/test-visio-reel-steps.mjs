import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import vm from "node:vm"
import ts from "typescript"

const read = path => readFileSync(new URL("../src/interface/components/" + path, import.meta.url), "utf8")
const exports = {}
const location = { pathname: "/dashboard", href: "/dashboard" }
vm.runInNewContext(ts.transpileModule(read("visio/reel-steps.ts"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { exports, location, require: () => ({ VisioProblem: Error }) })

function fixture(step) {
  const root = { dataset: { reelReady: "true" }, contains: el => el === state.button }
  const state = {
    clicks: 0, open: false,
    button: { dataset: { images: "2", clips: "3", units: "6" }, click: () => state.clicks++ },
    root,
  }
  const stage = {
    ready() {},
    look: selector => !state.open ? null : selector.endsWith('reel-studio]') ? state.root :
      selector.includes(`data-reel-action="${step}"`) ? state.button : null,
    find: () => state.root,
    moveTo() {},
    press(button, act) { state.duringPress?.(); act(button) },
  }
  state.prepare = (requested = step) => exports.prepareReelStep(stage, { kind: "reel_step", step: requested }, () => { state.open = true })
  return state
}

for (const [step, cost] of Object.entries({ cast: /2 images/, stills: /2 images/, clips: /Approve all stills.*3 clips.*6 video units/, export: /no additional/ })) {
  test(step + " asks first and submits only once", async () => {
    const s = fixture(step)
    const { question, submit } = await s.prepare()
    assert.match(question, cost)
    assert.equal(s.clicks, 0)
    assert.ok((await submit()).line)
    await assert.rejects(submit)
    assert.equal(s.clicks, 1)
  })
}

test("blocks wrong steps, busy reels and unknown costs, permits own images", async () => {
  const s = fixture("stills")
  await assert.rejects(s.prepare("clips"))
  s.root.dataset.reelReady = "false"
  await assert.rejects(s.prepare())
  s.root.dataset.reelReady = "true"
  delete s.button.dataset.images
  await assert.rejects(s.prepare())
  s.button.dataset.images = "0"
  assert.match((await s.prepare()).question, /0 images/)
  assert.equal(s.clicks, 0)
})

test("rechecks before pressing and at click time", async () => {
  for (const change of [
    s => { s.button.disabled = true },
    s => { s.button.dataset.units = "9" },
    s => { s.button = { ...s.button } },
    s => { s.root = { ...s.root } },
    s => { s.root.dataset.reelReady = "false" },
  ]) {
    for (const late of [false, true]) {
      const s = fixture("clips")
      const { submit } = await s.prepare()
      if (late) s.duringPress = () => change(s)
      else change(s)
      await assert.rejects(submit)
      assert.equal(s.clicks, 0)
    }
  }
})

test("studio exposes keyed actions and waits for export approval", () => {
  const studio = read("reels/ReelStudio.tsx")
  for (const step of ["cast", "stills", "clips", "export"]) assert.ok(studio.includes(`key={actionKey} data-reel-action="${step}"`))
  assert.match(studio, /!reviewBeforeExport .*clipsReady.*void assemble/)
  assert.match(studio, /saved.reviewBeforeExport === true/)
})

test('only a voice animation click asks for review before exporting', async () => {
  for (const step of ['cast','stills','clips','export']) {
    const s = fixture(step)
    let during
    s.button.click = () => { during = exports.isVoiceAnimation(s.button) }
    await (await s.prepare()).submit()
    assert.equal(during, step === 'clips')
    assert.equal(exports.isVoiceAnimation(s.button), false)
  }
})
