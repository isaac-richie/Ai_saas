import { productionForms, pressFilmPlan } from "../fast-video/production-form"
import { VisioProblem } from "./VisioAgent"
import type { Stage } from "./stage"

const fields = { ugc: "#ugc-brief", motion_ad: "#motion-brief", film: "#production-brief" }
const changed = "The draft or settings changed. Please ask again."

export async function prepareProduction(
  stage: Stage,
  command: { kind: "ugc" | "motion_ad" | "film"; prompt: string; count?: number },
  openCreate: () => void,
): Promise<{ question: string; submit: () => Promise<{ line: string }> }> {
  const { kind } = command
  if (command.count !== undefined && (!Number.isInteger(command.count) || command.count < 2 || command.count > 5)) {
    throw new VisioProblem("Choose between two and five ads for a campaign.")
  }
  const prompt = command.prompt.trim()
  const max = kind === "motion_ad" ? 2000 : 50000
  if (prompt.length < 8 || prompt.length > max) throw new VisioProblem(`Use a brief between 8 and ${max} characters.`)
  const tab = `[role="tab"][aria-controls="create-panel-${kind === "film" ? "film" : "quick"}"]`
  await stage.ready()
  if (!stage.look(tab)) openCreate()
  const mode = await stage.find(tab)
  if (mode.getAttribute("aria-selected") !== "true") await stage.press(mode)
  if (kind === "film") {
    let brief: HTMLElement
    try { brief = await stage.find('[data-film-brief="true"]') }
    catch {
      await stage.ready()
      throw new VisioProblem("I couldn’t load your saved films. Sign in or reload Longer film and try again.")
    }
    if (!stage.look(fields.film)) await stage.press(brief)
  } else {
    if (!stage.look("#ads-ugc")) await stage.press(await stage.find('[aria-label="Create view"] button', "Ads & UGC"))
    const card = `details[data-production="${kind}"]`
    await stage.find("#ads-ugc")
    if (!stage.look(card)) throw new VisioProblem("This ad tool isn't available here.")
    if (!stage.look(card + "[open]")) await stage.press(await stage.find(card + " > summary"))
  }

  const field = await stage.find(fields[kind]) as HTMLTextAreaElement
  const selector = `button[data-plan="${kind}"]`
  const button = await stage.find(selector) as HTMLButtonElement
  const draft = productionForms.get(button)
  if (!draft?.available || draft.brief || field.value) {
    throw new VisioProblem("Open a blank brief without references first. I left your draft alone.")
  }
  const originalCount = draft.count
  const count = command.count ?? originalCount
  const context = JSON.stringify(draft.context)
  const url = location.href
  function matches(value: string) {
    const current = productionForms.get(button)
    return current?.available && current.count === (value ? count : originalCount) && current.brief === value && field.value === value && !field.disabled && !field.readOnly
      && location.href === url && stage.look(fields[kind]) === field && stage.look(selector) === button
      && JSON.stringify(current.context) === context
  }

  let submitted = false
  // Check again after cursor movement, then update the controlled field in one step.
  await stage.press(field, () => {
    if (!matches("")) throw new VisioProblem(changed)
    stage.onCancel(() => {
      if (submitted || !matches(prompt)) return
      draft.write("")
      if (originalCount !== undefined && count !== originalCount) draft.setCount?.(originalCount)
    })
    if (count !== undefined && count !== originalCount) draft.setCount?.(count)
    draft.write(prompt)
  })
  if (!matches(prompt) || button.disabled) throw new VisioProblem(changed)

  let used = false
  return {
    question: `${productionForms.get(button)!.action}? This only requests a plan for review. No video will be generated.`,
    async submit() {
      if (used) throw new VisioProblem(changed)
      used = true
      await stage.press(button, () => {
        if (!matches(prompt) || button.disabled) throw new VisioProblem(changed)
        submitted = true
        if (kind === "film") pressFilmPlan(button)
        else button.click()
      })
      return { line: "I requested planning. Check the form for progress or errors." }
    },
  }
}
