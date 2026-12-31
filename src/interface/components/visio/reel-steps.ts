import { VisioAnswer, VisioProblem } from "./VisioAgent"
import { forgetCastMember, forgetPronunciation, getCreativeMemory, rememberPronunciation } from "@/core/actions/creative-memory"
import { announceMemory } from "./memory-events"
import { startVisioBudget } from "@/core/actions/visio-jobs"
import { checkShotChange } from "@/core/actions/visio-look"
import { reelJobQuestion } from "@/core/services/visio/job"
import type { Stage } from "./stage"
import type { ReelJobState } from "@/core/services/visio/job"
import type { VisioCommand } from "@/core/services/visio/command"

type Step = "cast" | "stills" | "clips" | "export"
// Only a voice-started batch pauses for a separate export confirmation.
const voiceStarts = new WeakSet<HTMLElement>()
export function isVoiceAnimation(button: HTMLElement) { return voiceStarts.has(button) }

const studio = "[data-testid=reel-studio]"
const changed = "The reel or its cost changed. Review it and ask again."

function count(value: string | undefined, minimum = 1) {
  const n = Number(value)
  if (!value?.trim() || !Number.isSafeInteger(n) || n < minimum) throw new VisioProblem("I couldn’t verify the generation cost.")
  return n
}

function confirmation(step: Step, data: DOMStringMap) {
  if (step === "export") return "Export this reel now? This uses no additional image or video units."
  if (step === "clips") {
    const clips = count(data.clips), units = count(data.units)
    return `Approve all stills and animate ${clips} clip${clips === 1 ? "" : "s"} for ${units} video unit${units === 1 ? "" : "s"}? I’ll stop before export.`
  }
  const images = count(data.images, step === "cast" ? 1 : 0)
  const cost = `${images} image${images === 1 ? "" : "s"}`
  return step === "cast"
    ? `Approve the plan and make the cast portraits using ${cost}?`
    : `Approve the plan and any cast portraits and prepare the stills using ${cost} from your allowance?`
}

const lines = {
  cast: "Cast requested. Review the portraits before making stills.",
  stills: "Stills requested. Review them before animating.",
  clips: "Animation requested. Export needs separate confirmation.",
  export: "Export requested. Check Reels for progress.",
}

export async function prepareReelStep(
  stage: Stage, command: { kind: "reel_step"; step: Step }, openReels: () => void,
): Promise<{ question: string; submit: () => Promise<{ line: string }> }> {
  await stage.ready()
  if (location.pathname.startsWith("/dashboard/editor")) throw new VisioProblem("Open Reels first to continue your reel.")
  if (!stage.look(studio)) openReels()
  const root = await stage.find(studio)
  const path = location.href
  const { step } = command
  const selector = `${studio} button[data-reel-action="${step}"]`
  const button = stage.look(selector) as HTMLButtonElement | null
  if (!button || button.disabled || root.dataset.reelReady !== "true" || !root.contains(button)) {
    throw new VisioProblem(`The ${step} step isn’t available. Check the current step in Reels first.`)
  }
  const question = confirmation(step, button.dataset)
  function check() {
    if (location.href !== path || stage.look(studio) !== root || root.dataset.reelReady !== "true" ||
        !button || stage.look(selector) !== button || !root.contains(button) || button.disabled ||
        confirmation(step, button.dataset) !== question) throw new VisioProblem(changed)
  }
  await stage.moveTo(button)
  check()
  let used = false
  return {
    question,
    async submit() {
      if (used) throw new VisioProblem("This confirmation was already used.")
      used = true
      await stage.ready()
      check()
      await stage.press(button, target => {
        check()
        if (step === "clips") voiceStarts.add(target)
        try { target.click() } finally { voiceStarts.delete(target) }
      })
      return { line: lines[step] }
    },
  }
}

// ── Point and speak: one change to one shot ──────────────────────────────────────────────────────

/** What the Reels page lets Visio do, kept off the page markup. */
export type ReelDriver = {
  stillUrl: (index: number) => string | null
  revise: (index: number, note: string) => boolean
  /** Saves cast members (null: everyone with a portrait) to Visio's memory; returns what to say. */
  remember: (name: string | null) => Promise<string>
  /** What finishing the reel still takes; null without a plan. */
  jobState: () => ReelJobState | null
  /** Starts finishing the reel within a server-side budget. False if it can't start now. */
  startJob: (budget: { id: string; max: number }) => boolean
}
export const reelDrivers = new WeakMap<HTMLElement, ReelDriver>()

/** Whether the reel on screen is at the point where single shots can be changed, and which is picked. */
export function reelRevisionContext(): { shots: number; picked: number } | null {
  const root = document.querySelector<HTMLElement>(`${studio}[data-revisable="true"]`)
  if (!root || !reelDrivers.has(root)) return null
  return { shots: root.querySelectorAll("[data-shot]").length, picked: Number(root.dataset.picked) || 1 }
}

/** A change Visio asked about ("which note?"); the next answer about the same reel completes it. */
let asked: { root: HTMLElement; shot: number; note: string; at: number } | null = null

/** Joins a short answer ("the one on the table") onto the change it answers. */
export function withAnswer(note: string, answer: string) {
  return `${note.replace(/[.!?\s]+$/, "")} (${answer.replace(/[.!?\s]+$/, "")}).`
}

export async function prepareRevision(
  stage: Stage, command: { kind: "revise"; note: string; shot: number | null }, openReels: () => void,
): Promise<{ question: string; submit: () => Promise<{ line: string }> }> {
  await stage.ready()
  if (location.pathname.startsWith("/dashboard/editor")) throw new VisioProblem("To change a shot in a reel, open Reels first.")
  if (!stage.look(studio)) openReels()
  const root = await stage.find(studio)
  const found = reelDrivers.get(root)
  if (!found || root.dataset.revisable !== "true") {
    throw new VisioProblem("I can change single shots while you check the stills. Make the stills first, or use Redo on a shot after animating.")
  }
  const reviser = found
  const shots = root.querySelectorAll("[data-shot]").length
  // An answer to Visio's question finishes the earlier change instead of starting a new one.
  const answering = asked && asked.root === root && Date.now() - asked.at < 120_000 && command.shot === null ? asked : null
  asked = null
  const n = answering ? answering.shot : command.shot === -1 ? shots : command.shot ?? (Number(root.dataset.picked) || 1)
  if (!Number.isInteger(n) || n < 1 || n > shots) throw new VisioProblem(`This reel has ${shots} shots. Which one should I change?`)
  const note = answering ? withAnswer(answering.note, command.note.trim()) : command.note.trim()
  if (note.length > 400) throw new VisioProblem("Please describe the change in fewer words.")
  const frame = root.querySelector<HTMLElement>(`[data-shot="${n}"]`)
  const url = reviser.stillUrl(n - 1)
  if (!frame || !url) throw new VisioProblem(`Shot ${n} isn’t ready to change yet. Wait for its still, then ask again.`)
  const path = location.href
  function check() {
    if (location.href !== path || stage.look(studio) !== root || root.dataset.revisable !== "true" ||
        reelDrivers.get(root) !== reviser || reviser.stillUrl(n - 1) !== url) throw new VisioProblem(changed)
  }
  // Point at the shot so the person sees which one Visio means.
  await stage.press(frame)
  check()
  // Look at the still first: if the change could mean two things, ask rather than guess.
  if (!answering) {
    const look = await checkShotChange({ stillUrl: url, note }).catch(() => ({ clear: true, question: null }))
    check()
    if (!look.clear && look.question) {
      asked = { root, shot: n, note, at: Date.now() }
      throw new VisioProblem(`${look.question} Tell me which, and I’ll change shot ${n}.`)
    }
  }
  let used = false
  return {
    question: `Change shot ${n}: “${note}”? Everything else in the shot stays the same. It uses 1 image.`,
    async submit() {
      if (used) throw new VisioProblem("This confirmation was already used.")
      used = true
      await stage.ready()
      await stage.press(frame, () => {
        check()
        if (!reviser.revise(n - 1, note)) throw new VisioProblem(changed)
      })
      return { line: `Changing shot ${n}. The other shots stay as they are, and if this change fails, the earlier still comes back.` }
    },
  }
}

// ── Delegated job: finish the reel within a limit ─────────────────────────────────────────────────

async function openDriver(stage: Stage, openReels: () => void) {
  await stage.ready()
  if (location.pathname.startsWith("/dashboard/editor")) throw new VisioProblem("Open Reels first to work on your reel.")
  if (!stage.look(studio)) openReels()
  const root = await stage.find(studio)
  const driver = reelDrivers.get(root)
  if (!driver) throw new VisioProblem("Reels isn’t ready yet. Try again in a moment.")
  return { root, driver }
}

export async function prepareReelJob(
  stage: Stage, command: { kind: "reel_job"; limit: number | null }, openReels: () => void,
): Promise<{ question: string; submit: () => Promise<{ line: string }> }> {
  const { root, driver } = await openDriver(stage, openReels)
  const state = driver.jobState()
  if (!state) throw new VisioProblem("Plan a reel first, then I can finish it for you.")
  if (root.querySelector("[data-visio-job=running]")) throw new VisioProblem("I’m already finishing this reel. You can stop it in Reels.")
  const asked = reelJobQuestion(state, command.limit)
  if ("problem" in asked) throw new VisioProblem(asked.problem)
  const limit = command.limit!
  const before = JSON.stringify(state)
  const path = location.href
  function check() {
    if (location.href !== path || stage.look(studio) !== root || reelDrivers.get(root) !== driver || JSON.stringify(driver.jobState()) !== before) throw new VisioProblem(changed)
  }
  const next = root.querySelector<HTMLElement>("button[data-reel-action]")
  if (next) await stage.moveTo(next)
  check()
  let used = false
  return {
    question: asked.question,
    async submit() {
      if (used) throw new VisioProblem("This confirmation was already used.")
      used = true
      await stage.ready()
      check()
      const budget = await startVisioBudget(limit).catch(() => ({ error: "Couldn’t start the job. Check your connection." }))
      if (!("data" in budget) || !budget.data) throw new VisioProblem(budget.error ?? "Couldn’t start the job.")
      check()
      if (!driver.startJob(budget.data)) throw new VisioProblem(changed)
      if (state.review) return { line: "I’ll stop at the stills so you can review them before animation." }
      return { line: `On it. I’ll finish this reel within ${limit} units and stop if anything fails. You can watch or stop it in Reels.` }
    },
  }
}

// ── Memory: free, so Visio does it straight away ──────────────────────────────────────────────────

export async function runMemory(
  stage: Stage, command: Extract<VisioCommand, { kind: "memory" }>, openReels: () => void,
): Promise<never> {
  if (command.action === "pronounce") {
    const done = await rememberPronunciation({ word: command.name, as: command.as }).catch(() => ({ error: "Couldn’t reach my memory. Check your connection." }))
    if (!("data" in done)) throw new VisioProblem(done.error ?? "Couldn’t remember that.")
    announceMemory(done.data)
    throw new VisioAnswer(`Got it. I’ll say ${command.name} as “${command.as}” when I talk and in voiceovers. Captions keep the real spelling.`)
  }
  if (command.action === "unpronounce") {
    const done = await forgetPronunciation(command.name).catch(() => ({ error: "Couldn’t reach my memory. Check your connection." }))
    if (!("data" in done)) throw new VisioProblem(done.error ?? "Couldn’t forget that.")
    announceMemory(done.data)
    throw new VisioAnswer(`Okay, I’ll say ${command.name} the usual way again.`)
  }
  if (command.action === "list") {
    const got = await getCreativeMemory().catch(() => ({ error: "Couldn’t reach my memory. Check your connection." }))
    if (!("data" in got) || !got.data) throw new VisioProblem(got.error ?? "Couldn’t read my memory.")
    const names = got.data.cast.map((c) => c.name)
    const and = (items: string[]) => items.length === 1 ? items[0] : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`
    const parts = [
      names.length ? `I remember ${and(names)}. Name them in a new reel, or pick them as a saved character in UGC.` : "I don’t remember any cast yet. On a reel’s cast, say “remember this cast”.",
      got.data.say.length ? `I say ${and(got.data.say.slice(0, 5).map((p) => `${p.word} as “${p.as}”`))}.` : "",
      got.data.captions === false ? "New reels start without captions." : "",
    ]
    throw new VisioAnswer(parts.filter(Boolean).join(" "))
  }
  if (command.action === "forget") {
    const done = await forgetCastMember(command.name).catch(() => ({ error: "Couldn’t reach my memory. Check your connection." }))
    if (!("data" in done)) throw new VisioProblem(done.error ?? "Couldn’t forget that.")
    announceMemory(done.data)
    throw new VisioAnswer(`I’ve forgotten ${command.name}.`)
  }
  const { root, driver } = await openDriver(stage, openReels)
  const button = command.name
    ? [...root.querySelectorAll<HTMLButtonElement>("button[data-remember]")].find((b) => b.dataset.remember?.toLowerCase() === command.name!.toLowerCase())
    : root.querySelector<HTMLButtonElement>("button[data-remember]")
  if (button) await stage.moveTo(button)
  const line = await driver.remember(command.name)
  if (!line.startsWith("I'll remember")) throw new VisioProblem(line)
  throw new VisioAnswer(line.replace("I'll", "I’ll"))
}
