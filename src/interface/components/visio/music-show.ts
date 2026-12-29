import { MAX_SONG_SECONDS, MIN_SONG_SECONDS, MUSIC_MODES, MUSIC_SHAPES, MUSIC_STYLES, lengthLabel } from "@/core/config/music"
import type { MusicCommand, MusicCut } from "@/core/services/visio/music"
import { VisioAnswer, VisioProblem } from "./VisioAgent"
import { musicFilm, musicForm, musicState, type MusicState, type MusicStep } from "./music-hooks"
import { awaitOutcome, pageAlerts } from "./outcome"
import type { Stage } from "./stage"

const studio = "[data-testid=music-studio]"
const changed = "The video or its cost changed. Check it and ask again."
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`

type Prepared = { question: string; submit: (narrate: (line: string) => void) => Promise<{ line: string }> }
/** Gives news later on. Visio keeps quiet when it is busy with something else. */
type Tell = (line: string) => void

const actionButton = (stage: Stage, action: string) => stage.look(`${studio} button[data-music-action="${action}"]`) as HTMLButtonElement | null
const nextButton = (stage: Stage) => stage.look(`${studio} button[data-music-next]`) as HTMLButtonElement | null

function amount(button: HTMLElement, name: "count" | "units", minimum = 1) {
  const raw = button.dataset[name], n = Number(raw)
  if (!raw?.trim() || !Number.isSafeInteger(n) || n < minimum) throw new VisioProblem("I couldn’t check the cost. Use the button on the page.")
  return n
}

/** What is asked before each step. The amounts come from the button that will be pressed. */
function stepQuestion(step: MusicStep, button: HTMLElement): string {
  switch (step) {
    case "start": return "Start with this song? Listening to it is free, and you’ll check the words next."
    case "retry": return "Listen to the song again? It’s free."
    case "plan": return "Use these words and plan the shots? It’s free."
    case "pictures": return `Make ${plural(amount(button, "count"), "picture")}? That uses ${plural(amount(button, "count"), "picture generation")}. Nothing is filmed yet.`
    case "approve": return `Approve ${plural(amount(button, "count"), "picture")}? That’s free, and I’ll ask again before filming.`
    case "clips": return `Film ${plural(amount(button, "count"), "shot")} for ${plural(amount(button, "units"), "unit")}? Units for shots that fail are given back.`
    case "finish": return "Join every shot under your original song? It’s free."
  }
}
const SAY: Record<MusicStep, string> = { start: "start", retry: "try again", plan: "the words are right", pictures: "make the pictures", approve: "approve the pictures", clips: "film the shots", finish: "finish my video" }

/** Where the video stands, in words, with what to say next. */
export function musicNews(stage: Stage | null, now: MusicState | null = musicState()): string | null {
  if (!now?.id || now.working) return null
  if (now.problem) return `${now.problem} Say “try again”, or choose scenes only on the page.`
  if (now.stage === "lyrics") return "I’ve listened to your song. Check the words, then say “the words are right”."
  if (now.stage !== "shots") return null
  const exported = musicFilm()?.export
  if (exported === "working") return null
  if (exported === "done") return "Your music video is finished. Press play to watch it."
  if (exported === "failed") return "Your music video didn’t finish. Say “finish my video” to try again."
  const failed = now.shots.filter((s) => s.failed).length
  const next = (stage ? nextButton(stage) : document.querySelector<HTMLElement>(`${studio} button[data-music-next]`))?.dataset.musicAction as MusicStep | undefined
  const lost = failed ? `${plural(failed, "shot")} didn’t come through, and you got ${failed === 1 ? "it" : "them"} back. ` : ""
  if (next === "pictures") return `${lost}${failed ? "Say" : "The shots are planned. Say"} “make the pictures”${failed ? " to try again" : ""}.`
  if (next === "approve") return `${lost}Your pictures are ready. Look through them, then say “approve the pictures”.`
  if (next === "clips") return `${lost}${failed ? "Say “film the shots” to try again" : "The pictures are approved. Say “film the shots”"}.`
  if (next === "finish") return "Every shot is filmed. Say “finish my video”."
  return null
}

let following = 0
/** After a step that takes minutes: says when it is done, while the same video stays on screen. */
function follow(tell: Tell) {
  const mine = ++following, id = musicState()?.id, until = Date.now() + 25 * 60_000
  let gone = 0
  const timer = setInterval(() => {
    const now = musicState()
    if (mine !== following || Date.now() > until || (now && now.id !== id && now.stage !== "opening")) return clearInterval(timer)
    // The page can be away for a moment while it redraws; a page that was left stays away.
    if (!now) { if (++gone > 5) clearInterval(timer); return }
    gone = 0
    const line = musicNews(null, now)
    if (line) { clearInterval(timer); tell(line) }
  }, 1500)
}

async function openStudio(stage: Stage, openMusic: () => void) {
  await stage.ready()
  if (!stage.look(studio)) {
    if (process.env.NEXT_PUBLIC_MUSIC_VIDEO !== "true") throw new VisioAnswer("Music Video is still in private testing.")
    openMusic()
  }
  await stage.find(studio)
  for (let i = 0; i < 80 && (!musicState() || musicState()!.stage === "opening"); i++) { await stage.ready(); await new Promise((r) => setTimeout(r, 100)) }
  const now = musicState()
  if (!now || now.stage === "opening") throw new VisioProblem("Music Video is still opening. Try again in a moment.")
  return now
}

/** Presses one button on the page once, only if the video, step and price are still what was agreed to. */
async function confirmPress(stage: Stage, find: () => HTMLButtonElement | null, ask: (button: HTMLButtonElement) => string, after: (narrate: (line: string) => void, before: Set<string>) => Promise<{ line: string }>): Promise<Prepared> {
  const button = find(), id = musicState()?.id, url = location.href
  if (!button || button.disabled) throw new VisioProblem("That isn’t ready yet. Check the video on the page first.")
  const question = ask(button), action = button.dataset.musicAction
  const check = () => {
    const current = find()
    if (location.href !== url || musicState()?.id !== id || !current || current !== button || current.disabled || current.dataset.musicAction !== action || ask(current) !== question) throw new VisioProblem(changed)
  }
  await stage.moveTo(button)
  check()
  let used = false
  return {
    question,
    async submit(narrate) {
      if (used) throw new VisioProblem("This confirmation was already used.")
      used = true
      await stage.ready()
      check()
      const before = pageAlerts()
      await stage.press(button, () => { check(); button.click() })
      return after(narrate, before)
    },
  }
}

const outcomeLine = (outcome: Awaited<ReturnType<typeof awaitOutcome>>, good: string, slow = "It’s still going. The page will show it when it’s done.") =>
  ({ line: outcome.ok === true ? good : outcome.ok === false ? `That didn’t work: ${outcome.reason}` : slow })

async function runStep(stage: Stage, step: MusicStep, tell: Tell): Promise<Prepared> {
  return confirmPress(stage, () => actionButton(stage, step), (button) => stepQuestion(step, button), async (narrate, before) => {
    const started = () => { const now = musicState(); return Boolean(now?.working || now?.problem === null && now.stage === "listening") }
    if (step === "start" || step === "retry") {
      narrate("Sending your song…")
      const outcome = await awaitOutcome(stage, { before, timeoutMs: 90_000, done: () => (step === "retry" ? started() : musicState()?.stage === "listening") || musicState()?.stage === "lyrics" })
      if (outcome.ok === true) follow(tell)
      return outcomeLine(outcome, "I’m listening to your song. It takes a minute or two, and I’ll tell you when the words are ready.")
    }
    if (step === "plan") {
      narrate("Planning your shots…")
      const outcome = await awaitOutcome(stage, { before, timeoutMs: 3 * 60_000, done: () => musicState()?.stage === "shots" })
      const shots = musicState()?.shots.length ?? 0
      return outcomeLine(outcome, `Your video is planned with ${plural(shots, "shot")}. Say “make the pictures” when you’re ready.`)
    }
    if (step === "approve") {
      const outcome = await awaitOutcome(stage, { before, timeoutMs: 30_000, done: () => nextButton(stage)?.dataset.musicAction !== "approve" })
      const next = nextButton(stage)?.dataset.musicAction as MusicStep | undefined
      return outcomeLine(outcome, next ? `Approved. Say “${SAY[next]}” when you’re ready.` : "Approved.")
    }
    if (step === "finish") {
      narrate("Putting your video together…")
      const outcome = await awaitOutcome(stage, { before, timeoutMs: 90_000, done: () => ["working", "done"].includes(musicFilm()?.export ?? "") })
      if (outcome.ok === true) follow(tell)
      return outcomeLine(outcome, "I’m joining your shots now. I’ll tell you when it’s ready to watch.")
    }
    const outcome = await awaitOutcome(stage, { before, timeoutMs: 60_000, done: () => Boolean(musicState()?.working) })
    if (outcome.ok === true) follow(tell)
    return outcomeLine(outcome, step === "pictures" ? "I’m making your pictures. I’ll tell you when they’re ready to check." : "I’m filming your shots. It takes a few minutes, and I’ll tell you when they’re ready.")
  })
}

/** Which button "next" means now. Says what is going on when there isn't one. */
function currentStep(stage: Stage, now: MusicState): MusicStep {
  if (now.stage === "start") {
    const form = musicForm()
    if (!form?.song) throw new VisioAnswer("Add your song first. I can’t choose a file for you. Then add a photo of the singer and tick the permission box.")
    if (!form.agreed) throw new VisioAnswer("Tick the permission box yourself first. Then say “start”.")
    return "start"
  }
  if (now.stage === "listening") {
    if (now.problem) return "retry"
    throw new VisioAnswer("I’m still listening to your song. It takes a minute or two.")
  }
  if (now.stage === "lyrics") return "plan"
  const next = nextButton(stage)?.dataset.musicAction as MusicStep | undefined
  if (next) return next
  const exported = musicFilm()?.export
  if (exported === "done") throw new VisioAnswer("Your music video is finished. Press play to watch it, or tap Download.")
  throw new VisioAnswer(exported === "working" ? "I’m still joining your shots." : now.working ? "It’s still being made. I’ll be able to carry on when it’s done." : "There’s nothing to do right now. Tap a shot to change it.")
}

async function pickShot(stage: Stage, now: MusicState, asked: number | null) {
  if (now.stage !== "shots") throw new VisioProblem("There are no shots yet. Say “next” to carry on with this video.")
  const n = asked === -1 ? now.shots.length : asked ?? musicFilm()?.picked ?? 1
  const shot = now.shots[n - 1]
  if (!shot) throw new VisioProblem(`This video has ${plural(now.shots.length, "shot")}. Which one do you mean?`)
  if (shot.working) throw new VisioProblem(`Shot ${n} is still being made. Try again when it’s done.`)
  await stage.press(await stage.find(`${studio} button[data-music-shot="${n}"]`))
  await stage.find(`${studio} [data-music-tools="${n}"]`)
  return shot
}

async function newVideo(stage: Stage, command: Extract<MusicCommand, { kind: "music_video" }>, now: MusicState, tell: Tell): Promise<Prepared> {
  if (now.stage === "lyrics") throw new VisioProblem("You’re checking the words of another video. Finish that, or tap “All music videos” first.")
  if (now.stage !== "start") {
    // Everything so far is saved, so leaving it loses nothing.
    await stage.press(await stage.find(`${studio} button[data-music-close]`))
    for (let i = 0; i < 40 && !musicForm(); i++) { await stage.ready(); await new Promise((r) => setTimeout(r, 100)) }
  }
  if (!musicForm()) throw new VisioProblem("Music Video is still opening. Try again in a moment.")
  if (command.prompt.length > 600) throw new VisioProblem("Please shorten your idea to 600 characters.")
  const done: string[] = []
  if (command.prompt) {
    const field = () => stage.look(`${studio} textarea[data-music-idea]`) as HTMLTextAreaElement | null
    if (!field()) await stage.press(await stage.find(`${studio} button[data-music-more]`))
    const input = await stage.find(`${studio} textarea[data-music-idea]`) as HTMLTextAreaElement
    if (input.value.trim() && input.value !== command.prompt) throw new VisioProblem("There’s already an idea on the page. Clear it first if you want to replace it.")
    if (!input.value) await stage.type(input, command.prompt)
    done.push("added your idea")
  }
  if (command.look) {
    const tile = await stage.find(`${studio} button[data-music-look="${command.look}"]`)
    if (tile.getAttribute("aria-checked") !== "true") await stage.press(tile)
    done.push(`picked the ${MUSIC_STYLES.find((s) => s.id === command.look)!.label} look`)
  }
  const fits = command.seconds !== null && command.seconds >= MIN_SONG_SECONDS && command.seconds <= MAX_SONG_SECONDS
  if (command.seconds !== null && fits) { musicForm()?.setLength(command.seconds); done.push(command.seconds === MAX_SONG_SECONDS ? "set it to the full song" : `set it to ${lengthLabel(command.seconds)}`) }
  if (command.shape) { musicForm()?.setShape(command.shape); done.push(`made it ${MUSIC_SHAPES.find((s) => s.id === command.shape)!.label.toLowerCase()}`) }
  if (command.mode) { musicForm()?.setMode(command.mode); done.push(command.mode === "mix" ? "mixed singing and scenes" : `chosen ${MUSIC_MODES.find((m) => m.id === command.mode)!.label.toLowerCase()} for the singer`) }
  // It's a free draft, so it stays on the page whatever is said next.
  stage.keep()
  const did = done.length ? `I’ve ${done.length > 1 ? `${done.slice(0, -1).join(", ")} and ${done.at(-1)}` : done[0]}.` : "Let’s make a music video."
  await stage.wait(60)
  const ready = musicForm()
  const length = command.seconds !== null && !fits ? ` I can use from ${MIN_SONG_SECONDS} seconds to ${MAX_SONG_SECONDS / 60} minutes of a song, so I left the length alone.`
    : ready?.song && command.seconds !== null && command.seconds < MAX_SONG_SECONDS && ready.length < command.seconds ? ` Your song is shorter than that, so I’m using ${ready.length} seconds.` : ""
  if (!ready?.song) throw new VisioAnswer(`${did}${length} Now add your song${ready?.singer ? "" : " and a photo of the singer"}, tick the permission box, then say “start”.`)
  if (!ready.agreed) throw new VisioAnswer(`${did}${length} Tick the permission box, then say “start”.`)
  const next = await runStep(stage, "start", tell)
  return { ...next, question: `${did}${length} ${next.question}` }
}

/** Cutting lives in Advanced, which shows the same video. */
async function openAdvanced(stage: Stage, on = true) {
  const button = stage.look(`${studio} button[data-music-mode="${on ? "advanced" : "quick"}"]`) as HTMLButtonElement | null
  if (button && button.getAttribute("aria-checked") !== "true") { await stage.press(button); await stage.wait(60) }
  return Boolean(button)
}

/** One change to where a shot starts or ends. Free, but asked first: it can mean filming a shot again. */
async function cutShot(stage: Stage, now: MusicState, action: MusicCut, asked: number | null): Promise<Prepared> {
  if (now.stage === "shots") await openAdvanced(stage)
  const shot = await pickShot(stage, now, asked)
  const trims = action === "shorter" ? ["end earlier", "start later"] : ["end later", "start earlier"]
  const find = () => {
    if (action === "split" || action === "join") return actionButton(stage, action)
    const all = trims.map((t) => stage.look(`${studio} button[data-music-trim="${t}"]`) as HTMLButtonElement | null)
    return all.find((b) => b && !b.disabled) ?? null
  }
  const button = find()
  if (!button || button.disabled) throw new VisioAnswer(action === "split" ? `Shot ${shot.n} is too short to split. Each half needs at least 3 seconds.` : action === "join" ? `Shot ${shot.n} can’t be joined. Together they’d be longer than 10 seconds.` : `Shot ${shot.n} can’t get any ${action} without cutting into a word or breaking the 3 to 10 second limit.`)
  const before = now.cuts
  return confirmPress(stage, find, (b) => action === "split" ? `Split shot ${shot.n} at ${b.dataset.at}? It’s free, and the second half will need its own picture.`
    : action === "join" ? `Join shot ${shot.n} with shot ${b.dataset.with}? It’s free, and it keeps the earlier picture.` : `Make shot ${shot.n} a little ${action}? It’s free.${shot.filmed ? " A filmed shot that gets longer has to be filmed again." : ""}`, async (_, alerts) => {
    const outcome = await awaitOutcome(stage, { before: alerts, timeoutMs: 30_000, done: () => { const cuts = musicState()?.cuts; return cuts !== undefined && cuts !== before } })
    return outcomeLine(outcome, `${action === "split" ? `I split shot ${shot.n}` : action === "join" ? "They’re one shot now" : `Shot ${shot.n} is a little ${action}`}. Say “undo” to take it back.`)
  })
}

/** Every Music Video request. Paid steps come back as a question; nothing is pressed until the yes. */
export async function prepareMusic(stage: Stage, command: MusicCommand, openMusic: () => void, tell: Tell): Promise<Prepared> {
  const now = await openStudio(stage, openMusic)
  if (command.kind === "music_video") return newVideo(stage, command, now, tell)
  // They went back a step, so the button that was asked for isn't on the page.
  const forward = stage.look(`${studio} button[data-music-forward]`)
  if (forward) throw new VisioProblem(`You’re back on an earlier step. Press “${forward.textContent?.trim()}” first, then ask me again.`)
  if (command.kind === "music_shot") {
    if (command.action === "split" || command.action === "join" || command.action === "shorter" || command.action === "longer") return cutShot(stage, now, command.action, command.shot)
    const shot = await pickShot(stage, now, command.shot)
    if (command.action === "refilm") {
      const first = !shot.filmed
      if (first && !actionButton(stage, "filmone")) throw new VisioProblem(`Shot ${shot.n} isn’t ready to film. Say “next” to carry on.`)
      return confirmPress(stage, () => actionButton(stage, first ? "filmone" : "refilm"), (button) => {
        const units = amount(button, "units", first ? 1 : 0)
        if (first) return `Film only shot ${shot.n} for ${plural(units, "unit")}?`
        return units ? `Film shot ${shot.n} again for ${plural(units, "unit")}?` : `Film shot ${shot.n} again? This one is free.`
      }, async (_, before) => {
        const outcome = await awaitOutcome(stage, { before, timeoutMs: 60_000, done: () => Boolean(musicState()?.working) })
        if (outcome.ok === true) follow(tell)
        return outcomeLine(outcome, `I’m filming shot ${shot.n}${first ? "" : " again"}. I’ll tell you when it’s ready.`)
      })
    }
    const sing = command.action === "sing"
    if (shot.sing === sing) throw new VisioAnswer(`Shot ${shot.n} is already a ${sing ? "singing shot" : "scene"}.`)
    if (sing && !now.hasSinger) throw new VisioProblem("This video has no singer, so every shot is a scene.")
    if (sing && !shot.lyric) throw new VisioProblem(`Nobody sings in shot ${shot.n}, so it has to be a scene.`)
    return confirmPress(stage, () => actionButton(stage, "switch"), () => `Turn shot ${shot.n} into a ${sing ? "singing shot" : "scene"}? Changing it is free, but it will need a new picture.`, async (_, before) => {
      const outcome = await awaitOutcome(stage, { before, timeoutMs: 30_000, done: () => musicState()?.shots[shot.n - 1]?.sing === sing })
      return outcomeLine(outcome, `Shot ${shot.n} is now a ${sing ? "singing shot" : "scene"}. Say “next” to carry on.`)
    })
  }
  if (command.step === "play") throw new VisioAnswer("Tap play on the big preview. I leave that to you so I don’t mistake the singing for a request.")
  if (command.step === "captions_on" || command.step === "captions_off") {
    const box = stage.look(`${studio} input[data-music-captions]`) as HTMLInputElement | null
    if (!box) throw new VisioAnswer("You can choose whether the lyrics show once every shot is filmed.")
    const on = command.step === "captions_on"
    if (box.checked !== on) await stage.press(box)
    throw new VisioAnswer(`The lyrics will ${on ? "show" : "stay off"} on screen. Say “finish my video” to make it.`)
  }
  if (command.step === "advanced" || command.step === "quick") {
    const on = command.step === "advanced"
    if (!(await openAdvanced(stage, on))) throw new VisioAnswer("Add your song first. Once I’ve listened to it, you can switch to Advanced.")
    throw new VisioAnswer(on ? "This is Advanced. You can trim, split and join shots, and hear the vocals on their own." : "Back to Quick.")
  }
  if (command.step === "undo") {
    if (now.stage === "shots") await openAdvanced(stage)
    if (!actionButton(stage, "undo")) throw new VisioAnswer("There’s nothing to undo.")
    const cuts = now.cuts
    return confirmPress(stage, () => actionButton(stage, "undo"), () => "Undo your last change to the shots? It’s free.", async (_, before) => {
      const outcome = await awaitOutcome(stage, { before, timeoutMs: 30_000, done: () => { const after = musicState()?.cuts; return after !== undefined && after !== cuts } })
      return outcomeLine(outcome, "Done. Your shots are back to how they were.")
    })
  }
  const next = currentStep(stage, now)
  const wanted = command.step === "next" ? next : command.step
  if (wanted !== next) throw new VisioAnswer(`Not yet. The next step is to say “${SAY[next]}”.`)
  return runStep(stage, wanted, tell)
}

/** "In shot three, make it rain": one change to one picture, for one picture generation. */
export async function prepareMusicRevision(stage: Stage, command: { note: string; shot: number | null }, tell: Tell): Promise<Prepared> {
  const now = musicState()
  if (!now) throw new VisioProblem("Open your music video first.")
  const note = command.note.trim()
  if (note.length > 300) throw new VisioProblem("Please describe the change in fewer words.")
  const shot = await pickShot(stage, now, command.shot)
  if (!shot.hasPicture) throw new VisioProblem(`Shot ${shot.n} has no picture to change yet.`)
  const tools = `${studio} [data-music-tools="${shot.n}"]`
  const input = await stage.find(`${tools} input[data-music-note]`) as HTMLInputElement
  if (input.value.trim()) throw new VisioProblem("There’s already a change typed in. Clear it first.")
  await stage.type(input, note)
  await stage.find(`${tools} button[data-music-action=change]`)
  return confirmPress(stage, () => (input.isConnected && input.value === note ? stage.look(`${tools} button[data-music-action=change]`) as HTMLButtonElement | null : null),
    () => `Change shot ${shot.n}: “${note}”? That uses 1 picture generation.${shot.filmed ? " The shot will need filming again after." : ""}`,
    async (_, before) => {
      const outcome = await awaitOutcome(stage, { before, timeoutMs: 60_000, done: () => Boolean(musicState()?.shots[shot.n - 1]?.working) })
      if (outcome.ok === true) follow(tell)
      return outcomeLine(outcome, `I’m changing shot ${shot.n}. I’ll tell you when the new picture is ready.`)
    })
}
