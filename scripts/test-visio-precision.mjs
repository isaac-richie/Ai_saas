import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { loadTs } from "./load-ts.mjs"

const h = await loadTs("core/services/visio/heard.ts")
const u = await loadTs("core/services/visio/understand.ts")
const c = await loadTs("core/services/visio/command.ts")
const plain = (value) => JSON.parse(JSON.stringify(value))
const src = (file) => readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8")
const EMPTY = { kind: "fast_video", prompt: null, seconds: null, ratio: null, count: null, genre: null, limit: null, place: null, step: null, shot: null, help: null, question: null }
const reading = (over) => u.understandingSchema.parse({ ...EMPTY, ...over })
const screen = (area, shots = 0, canChange = false) => ({ area, shots, canChange })
const read = (over, said, on = null, previous = null) => plain(u.toCommand(reading(over), { said, editing: false, screen: on, previous }))

test("words a silent or noisy room is turned into are not a request", () => {
  for (const text of ["", " . ", "Thank you for watching!", "Thanks for watching.", "you", "Um... uh", "[music]", "(applause) ♪", "Please subscribe to my channel.", "Subtitles by the community", "See you in the next video!"]) {
    assert.deepEqual(plain(h.readHeard(text)), { text: "", unsure: false }, text)
  }
  for (const text of ["Go.", "Yes", "Stop", "Thank you", "A video thanking my fans for watching my channel", "Muse", "Open Mimic", "You and me on a beach", "Una mujer corriendo", "Ọ̀rẹ́ mi"]) assert.equal(h.readHeard(text).text, text, text)
  assert.equal(h.readHeard("A dog [barking] on a beach").text, "A dog on a beach")
})

test("the word list handed back is not speech, but the words in a sentence are", () => {
  const words = h.hearingKeywords(null)
  assert.equal(h.readHeard("Visio, Visiowave, UGC, Mimic.", null, words).text, "")
  assert.equal(h.readHeard("Use Muse, please", null, words).text, "Use Muse, please")
})

test("a mostly guessed transcript is marked, a clear one is not", () => {
  const at = (n) => [{ logprob: n }, { logprob: n }]
  assert.equal(h.readHeard("a dog", at(-0.1)).unsure, false)
  assert.equal(h.readHeard("a dog", at(-2)).unsure, true)
  assert.equal(h.readHeard("a dog", null).unsure, false)
  assert.equal(h.readHeard("a dog", [{}]).unsure, false)
})

test("the creator's own names are sent safely, and unknown languages never are", () => {
  const words = h.hearingKeywords(encodeURIComponent("Tolú|Ada <b>\r\n|muse|x|" + "long".repeat(20)))
  assert.ok(words.includes("Tolú") && words.includes("Ada b"))
  assert.equal(words.filter((w) => w.toLowerCase() === "muse").length, 1)
  assert.ok(words.every((w) => !/[<>\r\n]/.test(w) && w.length <= 30) && words.length <= 24)
  assert.ok(h.hearingKeywords("%E0%A4%A").length > 0, "a broken header is ignored")
  assert.deepEqual(plain(h.hearingLanguages("fr-CA,fr;q=0.9,en;q=0.8")), ["fr", "en"])
  assert.deepEqual(plain(h.hearingLanguages("yo-NG,xx;q=0.9")), ["en"])
  assert.deepEqual(plain(h.hearingLanguages(null)), ["en"])
})

test("a step only counts on the page that has it", () => {
  assert.deepEqual(read({ kind: "step", step: "music_approve" }, "yeah the pictures are lovely", screen("music", 6)), { command: { kind: "music_step", step: "approve" } })
  assert.equal(read({ kind: "step", step: "music_approve" }, "approve the pictures", screen("reel", 6)), null)
  assert.equal(read({ kind: "step", step: "reel_animate" }, "animate them"), null)
  assert.deepEqual(read({ kind: "step", step: "film_generate_take" }, "do the next one", screen("film")), { command: { kind: "continue", action: "film_generate" } })
  assert.deepEqual(read({ kind: "step", step: "music_split_shot", shot: 3 }, "cut the third one in two", screen("music", 6)), { command: { kind: "music_shot", action: "split", shot: 3 } })
  // Every step the model may pick is a command of that page.
  for (const [id, step] of Object.entries(u.PAGE_STEPS)) assert.ok(u.SCREEN_AREAS.includes(step.area) && step.command(1).kind, id)
})

test("a shot that isn't there is asked about, never swapped for another", () => {
  assert.match(read({ kind: "step", step: "music_refilm_shot", shot: 9 }, "film shot nine again", screen("music", 6)).question, /6 shots/)
  assert.match(read({ kind: "change", prompt: "make it rain", shot: 9 }, "in shot nine make it rain", screen("reel", 6, true)).question, /Which one/)
  assert.deepEqual(read({ kind: "change", prompt: "make it rain", shot: -1 }, "make it rain in the last one", screen("reel", 6, true)), { command: { kind: "revise", note: "Make it rain", shot: -1 } })
  assert.equal(read({ kind: "change", prompt: "make it rain" }, "make it rain", screen("create")), null)
})

test("talk that isn't for Visio makes nothing, and questions get written answers", () => {
  assert.deepEqual(read({ kind: "ignore" }, "yeah tell her I'm coming"), { ignore: true })
  assert.equal(read({ kind: "help", help: "cost_or_credits" }, "how much credit do I have left").say, u.HELP.cost_or_credits)
  assert.equal(read({ kind: "help", help: null }, "fly to the moon").say, u.HELP.not_possible)
})

test("details nobody said are dropped for the person's own words", () => {
  const said = "make a video of a red car in Lagos"
  assert.equal(read({ prompt: "a red car in Lagos" }, said).command.prompt, "A red car in Lagos")
  assert.equal(read({ prompt: "a sleek crimson Ferrari racing through neon Lagos streets at midnight" }, said).command.prompt, "Make a video of a red car in Lagos")
  // Endings, a corrected mishearing, and an answer joined to the question before it still count.
  assert.equal(read({ prompt: "dogs surfing" }, "a dog that surfs").command.prompt, "Dogs surfing")
  assert.equal(read({ kind: "ugc", prompt: "a perfume called Rolex" }, "it's called Rolex", null, { said: "ugc for my perfume" }).command.prompt, "a perfume called Rolex")
  assert.equal(read({ prompt: "Una mujer corriendo en la playa" }, "haz un video de una mujer corriendo en la playa").command.prompt, "Una mujer corriendo en la playa")
})

test("a model's name picks the model and stays out of the idea", () => {
  assert.deepEqual(read({ prompt: "a red car in Lagos with Muse" }, "make a video of a red car in Lagos with Muse").command, { kind: "fast_video", prompt: "A red car in Lagos", seconds: null, ratio: null, model: "muse" })
  assert.equal(read({ prompt: "a red car" }, "a red car using happy one").command.model, "happywan")
  for (const [said, model] of [["use Muse", "muse"], ["Switch to Kling.", "kling"], ["change the model to sea dance", "seedance"], ["use MAGI-2 for this one", "magi"], ["use maggie two", "magi"], ["use HappyWan please", "happywan"], ["set the model to auto", "auto"], ["use the Muse 2.0 model", "muse"], ["use Kling 3.0 Pro", "kling"]]) {
    assert.deepEqual(plain(c.parseVisioCommand(said)), { kind: "model", model }, said)
  }
  for (const said of ["a painter with a muse", "a video of my friend Maggie", "Maggie with Maggie", "use calm music", "switch to quick", "a cat with musette boots"]) {
    const command = c.parseVisioCommand(said)
    assert.ok(command.kind !== "model" && !command.model, said)
  }
})

test("everyday phrases no longer trip the instant rules", () => {
  for (const said of ["keep going", "drop shadows", "keep quiet"]) assert.notEqual(c.parseVisioCommand(said).kind, "memory", said)
  assert.equal(c.parseVisioCommand("Remember Ada").kind, "memory")
  assert.equal(c.parseVisioCommand("visual effects of fire").prompt, "Visual effects of fire")
  for (const said of ["visual make a video of a fox", "Hey visual, make a video of a fox", "Visual, make a video of a fox"]) assert.equal(c.parseVisioCommand(said).prompt, "A fox", said)
  const shown = { revisableShots: 6 }
  for (const said of ["how much credit do I have left", "tell her I will call back", "make it vertical", "change the voice to a woman", "add another singer called Tolu"]) assert.equal(u.rulesAreEnough(c.parseVisioCommand(said, "Visio", shown)), false, said)
  for (const said of ["make it rain", "in shot three, make the note bigger", "remove the hat"]) assert.equal(u.rulesAreEnough(c.parseVisioCommand(said, "Visio", shown)), true, said)
  const editing = { editing: true }
  assert.equal(u.rulesAreEnough(c.parseVisioCommand("trim the first clip", "Visio", editing)), true)
  assert.equal(u.rulesAreEnough(c.parseVisioCommand("yeah I'll be home by six", "Visio", editing)), false)
})

test("without the model, only a plain request may become a video", () => {
  assert.equal(u.plainlyAsked("how much credit do I have left"), false)
  assert.equal(u.plainlyAsked("make a fox run in snow"), true)
  assert.match(src("interface/components/visio/VisioAgent.tsx"), /command\.kind === "fast_video" && !plainlyAsked\(text\)\) command = \{ kind: "unclear" \}/)
})

test("a correction said instead of yes or no is noticed, and a plain answer is not", () => {
  for (const said of ["no, make it a blue car", "actually the dog should be white", "yes but with a blue car"]) assert.equal(c.saysMore(said), true, said)
  for (const said of ["no", "yes please do it now", "no thank you", "don't do that", "not yet, wait", "go ahead", "okay", "never mind"]) assert.equal(c.saysMore(said), false, said)
})

test("the model is told what is on screen and given a way out", () => {
  const on = u.understandingPrompt({ said: "approve them", page: "/dashboard/music", screen: screen("music", 6, true) })
  assert.match(on, /music_approve = approve the pictures/)
  assert.doesNotMatch(on, /reel_stills/)
  assert.match(on, /Shots on screen: 6/)
  assert.match(u.understandingPrompt({ said: "x", page: "/dashboard", screen: screen("other") }), /none, so never use step/)
  for (const word of ["ignore", "Never guess", "not_possible"]) assert.ok(u.UNDERSTAND_INSTRUCTIONS.includes(word), word)
})

test("the server's answers all reach the agent, and an unusable one is asked about", async () => {
  globalThis.location = { search: "", pathname: "/dashboard/music" }
  const client = await loadTs("interface/components/visio/understand-client.ts")
  const ask = async (status, body) => {
    let sent
    globalThis.fetch = async (_, init) => { sent = JSON.parse(init.body); return Response.json(body, { status }) }
    return [plain(await client.understandSaid("approve", { editing: false, previous: { said: "a".repeat(900), asked: "b".repeat(900) }, screen: screen("music", 2) })), sent]
  }
  assert.deepEqual((await ask(200, { ignore: true }))[0], { ignore: true })
  assert.deepEqual((await ask(200, { say: "Hello." }))[0], { say: "Hello." })
  assert.deepEqual((await ask(422, { error: "x" }))[0], { say: u.NOT_CLEAR })
  assert.equal((await ask(502, {}))[0], null)
  for (const command of Object.values(u.PAGE_STEPS).map((step) => step.command(1))) assert.deepEqual((await ask(200, { command: plain(command) }))[0], { command: plain(command) })
  const [, sent] = await ask(200, { ignore: true })
  assert.ok(sent.previous.said.length <= 600 && sent.previous.asked.length <= 300)
  assert.deepEqual(sent.screen, screen("music", 2))
})

test("the recording is read with hints, still read if they are refused, and a guessed go never goes", () => {
  const route = src("app/api/visio/listen/route.ts")
  assert.match(route, /include: \["logprobs"\]/)
  assert.match(route, /BadRequestError\) \{ console\.warn\([^)]*\); return read\(\{\}\) \}/)
  assert.match(src("interface/components/visio/VisioAgent.tsx"), /if \(reply\.unsure && parseVisioAnswer\(reply\.text\) !== "stop"\)/)
})

test("an uncertain brand is not hidden by a confident lead-in", () => {
  const words = "Hey Visio, let's make a twenty second ad for"
  const tokens = words.split(" ").map(token => ({token,logprob:-0.01}))
  const heard = (token, logprob) => h.readHeard(words+" "+token,[...tokens,{token,logprob}])
  assert.equal(heard("Quackula", -3).unsure, true)
  assert.equal(heard("Quackula", -0.05).unsure, false)
  assert.equal(heard("Coca-Cola", -0.05).unsure, false)
  assert.equal(heard(".", -4).unsure, false)
})

test("a shaky small word never makes Visio question a clear ad request", () => {
  // Scored in pieces of words, with the spaces, the way the speech model sends them.
  const pieces = ["Hey", " Vis", "io", ",", " let", "'s", " make", " a", " ", "20", "-second", " ad", " for", " Qu", "ack", "ula", " with", " no", " music", " and", " a", " dog", " running", "."]
  const unsure = (shaky) => h.readHeard(pieces.join(""), pieces.map((token, i) => ({ token, logprob: i === shaky ? -3.5 : -0.01 }))).unsure
  const at = (piece) => pieces.indexOf(piece)
  for (const small of ["Hey", " Vis", "io", ",", " let", "'s", " make", " a", "-second", " ad", " for", " with", " running", "."]) assert.equal(unsure(at(small)), false, small)
  for (const matters of ["20", " Qu", "ack", "ula", " no"]) assert.equal(unsure(at(matters)), true, matters)
})

test("two readings of an ad agree unless the name, a number or a refusal differs", async () => {
  const { adEssentials } = await loadTs("core/services/visio/ad-details.ts")
  const base = "Hey Visio, let's make a 20-second ad for Coca-Cola."
  for (const same of ["Hey Visio, let us make a twenty-second ad for Coca Cola", "Um, make a twenty second add for, uh, Coca-Cola.", "Create one 20 second U.G.C. ad for the Coca-Cola", "Make a Coca-Cola ad, 20 seconds", "Hey Nova, make a 20 second ad for Coca-Cola"])
    assert.equal(adEssentials(same), adEssentials(base), same)
  for (const other of ["Make a 20-second ad for Quackula", "Make a 30-second ad for Coca-Cola", "Make a twenty five second ad for Coca-Cola", "Make two 20-second ads for Coca-Cola", "Make a 20-second ad for Coca-Cola without music", "Make a 20-second ad for Coca-Cola for up to 10 units", "Make a vertical 20-second ad for Coca-Cola", "Make a 20-second ad"])
    assert.notEqual(adEssentials(other), adEssentials(base), other)
  const agree = (a, b) => assert.equal(adEssentials(a), adEssentials(b), a)
  agree("An ad for Seven Up", "an ad for 7 Up")
  agree("A one minute ad for Nestlé", "a 60 second ad for Nestle")
  agree("An ad for Nike showing a woman run", "An ad for Nike showing one woman running")
  // The name can come after the description.
  assert.notEqual(adEssentials("an ad showing a dog running for Nike"), adEssentials("an ad showing a dog running for Nikon"))
  // Names in other scripts are still compared.
  assert.notEqual(adEssentials("an ad for 可乐"), adEssentials("an ad for 百事"))
})

test("lengths said in words take the same quick path as digits", () => {
  for (const [said, seconds] of [["twenty", 20], ["twenty five", 25], ["forty-five", 45], ["fifteen", 15], ["30", 30]]) {
    for (const text of [`Make a ${said} second ad for Nike`, `Let's create a ${said}-second Nike ad.`, `Make a ${said} second UGC ad for Nike`]) {
      const command = plain(c.parseVisioCommand(text))
      assert.deepEqual(command, { kind: "ugc", prompt: "Nike", count: 1, seconds }, text)
      assert.ok(c.directSpokenAd(text, command), text)
    }
  }
  for (const text of ["make a second ad for Nike", "make two ads for Nike", "make ten second-hand clothes ads"]) assert.ok(!c.directSpokenAd(text, c.parseVisioCommand(text)), text)
})
