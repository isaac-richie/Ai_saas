import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import vm from "node:vm"
import ts from "typescript"
import { loadTs } from "./load-ts.mjs"

const { parseVisioCommand, takeDetails, oneAd } = await loadTs("core/services/visio/command.ts")
const u = await loadTs("core/services/visio/understand.ts")
const form = await loadTs("interface/components/fast-video/ad-form.ts")
const plain = (value) => JSON.parse(JSON.stringify(value))
const reading = (over) => ({ kind: "ugc", prompt: null, seconds: null, ratio: null, count: null, genre: null, limit: null, place: null, step: null, shot: null, help: null, question: null, ...over })
const heard = (said, over) => plain(u.toCommand(reading(over), { said, editing: false })).command

test("a Coca-Cola UGC ad of 20 seconds stays one ad of 20 seconds", () => {
  assert.deepEqual(heard("make a Coca-Cola ad, UGC, 20 seconds", { prompt: "Coca-Cola", seconds: 20 }), { kind: "ugc", prompt: "Coca-Cola", count: 1, seconds: 20 })
  // Even when the model leaves the length and shape out, or counts wrongly.
  assert.deepEqual(heard("make a vertical Coca-Cola ad UCG for twenty seconds", { prompt: "Coca-Cola", count: 3 }), { kind: "ugc", prompt: "Coca-Cola", count: 1, seconds: 20, ratio: "9:16" })
  assert.deepEqual(heard("three UGC ads for Coke, half a minute each, with Muse", { prompt: "Coke with Muse", count: 3 }), { kind: "ugc", prompt: "Coke", count: 3, seconds: 30, model: "muse" })
  assert.equal(heard("an ad for HP", { prompt: "HP" }).prompt, "HP")
  assert.deepEqual(heard("a 15 second motion ad for Nike in widescreen", { kind: "motion_ad", prompt: "Nike", seconds: 15, ratio: "16:9" }), { kind: "motion_ad", prompt: "Nike", seconds: 15, ratio: "16:9" })
  assert.deepEqual(heard("a two minute film about my grandmother", { kind: "film", prompt: "my grandmother" }), { kind: "film", prompt: "my grandmother", seconds: 120 })
  assert.deepEqual(heard("a vertical picture of a Coke bottle", { kind: "image", prompt: "a Coke bottle" }), { kind: "image", prompt: "a Coke bottle", ratio: "9:16" })
})

test("an ad is never made as a quick video, whatever the model calls it", () => {
  const video = (said, prompt, over = {}) => heard(said, { kind: "fast_video", prompt, ...over })
  // Both came back as a quick video from the live model.
  assert.deepEqual(video("make a Coca-Cola ad, UCG", "Coca-Cola ad"), { kind: "ugc", prompt: "Coca-Cola", count: 1 })
  assert.deepEqual(video("I want a vertical Coca-Cola ad for twenty seconds", "Coca-Cola ad", { ratio: "9:16", seconds: 20 }), { kind: "ugc", prompt: "Coca-Cola", count: 1, seconds: 20, ratio: "9:16" })
  assert.deepEqual(video("an advert for my perfume 9 PM", "an advert for my perfume 9 PM"), { kind: "ugc", prompt: "my perfume 9 PM", count: 1 })
  assert.equal(video("a video of my perfume, make it UGC", "my perfume").kind, "ugc")
  assert.equal(video("a commercial of a man drinking Coke on a beach", "a man drinking Coke on a beach").prompt, "a man drinking Coke on a beach")
  assert.equal(video("an animated ad for Coke", "Coke").kind, "motion_ad")
  const answered = plain(u.toCommand(reading({ kind: "fast_video", prompt: "Coca-Cola" }), { said: "Coca-Cola", editing: false, previous: { said: "make an ad" } })).command
  assert.equal(answered.kind, "ugc")
  // A plain scene stays a quick video.
  for (const said of ["a man reading a newspaper", "a video of a billboard ad in Lagos", "a quick video for my Coke ad", "add rain to a street scene", "a clip about an old commercial"]) assert.equal(video(said, said).kind, "fast_video", said)
})

test("the instant rules read the same requests when the AI can't be reached", () => {
  const cases = {
    "make a Coca-Cola ad, UGC, 20 seconds": { kind: "ugc", prompt: "Coca-Cola", count: 1, seconds: 20 },
    "make a Coca-Cola ad UCG": { kind: "ugc", prompt: "Coca-Cola", count: 1 },
    "make a Coca-Cola ad": { kind: "ugc", prompt: "Coca-Cola", count: 1 },
    "make a 20 second Coca-Cola ad": { kind: "ugc", prompt: "Coca-Cola", count: 1, seconds: 20 },
    "make a UGC ad for Coca-Cola, twenty seconds, vertical": { kind: "ugc", prompt: "Coca-Cola", count: 1, seconds: 20, ratio: "9:16" },
    "make a 20 second UGC ad for Coca-Cola": { kind: "ugc", prompt: "Coca-Cola", count: 1, seconds: 20 },
    "make three UGC ads for Coca-Cola": { kind: "ugc", prompt: "Coca-Cola", count: 3 },
    "make a commercial for Nike shoes 30 seconds": { kind: "ugc", prompt: "Nike shoes", count: 1, seconds: 30 },
    "make a motion ad for Coca-Cola, 15 seconds": { kind: "motion_ad", prompt: "Coca-Cola", seconds: 15 },
  }
  for (const [said, want] of Object.entries(cases)) assert.deepEqual(plain(parseVisioCommand(said)), want, said)
})

test("asking for an ad while pictures are on screen is never read as a change to one", () => {
  for (const said of ["make a Coca-Cola ad", "make a new Nike commercial, 20 seconds", "make me a Coke UGC video"]) {
    const command = parseVisioCommand(said, "Visio", { revisableShots: 5 })
    assert.notEqual(command.kind, "revise", said)
  }
  for (const said of ["make it look like an ad", "make the second one warmer", "make the car red"]) assert.equal(parseVisioCommand(said, "Visio", { revisableShots: 5 }).kind, "revise", said)
})

test("lengths and shapes are read however people say them", () => {
  const cases = { "20 seconds": 20, "twenty-second ad": 20, "for twenty five secs": 25, "a minute long": 60, "half a minute": 30, "2 minutes": 120, "a 45 second one": 45, "20s": 20 }
  for (const [said, seconds] of Object.entries(cases)) assert.equal(takeDetails(`make it ${said}`).seconds, seconds, said)
  assert.equal(takeDetails("cut it from ten seconds to five seconds").seconds, null)
  assert.equal(takeDetails("the second bottle").seconds, null)
  assert.equal(takeDetails("a second bottle").seconds, null)
  for (const [said, ratio] of Object.entries({ "vertical": "9:16", "nine by sixteen": "9:16", "in widescreen": "16:9", "a square video": "1:1", "a landscape of mountains": null, "a portrait of my mum": null, "Times Square": null })) assert.equal(takeDetails(said).ratio, ratio, said)
  assert.equal(takeDetails("Coca-Cola, 20 seconds, vertical").rest, "Coca-Cola")
})

test("one ad means one; several stay several", () => {
  for (const said of ["make a Coca-Cola ad", "an ad for Coke 20 seconds", "a UGC for my mug", "a five second ad for Coke", "an ad for my mug for up to 5 units", "an ad for my perfume 9 PM", "a 7 Up commercial", "an ad for a TV set"]) assert.equal(oneAd(said), true, said)
  for (const said of ["make some ads", "three ads for Coke", "3 UGC for Coke", "UGC for my perfume", "a couple of ads", "a set of videos"]) assert.equal(oneAd(said), false, said)
})

test("each form does what was asked, and says so when it can't", () => {
  const now = { aspectRatio: "9:16", durationSeconds: 5, modelOverride: null }
  const auto = (id) => id
  assert.deepEqual(plain(form.fitAdSettings(now, { seconds: 20 }, auto)), { settings: { ...now, durationSeconds: 20 }, note: "" })
  const kling = form.fitAdSettings(now, { seconds: 20, model: "kling" }, auto)
  assert.equal(kling.settings.durationSeconds, 15)
  assert.match(kling.note, /Kling 3\.0 Pro makes 5 to 15 seconds, so this is 15/)
  assert.match(form.fitAdSettings(now, { seconds: 90 }, auto).note, /so this is 45/)
  // Reference photos use Seedance.
  assert.equal(form.fitAdSettings(now, { seconds: 45 }, (id) => id ?? "seedance").settings.durationSeconds, 30)
  assert.equal(form.planAdsAction(1, { ...now, durationSeconds: 20 }, 0, false), "Plan one UGC ad, 20 seconds, 9:16")
  assert.ok(form.adLengths("kling", 5).every((n) => n <= 15))
  assert.ok(form.adLengths(null, 5).includes(20))
  assert.deepEqual(plain(form.fitMotionSettings({ lengthS: 15, aspect: "16:9" }, { seconds: 20, ratio: "9:16" })), { settings: { lengthS: 20, aspect: "9:16" }, note: "" })
  assert.match(form.fitMotionSettings({ lengthS: 15, aspect: "16:9" }, { seconds: 30, ratio: "1:1" }).note, /so this is 20\. .*can’t be 1:1/)
  for (const seconds of [10, 25, 60, 95, 240]) {
    const film = form.fitFilmSettings([{ model: "kling", auto: true, durationSeconds: 5 }], { seconds, ratio: "9:16" })
    assert.equal(film.settings.reduce((sum, s) => sum + s.durationSeconds, 0), seconds)
    assert.ok(film.settings.every((s) => s.aspectRatio === "9:16" && s.durationSeconds >= 3 && s.durationSeconds <= 10))
  }
})

// The real filling-in code, against a pretend page.
function page(over = {}) {
  const load = (file, imports = {}) => {
    const exports = {}
    vm.runInNewContext(ts.transpileModule(readFileSync(new URL(`../src/interface/components/${file}.ts`, import.meta.url), "utf8"), { compilerOptions: { module: 1, target: 9 } }).outputText,
      { exports, require: (key) => imports[key], location: { href: "/create" }, setTimeout, document: { querySelector: () => null } })
    return exports
  }
  const forms = load("fast-video/production-form")
  const { prepareProduction } = load("visio/production-show", { "../fast-video/production-form": forms, "./VisioAgent": { VisioProblem: Error }, "./outcome": { pageAlerts: () => new Set(), awaitOutcome: async () => ({ ok: "slow" }) } })
  const state = { brief: "", count: 3, settings: { aspectRatio: "9:16", durationSeconds: 5, modelOverride: null }, saved: null, ...over }
  const field = { get value() { return state.brief } }, button = { clicks: 0, click() { this.clicks++ } }
  const render = () => forms.productionForm({
    brief: state.brief, count: state.count, settings: state.settings, available: !state.saved, context: [1],
    write: (v) => { state.brief = v; render() }, setCount: (v) => { state.count = v; render() }, setSettings: (v) => { state.settings = v; render() },
    fit: (wanted) => form.fitAdSettings(state.settings, wanted, (id) => id),
    fresh: state.saved && !state.busy ? () => { const before = { ...state }; Object.assign(state, { saved: null, brief: "" }); render(); return () => { Object.assign(state, before); render() } } : undefined,
    action: form.planAdsAction(state.count, state.settings, 0, false),
  })(button)
  render()
  const cancels = []
  const stage = { ready() {}, wait: async () => {}, moveTo: async () => {}, onCancel: (fn) => cancels.push(fn), press: async (el, act) => act(el),
    look: (key) => key === "#ugc-brief" ? field : key === 'button[data-plan="ugc"]' ? button : { getAttribute: () => "true" }, find: async (key) => stage.look(key) }
  return { state, button, cancel: () => cancels.splice(0).forEach((fn) => fn()), ask: (command) => prepareProduction(stage, { kind: "ugc", ...command }, assert.fail) }
}

test("the ad form gets exactly what was said, and a no puts it all back", async () => {
  const p = page()
  const { question } = await p.ask({ prompt: "Coca-Cola", count: 1, seconds: 20, ratio: "16:9" })
  assert.match(question, /^Plan one UGC ad, 20 seconds, 16:9\?/)
  assert.deepEqual([p.state.brief, p.state.count, p.state.settings.durationSeconds, p.state.settings.aspectRatio], ["Coca-Cola", 1, 20, "16:9"])
  p.cancel()
  assert.deepEqual([p.state.brief, p.state.count, p.state.settings.durationSeconds, p.state.settings.aspectRatio], ["", 3, 5, "9:16"])
  assert.equal(p.button.clicks, 0)
})

test("a short brand name is enough for an ad", async () => {
  const p = page()
  await p.ask({ prompt: "Nike", count: 1 })
  assert.equal(p.state.brief, "An ad for Nike")
})

test("finished, saved ads don't block the next one, and come back on a no", async () => {
  const p = page({ saved: "ads-1", brief: "a dog toy" })
  const step = await p.ask({ prompt: "Coca-Cola", count: 1, seconds: 20 })
  assert.match(step.question, /^Your last ads are saved under Recent ad sets\. Plan one UGC ad, 20 seconds/)
  p.cancel()
  assert.deepEqual([p.state.saved, p.state.brief, p.state.count, p.state.settings.durationSeconds], ["ads-1", "a dog toy", 3, 5])
  const kept = page({ saved: "ads-1" })
  await (await kept.ask({ prompt: "Coca-Cola", count: 1 })).submit()
  assert.equal(kept.button.clicks, 1)
  kept.cancel()
  assert.equal(kept.state.brief, "Coca-Cola")
  // Ads still being made are never cleared away.
  await assert.rejects(page({ saved: "ads-1", busy: true }).ask({ prompt: "Coca-Cola" }), /already has a plan/)
})

test("the planner can't shorten the ad, change its shape or change how many there are", async () => {
  const { studioAdCampaignRequestSchema } = await loadTs("core/validation/studio-ad.ts")
  const input = studioAdCampaignRequestSchema.parse({ userIntent: "Coca-Cola", assetCount: 1, durationSeconds: 20, aspectRatio: "9:16" })
  assert.deepEqual([input.assetCount, input.durationSeconds], [1, 20])
  const service = readFileSync(new URL("../src/core/services/studio-ad/studio-ad.service.ts", import.meta.url), "utf8")
  assert.match(service, /const durationSeconds = input\.durationSeconds;/)
  assert.match(service, /modelFamilyId: familyForLength\(/)
})
