// The shared model list: Auto's choices, what is greyed out, and the exact request each new model is sent.
import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { loadTs } from "./load-ts.mjs"

const K = await loadTs("core/config/kie-video-models.ts")
const R = await loadTs("core/validation/media-reference.ts")
const C = await loadTs("core/validation/campaign-references.ts")
const F = await loadTs("core/validation/shot-frames.ts")
const P = await loadTs("core/config/prompt-limits.ts")
const L = await loadTs("core/services/long-form-locks.ts")
const S = await loadTs("core/validation/production-settings.ts")
const { KieProvider } = await loadTs("infrastructure/ai/providers/kie.provider.ts")
const { inferKieOutputType } = await loadTs("infrastructure/ai/providers/kie.models.ts")
const { supportsNegativePrompt } = await loadTs("core/utils/ai/avoid-clause.ts")
const provider = new KieProvider({ apiKey: "test" })
const build = (request, id) => provider.buildMarketInput({ output_type: "video", ...request }, K.getKieVideoModelFamily(id).i2vModel)
const all = K.KIE_VIDEO_MODEL_FAMILIES
const live = K.enabledVideoModels("", true)
const auto = (needs, on = all) => K.chooseVideoModel(needs, on).family.id
const url = (n) => `https://files.test/${n}.jpg`

test("the live site keeps to the two proven models until told otherwise, and Kling is never off", () => {
  const ids = (...a) => K.enabledVideoModels(...a).map((f) => f.id).join()
  assert.equal(ids("", true), "kling,seedance")
  assert.equal(ids(undefined, true), "kling,seedance")
  assert.equal(ids("", false), "kling,seedance,happywan,muse,magi")
  assert.equal(ids(" Kling, muse ,nonsense", true), "kling,muse")
  assert.equal(ids("nonsense", true), "kling")
  assert.match(K.videoModelOffMessage("muse/video-2-0", live), /Muse 2\.0 isn't available.*nothing was charged/)
  assert.equal(K.videoModelOffMessage("muse/video-2-0", all), null)
  for (const model of ["kling-3.0/video", "kling/ai-avatar-pro", undefined, ""]) assert.equal(K.videoModelOffMessage(model, live), null)
})

test("Auto picks by the job, the same way every time", () => {
  assert.equal(auto({ seconds: 5 }), "kling")
  assert.equal(auto({ seconds: 15, exactFrame: true }), "kling")
  assert.equal(auto({ seconds: 16 }), "happywan")
  assert.equal(auto({ seconds: 45, exactFrame: true }), "happywan")
  assert.equal(auto({ seconds: 8, referenceImages: 2 }), "muse")
  assert.equal(auto({ seconds: 40, referenceImages: 2 }), "happywan")
  assert.equal(auto({ seconds: 8, referenceVideos: 1 }), "muse")
  assert.equal(auto({ seconds: 8, exactFrame: true, referenceImages: 3 }), "kling", "an exact frame rules Muse out")
  // Live today.
  assert.equal(auto({ seconds: 20 }, live), "seedance")
  assert.equal(auto({ seconds: 8, referenceImages: 2 }, live), "seedance")
  assert.equal(auto({ seconds: 3, referenceImages: 1 }, live), "seedance")
  assert.equal(auto({ seconds: 45 }, live), "seedance", "too long for any: the longest one")
  assert.equal(auto({ seconds: 8, referenceImages: 2 }, K.enabledVideoModels("kling", true)), "kling")
})

test("whatever is on, Auto never gives a model that is off, can't take the frame, or can make the length worse than another", () => {
  for (let mask = 0; mask < 16; mask++) {
    const on = all.filter((f, i) => i === 0 || mask & (1 << (i - 1)))
    for (let seconds = 1; seconds <= 50; seconds++) for (const exactFrame of [true, false]) for (const referenceImages of [0, 1, 9, 10, 20]) for (const referenceVideos of [0, 1]) {
      const { family } = K.chooseVideoModel({ seconds, exactFrame, referenceImages, referenceVideos }, on)
      assert.ok(on.includes(family))
      if (exactFrame) assert.ok(family.exactFrame)
      if (exactFrame || !(referenceImages || referenceVideos)) {
        const reach = on.filter((f) => !exactFrame || f.exactFrame).map((f) => Math.abs(K.clampDurationForFamily(seconds, f) - seconds))
        assert.equal(Math.abs(K.clampDurationForFamily(seconds, family) - seconds), Math.min(...reach))
      }
    }
  }
})

test("a chosen model is kept unless it is off, and one that can't promise the exact picture says so", () => {
  assert.equal(K.modelForChoice("seedance", { seconds: 5 }, all).id, "seedance")
  assert.equal(K.modelForChoice("muse", { seconds: 5, exactFrame: true }, all).id, "muse")
  assert.equal(K.modelForChoice("auto", { seconds: 5, exactFrame: true }, all).id, "kling")
  assert.equal(K.modelForChoice("muse", { seconds: 5 }, live).id, "kling")
  for (const junk of ["auto", "", null, undefined, "gone"]) assert.equal(K.modelForChoice(junk, { seconds: 5 }, all).id, "kling")
  assert.match(K.modelNote(K.getKieVideoModelFamily("muse"), { exactFrame: true }), /Opens on your picture/)
  for (const family of all) {
    assert.equal(K.modelNote(family, {}), null)
    if (family.id !== "muse") assert.equal(K.modelNote(family, { exactFrame: true }), null)
    for (const exactFrame of [true, false]) assert.equal(K.modelForChoice(family.id, { seconds: 5, exactFrame }, all).id, family.id, "every model can be picked for every shot")
  }
  assert.equal(K.isVideoModelChoice("auto") && K.isVideoModelChoice("muse"), true)
  assert.equal(K.isVideoModelChoice("magi-9") || K.isVideoModelChoice(null), false)
})

const HAPPY = ["prompt", "first_frame_url", "last_frame_url", "reference_image_urls", "reference_video_urls", "aspect_ratio", "resolution", "duration", "audio"]
const MUSE = ["prompt", "reference_images", "reference_videos", "ratio", "resolution", "duration"]
const everything = { prompt: "Go", negative_prompt: "blur", quality: "hd", seed: 3, steps: 4, cfg_scale: 5, is_generate_audio: true, aspect_ratio: "4:5", duration_seconds: 99,
  image_prompt: url("a"), end_image_prompt: url("b"), reference_image_urls: [url(1)], reference_video_urls: ["https://files.test/v.mp4"], reference_elements: [{ name: "reference_set_1", description: "Ada", image_urls: [url(2), url(3)] }] }

test("each new model gets only the fields its page documents", () => {
  for (const request of [everything, { prompt: "Go" }, { ...everything, image_prompt: undefined, end_image_prompt: undefined }]) {
    assert.deepEqual(Object.keys(build(request, "happywan")).filter((k) => !HAPPY.includes(k)), [])
    assert.deepEqual(Object.keys(build(request, "muse")).filter((k) => !MUSE.includes(k)), [])
  }
})

test("HappyWan: 720P at a whole length, frames or references but never both", () => {
  const plain = build({ prompt: "Waves", duration_seconds: 45, aspect_ratio: "9:16" }, "happywan")
  assert.deepEqual({ ...plain }, { prompt: "Waves", aspect_ratio: "9:16", resolution: "720P", duration: 45, audio: true })
  assert.equal(build({ prompt: "x", duration_seconds: 1 }, "happywan").duration, 3)
  assert.equal(build({ prompt: "x", is_generate_audio: false }, "happywan").audio, false)
  assert.equal(build({ prompt: "x", aspect_ratio: "4:5" }, "happywan").aspect_ratio, "3:4")
  const framed = build(everything, "happywan")
  assert.equal(framed.first_frame_url, url("a")); assert.equal(framed.last_frame_url, url("b"))
  assert.equal(framed.aspect_ratio, "adaptive")
  assert.equal(framed.reference_image_urls ?? framed.reference_video_urls, undefined)
  const refs = build({ ...everything, image_prompt: undefined, end_image_prompt: undefined, prompt: "Follow reference image 1 like reference video 1" }, "happywan")
  assert.deepEqual([...refs.reference_image_urls], [url(1), url(2), url(3)])
  assert.equal(refs.prompt, "Image2 and Image3: Ada. Follow Image1 like Video1")
  assert.equal(build({ prompt: "x", end_image_prompt: url("b") }, "happywan").last_frame_url, url("b"), "an end frame may stand alone")
})

test("Muse: an opening picture is a reference the prompt starts on, after the planned ones", () => {
  const input = build({ ...everything, reference_elements: undefined, prompt: "Meet @someone from reference images 1-2", reference_image_urls: [url(1), url(2)] }, "muse")
  assert.deepEqual([...input.reference_images], [url(1), url(2), url("a"), url("b")])
  assert.equal(input.prompt, "Use @Image3 as the first frame. End on the composition of @Image4. Meet someone from @Image1 and @Image2")
  assert.deepEqual([...input.reference_videos], ["https://files.test/v.mp4"])
  assert.equal(input.duration, 30); assert.equal(input.ratio, "3:4"); assert.equal(input.resolution, "720p")
  assert.equal(build({ prompt: "x" }, "muse").ratio, "auto")
  assert.equal(build({ prompt: "x", image_prompt: url(1), reference_image_urls: [url(1)] }, "muse").reference_images.length, 1, "the same picture is sent once")
  assert.equal(build({ prompt: "x", reference_image_urls: Array.from({ length: 30 }, (_, i) => url(i)) }, "muse").reference_images.length, 20)
  assert.equal(build({ prompt: "See reference image 9", reference_image_urls: [url(1)] }, "muse").prompt, "See reference image 9", "a picture that wasn't sent is never tagged")
})

test("Muse never loses the opening picture to a full set of references", () => {
  const full = Array.from({ length: 25 }, (_, i) => url(i))
  const input = build({ prompt: "x", image_prompt: url("a"), end_image_prompt: url("b"), reference_image_urls: full }, "muse")
  assert.equal(input.reference_images.length, 20)
  assert.deepEqual([...input.reference_images].slice(-2), [url("a"), url("b")])
  assert.match(input.prompt, /^Use @Image19 as the first frame\. End on the composition of @Image20\./)
})

test("MAGI-2: the right one of its three models, each with only the fields its page documents", () => {
  const sent = (request) => { const r = { output_type: "video", model: "magi-2/video", ...request }; const model = provider.resolveModel(r); return { model, input: provider.buildMarketInput(r, model) } }
  const rest = { resolution: "1080p", duration: 5, generate_audio: true }
  const text = sent({ prompt: "Waves @image1", duration_seconds: 5, aspect_ratio: "9:16", negative_prompt: "blur", seed: 3 })
  assert.equal(text.model, "magi-2/text-to-video")
  assert.deepEqual({ ...text.input }, { prompt: "Waves image1", aspect_ratio: "9:16", ...rest })
  const framed = sent({ ...everything, duration_seconds: 5 })
  assert.equal(framed.model, "magi-2/image-to-video")
  assert.deepEqual({ ...framed.input }, { prompt: "Go", first_frame_url: url("a"), last_frame_url: url("b"), ...rest })
  const refs = sent({ ...everything, image_prompt: undefined, end_image_prompt: undefined, duration_seconds: 99, is_generate_audio: false })
  assert.equal(refs.model, "magi-2/reference-to-video")
  assert.deepEqual([...refs.input.reference_image_urls], [url(1), url(2), url(3)])
  assert.deepEqual([...refs.input.reference_video_urls], ["https://files.test/v.mp4"])
  assert.deepEqual([refs.input.aspect_ratio, refs.input.duration, refs.input.generate_audio], ["3:4", 30, false])
  assert.deepEqual(Object.keys(refs.input).sort(), ["aspect_ratio", "duration", "generate_audio", "prompt", "reference_image_urls", "reference_video_urls", "resolution"])
  assert.equal(sent({ prompt: "x", reference_image_urls: Array.from({ length: 30 }, (_, i) => url(i)) }).input.reference_image_urls.length, 10)
  assert.equal(sent({ prompt: "x", duration_seconds: 1 }).input.duration, 4)
  assert.equal(sent({ prompt: "x", reference_image_urls: [], reference_elements: [] }).model, "magi-2/text-to-video")
  assert.equal(sent({ prompt: "x", end_image_prompt: url("b") }).model, "magi-2/text-to-video", "a last frame alone is refused earlier, never sent to a model that needs a first one")
  for (const kind of ["text", "image", "reference"]) assert.equal(K.getKieVideoModelFamilyByModel(`magi-2/${kind}-to-video`).id, "magi")
  assert.match(K.videoModelOffMessage("magi-2/image-to-video", live), /MAGI-2 isn't available/)
})

test("both are known as videos, have no avoid field, and keep long prompts whole", () => {
  for (const id of ["happywan", "muse", "magi"]) {
    const model = K.getKieVideoModelFamily(id).i2vModel
    assert.equal(inferKieOutputType(model), "video")
    assert.equal(supportsNegativePrompt(model), false)
    assert.equal(P.promptBudgetFor(model), 10_000)
    assert.equal(KieProvider.clampPrompt({ prompt: "word ".repeat(3000).trim() }, model).prompt.length, 14_999)
    assert.ok(KieProvider.clampPrompt({ prompt: "word ".repeat(9000) }, model).prompt.length <= P.promptHardLimitFor(model))
  }
})

test("Seedance is silent when a silent clip is asked for", () => {
  assert.equal(build({ prompt: "x", is_generate_audio: false }, "seedance").generate_audio, false)
  assert.equal(build({ prompt: "x", is_generate_audio: false }, "seedance").is_generate_audio, undefined)
  assert.equal(build({ prompt: "x" }, "seedance").generate_audio, true)
})

const ref = (id, extra = {}) => ({ id, mediaType: "image", target: "director", applied: true, ...extra })
test("references go as files where the model takes them", () => {
  const refs = [ref("d", { target: "provider" }), ref("i"), ref("v", { mediaType: "video", duration: 40 }), ref("w", { mediaType: "video", duration: 12 })]
  const as = (model, extra) => { const p = R.planReferenceDelivery(refs, { model, hasStartFrame: false, ...extra }); return `${p.d} ${p.i} ${p.v} ${p.w}` }
  assert.equal(as("kling-3.0/video"), "start-frame text text text")
  assert.equal(as("happywan/video"), "start-frame text text text")
  assert.equal(as("muse/video-2-0"), "image image text video")
  assert.equal(as("muse/video-2-0", { hasStartFrame: true }), "image image text video")
  refs[0].applied = false
  assert.equal(as("happywan/video"), "not-used image video text", "45 seconds of video in all")
  assert.equal(as("bytedance/seedance-2-5"), "not-used image text video")
  assert.equal(as("bytedance/seedance-2"), "not-used image text text")
})

test("tags point at the file by its place in the request, never by its number on screen", () => {
  const out = R.bindReferenceTags("@image3 walks past @image1 and @image12 to @audio1 like @video2.", { images: ["@image3"], videos: ["@video2"] })
  assert.equal(out, "reference image 1 walks past image guide 1 and image guide 12 to audio guide 1 like reference video 1.")
  assert.equal(build({ prompt: out, reference_image_urls: [url(3)], reference_video_urls: ["v"] }, "happywan").prompt, "Image1 walks past image guide 1 and image guide 12 to audio guide 1 like Video1.")
})

test("frames and campaign references follow the model", () => {
  const frame = { id: "x" }
  assert.deepEqual([...F.frameIssues({ end: frame }, "happywan")], [])
  assert.equal(F.frameIssues({ end: frame }, "seedance").length, 1)
  assert.deepEqual([...F.frameIssues({ start: frame, end: { id: "y" } }, "muse")], [])
  assert.deepEqual([...F.frameIssues({ start: frame }, "magi")], [])
  assert.equal(F.frameIssues({ end: frame }, "magi").length, 1)
  for (const id of ["happywan", "muse", "magi"]) assert.equal(C.referenceCapability(id).supported, true)
  assert.equal(C.recommendedCampaignModel(null, "muse"), "muse")
  assert.equal(C.recommendedCampaignModel(null, "gone"), null)
})

const binding = (n, role) => ({ key: `k${n}`, role, assetUrl: url(n), sha256: `${n}`, contentType: "image/jpeg", byteSize: 1000, width: 1000, height: 1000, entityLabel: "Ada", viewLabel: "", assetName: `${n}.jpg`, assetId: `${n}`, scopes: ["scene"] })
const video = { key: "v", clipUrl: "https://files.test/v.mp4", sha256: "v", assetId: "v", assetName: "v.mp4", trimStartMs: 0, trimEndMs: 5000, clipDurationMs: 5000, guidance: [{ purpose: "camera_movement", text: "" }] }
test("every locked picture and video lands in the request, on every model that takes them", () => {
  for (const id of ["happywan", "muse", "magi", "seedance"]) {
    const model = K.getKieVideoModelFamily(id).i2vModel
    const bindings = [binding(1, "character"), binding(2, "character")]
    const made = L.planLockedRequest({ bindings, bindingCount: 2, requiredImageCount: 2 }, model, { continuityStartUrl: url("last"), videos: [video] })
    assert.ok(made.ok, JSON.stringify(made.issues))
    const { plan } = made
    const input = build({ prompt: plan.promptNote, reference_image_urls: plan.referenceImageUrls, reference_video_urls: plan.referenceVideoUrls }, id)
    const required = [...plan.manifest.map((m) => ({ field: m.field, url: m.assetUrl })), ...plan.videoManifest.map((m) => ({ field: m.field, url: m.clipUrl }))]
    assert.equal(required.length, 3)
    assert.deepEqual([...L.missingFromPayload(input, required)], [])
    assert.equal(plan.referenceImageUrls[0], url("last"))
    if (id === "muse") assert.match(input.prompt, /@Image1 is the previous shot's final frame/)
  }
  const framed = L.planLockedRequest({ bindings: [binding(1, "start_frame")], bindingCount: 1, requiredImageCount: 1 }, "muse/video-2-0")
  assert.deepEqual([...framed.issues], ["Muse 2.0 can't open or end on an exact picture. Remove the frame locks, or switch to Kling 3.0 Pro."])
  assert.equal(L.planLockedRequest({ bindings: [binding(1, "start_frame")], bindingCount: 1, requiredImageCount: 1 }, "happywan/video").plan.startFrameUrl, url(1))
})

test("a film can use every model inside its own length, and older films still load", () => {
  const film = (...shots) => S.productionShotSettingsSchema.safeParse(shots).success
  assert.ok(film({ model: "kling", durationSeconds: 5 }, { model: "seedance", durationSeconds: 30 }))
  assert.ok(film({ model: "happywan", durationSeconds: 45, auto: true }, { model: "muse", durationSeconds: 4 }))
  assert.ok(!film({ model: "kling", durationSeconds: 5 }, { model: "muse", durationSeconds: 45 }))
  assert.ok(!film({ model: "kling", durationSeconds: 5 }, { model: "auto", durationSeconds: 5 }))
})

test("a model that is off is refused before anything is charged, in every way in", () => {
  const read = (path) => readFileSync(new URL(`../src/core/${path}`, import.meta.url), "utf8")
  for (const [path, from] of [["actions/fast-video.ts", "export async function generateFastVideo"], ["actions/generation.ts", "export async function generateVideoShot"]]) {
    const code = read(path).split(from)[1]
    assert.ok(code.indexOf("videoModelOffMessage(") > 0 && code.indexOf("videoModelOffMessage(") < code.indexOf("await reserveUsageQuota("), path)
  }
})
