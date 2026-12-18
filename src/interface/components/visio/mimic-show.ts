import { VisioProblem } from "./VisioAgent"
import type { Stage } from "./stage"

const studio = '[data-testid="mimic-studio"]'
const direction = "textarea[data-mimic-direction]"

export async function prepareMimic(
  stage: Stage,
  command: { kind: "mimic"; prompt: string },
  openMimic: () => void,
): Promise<{ question: string; submit: () => Promise<{ line: string }> }> {
  if (!stage.look(studio)) openMimic()
  const root = await stage.find(studio)
  const field = root.querySelector<HTMLTextAreaElement>(direction)
  if (!field) throw new VisioProblem("Record, upload or select a source video in Mimic, then ask again.")
  const prompt = command.prompt.trim()
  if (!prompt) throw new VisioProblem("Describe what to change or keep in this take.")
  const take = field.dataset.mimicDirection
  const url = location.href
  function check() {
    if (!take || location.href !== url || !field?.isConnected || root.querySelector(direction) !== field ||
        field.dataset.mimicDirection !== take || field.matches(":disabled") || field.readOnly) {
      throw new VisioProblem("Select an editable Mimic take and ask again.")
    }
    if (field.value) throw new VisioProblem("This take already has directions. Clear them first if you want to replace them.")
    if (prompt.length > field.maxLength) throw new VisioProblem(`Shorten your direction to ${field.maxLength} characters.`)
  }
  check()
  await stage.moveTo(field)
  check()
  let used = false
  return {
    question: "Add this direction to the selected Mimic draft? You’ll still need to confirm rights and approve the cost yourself.",
    async submit() {
      if (used) throw new VisioProblem("Please ask again.")
      used = true
      await stage.press(field, () => {
        // Check after cursor travel and write in one step so a concurrent edit always wins.
        check()
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, prompt)
        field.dispatchEvent(new Event("input", { bubbles: true }))
      })
      if (!field.isConnected || field.value !== prompt) throw new VisioProblem("Check your current Mimic draft before continuing.")
      return { line: "Direction added. Review the call sheet, confirm your rights and check the cost before choosing Generate." }
    },
  }
}
