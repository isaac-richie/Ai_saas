import test from "node:test"
import assert from "node:assert/strict"
import { loadTs } from "./load-ts.mjs"

const { parseVisioCommand, findShotReference } = await loadTs("core/services/visio/command.ts")
const { revisionPrompt } = await loadTs("core/services/reels/director.ts")
const { sanitizeRuns } = await loadTs("interface/components/reels/reel-flow.ts")

const onStills = { revisableShots: 5 }
const read = (said, context) => JSON.parse(JSON.stringify(parseVisioCommand(said, "Visio", context)))

test("a named shot is understood with or without a reel on screen", () => {
  const cases = {
    "In shot three, make the writing on the note bigger": { shot: 3, note: "Make the writing on the note bigger" },
    "shot 2: give her a red scarf": { shot: 2, note: "Give her a red scarf" },
    "the second frame needs more light": { shot: 2, note: "Needs more light" },
    "on the last shot remove the cup": { shot: -1, note: "Remove the cup" },
    "make this one brighter": { shot: null, note: "Make it brighter" },
    "give the third shot a sunset sky": { shot: 3, note: "Give it a sunset sky" },
    "Hey Visio, frame number 4, close her eyes": { shot: 4, note: "Close her eyes" },
  }
  for (const [said, want] of Object.entries(cases)) {
    for (const context of [onStills, {}]) assert.deepEqual(read(said, context), { kind: "revise", ...want }, said)
  }
})

test("with a reel's stills on screen, a plain change goes to the picked shot", () => {
  for (const said of ["make the writing on the note bigger", "make it warmer", "remove the sign in the background", "make the photo on the wall bigger"]) {
    const command = read(said, onStills)
    assert.equal(command.kind, "revise", said)
    assert.equal(command.shot, null, said)
  }
  // Without the stills on screen, those keep their old meaning.
  assert.equal(read("make it warmer", {}).kind, "unclear")
  assert.equal(read("remove the sign in the background", {}).kind, "edit")
})

test("new work, reel steps and replies are never mistaken for a change", () => {
  const cases = {
    "make a video of a cat": "fast_video", "make a 15 second cartoon reel about a dog": "reel", "create an image of a café": "image",
    "make a photo of a red car": "image", "make the stills": "reel_step", "animate my reel": "reel_step", "export the reel": "reel_step",
    "make three UGC ads for my mug": "ugc", "mimic this at sunset": "mimic", "yes": "unclear", "go": "unclear", "stop": "unclear", "uh": "unclear",
    "shot three": "unclear",
  }
  for (const [said, kind] of Object.entries(cases)) assert.equal(read(said, onStills).kind, kind, said)
})

test("shot references read numbers, words and ordinals", () => {
  assert.equal(findShotReference("in shot 12 add rain").shot, 12)
  assert.equal(findShotReference("in the fifth still add rain").shot, 5)
  assert.equal(findShotReference("this frame, add rain").shot, null)
  assert.equal(findShotReference("add rain"), null)
})

test("the change keeps everything else, the cast and any prop text", () => {
  const plan = { title: "Café", format: "cartoon", cast: [{ name: "Ada", look: "A woman with short grey hair and a green coat" }] }
  const prompt = revisionPrompt(plan, { visual: "Ada reads a note in a café", cast: ["Ada"], prop_text: "See you at 8" }, "make the writing on the note bigger.", true)
  assert.match(prompt, /^Edit the first reference image\. Change only this: make the writing on the note bigger\. /)
  assert.match(prompt, /same people, faces, hair, clothes/)
  assert.match(prompt, /cast's portraits/)
  assert.match(prompt, /stays exactly "See you at 8"/)
  assert.doesNotMatch(revisionPrompt(plan, { visual: "An empty street", cast: [] }, "add rain"), /portraits/)
})

test("the still before a change survives a reload, so a failed change can put it back", () => {
  const [run] = sanitizeRuns([{ still: { status: "working", taskId: "task_123456", ticket: "t", previous: "https://x/still.png" }, clip: { status: "idle" } }])
  assert.equal(run.still.previous, "https://x/still.png")
  assert.equal(sanitizeRuns([{ still: { status: "ready", url: "https://x/a.png" } }])[0].still.previous, null)
})
