import { productionForms, pressFilmPlan } from "../fast-video/production-form"
import { VisioProblem } from "./VisioAgent"
import type { Stage } from "./stage"
import { ugcBudget } from "./budget-hooks"
import { startVisioBudget } from "@/core/actions/visio-jobs"
import { MAX_JOB_UNITS } from "@/core/services/visio/job"

const fields = { ugc: "#ugc-brief", motion_ad: "#motion-brief", film: "#production-brief" }
const changed = "The draft or settings changed. Please ask again."

export async function prepareProduction(
  stage: Stage,
  command: { kind: "ugc" | "motion_ad" | "film"; prompt: string; count?: number; limit?: number },
  openCreate: () => void,
): Promise<{ question: string; submit: () => Promise<{ line: string }> }> {
  const { kind } = command
  if (command.count !== undefined && (!Number.isInteger(command.count) || command.count < 2 || command.count > 5)) {
    throw new VisioProblem("Choose between two and five ads for a campaign.")
  }
  const { limit } = command
  if (limit !== undefined && (kind !== "ugc" || !Number.isInteger(limit) || limit < 1 || limit > MAX_JOB_UNITS)) {
    throw new VisioProblem(kind !== "ugc" ? "I can keep to a unit limit for reels and UGC ads." : `Give me a limit between 1 and ${MAX_JOB_UNITS} units.`)
  }
  const prompt = command.prompt.trim()
  const max = kind === "motion_ad" ? 2000 : 50000
  if (prompt.length < 8) {
    const what = kind === "film" ? "film" : kind === "motion_ad" ? "motion ad" : "ad"
    throw new VisioProblem(`Tell me a little more about the ${what}: who it’s for and what to show. For example, “a UGC ad for my ceramic mug, a young woman showing it keeps coffee hot”.`)
  }
  if (prompt.length > max) throw new VisioProblem(`That brief is too long. Keep it under ${max.toLocaleString("en")} characters.`)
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
  const planQuestion = `${productionForms.get(button)!.action}?`
  return {
    question: limit
      ? `${planQuestion} Once it’s planned, I’ll generate the ads straight away if they cost ${limit} units or less, and stop before generating if they cost more.`
      : `${planQuestion} This only requests a plan for review. No video will be generated.`,
    async submit() {
      if (used) throw new VisioProblem(changed)
      used = true
      await stage.press(button, () => {
        if (!matches(prompt) || button.disabled) throw new VisioProblem(changed)
        submitted = true
        if (kind === "film") pressFilmPlan(button)
        else button.click()
      })
      if (!limit) return { line: "I requested planning. Check the form for progress or errors." }
      return generateWithin(stage, limit)
    },
  }
}

/** After a plan was requested: wait for it, then generate the ads if they fit the limit. */
async function generateWithin(stage: Stage, limit: number): Promise<{ line: string }> {
  const selector = 'button[data-visio-action="ugc_generate"]'
  const deadline = Date.now() + 4 * 60_000
  let generate: HTMLButtonElement | null = null
  while (Date.now() < deadline) {
    await stage.ready()
    const found = stage.look(selector) as HTMLButtonElement | null
    if (found && !found.disabled && Number(found.dataset.units) > 0) { generate = found; break }
    await new Promise((r) => setTimeout(r, 1000))
  }
  if (!generate) return { line: "The plan isn’t ready yet, so I haven’t generated anything. When it is, say “generate ads”." }
  const units = Number(generate.dataset.units)
  if (!Number.isSafeInteger(units) || units > limit) {
    return { line: `The ads are planned. They cost ${units} units, more than your limit of ${limit}, so I stopped before generating. Say “generate ads” to go ahead.` }
  }
  const hook = generate.querySelector<HTMLElement>("[data-ugc-budget]")
  const attach = hook && ugcBudget.get(hook)
  if (!attach) return { line: "The ads are planned, but I couldn’t attach your limit, so I didn’t generate them. Say “generate ads” to go ahead." }
  const budget = await startVisioBudget(limit).catch(() => ({ error: "Couldn’t start the job." }))
  if (!("data" in budget) || !budget.data) return { line: `The ads are planned, but ${budget.error ?? "the job couldn’t start"} Nothing was generated.` }
  await stage.press(generate, (target) => {
    if (target.matches(":disabled") || Number((target as HTMLButtonElement).dataset.units) !== units) throw new VisioProblem("The plan changed. Review it and ask again.")
    attach(budget.data!.id)
    target.click()
  })
  return { line: `Generating the ads for ${units} units, within your limit of ${limit}. I’ll never go past it.` }
}
