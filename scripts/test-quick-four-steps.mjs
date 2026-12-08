// Developer brief (7 Dec 2026), issue 2, step 1: Quick video works as Prompt → 1 Still → Approve →
// Animate by default; "Skip to video" keeps the old straight-to-video path.
import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import vm from "node:vm"
import ts from "typescript"

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8")
const module = { exports: {} }
vm.runInNewContext(ts.transpileModule(read("../src/core/config/quick-flow.ts"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { module, exports: module.exports })
const { quickFlowStep, QUICK_FLOW_STEPS } = module.exports
const at = (stillPhase, animated = false, videoStatus = "idle") => { const r = quickFlowStep({ stillPhase, animated, videoStatus }); return `${r.step}${r.done ? "✓" : ""}` }

test("the step follows the still and the video made from it", () => {
  assert.equal([...QUICK_FLOW_STEPS].join(" → "), "Prompt → Still → Approve → Animate")
  assert.equal(at("idle"), "1")
  assert.equal(at("generating"), "2")
  assert.equal(at("failed"), "2", "a failed still stays on Still with Try again")
  assert.equal(at("ready"), "3")
  assert.equal(at("ready", false, "completed"), "3", "an older video doesn't skip Approve for a new still")
  assert.equal(at("ready", true, "processing"), "4")
  assert.equal(at("ready", true, "failed"), "4")
  assert.equal(at("ready", true, "completed"), "4✓")
})

const studio = read("../src/interface/components/fast-video/FastVideoStudio.tsx")
test("the 4 steps are the default, and Skip to video / Use the 4 steps switch between them", () => {
  assert.match(studio, /useState<"video" \| "image">\("image"\)/)
  assert.match(studio, /onClick=\{\(\) => setCreateKind\("video"\)\}[^>]*>Skip to video</)
  assert.match(studio, /onClick=\{\(\) => setCreateKind\("image"\)\}[^>]*>Use the 4 steps</)
  assert.match(studio, /\{createKind === "image" \? <div className="mb-3 flex justify-center"><QuickFlowSteps step=\{flow\.step\} done=\{flow\.done\} \/><\/div> : null\}/)
})

test("the main button does the step: Generate still, Approve & animate, then Make a new still", () => {
  assert.match(studio, /if \(flow\.step === 3 && quickImage\.state\.phase === "ready"\) void animateStill\(quickImage\.state\.url\)\s+else handleGenerateImage\(\)/)
  const labels = studio.slice(studio.indexOf('{quickImage.state.phase === "generating" ? "Making your still…"'), studio.indexOf(': "Generate still"}') + 20)
  for (const label of ["Making your still…", "Animating…", "Approve & animate", "Make a new still", "Generate still"]) assert.ok(labels.includes(label), label)
  assert.match(studio, /animated: quickImage\.state\.phase === "ready" && animatedStillUrl === quickImage\.state\.url/)
  const start = studio.slice(studio.indexOf("const handleGenerateImage"), studio.indexOf("const animateStill"))
  assert.match(start, /setAnimatedStillUrl\(null\)/, "a new still starts at Approve again")
})

test("the still card speaks the steps", () => {
  const card = read("../src/interface/components/fast-video/QuickImage.tsx")
  assert.match(card, /\{animated \? "Animate again" : "Approve & animate"\}/)
  assert.match(card, /Make another still/)
  assert.match(card, /aria-current=\{current \? "step" : undefined\}/)
})
