// The Back button: where it leads in every section, and that going back a step in Reels never charges twice.
import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { loadTs } from "./load-ts.mjs"

const B = await loadTs("interface/components/layout/step-back.ts")
const R = await loadTs("interface/components/reels/reel-flow.ts")
const read = (p) => readFileSync(new URL("../src/" + p, import.meta.url), "utf8")

test("the section on screen answers, and its step is forgotten when it leaves", () => {
  assert.equal(B.backStep(), null)
  const pressed = [], one = B.offerBack({ to: "one", go: () => pressed.push(1) }), two = B.offerBack({ to: "two", go: () => pressed.push(2) })
  B.backStep().go(); one(); assert.equal(B.backStep().to, "two"); two(); two(); assert.equal(B.backStep(), null); assert.deepEqual(pressed, [2])
})
test("pages: back never leaves the studio, and going back isn't counted as a new page", () => {
  const go = (...list) => list.reduce(B.visit, [])
  assert.deepEqual(go("/a"), ["/a"]); assert.deepEqual(go("/a", "/a"), ["/a"]); assert.deepEqual(go("/a", "/b"), ["/a", "/b"])
  assert.deepEqual(go("/a", "/b", "/a"), ["/a"]); assert.deepEqual(go("/a", "/b", "/c", "/b", "/a"), ["/a"])
  assert.ok(go(...Array.from({ length: 200 }, (_, i) => `/${i}`)).length <= 50)
})
test("reels: back is one step at a time, and can never show a step the reel hasn't reached", () => {
  assert.deepEqual(["brief", "plan", "stills", "reel"].map(R.stepBefore), [null, "brief", "plan", "stills"])
  assert.equal(R.shownStep("stills", "brief"), "brief"); assert.equal(R.shownStep("stills", "reel"), "stills"); assert.equal(R.shownStep("brief", "plan"), "brief"); assert.equal(R.shownStep("reel", null), "reel")
})
test("reels: only shots without a clip are priced, and a new picture drops the clip made from the old one", () => {
  const studio = read("interface/components/reels/ReelStudio.tsx")
  assert.match(studio, /toFilm = usageFor\(shots\.filter\(\(_, i\) => runs\[i\]\?\.clip\.status !== "ready"\)\)/)
  assert.match(studio, /data-reel-action="clips" data-clips=\{toFilm\.clips\} data-units=\{toFilm\.videoUnits\}/)
  assert.equal(studio.match(/dropClip\(i\)/g).length, 2)
})
test("every section with steps tells the Back button about them", () => {
  for (const p of ["interface/components/music/MusicStudio.tsx", "interface/components/reels/ReelStudio.tsx", "interface/components/fast-video/ProductionDesk.tsx", "interface/components/voice/VoiceStudio.tsx", "interface/components/mimic/MimicStudio.tsx", "app/dev/anime/stories/StoryStudio.tsx"]) assert.match(read(p), /useStepBack\(/, p)
  assert.match(read("interface/components/fast-video/CreateModeSwitch.tsx"), /OnScreen\.Provider value=\{mode === "film"\}/)
})
