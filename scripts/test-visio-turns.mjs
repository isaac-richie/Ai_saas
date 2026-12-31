import test from "node:test"
import assert from "node:assert/strict"
import { loadTs } from "./load-ts.mjs"

const { pauseEndsTurn, longestTurn, bargeInDetector } = await loadTs("interface/components/visio/turn-taking.ts")
const { parseVisioTweak, parseVisioAnswer } = await loadTs("core/services/visio/command.ts")

test("everyone gets two full seconds to add something, and longer mid-sentence", () => {
  assert.equal(pauseEndsTurn("answer"), 2000)
  // However finished it sounds: "make a UGC ad for Coca-Cola, just 20 seconds" … "and make it vertical".
  for (const soFar of ["", "Make a UGC ad for Coca-Cola, just 20 seconds.", "A woman running on a beach."]) assert.equal(pauseEndsTurn("request", soFar), 2500, soFar)
  // Stopping mid-sentence means more is coming, whatever punctuation the transcript added.
  for (const soFar of ["A woman running with", "a dog and", "make it, um…", "a red car in the.", "a sunset over"]) assert.equal(pauseEndsTurn("request", soFar), 3200, soFar)
  assert.equal(longestTurn("request"), 45000)
  assert.equal(longestTurn("answer"), 10000)
})

test("Visio's own echo never counts as someone talking over it", () => {
  const talking = bargeInDetector({ frameMs: 50 })
  // Visio speaks at varying loudness; the mic hears a steady fraction of it from the speakers.
  for (let i = 0; i < 200; i++) {
    const played = 0.05 + 0.2 * Math.abs(Math.sin(i / 3))
    assert.equal(talking(played, played * 0.3), false, "frame " + i)
  }
})

test("a late echo at the end of a loud word isn't mistaken for a person", () => {
  const talking = bargeInDetector({ frameMs: 50 })
  // The mic hears what was played two frames earlier, as from speakers across a room.
  const played = Array.from({ length: 300 }, (_, i) => (Math.floor(i / 5) % 2 ? 0.3 : 0.002))
  played.forEach((p, i) => assert.equal(talking(p, 0.35 * (played[i - 2] ?? 0) + 0.005), false, "frame " + i))
})

test("a person talking over Visio is noticed after a short hold, not a single click", () => {
  const talking = bargeInDetector({ frameMs: 50 })
  for (let i = 0; i < 20; i++) talking(0.1, 0.03)
  assert.equal(talking(0.1, 0.4), false, "one loud frame (a cough, a click)")
  talking(0.1, 0.03); talking(0.1, 0.03); talking(0.1, 0.03)
  let heard = false
  for (let i = 0; i < 6 && !heard; i++) heard = talking(0.1, 0.25)
  assert.equal(heard, true)
})

test("a person talking while Visio pauses between words is noticed too", () => {
  const talking = bargeInDetector({ frameMs: 50 })
  for (let i = 0; i < 20; i++) talking(0.1, 0.02)
  let heard = false
  for (let i = 0; i < 6 && !heard; i++) heard = talking(0.001, 0.08)
  assert.equal(heard, true)
})

test("nothing is decided before Visio's echo has been learned", () => {
  const talking = bargeInDetector({ frameMs: 50 })
  // Silence at the start of the line: still learning, so even a loud room isn't an interruption.
  for (let i = 0; i < 30; i++) assert.equal(talking(0.001, 0.3), false)
})

test("saying a new shape or length while Visio asks changes just that", () => {
  const cases = {
    "actually, vertical": { ratio: "9:16" }, "make it ten seconds": { seconds: 10 }, "no, square please": { ratio: "1:1" },
    "Actually make it 9:16": { ratio: "9:16" }, "make it 1:1": { ratio: "1:1" }, "I meant landscape": { ratio: "16:9" },
    "vertical and 8 seconds": { seconds: 8, ratio: "9:16" }, "make it 10 seconds long": { seconds: 10 },
  }
  for (const [said, want] of Object.entries(cases)) assert.equal(JSON.stringify(parseVisioTweak(said)), JSON.stringify(want), said)
  // Anything beyond a shape or length is not a tweak, and yes/no keep their meaning.
  for (const said of ["yes", "go", "no", "stop", "make it vertical with a red car", "make it a dog instead", "0 seconds", "", "vertical 😀"]) {
    assert.equal(parseVisioTweak(said), null, said)
  }
  assert.equal(parseVisioAnswer("no"), "stop")
})

test("duration and layout corrections preserve the pending production and never approve it", async () => {
  const { revisePendingBrief } = await loadTs("core/services/visio/command.ts")
  for (const kind of ["ugc", "motion_ad", "film", "fast_video"]) {
    const original = Object.freeze({kind, prompt:"Coca-Cola, emotional", seconds:20, ratio:"9:16", ...(kind==="ugc"?{count:2,limit:15}:{})})
    const changed = revisePendingBrief(original,"Actually, make it thirty seconds.")
    assert.deepEqual({...changed},{...original,seconds:30})
    assert.deepEqual({...revisePendingBrief(changed,"No, landscape please")},{...original,seconds:30,ratio:"16:9"})
    for(const line of ["yes","cancel","30 seconds or 15 seconds","vertical and square","make it 3.5 seconds","make it funny instead"]) {
      assert.equal(revisePendingBrief(original,line),null,line)
    }
  }
  assert.equal(revisePendingBrief(null,"30 seconds"),null)
  assert.equal(revisePendingBrief({kind:"continue", action:"ugc_generate"},"30 seconds"),null)
})
