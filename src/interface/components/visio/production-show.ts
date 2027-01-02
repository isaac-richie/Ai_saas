import { consumeCreateShortcut } from "@/core/config/studio-navigation"
import { productionForms, pressFilmPlan } from "../fast-video/production-form"
import { VisioProblem } from "./VisioAgent"
import type { Stage } from "./stage"
import { ugcBudget } from "./budget-hooks"
import { startVisioBudget } from "@/core/actions/visio-jobs"
import { MAX_JOB_UNITS } from "@/core/services/visio/job"
import { awaitOutcome, pageAlerts } from "./outcome"

const fields = { ugc: "#ugc-brief", motion_ad: "#motion-brief", film: "#production-brief" }
const changed = "The draft or settings changed. Please ask again."

export async function prepareProduction(
  stage: Stage,
  command: { kind: "ugc" | "motion_ad" | "film"; prompt: string; count?: number; limit?: number; seconds?: number; ratio?: string; model?: string },
  openCreate: (ads?: boolean) => void,
): Promise<{ question: string; submit: () => Promise<{ line: string }> }> {
  const { kind } = command
  if (command.count !== undefined && (!Number.isInteger(command.count) || command.count < 1 || command.count > 5)) {
    throw new VisioProblem("I can make one to five ads at a time.")
  }
  const { limit } = command
  if (limit !== undefined && (kind !== "ugc" || !Number.isInteger(limit) || limit < 1 || limit > MAX_JOB_UNITS)) {
    throw new VisioProblem(kind !== "ugc" ? "I can keep to a unit limit for reels and UGC ads." : `Give me a limit between 1 and ${MAX_JOB_UNITS} units.`)
  }
  const spoken = command.prompt.trim()
  // "Nike" says enough for an ad; the form only wants a slightly longer brief.
  const prompt = kind !== "film" && spoken.length >= 2 && spoken.length < 8 ? `An ad for ${spoken}` : spoken
  const max = kind === "motion_ad" ? 2000 : 50000
  if (prompt.length < 8) {
    const what = kind === "film" ? "film" : kind === "motion_ad" ? "motion ad" : "ad"
    throw new VisioProblem(`Tell me a little more about the ${what}: who it’s for and what to show. For example, “a UGC ad for my ceramic mug, a young woman showing it keeps coffee hot”.`)
  }
  if (prompt.length > max) throw new VisioProblem(`That brief is too long. Keep it under ${max.toLocaleString("en")} characters.`)
  const tab = `[role="tab"][aria-controls="create-panel-${kind === "film" ? "film" : "quick"}"]`
  await stage.ready()
  if (!stage.look(tab)) openCreate(kind !== "film")
  // The unified tab bar can open Ads directly, without first switching to Quick video.
  // On Home the tab does not exist until the route mounts. Resolve Ads after that wait.
  // A cold navigation can take longer than a control appearing on an open page.
  // Wait for the actual tab, then use the already mounted form if it is ready.
  const waitFor = async (selector: string, label: string, timeout = 6000) => {
    try { return await stage.find(selector, undefined, timeout) }
    catch {
      await stage.ready() // preserve cancellation
      throw new VisioProblem(`I couldn’t open ${label}. Your request is still here. Wait for Create to load and try again.`)
    }
  }
  const mounted = await waitFor(tab, "Create", 15000)
  const mode = (kind !== "film" && stage.look("#create-tab-ads")) || mounted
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
    if (!stage.look("#create-tab-ads") && !stage.look("#ads-ugc")) await stage.press(await stage.find('[aria-label="Create view"] button', "Ads & UGC"))
    const card = `details[data-production="${kind}"]`
    await waitFor("#ads-ugc", "Ads & UGC")
    if (!stage.look(card)) throw new VisioProblem("This ad tool isn't available here.")
    if (!stage.look(card + "[open]")) await stage.press(await stage.find(card + " > summary"))
  }

  const field = await waitFor(fields[kind], "the brief") as HTMLTextAreaElement
  const selector = `button[data-plan="${kind}"]`
  const button = await waitFor(selector, "the planning controls") as HTMLButtonElement
  let draft = productionForms.get(button)
  // Finished ads that are saved don't stand in the way of the next one.
  let submitted = false
  let startedFresh = false
  if (draft && !draft.available && draft.fresh) {
    await stage.moveTo(button)
    const bringBack = draft.fresh()
    startedFresh = true
    // First in line, so a no or a stop at any point brings the last ads back, unless the form was used since.
    stage.onCancel(() => {
      const now = productionForms.get(button)
      if (!submitted && now?.available && (now.brief === "" || now.brief === prompt)) bringBack()
    })
    await stage.wait(60)
    draft = productionForms.get(button)
    if (!draft?.available) throw new VisioProblem(changed)
  }
  const form = kind === "ugc" ? "UGC form" : kind === "motion_ad" ? "motion ad form" : "film brief"
  if (!draft?.available) {
    throw new VisioProblem(kind === "film"
      ? "The film brief has reference files attached or is busy. Finish it on the page or clear it, then ask me again. I left it alone."
      : `The ${form} already has a plan, ads or reference photos in progress. Finish or clear them on the page, then ask me again. I left it alone.`)
  }
  // An old brief left in the box is replaced, and put back if the person says no.
  const old = draft.brief
  if (field.value !== old) throw new VisioProblem(changed)
  const originalCount = draft.count
  const write = draft.write, setCount = draft.setCount, setSettings = draft.setSettings
  const originalSettings = draft.settings
  const wanted = { seconds: command.seconds, ratio: command.ratio, model: command.model }
  const asked = wanted.seconds || wanted.ratio || wanted.model ? draft.fit?.(wanted) : undefined
  const settings = asked ? asked.settings : originalSettings
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
  const count = command.count ?? originalCount
  const context = JSON.stringify(draft.context)
  const url = location.href
  // FastVideoStudio consumes ?mode=ads after restoring drafts, sometimes between
  // our write and the next React commit. Only that exact transition is safe.
  const afterShortcut = kind !== "film" && url.includes("mode=ads")
    ? consumeCreateShortcut(url, "ads")?.href : undefined
  function matches(value: string, original = false) {
    const current = productionForms.get(button)
    return current?.available && current.count === (original ? originalCount : count) && current.brief === value && field.value === value && !field.disabled && !field.readOnly
      && (location.href === url || location.href === afterShortcut) && stage.look(fields[kind]) === field && stage.look(selector) === button
      && JSON.stringify(current.context) === context && same(current.settings, original ? originalSettings : settings)
  }

  // Check again after cursor movement, then update the controlled field in one step.
  await stage.press(field, () => {
    if (!matches(old, true)) throw new VisioProblem(changed)
    stage.onCancel(() => {
      if (submitted || !matches(prompt)) return
      if (startedFresh) return
      write(old)
      if (originalCount !== undefined && count !== originalCount) setCount?.(originalCount)
      if (!same(settings, originalSettings)) setSettings?.(originalSettings)
    })
    if (count !== undefined && count !== originalCount) setCount?.(count)
    if (!same(settings, originalSettings)) setSettings?.(settings)
    write(prompt)
  })
  if (!matches(prompt) || button.disabled) throw new VisioProblem(changed)

  let used = false
  const replaced = old.trim() && old.trim() !== prompt
    ? `I replaced the old brief, “${old.trim().length > 60 ? old.trim().slice(0, 57).trimEnd() + "…" : old.trim()}”. Say no and I’ll put it back. `
    : ""
  const saved = startedFresh ? "Your last ads are saved under Recent ad sets. " : ""
  const planQuestion = `${saved}${replaced}${asked?.note ? `${asked.note} ` : ""}${productionForms.get(button)!.action}?`
  return {
    question: limit
      ? `${planQuestion} Once it’s planned, I’ll generate the ads straight away if they cost ${limit} ${limit === 1 ? "unit" : "units"} or less, and stop before generating if they cost more.`
      : `${planQuestion} This only requests a plan for review. No video will be generated.`,
    async submit() {
      if (used) throw new VisioProblem(changed)
      used = true
      const before = pageAlerts()
      const filmBefore = document.querySelector<HTMLElement>("[data-film-desk]")?.dataset.filmId ?? ""
      await stage.press(button, () => {
        if (!matches(prompt) || button.disabled) throw new VisioProblem(changed)
        submitted = true
        if (kind === "film") pressFilmPlan(button)
        else button.click()
      })
      if (kind === "film") return followFilm(stage, before, filmBefore)
      return followAds(stage, kind, before, limit)
    },
  }
}

/** After the film brief was sent: wait for the crew's plan, or say why it stopped. */
async function followFilm(stage: Stage, before: Set<string>, filmBefore: string): Promise<{ line: string }> {
  const desk = () => document.querySelector<HTMLElement>("[data-film-desk]")
  const fresh = () => { const id = desk()?.dataset.filmId; return id && id !== filmBefore ? desk()! : null }
  const outcome = await awaitOutcome(stage, {
    before, timeoutMs: 8 * 60_000, every: 1500,
    done: () => { const d = fresh(); return d?.dataset.filmStatus === "awaiting_approval" || d?.dataset.filmStatus === "approved" },
    failed: () => fresh()?.dataset.filmPaused ? "The crew paused at a saved checkpoint. Select Resume crew to continue; nothing planned so far is lost." : null,
  })
  if (outcome.ok === true) return { line: "The crew has planned your film. Review the shots, then say “approve direction” when you’re happy." }
  if (outcome.ok === false) return { line: `Planning stopped: ${outcome.reason}` }
  return { line: "The crew is still planning. It keeps going if you leave; the shots will be here to review." }
}

/** After an ad plan was requested: wait for it, then (with a limit) generate the ads if they fit. */
async function followAds(stage: Stage, kind: "ugc" | "motion_ad", before: Set<string>, limit?: number): Promise<{ line: string }> {
  const selector = kind === "ugc" ? 'button[data-visio-action="ugc_generate"]' : 'button[data-visio-action="motion_preview"]'
  const ready = () => { const b = stage.look(selector) as HTMLButtonElement | null; return b && !b.disabled && (kind !== "ugc" || Number(b.dataset.units) > 0) ? b : null }
  // The plan button shows "busy" while planning. Once it's done with no ads to generate, the plan failed.
  const plan = () => stage.look(`button[data-plan="${kind}"]`)
  let busySeen = false
  let idleSince = 0
  const stalled = () => {
    const busy = plan()?.getAttribute("aria-busy") === "true"
    if (busy) { busySeen = true; idleSince = 0; return null }
    if (!busySeen) return null
    idleSince ||= Date.now()
    return Date.now() - idleSince > 4000 ? "The plan didn’t come back. Check the page, then try again." : null
  }
  const outcome = await awaitOutcome(stage, { before, timeoutMs: 4 * 60_000, done: () => Boolean(ready()), failed: stalled })
  if (outcome.ok === false) return { line: `The plan didn’t work, so nothing was generated: ${outcome.reason}` }
  const generate = outcome.ok === true ? ready() : null
  if (!generate) return { line: limit ? "The plan isn’t ready yet, so I haven’t generated anything. When it is, say “generate ads”." : "Still planning. Review it here when it’s ready." }
  if (kind === "motion_ad") return { line: "Your motion ad is planned. Review it, then say “preview motion ad”." }
  if (!limit) return { line: `Your plan is ready. Making it uses ${generate.dataset.units} ${generate.dataset.units === "1" ? "unit" : "units"}. Check it, then say “generate ads”.` }
  return generateWithin(stage, limit, generate)
}

/** Generates the planned ads if they fit the limit. */
async function generateWithin(stage: Stage, limit: number, generate: HTMLButtonElement): Promise<{ line: string }> {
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
