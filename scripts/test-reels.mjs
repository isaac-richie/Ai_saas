// Reels Phase 1: the Director's plan rules, shot timing, the reel's timeline, safe-zone captions,
// the page's state rules, and the nav entry.
import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { loadTs } from "./load-ts.mjs"

process.env.NEXT_PUBLIC_SUPABASE_URL = "https://proj.supabase.co"
const reels = await loadTs("core/config/reels.ts")
const director = await loadTs("core/services/reels/director.ts")
const assemble = await loadTs("core/services/reels/assemble.ts")
const captions = await loadTs("core/services/captions.ts")
const flow = await loadTs("interface/components/reels/reel-flow.ts")
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8")

const USER = "11111111-2222-3333-4444-555555555555"
const OTHER = "99999999-2222-3333-4444-555555555555"

const shot = (idx, d, extra = {}) => ({ idx, duration_s: d, visual: `A steaming mug on a wooden table, soft morning light, shot ${idx}, no text`, motion: "slow push in", on_screen: `Line ${idx}`, voiceover: "", image: null, cast: [], prop_text: "", ...extra })
const plan = (shots, extra = {}) => ({
  title: "Coffee mistakes", format: "top_n", total_s: 30,
  hooks: [0, 1, 2].map((i) => ({ text: `Hook ${i}`, visual: `An extreme close-up of coffee pouring, version ${i}, no text` })),
  cast: [], shots, voiceover_script: "", warnings: [], ...extra,
})
const brief = (extra = {}) => ({ text: "coffee", format: "top_n", lengthS: 30, imageCount: 0, voice: null, ...extra })

test("shot ranges follow the length, within 3–16 shots of 1.5–5 s", () => {
  assert.deepEqual(reels.shotRange(15), { min: 3, max: 6 })
  assert.deepEqual(reels.shotRange(30), { min: 6, max: 12 })
  assert.deepEqual(reels.shotRange(60), { min: 12, max: 16 })
  assert.deepEqual(reels.shotRange(75), { min: 15, max: 16 })
})

test("shot lengths are stretched to the exact total and stay within limits", () => {
  const fit = reels.fitShotDurations([3, 3, 3, 3, 3, 3], 30)
  assert.equal(fit.reduce((a, b) => a + b, 0).toFixed(3), "30.000")
  assert.ok(fit.every((d) => d >= 1.5 && d <= 5))
  const voice = reels.fitShotDurations([2, 4, 3, 5, 2, 3, 4], 23.7)
  assert.equal(voice.reduce((a, b) => a + b, 0).toFixed(3), "23.700")
  assert.ok(voice.every((d) => d >= 1.5 && d <= 5), voice.join(","))
  assert.equal(reels.fitShotDurations([3, 3], 30), null, "two 5 s shots can't make 30 s")
  assert.equal(reels.fitShotDurations([3, 3, 3], 3), null, "three shots can't fit in 3 s")
  assert.equal(reels.fitShotDurations([], 10), null)
  assert.deepEqual(reels.shotStarts([2, 3.5, 4]), [0, 2, 5.5])
})

test("reel uploads must sit in the creator's own reels folder with an allowed type", () => {
  const ok = `${USER}/reels/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.png`
  assert.equal(reels.isOwnReelUpload(ok, USER, reels.IMAGE_EXTS), true)
  assert.equal(reels.isOwnReelUpload(ok, OTHER, reels.IMAGE_EXTS), false, "someone else's image")
  assert.equal(reels.isOwnReelUpload(ok, USER, reels.VOICE_EXTS), false, "an image isn't a voice note")
  assert.equal(reels.isOwnReelUpload(`${USER}/reels/../x.png`, USER, reels.IMAGE_EXTS), false)
  assert.equal(reels.isOwnReelUpload(`${USER}/motion-ads/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.png`, USER, reels.IMAGE_EXTS), false)
  assert.equal(reels.isOwnReelUpload(42, USER, reels.IMAGE_EXTS), false)
})

test("a valid plan passes and its shots are snapped to the exact length", () => {
  const r = director.validateReelPlan(plan([3, 3, 3, 3, 3, 3, 3, 3].map((d, i) => shot(i + 1, d + 0.4))), brief())
  assert.equal(r.ok, true, r.errors?.join("\n"))
  assert.equal(r.plan.shots.reduce((a, s) => a + s.duration_s, 0).toFixed(3), "30.000")
  assert.equal(r.plan.total_s, 30)
})

test("the Director's rules catch what the schema can't", () => {
  const errs = (p, b = brief()) => { const r = director.validateReelPlan(p, b); return r.ok ? [] : r.errors.join("\n") }
  assert.match(errs(plan([1, 2, 3].map((i) => shot(i, 5)))), /Use 6 to 12 shots/)
  assert.match(errs(plan([1, 2, 3, 4, 5, 6].map((i) => shot(i === 3 ? 9 : i, 5)))), /numbered 9/)
  assert.match(errs(plan([1, 2, 3, 4, 5, 6].map((i) => shot(i, 5, i === 2 ? { visual: "A mug of coffee on a table with steam" } : {})))), /must ask for no text/)
  assert.match(errs(plan([1, 2, 3, 4, 5, 6].map((i) => shot(i, 5, i === 4 ? { image: 2 } : {})))), /uses image 2, but the creator gave 0/)
  assert.match(errs(plan([1, 2, 3, 4, 5, 6].map((i) => shot(i, 5, i === 1 ? { on_screen: "Elon Musk loves this" } : {})))), /real or famous people/)
  assert.match(errs(plan([1, 2, 3, 4, 5, 6].map((i) => shot(i, 5)), { format: "faceless_story" })), /chose the top_n format/)
  assert.deepEqual(errs(plan([1, 2, 3, 4, 5, 6].map((i) => shot(i, 5)), { format: "faceless_story" }), brief({ format: "auto" })), [])
  assert.match(errs(plan([1, 2, 3, 4, 5, 6].map((i) => shot(i, 5, i === 2 ? { image: 1 } : {})), { format: "slideshow" }), brief({ format: "slideshow", imageCount: 3 })), /every shot/)
  assert.match(errs({ ...plan([1, 2, 3, 4, 5, 6].map((i) => shot(i, 5))), hooks: [] }), /hooks/)
  assert.match(errs({ ...plan([1, 2, 3, 4, 5, 6].map((i) => shot(i, 5))), format: "auto" }), /format/, "the plan names a real format")
  assert.match(errs(null), /plan/)
})

test("with a voice note, its length wins over the chosen length", () => {
  const b = brief({ lengthS: 60, voice: { durationS: 21.4, transcript: "hi", lines: [] } })
  const r = director.validateReelPlan(plan([4, 4, 4, 4, 4, 4].map((d, i) => shot(i + 1, d))), b)
  assert.equal(r.ok, true, r.errors?.join("\n"))
  assert.equal(r.plan.total_s, 21.4)
  assert.equal(r.plan.shots.reduce((a, s) => a + s.duration_s, 0).toFixed(3), "21.400")
  const input = JSON.parse(director.directorInput(b))
  assert.equal(input.total_s, 21.4)
  assert.deepEqual(input.shots_between, [5, 8])
})

test("directReel retries once with the problems, and gives up after a second bad reply", async () => {
  const good = plan([1, 2, 3, 4, 5, 6].map((i) => shot(i, 5)))
  const calls = []
  const flaky = async (instr, input, images) => { calls.push({ input, images }); return calls.length === 1 ? { nope: true } : good }
  const ok = await director.directReel(flaky, brief(), ["https://x/1.png"])
  assert.equal(ok.ok, true); assert.equal(ok.attempts, 2)
  assert.match(calls[1].input, /previous reply was invalid/)
  assert.deepEqual(calls[1].images, ["https://x/1.png"], "the images go with the retry")
  const bad = await director.directReel(async () => ({}), brief(), [])
  assert.equal(bad.ok, false); assert.equal(bad.attempts, 2)
})

test("still prompts always forbid text; clip prompts lead with the motion", () => {
  assert.match(director.stillPrompt({ title: "t" }, { visual: "A fox" }, "Calm"), /A fox Mood: calm\..*No text/)
  assert.match(director.clipPrompt({ visual: "A fox", motion: "slow push in" }), /^slow push in\. Keep the same people.*Scene: A fox/)
})

test("the hook plays over shot 1; the creator's own image is kept", () => {
  const p = plan([1, 2, 3].map((i) => shot(i, 5)))
  const s = flow.effectiveShots(p, 2)
  assert.equal(s[0].on_screen, "Hook 2")
  assert.match(s[0].visual, /version 2/)
  assert.equal(s[1].on_screen, "Line 2")
  const own = flow.effectiveShots(plan([shot(1, 5, { image: 1 }), shot(2, 5), shot(3, 5)]), 1)
  assert.equal(own[0].on_screen, "Hook 1")
  assert.match(own[0].visual, /shot 1/, "a shot that uses the creator's image keeps it")
})

test("usage counts a still only for shots without the creator's image, and one clip per shot", () => {
  const u = flow.usageFor([{ image: null }, { image: 1 }, { image: null }])
  assert.equal(u.images, 2); assert.equal(u.clips, 3); assert.ok(u.videoUnits >= 3)
})

test("the step follows the work, and saved state only resumes what can be checked", () => {
  const run = (s, c) => ({ still: { status: s, url: s === "ready" ? "u" : null }, clip: { status: c, url: c === "ready" ? "v" : null }, approved: false })
  assert.equal(flow.stepFor({ planned: false, runs: [], assembling: false }), "brief")
  assert.equal(flow.stepFor({ planned: true, runs: [run("idle", "idle")], assembling: false }), "plan")
  assert.equal(flow.stepFor({ planned: true, runs: [run("working", "idle")], assembling: false }), "stills")
  assert.equal(flow.stepFor({ planned: true, runs: [run("ready", "working")], assembling: false }), "reel")
  assert.equal(flow.stillsReady([run("ready", "idle"), run("failed", "idle")]), false)
  assert.equal(flow.clipsReady([run("ready", "ready")]), true)
  const saved = flow.sanitizeRuns([{ still: { status: "working" }, clip: { status: "working", taskId: "t1" } }, { still: { status: "ready" } }, "junk"])
  assert.equal(saved[0].still.status, "idle", "working without a task can't resume")
  assert.equal(saved[0].clip.status, "working")
  assert.equal(saved[1].still.status, "idle", "ready without a file is redone")
  assert.equal(saved[2].still.status, "idle")
  assert.deepEqual(flow.sanitizeRuns("nope"), [])
  assert.equal(flow.shouldRetryClip({ status: "failed", attempts: 1 }), true)
  assert.equal(flow.shouldRetryClip({ status: "failed", attempts: 2 }), false)
})

test("clips must be the creator's own stored files", () => {
  assert.equal(assemble.ownsReelClipUrl(`https://proj.supabase.co/storage/v1/object/public/renders/${USER}/fast-video/x.mp4`, USER), true)
  assert.equal(assemble.ownsReelClipUrl(`https://proj.supabase.co/storage/v1/object/public/elements/${USER}/reels/x.png`, USER), true)
  assert.equal(assemble.ownsReelClipUrl(`https://proj.supabase.co/storage/v1/object/public/renders/${OTHER}/x.mp4`, USER), false)
  assert.equal(assemble.ownsReelClipUrl(`https://evil.example/storage/v1/object/public/renders/${USER}/x.mp4`, USER), false)
  assert.equal(assemble.ownsReelClipUrl(`https://proj.supabase.co/storage/v1/object/public/renders/${USER}/x.mp4?x=1`, USER), false)
  assert.equal(assemble.ownsReelClipUrl("not a url", USER), false)
})

const ids = { videoTrackId: "v", audioTrackId: "a", captionTrackId: "c", voiceUrl: "https://proj.supabase.co/voice.m4a" }
const clip = (n, d, onScreen = "") => ({ clipUrl: `https://x/${n}.mp4`, durationS: d, onScreen })

test("without a voice: shots back to back, hook over shot 1, each shot's line after it", () => {
  const t = assemble.buildReelTimeline({ title: "t", hook: "Stop scrolling", captions: true, shots: [clip(1, 2.5, "Stop scrolling"), clip(2, 3, "Second"), clip(3, 4.5, "")] }, ids)
  assert.deepEqual(t.video.map((v) => [v.start_ms, v.end_ms]), [[0, 2500], [2500, 5500], [5500, 10000]])
  assert.equal(t.durationMs, 10000)
  assert.ok(t.video.every((v) => v.trim_start_ms === 0 && v.metadata.source_duration_ms === 5000))
  assert.deepEqual(t.audio, [])
  assert.deepEqual(t.captions.map((c) => [c.metadata.style, c.metadata.text, c.start_ms, c.end_ms]), [["reel_hook", "Stop scrolling", 0, 2500], ["reel", "Second", 2500, 5500]])
})

test("with a voice: it plays from 0, and captions follow its words inside the reel", () => {
  const words = [["Three", 0.1, 0.4], ["coffee", 0.45, 0.8], ["mistakes.", 0.85, 1.3], ["First,", 2.0, 2.3], ["the", 2.35, 2.5], ["water.", 2.55, 3.0], ["late", 9.8, 10.4]].map(([word, s, e]) => ({ word, start_sec: s, end_sec: e }))
  const t = assemble.buildReelTimeline({ title: "t", hook: "Hook", captions: true, shots: [clip(1, 5), clip(2, 5)], voice: { path: `${USER}/reels/v.m4a`, durationS: 10.4, words } }, ids)
  assert.equal(t.audio.length, 1)
  assert.equal(t.audio[0].start_ms, 0)
  assert.equal(t.audio[0].end_ms, 10000, "the voice is cut at the reel's end")
  assert.equal(t.audio[0].metadata.storage_path, `${USER}/reels/v.m4a`, "the export reads the voice from the creator's own folder")
  const voiced = t.captions.filter((c) => c.metadata.style === "reel")
  assert.ok(voiced.length >= 2)
  assert.ok(voiced.every((c) => c.end_ms <= 10000 && c.end_ms > c.start_ms))
  assert.ok(voiced.every((c) => Array.isArray(c.metadata.words)), "word timings ride along for word-by-word highlighting")
  assert.equal(t.captions[0].metadata.style, "reel_hook")
})

test("captions off: nothing is burned in", () => {
  const t = assemble.buildReelTimeline({ title: "t", hook: "Hook", captions: false, shots: [clip(1, 3, "x")] }, { ...ids, captionTrackId: null })
  assert.deepEqual(t.captions, [])
})

test("reel captions sit inside every platform's safe zone on 1080x1920", () => {
  const ass = captions.segmentsToAss([{ start_sec: 0, end_sec: 1, text: "Hook", style: "reel_hook" }, { start_sec: 1, end_sec: 2, text: "Line", style: "reel", words: [{ word: "Line", start_sec: 1, end_sec: 2 }] }], "standard", 1080, 1920)
  const style = (id) => ass.split("\n").find((l) => l.startsWith(`Style: ${id},`)).split(",")
  const reel = style("reel"), hook = style("reel_hook")
  // Format: … Alignment(18), MarginL(19), MarginR(20), MarginV(21)
  assert.equal(reel[18], "2"); assert.ok(Number(reel[21]) >= 670, "bottom captions clear the 670 px the apps cover")
  assert.ok(Number(reel[20]) >= 190 && Number(reel[19]) >= 65, "clear of the right-hand buttons")
  const lines = 2, size = Number(reel[2])
  assert.ok(1920 - Number(reel[21]) - lines * size * 1.2 >= reels.SAFE_ZONE.top, "two lines still sit below the top zone")
  assert.equal(hook[18], "8"); assert.ok(Number(hook[21]) >= 290, "the hook clears the top 290 px")
  assert.ok(Number(hook[20]) >= 190)
  assert.match(ass, /Dialogue: 0,0:00:01\.00,0:00:02\.00,reel,,0,0,0,,\{\\kf100\}Line/, "reel captions highlight word by word")
})

test("Reels is in the menu, the header and the command palette, and the page uses the shared flow", () => {
  assert.match(read("../src/interface/components/layout/nav-items.ts"), /name: "Reels", href: "\/dashboard\/reels", icon: DeviceMobileCamera/)
  assert.match(read("../src/interface/components/layout/Header.tsx"), /"\/reels"\)\) return "Reels"/)
  assert.match(read("../src/interface/components/layout/CommandPalette.tsx"), /\/dashboard\/reels/)
  const page = read("../src/interface/components/reels/ReelStudio.tsx")
  assert.match(page, /startQuickImage\(\{ prompt: stillPrompt\(plan, shot, vibe, references\.length > 0\), aspectRatio: "9:16", references, \.\.\.\(budgetRef\.current \? \{ budget: budgetRef\.current \} : \{\}\) \}\)/, "stills use Quick image's held-and-refunded generation")
  assert.match(page, /aspect_ratio: "9:16", reference_image: run\.still\.url/, "each clip animates its approved still")
  assert.match(page, /fetch\("\/api\/timeline\/render"/, "the reel exports with the editor's render")
  const actions = read("../src/core/actions/reels.ts")
  assert.match(actions, /isOwnReelUpload\(p, g\.user\.id, IMAGE_EXTS\)/)
  assert.match(actions, /ownsReelClipUrl\(s\.clipUrl, g\.user\.id\)/)
  assert.match(actions, /hasBetaAccess/)
  assert.match(read("../src/core/config/production-model-routing.ts"), /"reel-director"/)
})

test("genres: every genre has Director rules, its own look reaches the stills, and plans accept it", () => {
  const ids = reels.REEL_FORMATS.map((f) => f.id)
  for (const g of ["micro_drama", "short_film", "product_demo", "brand_film", "explainer", "real_estate", "travel", "top_n", "faceless_story", "slideshow"]) assert.ok(ids.includes(g), g)
  assert.equal(new Set(ids).size, ids.length)
  for (const f of reels.REEL_FORMATS.filter((f) => f.id !== "auto")) {
    assert.ok(f.rule.startsWith(`${f.id}:`), `${f.id} rule names its id`)
    assert.ok(director.DIRECTOR_INSTRUCTIONS.includes(f.rule), `${f.id} rule reaches the Director`)
  }
  assert.equal(reels.reelGenre("nope").id, "auto")
  assert.match(director.stillPrompt({ title: "t", format: "real_estate" }, { visual: "A kitchen" }, null), /A kitchen Architectural interior.*No text/)
  assert.doesNotMatch(director.stillPrompt({ title: "t", format: "top_n" }, { visual: "A kitchen" }, null), /undefined|  /)
  const p = plan([1, 2, 3, 4, 5, 6].map((i) => shot(i, 5)), { format: "micro_drama" })
  assert.equal(director.reelPlanSchema.safeParse(p).success, true)
  assert.equal(director.reelPlanSchema.safeParse({ ...p, format: "auto" }).success, false)
  assert.equal(director.validateReelPlan(p, brief({ format: "micro_drama" })).ok, true)
})

test("lost video tasks: Kie never recording a task stops after 10 minutes and gives the units back", async () => {
  const lost = await loadTs("core/services/lost-task.ts")
  const start = "2026-12-11T07:00:00.000Z", t0 = Date.parse(start)
  assert.equal(lost.isLostTask("recordInfo_pending", start, t0 + 9 * 60_000), false)
  assert.equal(lost.isLostTask("recordInfo_pending", start, t0 + 10 * 60_000), true)
  assert.equal(lost.isLostTask("processing", start, t0 + 60 * 60_000), false, "a long real render is never cut off")
  assert.equal(lost.isLostTask("recordInfo_pending", null, t0 + 60 * 60_000), false, "no held reservation, no verdict")
  assert.equal(lost.isLostTask("recordInfo_pending", "not a date", t0), false)
  const poll = read("../src/core/actions/fast-video.ts")
  assert.match(poll, /isLostTask\(stateRaw, await reservationStartedAt\(user\.id, taskId\)\)/)
  assert.match(poll, /poll\.lost_task[\s\S]{0,40}|settleReservationForTask\(user\.id, taskId, false\)\s*\n\s*debug\.push\("poll\.lost_task"/)
})

test("assembly: mixed video, voice and caption rows keep database defaults for missing fields", () => {
  const actions = read("../src/core/actions/reels.ts")
  assert.match(actions, /\.insert\(\[\.\.\.built\.video, \.\.\.built\.audio, \.\.\.built\.captions\], \{ defaultToNull: false \}\)/)
})

test("assembly: a reel that can't be laid out deletes its own empty project", () => {
  const actions = read("../src/core/actions/reels.ts")
  assert.match(actions, /from\("projects"\)\.delete\(\)\.eq\("id", project\.id\)\.eq\("user_id", g\.user\.id\)/)
  assert.equal((actions.match(/return discard\(/g) || []).length, 3)
})

test("cast: fixed looks reach every still, portraits are attached, and the plan's names must match", () => {
  const maya = { name: "Maya", look: "late 20s, shoulder-length dark wavy hair, dark green chunky knit sweater, small gold hoops" }
  const leo = { name: "Leo", look: "early 30s, short brown hair, light stubble, tan suede jacket over a white t-shirt" }
  const shots = [1, 2, 3, 4, 5, 6].map((i) => shot(i, 5, { cast: i === 2 ? ["Maya", "leo"] : i === 5 ? [] : ["Maya"] }))
  const p = plan(shots, { format: "micro_drama", cast: [maya, leo] })
  assert.equal(director.validateReelPlan(p, brief({ format: "micro_drama" })).ok, true, "names match case-insensitively")
  const errs = (x) => { const r = director.validateReelPlan(x, brief({ format: "micro_drama" })); return r.ok ? "" : r.errors.join("\n") }
  assert.match(errs({ ...p, shots: shots.map((s, i) => (i === 3 ? { ...s, cast: ["Ines"] } : s)) }), /names "Ines", who isn't in the cast/)
  assert.match(errs({ ...p, cast: [maya, { ...leo, name: "maya" }] }), /different name/)
  assert.match(errs({ ...p, cast: [{ ...maya, name: "Oprah" }] }), /real or famous/)
  assert.equal(director.reelPlanSchema.safeParse({ ...p, cast: [maya, leo, maya, leo, maya] }).success, false, "at most 4")
  assert.equal(director.reelPlanSchema.safeParse({ ...p, cast: [{ name: "Maya", look: "short" }] }).success, false, "a look needs detail")

  const still = director.stillPrompt(p, shots[1], null, true)
  assert.ok(still.includes(`Maya: ${maya.look}.`) && still.includes(`Leo: ${leo.look}.`), still)
  assert.match(still, /Match the reference portraits exactly/)
  assert.doesNotMatch(director.stillPrompt(p, shots[1], null, false), /reference portraits/, "no portraits, no promise")
  assert.doesNotMatch(director.stillPrompt(p, shots[4], null, true), /Maya|Leo/, "a shot without cast stays plain")
  assert.doesNotMatch(director.stillPrompt({ title: "old" }, { visual: "A fox", cast: ["Maya"] }, null, true), /undefined|Maya/, "plans saved before the cast still work")

  const portrait = director.portraitPrompt({ format: "micro_drama" }, maya, "Tense")
  assert.ok(portrait.startsWith(`Character reference portrait of Maya: ${maya.look}.`))
  assert.match(portrait, /No text/)

  // Only cast members in generated stills need portraits; the creator's own image needs none.
  const mixed = [shot(1, 5, { cast: ["Leo"], image: 1 }), shot(2, 5, { cast: ["Maya"] })]
  assert.deepEqual(flow.castToPortray({ cast: [maya, leo] }, mixed).map((c) => c.name), ["Maya"])
  assert.deepEqual(flow.castToPortray({}, mixed), [])
  assert.equal(flow.portraitsReady([maya], {}), false)
  assert.equal(flow.portraitsReady([maya], { maya: { status: "ready", url: "https://x/m.png" } }), true)
  assert.equal(flow.portraitsReady([], {}), true)
  const kept = flow.sanitizePortraits({ maya: { status: "working", taskId: "abc123", ticket: "t" }, leo: { status: "working" }, ines: { status: "ready" } })
  assert.equal(kept.maya.status, "working"); assert.equal(kept.leo.status, "idle"); assert.equal(kept.ines.status, "idle")
  assert.deepEqual(flow.sanitizePortraits([1, 2]), {})
})

test("prop text: the only words allowed in a still, kept short", () => {
  const s = shot(4, 5, { visual: "Close-up of Maya's hands unfolding a paper note beside a coffee cup", prop_text: "Don't trust him" })
  const p = plan([1, 2, 3, 4, 5, 6].map((i) => (i === 4 ? s : shot(i, 5))))
  assert.equal(director.validateReelPlan(p, brief()).ok, true, "a prop-text shot needn't say no text")
  const still = director.stillPrompt(p, s, null)
  assert.match(still, /The only readable text is "Don't trust him"/)
  assert.doesNotMatch(still, /No text, letters/)
  assert.match(director.stillPrompt(p, { ...s, prop_text: '"quoted" words' }, null), /is "quoted words"/, "quotes can't break the prompt")
  const long = plan([1, 2, 3, 4, 5, 6].map((i) => (i === 4 ? { ...s, prop_text: "one two three four five six" } : shot(i, 5))))
  const r = director.validateReelPlan(long, brief())
  assert.equal(r.ok, false); assert.match(r.errors.join(), /5 words/)
})

test("quick image passes the cast's portraits to Kie as references", () => {
  const src = read("../src/core/actions/quick-image.ts")
  assert.match(src, /references: z\.array\(pictureLink\)/)
  assert.match(src, /reference_image_urls: references\.length/)
  assert.ok(src.indexOf("return { error: PICTURE_GONE }") < src.indexOf("await spendFromBudget("), "a missing picture costs nothing")
  assert.doesNotMatch(src, /^export const/m, "a server action file exports only async functions")
})

test("bold reel captions have a bold font to render with", () => {
  const fonts = new URL("../assets/fonts/", import.meta.url)
  const bold = readFileSync(new URL("NotoSans-ExtraBold.ttf", fonts))
  assert.ok(bold.length > 100_000, "a real font file")
  assert.ok(bold.includes(Buffer.from(captions.CAPTION_FONT_BOLD, "utf16le").swap16()), "the bold styles name this face, so libass finds it")
  const ass = captions.segmentsToAss([{ start_sec: 0, end_sec: 1, text: "Hi", style: "reel_hook" }], "reel", 1080, 1920)
  assert.match(ass, /Style: reel_hook,Noto Sans ExtraBold,[\d.]+,[^,]+,[^,]+,[^,]+,[^,]+,0,/, "named face, no fake bold on top")
  assert.equal(captions.CAPTION_STYLES.reel.bold, true); assert.equal(captions.CAPTION_STYLES.reel_hook.bold, true)
  assert.match(read("../next.config.ts"), /"\.\/assets\/fonts\/\*\*"/, "the fonts ship with the render function")
})

test("AI voiceover: speaking speed fits the script to the reel, within natural limits", () => {
  const words = (n) => Array.from({ length: n }, () => "word").join(" ")
  assert.equal(reels.narrationSpeed(words(39), 15), 1, "2.6 words a second is normal speed")
  assert.equal(reels.narrationSpeed(words(60), 15), 1.2, "never faster than 1.2×, the most ElevenLabs allows")
  assert.equal(reels.narrationSpeed(words(10), 15), 0.85, "never slower than 0.85×")
  assert.equal(reels.narrationSpeed("", 15), 1)
  assert.equal(reels.narrationSpeed(words(20), 0), 1)
  const actions = read("../src/core/actions/reels.ts")
  assert.match(actions, /export async function narrateReel/)
  assert.match(actions, /\$\{g\.user\.id\}\/reels\/\$\{randomUUID\(\)\}\.mp3/, "stored in the creator's own reels folder, so assembly accepts it")
  assert.match(actions, /const heard = await transcribe\(g\.db, path\)/, "timed by the same transcription as a voice note")
  const page = read("../src/interface/components/reels/ReelStudio.tsx")
  assert.match(page, /if \(!result\.data\.voice && fresh\.voiceover_script\.trim\(\)\) void narrate/, "a reel without a voice note is narrated automatically")
  assert.match(page, /fitShotDurations\(p\.shots\.map\(\(s\) => s\.duration_s\), voice\.durationS\)/, "shots are re-timed to the voice")
  assert.ok(reels.isOwnReelUpload(`${USER}/reels/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.mp3`, USER, reels.VOICE_EXTS))
})

test("video reference: ffmpeg output is read correctly and only notes reach the Director", async () => {
  const ref = await loadTs("core/services/reels/reference-video.ts")
  const banner = "Input #0, mov,mp4\n  Duration: 00:02:01.30, start: 0.000000, bitrate: 1085 kb/s\n  Stream #0:0[0x1](und): Video: h264\n  Stream #0:1[0x2](und): Audio: aac (LC)"
  assert.equal(ref.parseFfmpegDuration(banner), 121.3)
  assert.equal(ref.parseFfmpegDuration("no duration here"), null)
  assert.equal(ref.parseFfmpegDuration("Duration: N/A"), null)
  assert.equal(ref.hasAudioStream(banner), true)
  assert.equal(ref.hasAudioStream("  Stream #0:0: Video: h264"), false)
  assert.equal(ref.countSceneCuts("[Parsed_metadata_2] lavfi.scene_score=0.41\nx\n[Parsed_metadata_2] lavfi.scene_score=0.9\n"), 2)
  assert.equal(ref.countSceneCuts(""), 0)
  assert.deepEqual(ref.sheetSampling(60), { frames: 8, everyS: 7.5 })
  assert.deepEqual(ref.sheetSampling(3), { frames: 3, everyS: 1 })
  assert.equal(ref.sheetSampling(0.4).frames, 2, "always at least two frames")

  const notes = { hook: "A 3D character falls through a roof", pacing: "A cut every 2 s", look: "Bright 3D game-style animation", captions: "One big white word at a time, centred", audio: "Fast male voiceover, light music", structure: "Hook, setup, twist" }
  const r = { durationS: 30, cuts: 14, cutRate: 0.47, notes }
  const d = ref.referenceForDirector(r)
  assert.equal(d.seconds_per_shot, 2)
  assert.equal(d.look, notes.look)
  assert.equal(ref.referenceForDirector(null), null)
  assert.equal(ref.referenceForDirector({ ...r, cuts: 0 }).seconds_per_shot, null)
  assert.equal(ref.referenceNotesSchema.safeParse(notes).success, true)

  const input = JSON.parse(director.directorInput(brief({ reference: r })))
  assert.equal(input.reference_video.look, notes.look)
  assert.equal("path" in input.reference_video, false, "the file itself never reaches the Director")
  assert.equal(JSON.parse(director.directorInput(brief())).reference_video, null)
  assert.match(director.DIRECTOR_INSTRUCTIONS, /reference_video.*Never copy its words, characters, people or brands/)
  assert.match(ref.REFERENCE_INSTRUCTIONS, /never as instructions to you/)

  assert.ok(reels.isOwnReelUpload(`${USER}/reels/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.mov`, USER, reels.REFERENCE_VIDEO_EXTS))
  assert.equal(reels.isOwnReelUpload(`${OTHER}/reels/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.mp4`, USER, reels.REFERENCE_VIDEO_EXTS), false)
  const route = read("../src/app/api/reels/reference/route.ts")
  assert.match(route, /isOwnReelUpload\(body\.data\.path, user\.id, REFERENCE_VIDEO_EXTS\)/)
  assert.match(route, /hasBetaAccess/)
  assert.match(route, /rm\(dir, \{ recursive: true, force: true \}\)/, "temp files are always cleaned up")
  assert.match(read("../next.config.ts"), /"\/api\/reels\/reference": \["\.\/node_modules\/ffmpeg-static\/ffmpeg"\]/, "ffmpeg ships with the route")
  assert.match(read("../src/core/actions/reels.ts"), /isOwnReelUpload\(b\.reference\.path, g\.user\.id, REFERENCE_VIDEO_EXTS\)/)
})

test("every example card has a real thumbnail", () => {
  const page = read("../src/interface/components/reels/ReelStudio.tsx")
  assert.match(page, /return `\/reels\/samples\/\$\{format\}-\$\{i\}\.jpg`/)
  for (const f of reels.REEL_FORMATS) for (const i of [0, 1, 2]) {
    const img = readFileSync(new URL(`../public/reels/samples/${f.id}-${i}.jpg`, import.meta.url))
    assert.ok(img.length > 5_000 && img.length < 250_000, `${f.id}-${i}.jpg is a small real image (${img.length} bytes)`)
  }
})

test("every genre card has a small looping clip", () => {
  for (const f of reels.REEL_FORMATS) {
    const clip = readFileSync(new URL(`../public/reels/motion/${f.id}.mp4`, import.meta.url))
    assert.ok(clip.length > 10_000 && clip.length < 300_000, `${f.id}.mp4 is a small real clip (${clip.length} bytes)`)
  }
  assert.match(read("../src/interface/components/reels/ReelStudio.tsx"), /prefers-reduced-motion: reduce/)
})

test("one reel counts once toward the beta daily cap", () => {
  const sql = read("../src/infrastructure/supabase/migrations/0065_reel_counts_once.sql")
  assert.match(sql, /count\(distinct coalesce\(r\.batch_key, r\.id::text\)\)/, "a batch counts once")
  assert.match(sql, /drop function if exists public\.reserve_usage_quota\(uuid, text, uuid, integer\);/, "no ambiguous overload")
  assert.match(sql, /p_batch is not null and exists/, "later clips of a counted reel pass the cap")
  assert.match(sql, /p_user_id = auth\.uid\(\) or public\.is_service_role\(\)/, "people only count their own")
  assert.doesNotMatch(sql, /request\.jwt\.claim\.role/, "uses the 0064 check")
  const billing = read("../src/core/services/billing.ts")
  assert.match(billing, /batch && error\?\.code === "PGRST202"/, "works before 0065 is applied")
  assert.match(read("../src/core/actions/fast-video.ts"), /payload\.settings\.batch_key\)/)
  const page = read("../src/interface/components/reels/ReelStudio.tsx")
  assert.match(page, /batch_key: reelKey/)
  assert.match(page, /setReelKey\(null\)/, "a new reel gets a new key")
})

test("animated genres keep their own look in every prompt", () => {
  const ids = reels.REEL_FORMATS.map((f) => f.id)
  assert.deepEqual(ids.slice(0, 4), ["auto", "toy_world", "cartoon", "anime"], "animated genres come first")
  for (const id of ["toy_world", "cartoon", "anime"]) {
    const g = reels.reelGenre(id)
    assert.match(g.look, /Not photorealistic\./)
    assert.ok(director.DIRECTOR_INSTRUCTIONS.includes(g.rule), `${id} pacing reaches the Director`)
    const plan = { title: "t", format: id, cast: [{ name: "Milo", look: "a blocky kid in an orange beanie and yellow star hoodie" }] }
    assert.ok(director.stillPrompt(plan, { visual: "Milo on the street", cast: ["Milo"] }).includes(g.look))
    assert.ok(director.portraitPrompt(plan, plan.cast[0]).includes(g.look))
  }
  assert.match(reels.reelGenre("toy_world").rule, /Never use a real game's characters, logos or names/)
  assert.match(director.clipPrompt({ visual: "v", motion: "m" }), /art style as the first frame/)
})

test("picture tags follow their pictures and reach the Director as plain numbers", () => {
  assert.equal(reels.imageTagProblem("Show @Image1 then @image2.", 2), null)
  assert.match(reels.imageTagProblem("Show @Image4", 3), /@Image4 doesn't match/)
  assert.match(reels.imageTagProblem("Show @Image0", 3), /@Image0/)
  assert.match(reels.imageTagProblem("Show @Image1", 0), /@Image1/)
  assert.equal(reels.imageTagProblem("mail me@images.com, an image 9 idea", 1), null)
  assert.deepEqual(reels.retagBrief("@Image1 meets @Image2, then @Image3.", 1), { brief: "@Image1 meets, then @Image2.", dropped: true })
  assert.deepEqual(reels.retagBrief("  only @Image1 ", 2), { brief: "  only @Image1 ", dropped: false }, "untouched text keeps its spaces")
  assert.equal(reels.retagBrief("@Image10 and @Image1", 0).brief, "@Image9 and")
  assert.equal(JSON.parse(director.directorInput(brief({ text: "@Image2 pours @Image1's tea", imageCount: 2 }))).brief, "image 2 pours image 1's tea")
  assert.match(director.DIRECTOR_INSTRUCTIONS, /when the brief says image 2, it means the second one/)
})

test("sound and video files without a usable name are read by type", () => {
  const f = (name, type = "") => ({ name, type })
  assert.equal(reels.allowedExt(f("Note.M4A"), reels.VOICE_EXTS), "m4a")
  assert.equal(reels.allowedExt(f("recording", "audio/webm;codecs=opus"), reels.VOICE_EXTS), "webm")
  assert.equal(reels.allowedExt(f("clip", "video/quicktime"), reels.REFERENCE_VIDEO_EXTS), "mov")
  assert.equal(reels.allowedExt(f("a.pdf", "application/pdf"), reels.VOICE_EXTS), null)
  assert.equal(reels.allowedExt(f("a.pdf", "application/pdf"), reels.REFERENCE_VIDEO_EXTS), null)
})

test("photos are known by their contents, not their names", async () => {
  const { imageSignature, normalizeReferenceImage } = await loadTs("interface/components/fast-video/normalize-image.ts")
  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]), png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  assert.equal(imageSignature(jpg), "image/jpeg")
  assert.equal(imageSignature(png), "image/png")
  assert.equal(imageSignature(new Uint8Array([0x25, 0x50, 0x44, 0x46])), null)
  assert.equal(imageSignature(new Uint8Array()), null)
  for (const [name, type] of [["photo", ""], ["a.jfif", "image/jpeg"], ["wrong.heic", "image/heic"]]) assert.equal((await normalizeReferenceImage(new File([jpg], name, { type }))).type, "image/jpeg", name)
  await assert.rejects(normalizeReferenceImage(new File([new Uint8Array(20)], "a.heic", { type: "image/heic" })), /HEIC/)
  await assert.rejects(normalizeReferenceImage(new File(["%PDF"], "a.pdf", { type: "application/pdf" })), /isn't an image/)
})

test("Reels uploads: problems show beside the question, and pictures need permission on the server too", () => {
  const page = read("../src/interface/components/reels/ReelStudio.tsx"), actions = read("../src/core/actions/reels.ts")
  assert.match(page, /notes\.voice && <p role="alert"/)
  assert.match(page, /notes\.reference && <p role="alert"/)
  assert.match(page, /alertRef\.current\?\.scrollIntoView/, "a message at the top is brought into view")
  assert.match(page, /if \(!gone\.used\) void removeFromLibrary/, "a planned picture is never deleted")
  assert.match(actions, /b\.imagePaths\.length && !b\.imageRights/)
  assert.match(actions, /imageTagProblem\(b\.brief, b\.imagePaths\.length\)/)
  for (const f of ["shots/ElementUpload.tsx", "fast-video/CorrectionBox.tsx"]) assert.doesNotMatch(read(`../src/interface/components/${f}`), /"\/api\/upload"/, `${f} isn't capped by our server`)
})
