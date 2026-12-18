import { VisioProblem } from "./VisioAgent"
import type { Stage } from "./stage"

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
