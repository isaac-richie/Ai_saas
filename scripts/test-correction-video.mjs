// "Request a corrected take" with video (feature request, 7 Dec 2026): a clip stays in the browser,
// a few frames from it (around any time the note names, e.g. "@clip1 0:04") go to the correction
// supervisor with their times, alongside any images.
import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import vm from "node:vm"
import ts from "typescript"

const require = createRequire(import.meta.url)
const same = (a, b) => assert.equal(JSON.stringify(a), JSON.stringify(b))
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8")
const transpile = (source) => ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText

const clipsModule = () => {
  const module = { exports: {} }
  vm.runInNewContext(transpile(read("../src/core/config/correction-clips.ts")), { module, exports: module.exports, Math, Number, String, Map, Array })
  return module.exports
}
const clips = clipsModule()

test("the note can point at a moment in a clip, in the ways people write times", () => {
  const moments = clips.clipMomentsFromNote("Arm snaps at @clip1 0:04 and again @clip1 at 12s. @clip2 00:01.5 the cup vanishes. @clip3 has no time. @image1 is fine.")
  same([...moments.entries()], [[1, [4, 12]], [2, [1.5]]])
  same([...clips.clipMomentsFromNote("@clip1 4.5 sec").entries()], [[1, [4.5]]])
  same([...clips.clipMomentsFromNote("no clips here 0:04").entries()], [])
})

test("frames: spread across the clip, or packed around the named moment", () => {
  same(clips.clipFrameTimes(10), [0.1, 2.6, 5, 7.5, 9.9])
  same(clips.clipFrameTimes(10, [4]), [3, 3.5, 4, 4.5, 5])
  const two = clips.clipFrameTimes(20, [2, 15])
  assert.equal(two.length, 5)
  for (const t of [1.5, 2, 2.5, 14.5, 15]) assert.ok(two.includes(t), `${t} in ${two}`)
  same(clips.clipFrameTimes(10, [0]), [0, 0.5, 1, 5, 9.9], "clamped to the start, the rest spread")
  assert.ok(clips.clipFrameTimes(10, [9.9]).every((t) => t <= 9.9), "never past the end")
  same(clips.clipFrameTimes(10, [45]), [0.1, 2.6, 5, 7.5, 9.9], "a time past the clip is ignored")
  const tiny = clips.clipFrameTimes(0.3)
  assert.ok(tiny.length >= 1 && tiny.every((t) => t >= 0 && t <= 0.3))
})

test("format, size and length are checked with plain messages", () => {
  assert.equal(clips.clipProblem({ name: "a.mp4", type: "video/mp4", size: 10e6 }), null)
  assert.equal(clips.clipProblem({ name: "a.mov", type: "", size: 10e6 }), null, "some phones send MOV with no type")
  assert.match(clips.clipProblem({ name: "a.avi", type: "video/x-msvideo", size: 1e6 }), /isn't an MP4, MOV or WebM/)
  assert.match(clips.clipProblem({ name: "a.mp4", type: "video/mp4", size: 300 * 1024 * 1024 }), /300 MB.*250 MB/)
  assert.match(clips.clipProblem({ name: "a.mp4", type: "video/mp4", size: 1e6 }, 75), /1:15 long\. Trim it to 60 seconds/)
  assert.equal(clips.clipProblem({ name: "a.mp4", type: "video/mp4", size: 1e6 }, 60.3), null)
  assert.equal(clips.formatClock(4), "0:04")
  assert.equal(clips.formatClock(65.4), "1:05")
})

// ─── The real proposeTakeCorrection with a fake database and a fake OpenAI ─────────────
const SUPA = "https://proj.supabase.co"
const own = (name) => `${SUPA}/storage/v1/object/public/elements/u1/${name}`

function loadAction() {
  const sent = []
  const module = { exports: {} }
  const db = {
    auth: { getUser: async () => ({ data: { user: { id: "u1", email: "t@example.com" } } }) },
    from(table) {
      const q = {
        select() { return q }, eq() { return q }, insert() { return q },
        maybeSingle: async () => ({ data: { id: "take-1", shot_id: "shot-1", prompt: "A dancer spins in a studio, soft light.", shots: { name: "Shot 1", prompt_text: "A dancer spins in a studio, soft light.", generation_settings: {} } } }),
        single: async () => ({ data: { id: "rev-1" }, error: null }),
      }
      return q
    },
  }
  class OpenAI { constructor() { this.responses = { parse: async (request) => { sent.push(request); return { status: "completed", output_parsed: { revisedPrompt: "A dancer spins once in a bright studio, arms stay level through the turn, soft light.", changes: ["Arms stay level."], retainedAnchors: ["Studio."] } } } } } }
  const stubs = {
    zod: require("zod"),
    openai: { __esModule: true, default: OpenAI },
    "openai/helpers/zod": { zodTextFormat: () => ({}) },
    "@/infrastructure/supabase/server": { createClient: async () => db },
    "@/core/types/db": {},
    "@/core/utils/ai/prompt-compliance": { enforcePromptCompliance: ({ prompt }) => ({ prompt, flags: [], blocked: false }) },
    "@/core/config/production-model-routing": { resolveProductionModel: () => ({ model: "gpt-test" }) },
    "@/core/services/beta-access": { BETA_LOCKED_MESSAGE: "locked", hasBetaAccess: async () => true },
    "@/core/config/correction-clips": clips,
    "@/core/validation/production-assets": { ownsAssetUrl: (url, userId) => url.startsWith(`${SUPA}/storage/v1/object/public/elements/${userId}/`) },
  }
  vm.runInNewContext(transpile(read("../src/core/actions/production-review.ts")), {
    module, exports: module.exports, JSON, Math, Number, String, Array, Object, Promise, Error, Date, console: { error() {} },
    process: { env: { OPENAI_API_KEY: "k", NEXT_PUBLIC_SUPABASE_URL: SUPA } },
    require: (name) => { if (name in stubs) return stubs[name]; throw new Error(`Unexpected import ${name}`) },
  })
  return { propose: module.exports.proposeTakeCorrection, sent }
}

const TAKE = "3f0a1c2e-1111-4a2b-9c3d-123456789abc"
const clip = (n = 3, name = "spin.mov") => ({ name, durationSec: 8.2, frames: Array.from({ length: n }, (_, i) => ({ url: own(`f${i}.jpg`), atSec: 3 + i * 0.5 })) })

test("the supervisor sees each clip's frames in order, each with its time, after the images", async () => {
  const { propose, sent } = loadAction()
  const res = await propose({ takeId: TAKE, reviewerNote: "Arms drop at @clip1 0:04", referenceImageUrls: [own("pose.jpg")], referenceClips: [clip()] })
  assert.equal(res.data.revisionId, "rev-1")
  const content = sent[0].input[0].content
  const kinds = content.map((part) => part.type === "input_image" ? `img:${part.image_url.split("/").pop()}` : part.text.slice(0, 22))
  same(kinds.slice(2, 3), ["img:pose.jpg"])
  assert.match(content[3].text, /^@clip1 is a 0:08 video the reviewer attached \("spin\.mov"\).*3 frames from it in order, at 0:03, 0:04, 0:04\./)
  same(kinds.slice(4), ["@clip1 at 0:03 (3.0s)", "img:f0.jpg", "@clip1 at 0:04 (3.5s)", "img:f1.jpg", "@clip1 at 0:04 (4.0s)", "img:f2.jpg"])
  assert.match(sent[0].instructions, /reviewer-attached images or clip frames/)
})

test("a clip alone still goes as images; a note alone stays text only", async () => {
  let t = loadAction()
  await t.propose({ takeId: TAKE, reviewerNote: "Cup vanishes", referenceClips: [clip(2)] })
  assert.equal(t.sent[0].input[0].content.filter((p) => p.type === "input_image").length, 2)
  t = loadAction()
  await t.propose({ takeId: TAKE, reviewerNote: "Too dark" })
  assert.equal(typeof t.sent[0].input, "string")
})

test("refused: frames not in the creator's storage, more than five attachments, too many frames, too long", async () => {
  const cases = [
    { referenceClips: [{ ...clip(1), frames: [{ url: "https://evil.example/f.jpg", atSec: 1 }] }] },
    { referenceClips: [{ ...clip(1), frames: [{ url: own("../u2/f.jpg").replace("/u1/../u2/", "/u2/"), atSec: 1 }] }] },
    { referenceImageUrls: [own("a.jpg"), own("b.jpg"), own("c.jpg")], referenceClips: [clip(1), clip(1), clip(1)] },
    { referenceClips: [clip(6)] },
    { referenceClips: [{ ...clip(1), durationSec: 90 }] },
  ]
  for (const extra of cases) {
    const { propose, sent } = loadAction()
    const res = await propose({ takeId: TAKE, reviewerNote: "Fix the arms", ...extra })
    assert.ok(res.error, JSON.stringify(extra).slice(0, 120))
    assert.equal(sent.length, 0, "nothing reaches the model")
  }
  const { propose } = loadAction()
  assert.ok((await propose({ takeId: TAKE, reviewerNote: "Fix arms", referenceImageUrls: [own("a.jpg"), own("b.jpg"), own("c.jpg"), own("d.jpg"), own("e.jpg")] })).data, "five images still fine")
})

test("the box: image or video, clip previews, @clip tags, frames taken at submit", () => {
  const box = read("../src/interface/components/fast-video/CorrectionBox.tsx")
  assert.match(box, /Add image or video/)
  assert.match(box, /accept="image\/\*,\.heic,\.heif,video\/mp4,video\/quicktime,video\/webm/)
  assert.match(box, /label: `@clip\$\{index \+ 1\}`/, "clips can be tagged with @")
  assert.match(box, /title: `Clip \$\{index \+ 1\}`, detail: `\$\{clip\.name\} · \$\{formatClock\(clip\.durationSec\)\}/, "the @ menu names the clip, not a film reference")
  assert.match(read("../src/interface/components/fast-video/MentionTextarea.tsx"), /\{item\.title \?\? `/)
  assert.match(box, /formatClock\(item\.durationSec\)/, "preview shows the length")
  assert.match(box, /aria-label=\{`Remove \$\{item\.name\}`\}/)
  assert.match(box, /clipFrameTimes\(clip\.durationSec, moments\.get\(index \+ 1\)\)/)
  assert.match(box, /Preparing video…/)
  assert.ok(!/uploadImage\(picked\b/.test(box) && !/body\.set\("file", picked/.test(box), "the video itself is never uploaded")
  const panel = read("../src/interface/components/fast-video/ProductionRunPanel.tsx")
  assert.match(panel, /reviewerNote: reviewNotes\[take\.id\] \|\| "", referenceImageUrls, referenceClips \}/)
  const frames = read("../src/interface/components/fast-video/clip-frames.ts")
  assert.match(frames, /video\.playsInline = true/, "works on iPhone")
  assert.match(frames, /Export it as an MP4 \(H\.264\)/, "a video the browser can't decode says what to do")
})
