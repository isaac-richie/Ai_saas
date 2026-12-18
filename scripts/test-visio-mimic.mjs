import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import vm from "node:vm"
import ts from "typescript"

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8")
const exports = {}
class Field {
  dataset = { mimicDirection: "take1" }
  isConnected = true
  maxLength = 1500
  get value() { return this.text ?? "" }
  set value(text) { this.text = text }
  matches(selector) { assert.equal(selector, ":disabled"); return this.locked }
  dispatchEvent(event) { assert.equal(event.type, "input"); this.events = (this.events ?? 0) + 1 }
}
vm.runInNewContext(ts.transpileModule(read("../src/interface/components/visio/mimic-show.ts"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { exports, require: () => ({ VisioProblem: Error }), Event, HTMLTextAreaElement: Field, location: { href: "/mimic" } })

function setup(field = new Field()) {
  const state = { field, opened: 0 }
  const stage = {
    look: () => state.opened,
    find: async () => ({ querySelector: selector => {
      assert.equal(selector, "textarea[data-mimic-direction]")
      return state.field
    } }),
    moveTo: async target => assert.equal(target, field),
    press: async (target, act) => { assert.equal(target, field); state.beforePress?.(); act(target) },
  }
  state.prepare = (prompt = " Keep the sky ") => exports.prepareMimic(stage, { kind: "mimic", prompt }, () => state.opened++)
  return state
}

test("opens Mimic and leaves source selection to the user", async () => {
  const state = setup(null)
  await assert.rejects(state.prepare(), /source video/)
  assert.equal(state.opened, 1)
})

test("confirmation only adds draft text once", async () => {
  const state = setup()
  const { question, submit } = await state.prepare()
  assert.match(question, /rights.*cost/)
  assert.equal(state.field.value, "")
  assert.match((await submit()).line, /call sheet/)
  assert.equal(state.field.value, "Keep the sky")
  assert.equal(state.field.events, 1)
  await assert.rejects(submit())
  await assert.rejects(state.prepare(), /already/)
  assert.equal(state.opened, 1)
})

test("rejects empty, oversized and locked directions", async () => {
  const state = setup()
  await assert.rejects(state.prepare(" "), /Describe/)
  await assert.rejects(state.prepare("x".repeat(1501)), /1500/)
  state.field.locked = true
  await assert.rejects(state.prepare(), /editable/)
})

test("rechecks edits and source identity after cursor movement", async () => {
  for (const change of [s => s.field.value = "mine", s => s.field.dataset.mimicDirection = "other",
    s => s.field = new Field(), s => s.field.locked = true]) {
    const state = setup()
    const original = state.field
    const { submit } = await state.prepare()
    state.beforePress = () => change(state)
    await assert.rejects(submit())
    assert.equal(original.events, undefined)
    assert.notEqual(original.value, "Keep the sky")
  }
})
