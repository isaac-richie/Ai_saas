import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import vm from "node:vm"
import ts from "typescript"
import { loadTs } from "./load-ts.mjs"

const { parseVisioCommand } = await loadTs("core/services/visio/command.ts")
const { toCommand, understandingSchema, rulesAreEnough } = await loadTs("core/services/visio/understand.ts")
const plain = (v) => JSON.parse(JSON.stringify(v))
const read = (said, context = {}) => plain(parseVisioCommand(said, "Visio", context))
const onPage = (said, shots) => read(said, { music: true, ...(shots ? { revisableShots: shots } : {}) })
const src = (file) => readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8")

test("a new music video keeps the idea, the look and the length", () => {
  const cases = [
    ["Make a music video about leaving the city", { prompt: "Leaving the city", look: null, seconds: null }],
    ["hey Visio, make me a late night music video about leaving the city", { prompt: "Leaving the city", look: "night", seconds: null }],
    ["create a 60 second anime music video of a girl on a train", { prompt: "A girl on a train", look: "anime", seconds: 60 }],
    ["make a one minute golden hour music video about summer", { prompt: "Summer", look: "golden", seconds: 60 }],
    ["make a sad music video about rain", { prompt: "Sad: rain", look: null, seconds: null }],
    ["make a music video", { prompt: "", look: null, seconds: null }],
    ["make a music video for my song", { prompt: "", look: null, seconds: null }],
    ["make a music video for my new song about losing a friend", { prompt: "Losing a friend", look: null, seconds: null }],
    ["make a music video in anime style about a dragon", { prompt: "A dragon", look: "anime", seconds: null }],
    ["make a 45 second music video about rain", { prompt: "Rain", look: null, seconds: 45 }],
    ["make my music video", { prompt: "", look: null, seconds: null }],
  ]
  for (const [said, want] of cases) assert.deepEqual(read(said), { kind: "music_video", shape: null, mode: null, ...want }, said)
})

test("the shape, what the singer does, and a full song are heard, and never end up in the idea", () => {
  const cases = [
    ["make a widescreen music video about the sea", { prompt: "The sea", shape: "16:9" }],
    ["make a square block party music video", { look: "block", shape: "1:1" }],
    ["make a full length home video music video", { look: "home", seconds: 240 }],
    ["make a music video for the full song", { seconds: 240 }],
    ["make a music video for my whole song about losing a friend", { prompt: "Losing a friend", seconds: 240 }],
    ["make a two minute story music video about a train", { prompt: "A train", seconds: 120, mode: "story" }],
    ["make a performance music video", { mode: "performance" }],
    ["make a black and white music video about rain", { prompt: "Black and white: rain" }],
    ["make a music video about a wide open road", { prompt: "A wide open road" }],
    ["make a music video about the story of my life", { prompt: "The story of my life" }],
  ]
  for (const [said, want] of cases) assert.deepEqual(read(said), { kind: "music_video", prompt: "", look: null, seconds: null, shape: null, mode: null, ...want }, said)
})

test("every style is picked by its name or by the kind of music, and a kind of music stays in the idea", () => {
  const cases = [
    ["make a block party music video", "block", ""], ["make a club music video", "club", ""], ["make a street music video", "street", ""],
    ["make a colour studio music video", "studio", ""], ["make a color studio music video", "studio", ""], ["make a live stage music video", "stage", ""],
    ["make a choir music video", "choir", ""], ["make a home video music video", "home", ""], ["make an anime music video", "anime", ""],
    ["make an Afrobeats music video about my mother", "block", "Afrobeats: my mother"], ["make an amapiano music video", "club", "Amapiano"],
    ["make a hip hop music video", "street", "Hip hop"], ["make a drill music video", "street", "Drill"], ["make an R&B music video", "night", "R&B"],
    ["make an r and b music video", "night", "R and b"], ["make a gospel music video about hope", "choir", "Gospel: hope"], ["make a country music video", "golden", "Country"],
    ["make a love song music video", "golden", "Love"], ["make a rock music video", "stage", "Rock"], ["make a k-pop music video", "studio", "K-pop"], ["make a lo-fi music video", "home", "Lo-fi"],
    ["make a music video in block party style about summer", "block", "Summer"], ["make a music video in a gospel style about hope", "choir", "Gospel: hope"],
    ["make a music video in anime about a dragon", "anime", "A dragon"], ["make a music video in a church", "choir", "In a church"],
    // Words for a look we have no style for reach the director as part of the idea.
    ["make a neon music video about rain", null, "Neon: rain"], ["make a music video in the rain", null, "In the rain"],
    // What the song is about never picks a style.
    ["make a music video about a rock star who lost her love", null, "A rock star who lost her love"], ["make a music video about the street I grew up on", null, "The street I grew up on"],
  ]
  for (const [said, look, prompt] of cases) { const got = read(said); assert.deepEqual([got.kind, got.look, got.prompt], ["music_video", look, prompt], said) }
})

test("other work that mentions music stays where it belongs", () => {
  assert.equal(read("make a reel about a music video shoot").kind, "reel")
  assert.equal(read("make a UGC ad for my music video app").kind, "ugc")
  assert.equal(read("make a video of a man playing music").kind, "fast_video")
  assert.deepEqual(read("add calm music", { editing: true }), { kind: "edit", prompt: "add calm music" })
  assert.equal(read("make the music louder", { editing: true }).kind, "edit")
  assert.deepEqual(read("open music video"), { kind: "open", place: "music" })
  assert.deepEqual(read("take me to music"), { kind: "open", place: "music" })
})

test("steps are understood on the Music Video page", () => {
  const says = {
    next: ["next", "next step", "continue", "carry on"], start: ["start", "start listening", "listen to my song"], retry: ["try again"],
    plan: ["the words are right", "the lyrics look good", "plan my video", "approve the lyrics"],
    pictures: ["make the pictures", "generate all the images", "make the stills now please"],
    approve: ["approve the pictures", "approve all of them", "approve", "the pictures look great"],
    clips: ["film the shots", "film it", "animate the pictures", "make the clips"],
    finish: ["finish my video", "finish it", "export the video", "put it together", "finish my music video"],
    play: ["play it", "play my video"], captions_on: ["show the lyrics", "turn captions on"], captions_off: ["turn off the lyrics", "hide the captions"],
  }
  for (const [step, list] of Object.entries(says)) for (const said of list) assert.deepEqual(onPage(said, 5), { kind: "music_step", step }, said)
})

test("the same words elsewhere keep their old meaning", () => {
  assert.deepEqual(read("make the stills"), { kind: "reel_step", step: "stills" })
  assert.deepEqual(read("export the video"), { kind: "continue", action: "editor_export" })
  assert.deepEqual(read("finish my reel"), { kind: "reel_job", limit: null })
  for (const said of ["next", "continue", "approve", "film it", "start", "play it"]) assert.notEqual(read(said).kind, "music_step", said)
  assert.deepEqual(read("finish my music video"), { kind: "music_step", step: "finish" }, "naming it is enough from anywhere")
})

test("a stray yes, go or stop never becomes a step", () => {
  for (const said of ["yes", "go", "go ahead", "okay", "no", "stop", "cancel", "wait", "not yet"]) assert.equal(onPage(said, 5).kind, "unclear", said)
})

test("one shot can be changed, filmed again or switched", () => {
  assert.deepEqual(onPage("in shot three, make it rain", 5), { kind: "revise", note: "Make it rain", shot: 3 })
  // A 60 second song has more than ten shots, and speech often writes numbers as words.
  assert.deepEqual(onPage("in shot twelve, make it rain", 12), { kind: "revise", note: "Make it rain", shot: 12 })
  assert.deepEqual(onPage("in the eleventh shot, make it rain", 12), { kind: "revise", note: "Make it rain", shot: 11 })
  assert.deepEqual(onPage("film shot sixteen again", 16), { kind: "music_shot", action: "refilm", shot: 16 })
  assert.deepEqual(onPage("in shot six, make it rain", 12), { kind: "revise", note: "Make it rain", shot: 6 })
  assert.deepEqual(onPage("make it warmer", 5), { kind: "revise", note: "Make it warmer", shot: null })
  assert.deepEqual(onPage("film shot two again", 5), { kind: "music_shot", action: "refilm", shot: 2 })
  assert.deepEqual(onPage("film shot two", 5), { kind: "music_shot", action: "refilm", shot: 2 })
  assert.deepEqual(onPage("film shot two in the rain", 5).kind, "revise")
  assert.deepEqual(onPage("refilm the last shot", 5), { kind: "music_shot", action: "refilm", shot: -1 })
  assert.deepEqual(onPage("film this shot again", 5), { kind: "music_shot", action: "refilm", shot: null })
  assert.deepEqual(onPage("make shot two a scene", 5), { kind: "music_shot", action: "scene", shot: 2 })
  assert.deepEqual(onPage("turn shot 4 into a singing shot", 5), { kind: "music_shot", action: "sing", shot: 4 })
  assert.deepEqual(onPage("make her sing in shot three", 5), { kind: "music_shot", action: "sing", shot: 3 })
  assert.deepEqual(onPage("make her sing louder in shot three", 5).kind, "revise")
  assert.equal(onPage("make a reel about a puppy", 5).kind, "reel")
})

test("everyday speech reaches Music Video through the model, and an idea is optional", () => {
  const reading = (over) => understandingSchema.parse({ kind: "music_video", prompt: null, seconds: null, ratio: null, count: null, genre: null, limit: null, place: null, step: null, shot: null, help: null, question: null, ...over })
  const get = (over) => plain(toCommand(reading(over), { said: "a girl on a train in the rain", editing: false })).command
  assert.deepEqual(get({}), { kind: "music_video", prompt: "", look: null, seconds: null, shape: null, mode: null })
  assert.deepEqual(get({ prompt: "a girl on a train", genre: "anime", seconds: 60 }), { kind: "music_video", prompt: "a girl on a train", look: "anime", seconds: 60, shape: null, mode: null })
  assert.deepEqual(get({ prompt: "the sea", ratio: "16:9", seconds: 240 }), { kind: "music_video", prompt: "the sea", look: null, seconds: 240, shape: "16:9", mode: null })
  assert.deepEqual(get({ prompt: "rain", genre: "gothic" }), { kind: "music_video", prompt: "gothic: rain", look: null, seconds: null, shape: null, mode: null })
  assert.equal(rulesAreEnough({ kind: "music_step", step: "next" }), true)
  assert.match(src("interface/components/visio/understand-client.ts"), /"music_video"/)
})

// ── Working the page ─────────────────────────────────────────────────────────────────────────────

class Problem extends Error {}
class Answer extends Problem {}
const compile = (file) => ts.transpileModule(src(file), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText

/** A pretend page: buttons are found by the same selectors the real ones carry. */
function page({ stage = "shots", next = "clips", shots, form, exported = "none", on = "true", id = "v1", problem = null } = {}) {
  const s = {
    state: { id: stage === "start" ? null : id, stage, working: false, problem, hasSinger: true, cuts: "1:5,2:9",
      shots: shots ?? [1, 2, 3].map((n) => ({ n, sing: n !== 2, lyric: true, hasPicture: true, filmed: true, working: false, failed: false, again: n === 1 ? 0 : 2 })) },
    form: form ?? null, exported, opened: 0, clicks: [], told: [], undo: 0, kept: 0, alerts: new Set(),
  }
  const button = (action, data = {}) => ({ disabled: false, isConnected: true, dataset: { musicAction: action, ...data }, click() { s.clicks.push(action); s.onClick?.(action) } })
  s.next = next && button(next, { count: "3", units: "6" })
  s.extra = { refilm: button("refilm", { units: "2" }), switch: button("switch"), change: button("change") }
  s.note = { isConnected: true, value: "" }
  s.onPage = true
  const look = (selector) => {
    if (!s.onPage) return null
    if (selector === "[data-testid=music-studio]") return {}
    if (selector.includes("data-music-next")) return s.next
    if (selector.includes("data-music-forward")) return s.forward ?? null
    const action = selector.match(/data-music-action="?(\w+)/)?.[1]
    if (action) return s.next?.dataset.musicAction === action ? s.next : s.extra[action] ?? null
    if (selector.includes("data-music-note")) return s.note
    const mode = selector.match(/data-music-mode="(\w+)/)?.[1]
    if (mode) return s.modes?.[mode] ?? null
    const trim = selector.match(/data-music-trim="([\w ]+)/)?.[1]
    if (trim) return s.trims?.[trim] ?? null
    if (selector.includes("data-music-captions")) return s.captions ?? null
    return {}
  }
  s.stage = {
    ready: async () => {}, wait: async () => {}, look, find: async (q) => { const el = look(q); if (!el) throw new Error("missing " + q); return el },
    moveTo: async () => {}, press: async (el, act) => { s.beforePress?.(); (act ?? ((x) => x.click?.()))(el) },
    type: async (el, text) => { el.value = text }, keep() { s.kept++ },
  }
  const exports = {}
  const location = (s.location = { href: "/dashboard/music?v=v1" })
  const mods = {
    "@/core/config/music": { MIN_SONG_SECONDS: 12, MAX_SONG_SECONDS: 240, lengthLabel: (n) => `${n} seconds`, MUSIC_SHAPES: [{ id: "16:9", label: "Widescreen" }], MUSIC_MODES: [{ id: "story", label: "Story" }], MUSIC_STYLES: [{ id: "neon", label: "Neon night" }, { id: "choir", label: "Choir" }] },
    "./VisioAgent": { VisioProblem: Problem, VisioAnswer: Answer },
    "./music-hooks": { musicState: () => (s.onPage ? s.state : null), musicForm: () => s.form, musicFilm: () => ({ export: s.exported, picked: 2 }) },
    "./outcome": { pageAlerts: () => s.alerts, awaitOutcome: async (_, o) => (s.fails ? { ok: false, reason: s.fails } : o.done() ? { ok: true } : { ok: "slow" }) },
  }
  vm.runInNewContext(compile("interface/components/visio/music-show.ts"), { exports, location, document: { querySelector: () => s.next }, process: { env: { NEXT_PUBLIC_MUSIC_VIDEO: on } }, setTimeout, setInterval: () => 0, clearInterval() {}, require: (name) => mods[name] })
  s.run = (command) => exports.prepareMusic(s.stage, command, () => { s.opened++; s.onPage = true }, (line) => s.told.push(line))
  s.step = (step) => s.run({ kind: "music_step", step })
  s.revise = (note, shot = null) => exports.prepareMusicRevision(s.stage, { note, shot }, () => {})
  s.news = () => exports.musicNews(s.stage)
  return s
}

test("filming says the exact price, waits for a yes, and is pressed once", async () => {
  const s = page()
  const { question, submit } = await s.step("next")
  assert.equal(question, "Film 3 shots for 6 units? Units for shots that fail are given back.")
  assert.deepEqual(s.clicks, [])
  s.onClick = () => { s.state.working = true }
  assert.match((await submit(() => {})).line, /filming your shots/)
  await assert.rejects(submit(() => {}), /already used/)
  assert.deepEqual(s.clicks, ["clips"])
})

test("after going back a step, nothing is pressed or filmed: Visio says how to return first", async () => {
  const s = page(); s.forward = { textContent: " Carry on " }
  for (const step of ["next", "clips", "plan", "finish"]) await assert.rejects(s.step(step), (e) => e instanceof Problem && /back on an earlier step\. Press “Carry on” first/.test(e.message))
  await assert.rejects(s.run({ kind: "music_shot", action: "split", shot: 1 }), /earlier step/)
  assert.deepEqual(s.clicks, []); s.forward = null; assert.match((await s.step("next")).question, /Film 3 shots/)
})

test("nothing is pressed if the price, step, video or page changed before or during the yes", async () => {
  const changes = [(s) => { s.next.dataset.units = "9" }, (s) => { s.next.dataset.count = "4" }, (s) => { s.next.dataset.musicAction = "finish" }, (s) => { s.state.id = "other" },
    (s) => { s.next.disabled = true }, (s) => { s.location.href = "/dashboard" }, (s) => { s.next = null }]
  for (const change of changes) for (const during of [false, true]) {
    const s = page(), { submit } = await s.step("clips")
    if (during) s.beforePress = () => change(s); else change(s)
    await assert.rejects(submit(() => {}))
    assert.deepEqual(s.clicks, [], String(change))
  }
})

test("an unreadable price is never guessed", async () => {
  for (const bad of [undefined, "", "0", "1.5", "NaN"]) {
    const s = page()
    s.next.dataset.units = bad
    await assert.rejects(s.step("clips"), /check the cost/)
  }
})

test("asking for a later step says which one is next", async () => {
  await assert.rejects(page({ next: "approve" }).step("clips"), (e) => e instanceof Answer && /approve the pictures/.test(e.message))
  await assert.rejects(page({ stage: "lyrics" }).step("finish"), /the words are right/)
  await assert.rejects(page({ stage: "listening" }).step("next"), /still listening/)
  await assert.rejects(page({ next: null, exported: "done" }).step("next"), /finished/)
})

test("the song and the permission tick are always left to the creator", async () => {
  await assert.rejects(page({ stage: "start", form: { song: false, agreed: false } }).step("start"), /Add your song first/)
  const s = page({ stage: "start", form: { song: true, agreed: false } })
  await assert.rejects(s.step("start"), /permission box yourself/)
  assert.deepEqual(s.clicks, [])
  assert.doesNotMatch(src("interface/components/visio/music-show.ts"), /agreed\s*=|setAgreed|type=.?checkbox/)
})

test("a new video keeps its draft and an unsupported length is said out loud", async () => {
  const lengths = []
  const s = page({ stage: "start", form: { song: false, agreed: false, singer: false, setLength: (n) => lengths.push(n) } })
  const ask = (seconds) => s.run({ kind: "music_video", prompt: "", look: null, seconds })
  await assert.rejects(ask(60), (e) => e instanceof Answer && /60 seconds.*add your song and a photo/.test(e.message))
  await assert.rejects(ask(45), /set it to 45 seconds/)
  await assert.rejects(ask(10), /from 12 seconds to 4 minutes of a song, so I left the length alone/)
  await assert.rejects(ask(300), /left the length alone/)
  assert.deepEqual(lengths, [60, 45])
  assert.equal(s.kept, 4)
  const short = page({ stage: "start", form: { song: true, agreed: false, singer: true, length: 19, setLength() {} } })
  await assert.rejects(short.run({ kind: "music_video", prompt: "", look: null, seconds: 30 }), /shorter than that, so I’m using 19 seconds/)
  const set = []
  Object.assign(s.form, { setShape: (v) => set.push(v), setMode: (v) => set.push(v) })
  await assert.rejects(s.run({ kind: "music_video", prompt: "", look: null, seconds: 240, shape: "16:9", mode: "story" }), /set it to the full song, made it widescreen and chosen story for the singer/)
  assert.deepEqual(set, ["16:9", "story"])
  await assert.rejects(page({ stage: "lyrics" }).run({ kind: "music_video", prompt: "", look: null, seconds: null }), /checking the words/)
})

test("while Music Video is switched off, Visio doesn't open it", async () => {
  const s = page({ on: "false" })
  s.onPage = false
  await assert.rejects(s.step("next"), /private testing/)
  assert.equal(s.opened, 0)
})

test("the help only mentions Music Video once it is switched on", () => {
  assert.match(src("interface/components/visio/VisioAgent.tsx"), /NEXT_PUBLIC_MUSIC_VIDEO === "true" && <>\s*<li>Make a widescreen gospel music video/)
})

test("one shot: free and paid filming are told apart, and wrong shots are refused", async () => {
  const s = page()
  assert.equal((await s.run({ kind: "music_shot", action: "refilm", shot: 3 })).question, "Film shot 3 again for 2 units?")
  s.extra.refilm.dataset.units = "0"
  assert.match((await s.run({ kind: "music_shot", action: "refilm", shot: 1 })).question, /This one is free/)
  s.state.shots[2].filmed = false
  await assert.rejects(s.run({ kind: "music_shot", action: "refilm", shot: 3 }), /isn’t ready to film/)
  s.extra.filmone = s.extra.switch; s.extra.filmone.dataset.musicAction = "filmone"; s.extra.filmone.dataset.units = "1"
  assert.equal((await s.run({ kind: "music_shot", action: "refilm", shot: 3 })).question, "Film only shot 3 for 1 unit?")
  await assert.rejects(s.run({ kind: "music_shot", action: "refilm", shot: 9 }), /has 3 shots/)
  await assert.rejects(s.run({ kind: "music_shot", action: "scene", shot: 2 }), /already a scene/)
  s.state.shots[1].lyric = false
  await assert.rejects(s.run({ kind: "music_shot", action: "sing", shot: 2 }), /Nobody sings/)
})

test("a change to a picture names the shot and its cost first", async () => {
  const s = page(), { question, submit } = await s.revise("Make it rain", 3)
  assert.match(question, /shot 3: “Make it rain”\? That uses 1 picture generation\. The shot will need filming again/)
  s.note.value = "something else"
  await assert.rejects(submit(() => {}))
  assert.deepEqual(s.clicks, [])
  await assert.rejects(s.revise("Make it snow", 3), /already a change typed/)
})

test("a failure on the page is reported, not called a success", async () => {
  const s = page(), { submit } = await s.step("clips")
  s.fails = "You've used all your generations for now."
  assert.equal((await submit(() => {})).line, "That didn’t work: You've used all your generations for now.")
})

test("news says what is ready and what to say next", () => {
  const s = page({ next: "approve" })
  assert.match(s.news(), /pictures are ready.*approve the pictures/)
  s.state.working = true
  assert.equal(s.news(), null)
  s.state.working = false; s.next.dataset.musicAction = "clips"; s.state.shots[0].failed = true
  assert.match(s.news(), /1 shot didn’t come through, and you got it back\. Say “film the shots” to try again/)
  s.exported = "done"
  assert.match(s.news(), /finished/)
  assert.match(page({ stage: "listening", problem: "The song was silent." }).news(), /The song was silent\. Say “try again”/)
})

test("the page's music stops whenever Visio listens", () => {
  const agent = src("interface/components/visio/VisioAgent.tsx")
  for (const name of ["hearAnswer", "dictateDraft", "startListening"]) {
    const start = agent.indexOf("function " + name + "(")
    const body = agent.slice(start, agent.indexOf("\n  }", start))
    assert.match(body, /announceListening\(\)[\s\S]*ears.current = /, name)
  }
  assert.equal((src("interface/components/music/MusicStudio.tsx") + src("interface/components/music/MusicBoard.tsx")).match(/onVisioListening\(/g).length, 3)
})

test("cutting words change the cut, and never buy a picture", () => {
  const cut = (said, action, shot) => assert.deepEqual(onPage(said, 6), { kind: "music_shot", action, shot }, said)
  for (const said of ["split shot 3", "split shot three in two", "cut shot 3 in half", "cut shot 3", "divide shot three"]) cut(said, "split", 3)
  for (const said of ["split it", "split this shot", "split this one here", "cut it in half"]) cut(said, "split", null)
  for (const said of ["join shot 3 with the next one", "join shots 3 and 4", "merge shot three and four", "join shot 3 with shot 4", "join shot four with three"]) cut(said, "join", 3)
  for (const said of ["join this with the next shot", "merge it with the next one"]) cut(said, "join", null)
  for (const said of ["trim shot 3", "make shot 3 shorter", "make shot three a bit shorter"]) cut(said, "shorter", 3)
  cut("make the last shot longer", "longer", -1); cut("make it longer", "longer", null)
  for (const [said, step] of [["undo", "undo"], ["undo that", "undo"], ["undo the last change", "undo"], ["switch to advanced", "advanced"], ["go back to quick mode", "quick"]]) assert.deepEqual(onPage(said, 6), { kind: "music_step", step }, said)
  for (const said of ["split the crowd in shot 3", "in shot 3, split the screen", "make her hair longer", "join the dancers in shot 3", "make shot 3 a quick chase", "cut the lights in shot 2"]) assert.equal(onPage(said, 6).kind, "revise", said)
  assert.equal(read("undo").kind, "unclear"); assert.notEqual(read("split shot 3").kind, "music_shot")
})

test("cutting by voice opens Advanced, asks first, presses once, and says why it can't", async () => {
  const s = page(), press = (name, data = {}) => ({ disabled: false, isConnected: true, dataset: data, getAttribute: () => "false", click() { s.clicks.push(name); s.onClick?.(name) } })
  s.modes = { advanced: press("advanced"), quick: press("quick") }
  s.extra.split = { ...press("split", { musicAction: "split", at: "0:14.2" }) }; s.extra.join = { ...press("join", { musicAction: "join", with: "3" }) }; s.extra.undo = { ...press("undo", { musicAction: "undo" }) }
  s.trims = { "end earlier": { ...press("end earlier"), disabled: true }, "start later": press("start later") }
  const { question, submit } = await s.run({ kind: "music_shot", action: "split", shot: 1 })
  assert.match(question, /^Split shot 1 at 0:14.2\? It’s free/); assert.deepEqual(s.clicks.filter((c) => c !== undefined), ["advanced"])
  s.onClick = () => { s.state.cuts = "changed" }
  assert.match((await submit(() => {})).line, /I split shot 1.*undo/); assert.deepEqual(s.clicks, ["advanced", "split"])
  assert.match((await s.run({ kind: "music_shot", action: "join", shot: 2 })).question, /Join shot 2 with shot 3/)
  assert.match((await s.run({ kind: "music_shot", action: "shorter", shot: 3 })).question, /Make shot 3 a little shorter/, "the last shot is trimmed at its start")
  s.trims["start later"].disabled = true
  await assert.rejects(s.run({ kind: "music_shot", action: "shorter", shot: 3 }), (e) => e instanceof Answer && /can’t get any shorter/.test(e.message))
  s.extra.split.disabled = true
  await assert.rejects(s.run({ kind: "music_shot", action: "split", shot: 1 }), /too short to split/)
  assert.match((await s.step("undo")).question, /Undo your last change/); s.extra.undo = null
  await assert.rejects(s.step("undo"), /nothing to undo/)
  await assert.rejects(page({ stage: "lyrics" }).run({ kind: "music_shot", action: "split", shot: 1 }), /no shots yet/)
  await assert.rejects(s.step("advanced"), (e) => e instanceof Answer && /trim, split and join/.test(e.message))
})
