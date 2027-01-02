import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { loadTs } from "./load-ts.mjs"

const u = await loadTs("core/services/visio/understand.ts")
const { parseVisioCommand } = await loadTs("core/services/visio/command.ts")
const src = (file) => readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8")
const reading = (over) => ({ kind: "fast_video", prompt: null, seconds: null, ratio: null, count: null, genre: null, limit: null, place: null, question: null, ...over })
const said = (text, editing = false) => ({ said: text, editing })
const plain = (value) => JSON.parse(JSON.stringify(value))

test("the model's reading becomes Visio's command, names kept as said", () => {
  assert.deepEqual(plain(u.toCommand(reading({ kind: "ugc", prompt: "a perfume called Rolex" }), said("so I'm launching a perfume called Rolex, make me some UCG"))), { command: { kind: "ugc", prompt: "a perfume called Rolex" } })
  assert.deepEqual(plain(u.toCommand(reading({ kind: "ugc", prompt: "my app Rolex", count: 3 }), said("three ugc ads for my app Rolex"))), { command: { kind: "ugc", prompt: "my app Rolex", count: 3 } })
  assert.deepEqual(plain(u.toCommand(reading({ prompt: "a dog surfing at sunset", seconds: 8, ratio: "9:16" }), said("I'd love a vertical 8 second clip of a dog surfing at sunset"))), { command: { kind: "fast_video", prompt: "A dog surfing at sunset", seconds: 8, ratio: "9:16" } })
  assert.deepEqual(plain(u.toCommand(reading({ kind: "reel", prompt: "morning coffee mistakes", genre: "anime" }), said("an anime reel on morning coffee mistakes"))), { command: { kind: "reel", prompt: "morning coffee mistakes", genre: "anime", seconds: null } })
  assert.deepEqual(plain(u.toCommand(reading({ kind: "film", prompt: "my grandmother's life in Lagos" }), said("I want a long video about my grandmother's life in Lagos"))), { command: { kind: "film", prompt: "my grandmother's life in Lagos" } })
  assert.deepEqual(plain(u.toCommand(reading({ kind: "open", place: "mimic" }), said("take me over to mimic real quick"))), { command: { kind: "open", place: "mimic" } })
  assert.deepEqual(plain(u.toCommand(reading({ kind: "image", prompt: "a red car" }), said("picture of a red car"))), { command: { kind: "image", prompt: "a red car" } })
})

test("a spending limit only counts when the creator said it", () => {
  assert.deepEqual(plain(u.toCommand(reading({ kind: "ugc", prompt: "Rolex perfume", limit: 10 }), said("ugc for my Rolex perfume, stay under ten units"))).command.limit, 10)
  assert.deepEqual(plain(u.toCommand(reading({ kind: "ugc", prompt: "Rolex perfume", limit: 12 }), said("ugc for my Rolex perfume within 12 credits"))).command.limit, 12)
  // The model guessed a budget nobody mentioned: Visio must still ask before generating.
  assert.equal(plain(u.toCommand(reading({ kind: "ugc", prompt: "Rolex perfume", limit: 10 }), said("ugc for my Rolex perfume"))).command.limit, undefined)
  assert.equal(plain(u.toCommand(reading({ kind: "ugc", prompt: "Rolex perfume", limit: 10 }), said("ugc for my Rolex perfume, 5 units max"))).command.limit, undefined)
})

test("unsafe or empty readings fall back to the rules", () => {
  assert.equal(u.toCommand(reading({ kind: "edit", prompt: "make it shorter" }), said("make it shorter")), null)
  assert.deepEqual(plain(u.toCommand(reading({ kind: "edit", prompt: "make it shorter" }), said("make it shorter", true))), { command: { kind: "edit", prompt: "make it shorter" } })
  assert.equal(u.toCommand(reading({ prompt: "  " }), said("um")), null)
  assert.equal(u.toCommand(reading({ kind: "open", place: null }), said("open it")), null)
  assert.equal(u.toCommand(reading({ kind: "clarify", question: "" }), said("hmm")), null)
  assert.deepEqual(plain(u.toCommand(reading({ kind: "clarify", question: "Sure! What should the ad show" }), said("make an ad"))), { question: "Sure! What should the ad show?" })
  // Silly numbers are dropped, not passed on.
  const odd = plain(u.toCommand(reading({ kind: "ugc", prompt: "Rolex", count: 400, seconds: 9000 }), said("ugc Rolex"))).command
  assert.equal(odd.count, undefined)
  assert.equal(plain(u.toCommand(reading({ prompt: "a cat", seconds: 9000 }), said("a cat"))).command.seconds, null)
})

test("short exact commands skip the model; new work and anything unclear get a closer listen", () => {
  for (const text of ["open mimic", "approve direction", "make the stills", "export the reel", "remember Ada", "finish my reel within 10 units"]) {
    assert.equal(u.rulesAreEnough(parseVisioCommand(text)), true, text)
  }
  for (const text of ["make a UCG video of a perfume named Rolex", "so i'm launching a perfume called rolex, make me some ugc", "can you do some ugc for a perfume called Rolex", "I want to make a long video about my grandmother", "I'd love a short clip of a dog surfing", "hmm what about something cool"]) {
    assert.equal(u.rulesAreEnough(parseVisioCommand(text)), false, text)
  }
  assert.equal(u.rulesAreEnough(parseVisioCommand("make it shorter", "Visio", { editing: true })), true)
})

test("the model is told the tools, the previous question, and to keep names", () => {
  const prompt = u.understandingPrompt({ said: "Rolex", page: "/dashboard/fast-video", previous: { said: "make some ugc for my perfume", asked: "What's the perfume called?" } })
  assert.match(prompt, /Page: \/dashboard\/fast-video/)
  assert.match(prompt, /Visio asked: "What's the perfume called\?"/)
  assert.match(prompt, /Creator says now: "Rolex"/)
  for (const word of ["ugc", "UCG", "motion_ad", "film", "reel", "Keep every name", "never invent", "clarify"]) assert.ok(u.UNDERSTAND_INSTRUCTIONS.includes(word), word)
})

test("Visio asks the model, keeps its question for the answer, and can't be overtaken", async () => {
  const agent = src("interface/components/visio/VisioAgent.tsx")
  assert.match(agent, /if \(!directAd && !change && !known && !rulesAreEnough\(command\)\)/)
  assert.match(agent, /const screen = screenNow\(\)/)
  assert.match(agent, /take\(text, \{ editing, previous, screen \}\)/)
  assert.match(agent, /early \? await early : await understandSaid\(text, \{ editing, previous, screen \}\)/)
  assert.match(agent, /if \(turn !== listening\.current\) return/)
  assert.match(agent, /const reset = useCallback\(\(next: Phase, message = ""\) => \{\n    quiet\(\)\n    \/\/ A request still being read is dropped too\.\n    listening\.current \+= 1/)
  assert.doesNotMatch(agent, /Please rephrase/)
  // A question from the model is asked, even when the rules would have guessed a quick video.
  assert.match(agent, /if \(understood && "command" in understood\) command = understood.command\n      else if \(understood && "ignore" in understood\) return notForMe\(\)/)
  const route = src("app/api/visio/understand/route.ts")
  assert.match(route, /visioGate\("understand", 30\)/)
  assert.match(route, /resolveProductionModel\("visio-listener"\)/)
  assert.match(route, /store: false/)
  const client = await loadTs("interface/components/visio/understand-client.ts")
  const q = client.noteQuestion("ugc for my perfume", "What's it called?")
  assert.deepEqual(plain(client.freshQuestion(q, q.at + 60_000)), { said: "ugc for my perfume", asked: "What's it called?" })
  assert.equal(client.freshQuestion(q, q.at + 121_000), null)
  assert.equal(client.freshQuestion(null), null)
})

test("only signed-in callers reach OpenAI, and the sign-in check runs alongside the model", async () => {
  const req = (cookie) => new Request("https://x.test/api/visio/understand", { method: "POST", headers: cookie ? { cookie } : {} })
  assert.equal(u.hasSessionCookie(req("sb-abc123-auth-token.0=xyz; sb-abc123-auth-token.1=more")), true)
  assert.equal(u.hasSessionCookie(req("theme=dark; sb-abc123-auth-token=xyz")), true)
  assert.equal(u.hasSessionCookie(req("theme=dark")), false)
  assert.equal(u.hasSessionCookie(req("")), false)
  assert.equal(u.hasSessionCookie(req("my-sb-abc-auth-token-ish=1; sb-x-auth-tokenfake=1")), false)
  const route = src("app/api/visio/understand/route.ts")
  const order = ["hasSessionCookie(request)", "visio-understand-ip:", "const reading = read(input, cancel.signal)", "await visioGate(\"understand\", 30)", "if (blocked) { cancel.abort(); return blocked }", "await reading"]
  let at = -1
  for (const step of order) { const next = route.indexOf(step); assert.ok(next > at, step); at = next }
  assert.match(route, /AbortSignal\.any\(\[signal, AbortSignal\.timeout\(8_000\)\]\)/)
  assert.match(route, /export async function GET/)
  // Route files may only export route handlers and settings.
  for (const m of route.matchAll(/^export (?:async )?(?:function|const) (\w+)/gm)) assert.ok(["POST", "GET", "runtime", "maxDuration"].includes(m[1]), m[1])
})

test("Visio wakes the model's connection when it opens, at most every four minutes", async () => {
  const calls = []
  globalThis.fetch = async (url, init) => { calls.push([url, init.method]); return new Response(null, { status: 204 }) }
  const client = await loadTs("interface/components/visio/understand-client.ts")
  assert.equal(client.warmUp(1_000_000), true)
  assert.equal(client.warmUp(1_100_000), false)
  assert.equal(client.warmUp(1_000_000 + 240_000), true)
  assert.deepEqual(calls, [["/api/visio/understand", "GET"], ["/api/visio/understand", "GET"]])
  assert.match(src("interface/components/visio/VisioAgent.tsx"), /useEffect\(\(\) => \{\n    if \(!opened\) return\n    warmUp\(\)/)
})

test("Visio says a quick acknowledgement while it thinks, ready ahead and not repeated", async () => {
  const client = await loadTs("interface/components/visio/understand-client.ts")
  const pending = client.pendingAcknowledgement()
  const said = [client.nextAcknowledgement(), client.nextAcknowledgement(), client.nextAcknowledgement(), client.nextAcknowledgement()]
  assert.deepEqual(said.slice(0, 3).sort(), [...client.ACKNOWLEDGEMENTS].sort())
  assert.equal(pending, said[0])
  assert.equal(said[3], said[0])
  for (const line of client.ACKNOWLEDGEMENTS) assert.ok(line.length <= 20, line)
  const agent = src("interface/components/visio/VisioAgent.tsx")
  // Fetched when Visio opens, so it plays at once.
  assert.match(agent, /warmUp\(\)\n    if \(!sound\.current\.muted\) prepareLine\(pendingAcknowledgement\(\), sound\.current\.voice\)/)
  // Said before the model is asked, and "On it." is skipped after it.
  assert.ok(agent.indexOf("void speak(ack)") < agent.indexOf("await understandSaid(text, { editing, previous"))
  assert.match(agent, /if \(!acked && !directAd\) void speak\("On it\."\)/)
})
