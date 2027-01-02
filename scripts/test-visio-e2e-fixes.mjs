import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { loadTs } from "./load-ts.mjs"

const { parseVisioCommand, VISIO_PLACES } = await loadTs("core/services/visio/command.ts")
const outcome = await loadTs("interface/components/visio/outcome.ts")
const read = (said, context = {}) => JSON.parse(JSON.stringify(parseVisioCommand(said, "Visio", context)))
const src = (file) => readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8")

test("UGC separates a spoken settings addendum from creative direction", () => {
  assert.deepEqual(read("Hey Visio, make a UGC ad for Coca-Cola, make it 20 seconds, vertical."), {
    kind: "ugc", prompt: "Coca-Cola", seconds: 20, ratio: "9:16", count: 1,
  })
  assert.match(read("Make a UGC ad for tea and make it playful").prompt, /make it playful/)
})

test("Visio opens pages by name", () => {
  for (const [place, { label }] of Object.entries(VISIO_PLACES)) {
    for (const prefix of ["Open ", "Hey Visio, take me to ", "Go to "]) {
      assert.deepEqual(read(prefix + label), { kind: "open", place }, prefix + label)
    }
  }
  const cases = {
    "open mimic": "mimic", "Visio, go to my videos": "videos", "take me to scene studio": "studio", "open the editor": "editor",
    "open film": "film", "go to the reels page": "reels", "show me my projects": "projects", "open settings": "settings",
    "open my last video": "videos", "go back to home": "home", "open downloads": "downloads", "switch to create": "create",
  }
  for (const [said, place] of Object.entries(cases)) assert.deepEqual(read(said), { kind: "open", place }, said)
  for (const place of Object.values(VISIO_PLACES)) assert.match(place.path, /^\/dashboard/)
})

test("opening is only for page names, not new work or memory", () => {
  assert.notEqual(read("show me a cat on a beach").kind, "open")
  assert.notEqual(read("open the door slowly in shot two", { revisableShots: 3 }).kind, "open")
  assert.equal(read("open memory").kind, "memory")
  assert.equal(read("open takes").kind, "continue")
  assert.equal(read("make a fast video of a woman running").kind, "fast_video")
})

test("server and network jargon is never read out", () => {
  const plain = outcome.plainProblem
  for (const raw of ["An unexpected response was received from the server.", "Failed to fetch", "TypeError: NetworkError when attempting to fetch resource.", "500 Internal Server Error", "An error occurred in the Server Components render. digest: 123"]) {
    assert.match(plain(raw), /couldn’t reach the server/i, raw)
  }
  assert.equal(plain("You don't have enough units for this."), "You don't have enough units for this.")
  assert.ok(plain("x".repeat(500)).length <= 240)
})

test("a plan's outcome is watched: done, a new page error, or still going", async () => {
  const alerts = []
  globalThis.document = { querySelectorAll: () => alerts.map((text) => ({ textContent: text, closest: () => null, getClientRects: () => [1] })) }
  const stage = { ready: async () => {} }
  let ready = false
  setTimeout(() => { ready = true }, 30)
  assert.deepEqual(await outcome.awaitOutcome(stage, { before: new Set(), done: () => ready, timeoutMs: 2000, every: 10 }), { ok: true })
  alerts.push("Old problem")
  const before = outcome.pageAlerts()
  setTimeout(() => alerts.push("Couldn't reach the Director. Check your connection and try again."), 30)
  const failed = await outcome.awaitOutcome(stage, { before, done: () => false, timeoutMs: 2000, every: 10 })
  assert.equal(failed.ok, false)
  assert.match(failed.reason, /Director/)
  assert.deepEqual(await outcome.awaitOutcome(stage, { before: outcome.pageAlerts(), done: () => false, timeoutMs: 40, every: 10 }), { ok: "slow" })
  assert.equal((await outcome.awaitOutcome(stage, { before: new Set(["x"]), done: () => false, failed: () => "The crew paused.", timeoutMs: 500, every: 10 })).reason, "The crew paused.")
  let stopped = false
  const stopping = { ready: async () => { if (stopped) throw new Error("stopped") } }
  setTimeout(() => { stopped = true }, 30)
  await assert.rejects(outcome.awaitOutcome(stopping, { before: outcome.pageAlerts(), done: () => false, timeoutMs: 5000, every: 10 }), /stopped/)
  delete globalThis.document
})

test("reels, film and ad plans report their real result", () => {
  const studio = src("interface/components/visio/studio-show.ts")
  assert.match(studio, /awaitOutcome\(stage, \{ before, timeoutMs: 3 \* 60_000, done: \(\) => root\(\)\?\.dataset\.reelReady === "true" \}\)/)
  assert.doesNotMatch(studio, /I’ve requested the plan/)
  const production = src("interface/components/visio/production-show.ts")
  assert.match(production, /if \(kind === "film"\) return followFilm\(stage, before, filmBefore\)/)
  assert.match(production, /return followAds\(stage, kind, before, limit\)/)
  assert.doesNotMatch(production, /I requested planning/)
  const desk = src("interface/components/fast-video/ProductionDesk.tsx")
  assert.match(desk, /data-film-desk data-film-id=\{selectedRevision\?\.id \?\? ""\} data-film-status=\{selectedRevision\?\.status \?\? ""\}/)
  assert.match(src("interface/components/visio/VisioAgent.tsx"), /known \? plainProblem\(error\.message\)/)
})

test("the memory page follows changes Visio makes by voice", () => {
  assert.match(src("interface/components/settings/VisioMemoryCard.tsx"), /return onMemoryChange\(\(view\) => \{ setMemory\(view\); setProblem\(null\) \}\)/)
  const steps = src("interface/components/visio/reel-steps.ts")
  assert.equal(steps.match(/announceMemory\(done\.data\)/g)?.length, 3)
  assert.match(src("interface/components/reels/ReelStudio.tsx"), /announceMemory\(r\.data\)/)
})

test("asking for another studio's button says where it is", () => {
  const c = src("interface/components/visio/continuation.ts")
  assert.match(c, /That’s in Mimic\. Say “open Mimic”/)
  assert.match(c, /Say “open the editor”/)
  assert.match(src("interface/components/visio/VisioDock.tsx"), /\(path\) => router\.push\(path\)/)
})

test("error pop-ups count as a failed step, and a UGC plan that ends empty is reported", () => {
  assert.match(src("interface/components/visio/outcome.ts"), /'\[role="alert"\], \[data-sonner-toast\]\[data-type="error"\]'/)
  assert.match(src("interface/components/fast-video/FastVideoStudio.tsx"), /disabled=\{isPlanningCampaign\}\n\s+aria-busy=\{isPlanningCampaign\}/)
  const production = src("interface/components/visio/production-show.ts")
  assert.match(production, /The plan didn’t come back\. Check the page, then try again\./)
  assert.match(production, /failed: stalled \}\)/)
})

test("inside the editor, plain changes are edits of this video", () => {
  const edits = ["make the video shorter", "add music to the video", "make the first clip slower", "add a title at the start", "change the music",
    "put a transition between the clips", "add text that says 9 PM", "make it brighter", "speed up the last clip", "replace the music with something calmer",
    "color grade the film", "delete the last clip", "reorder the clips", "move clip two to the end", "add a fade between shots", "Visio, make it 10 seconds shorter",
    "can you make it more cinematic", "edit this video, fade in the first clip"]
  for (const said of edits) assert.equal(read(said, { editing: true }).kind, "edit", said)
  assert.deepEqual(read("edit this video, fade in the first clip", { editing: true }), { kind: "edit", prompt: "fade in the first clip" })
  // Outside the editor the same words never become an edit request for a project that isn't open.
  assert.notEqual(read("make the video shorter").kind, "edit")
  const kept = { "export video": "continue", "open mimic": "open", "what do you remember": "memory", "make a reel about a cat": "reel",
    "make three UGC ads for my mug": "ugc", "make a fast video of a woman running": "fast_video", "make an image of a beach": "image",
    "make a film about a lighthouse": "film", "what can you do": "unclear", "no": "unclear", "stop": "unclear", "thanks": "unclear" }
  for (const [said, kind] of Object.entries(kept)) assert.equal(read(said, { editing: true }).kind, kind, said)
  assert.match(src("interface/components/visio/VisioAgent.tsx"), /const editing = location\.pathname\.startsWith\("\/dashboard\/editor"\)/)
  assert.match(src("interface/components/visio/VisioAgent.tsx"), /filmRevisionContext\(\)\?\.shots, editing \}\)/)
})

test("an AI edit is followed to the editor's own reply", () => {
  const studio = src("interface/components/visio/studio-show.ts")
  assert.match(studio, /const settled = \(\) => log\(\)\?\.getAttribute\("aria-busy"\) !== "true" && replies\(\)\.length > repliesBefore/)
  assert.match(studio, /The edit didn’t work: /)
  assert.doesNotMatch(studio, /Sent\. Review the result in AI Editor/)
  const panel = src("interface/components/editor/AgentPanel.tsx")
  assert.match(panel, /aria-busy=\{busy\} data-agent-log/)
  assert.match(panel, /data-agent-reply=\{m\.role === 'agent' \? \(m\.tone \?\? 'ok'\) : undefined\}/)
  assert.match(panel, /<span data-agent-text>\{m\.text\}<\/span>/)
})

test("Visio's box picks the corner that covers fewest controls and never the one it points at", async () => {
  const { pickCorner } = await loadTs("interface/components/visio/placement.ts")
  const box = (left, top, right, bottom) => ({ left, top, right, bottom })
  const boxes = { br: box(900, 500, 1240, 700), tr: box(900, 12, 1240, 212), bl: box(24, 576, 364, 776), tl: box(24, 12, 364, 212) }
  const header = [box(950, 20, 1100, 50), box(1150, 20, 1230, 50)]
  // Nothing in the way: the first choice wins.
  assert.equal(pickCorner(["br", "tr", "bl", "tl"], boxes, [], null), "br")
  assert.equal(pickCorner(["tr", "br", "tl", "bl"], boxes, [], null), "tr")
  // Working wants the top, but the header buttons are there, so it goes to the clear bottom.
  assert.equal(pickCorner(["tr", "br", "tl", "bl"], boxes, header, null), "br")
  // Never over the button Visio is pressing, even if that corner is otherwise clearer.
  const target = box(1000, 600, 1100, 640)
  assert.equal(pickCorner(["br", "tr", "bl", "tl"], boxes, header, target), "bl")
  // Stays put on a tie, and with a margin only moves when another corner is clearly better.
  assert.equal(pickCorner(["br", "tr"], boxes, [], null, "tr"), "tr")
  const one = [box(910, 510, 920, 520)]
  assert.equal(pickCorner(["br", "tr"], boxes, one, null, "br", 3), "br")
  assert.equal(pickCorner(["br", "tr"], boxes, one, null, "br"), "tr")
  assert.equal(pickCorner(["br", "tr"], boxes, [], target, "br", 3), "tr")
  // A corner it can't measure is never chosen.
  assert.equal(pickCorner(["tl", "br"], { br: boxes.br }, [], null), "br")
})

test("Visio's box follows the chosen corner on desktop and phones", () => {
  const agent = src("interface/components/visio/VisioAgent.tsx")
  const css = src("interface/components/visio/visio.module.css")
  assert.match(agent, /<section ref=\{panel\} aria-label=\{name\} className=\{styles\.panel\} data-place=\{place\}>/)
  assert.match(agent, /setInterval\(\(\) => arrange\(3\), 1000\)/)
  assert.doesNotMatch(css + agent, /data-working/)
  for (const rule of ['.panel[data-place="tr"]', '.panel[data-place="bl"]', '.panel[data-place="tl"]', '.panel[data-place^="t"]', '.panel[data-place^="b"]']) assert.ok(css.includes(rule), rule)
})

test("sign-in forms don't zoom or spill on small phones", () => {
  // Every form uses the shared field; iPhones zoom the page when a field's text is under 16px.
  const kit = src("interface/components/auth/AuthKit.tsx")
  assert.match(kit, /export const authField =\s+'[^']*(?<![:\w-])text-base /)
  for (const file of ["LoginForm", "SignupForm", "ForgotPasswordForm", "ResetPasswordForm"]) {
    const form = src(`interface/components/auth/${file}.tsx`)
    assert.match(form, /<AuthInput/, file)
    assert.doesNotMatch(form, /<Input|uppercase|tracking-\[0\.\d+em\]/, file)
  }
  assert.match(src("interface/components/auth/VerifyOtpForm.tsx"), /className=\{\s*authField/)
})

test("sign-in keeps its safety rules after the redesign", () => {
  const start = src("interface/components/auth/use-auth-start.ts")
  // A code from the sign-in page must never quietly create an account.
  assert.match(start, /shouldCreateUser: mode === 'signup'/)
  assert.match(src("interface/components/auth/LoginForm.tsx"), /useAuthStart\('signin', nextPath\)/)
  // An edited ?next= can't send someone to another site.
  assert.match(src("app/(auth)/verify/page.tsx"), /sanitizeNextPath\(params\.next, "\/dashboard"\)/)
  // Errors stay until the next try instead of vanishing on a timer.
  for (const file of ["LoginForm", "SignupForm", "ForgotPasswordForm", "VerifyOtpForm"]) assert.doesNotMatch(src(`interface/components/auth/${file}.tsx`), /setTimeout/, file)
})

test("Home hands an idea to Create without starting anything", () => {
  const idea = src("interface/components/dashboard/QuickIdea.tsx")
  assert.match(idea, /sendIdea\(film \? FILM_HANDOFF_KEY : FAST_TRACK_HANDOFF_KEY, idea\)/)
  assert.doesNotMatch(idea, /fetch\(|core\/actions/)
  assert.match(src("interface/components/dashboard/ProjectList.tsx"), /project\.thumbnail_url && !failed\.has\(project\.id\)/)
})

test("the mic is smaller, moves off buttons and words, and tucks into the edge when every spot is busy", async () => {
  const { pickCorner, CONTROLS_AND_WORDS } = await loadTs("interface/components/visio/placement.ts")
  const box = (left, top, right, bottom) => ({ left, top, right, bottom })
  const spots = { br: box(1208, 728, 1256, 776), bl: box(24, 728, 72, 776), mr: box(1208, 400, 1256, 448), ml: box(24, 400, 72, 448) }
  const words = [box(900, 700, 1250, 780), box(0, 380, 300, 460)]
  assert.equal(pickCorner(["br", "bl", "mr", "ml"], spots, words, null), "bl")
  // The box never covers the mic or the thing Visio points at, given together.
  const panels = { br: box(916, 500, 1256, 700), tr: box(916, 12, 1256, 212) }
  assert.equal(pickCorner(["br", "tr"], panels, [], [box(1208, 600, 1256, 648), box(0, 0, 10, 10)]), "tr")
  for (const tag of ["button", "h2", "p", "label", "li"]) assert.ok(CONTROLS_AND_WORDS.includes(tag), tag)

  const css = src("interface/components/visio/visio.module.css")
  assert.match(css, /\.orb \{\n  pointer-events: auto; position: absolute; right: 24px; bottom: 24px;\n  display: grid; place-items: center; width: 48px; height: 48px;/)
  assert.match(css, /\.orb \{ right: 12px; bottom: calc\(92px \+ env\(safe-area-inset-bottom\)\); width: 44px; height: 44px; \}/)
  for (const rule of ['.orb[data-spot="bl"]', '.orb[data-spot="mr"]', '.orb[data-spot="ml"]', ".orb[data-tucked] { right: 0; transform: translateX(58%)"]) assert.ok(css.includes(rule), rule)

  const agent = src("interface/components/visio/VisioAgent.tsx")
  assert.match(agent, /data-spot=\{spot\} data-tucked=\{tucked && !opened \? "true" : undefined\}/)
  assert.doesNotMatch(css, /data-scrolling|animation: breathe/)
  assert.doesNotMatch(agent, /button.dataset.spot =|delete button.dataset.tucked/)
  assert.match(agent, /probes.current.querySelector/)
  assert.match(agent, /:hover, :focus-visible, :active/)
  assert.match(agent, /cursor.visible && working && !paused/)
  assert.equal(agent.match(/<VoiceReport /g)?.length, 2)
  assert.match(agent, /phase === "confirm" && process.env.NEXT_PUBLIC_VERCEL_ENV === "preview" && byVoice.current && [\s\S]*Heard “\{heard\}”[\s\S]*<VoiceReport /)
  assert.match(agent, /Microphone and timing[\s\S]*<VoiceReport /)
  // Only moves while Visio is closed, so it never jumps out from under a finger.
  assert.match(agent, /if \(!button \|\| opened\) return/)
  assert.match(agent, /if \(mic\?\.width && !orb\.current\?\.dataset\.hide\) keep\.push/)
})

test("dashboard navigation keeps the active Visio turn outside the page that remounts", () => {
  const shell = src("interface/components/layout/AppShell.tsx")
  const layout = src("app/dashboard/layout.tsx")
  assert.match(shell, /path\.startsWith\("\/dashboard\/"\)\) return <>{children}<\/>/)
  assert.doesNotMatch(shell, /<VisioDock/)
  assert.match(layout, /<StudioShell>{children}<\/StudioShell>\s*{VISIO_ENABLED && <VisioDock key={user.id} userId={user.id}/)
  assert.doesNotMatch(layout, /key={pathname}/)
})

test("Visio lands on a moving target and cancels before pressing a paused control", async () => {
  const { Stage, VisioStopped } = await loadTs("interface/components/visio/stage.ts")
  const oldFrame = globalThis.requestAnimationFrame
  const oldCancel = globalThis.cancelAnimationFrame
  globalThis.requestAnimationFrame = callback => setTimeout(callback, 8)
  globalThis.cancelAnimationFrame = clearTimeout
  try {
    let left = 30, clicks = 0
    const el = {
      scrollIntoView() {},
      getBoundingClientRect: () => ({ left, top: 50, width: 40, height: 20 }),
      click() { clicks++ },
    }
    const points = []
    const stage = new Stage({ x: 0, y: 0 }, false, point => {
      points.push(point)
      left = 60
    }, () => {})
    await stage.moveTo(el)
    assert.ok(points.length > 1)
    assert.equal(points.at(-1).x, 80)
    assert.equal(points.at(-1).y, 60)
    stage.setPaused(true)
    const pending = stage.press(el)
    stage.cancel()
    await assert.rejects(pending, VisioStopped)
    assert.equal(clicks, 0)
  } finally {
    if (oldFrame) globalThis.requestAnimationFrame = oldFrame
    else delete globalThis.requestAnimationFrame
    if (oldCancel) globalThis.cancelAnimationFrame = oldCancel
    else delete globalThis.cancelAnimationFrame
  }
})

test("only explicit single spoken UGC requests bypass model interpretation", async () => {
  const { directSpokenAd } = await loadTs("core/services/visio/command.ts")
  for (const text of ["Hey Visio, make a 20 seconds Coca-Cola ad.", "Hey Visio, create a 20-second UGC ad for Coca-Cola.", "Hey Visual, make a twenty second U G C add for Coca Cola.", "Create a UGC ad for Coca-Cola 20 seconds"]) {
    const command = read(text)
    assert.match(command.prompt, /^Coca[- ]Cola$/)
    assert.equal(command.seconds, 20)
    assert.ok(directSpokenAd(text, command), text)
  }
  for (const text of ["Make a 20 second Coca-Cola ad and generate it", "Make a Coca-Cola ad", "Do not create a 20-second UGC ad for Coca-Cola", "Create a UGC ad for tea", "Create two 20-second UGC ads for tea", "Make a 20-second UGC ad for tea and generate it", "Create a 20-second UGC ad for tea, budget 3 units"]) {
    assert.ok(!directSpokenAd(text, read(text)), text)
  }
})

test("natural ad requests keep the name verbatim and use the single plan path", async () => {
  const { directSpokenAd } = await loadTs("core/services/visio/command.ts")
  for (const name of ["Coca-Cola", "Quackula", "Green Tea"]) {
    for (const lead of ["let’s make", "let's create", "make"]) {
      const text = "Hey Visio, " + lead + " a 20-second ad for " + name + "."
      const command = read(text)
      assert.deepEqual(command, {kind:"ugc", prompt:name, count:1, seconds:20})
      assert.ok(directSpokenAd(text, command), text)
      assert.equal(directSpokenAd(text, {...command,limit:2}),false)
    }
  }
})
