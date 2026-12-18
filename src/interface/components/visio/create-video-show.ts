import { quickSettings } from "../fast-video/production-form"
import { fastTrackUnitsForDuration } from "@/core/config/kie-video-models"
import { VisioProblem, type VisioShow } from "./VisioAgent"
import type { Stage } from "./stage"

/** Gets to the quick-video form from wherever the person left Create (longer film, ads, storyboard). */
async function openQuickForm(stage: Stage): Promise<HTMLTextAreaElement> {
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline) {
    await stage.ready()
    const prompt = stage.look("#fast-video-prompt")
    if (prompt) return prompt as HTMLTextAreaElement
    const quick = stage.look('[role="tab"][aria-controls="create-panel-quick"][aria-selected="false"]')
    const builder = stage.look('[aria-label="Create view"] button[aria-pressed="false"]', "Create")
    if (quick) await stage.press(quick)
    else if (builder) await stage.press(builder)
    else await stage.wait(120)
  }
  throw new Error("The Create form didn't open")
}

const changed = "The draft or settings changed. Please review them and ask again."
function guard(stage: Stage, prompt: HTMLTextAreaElement, text: string, bar: HTMLElement) {
  const url = location.href
  const settings = quickSettings.get(bar)
  return (button: HTMLElement) => {
    if (url !== location.href || stage.look("#fast-video-prompt") !== prompt || prompt.value !== text ||
        !settings || quickSettings.get(bar) !== settings || bar.dataset.busy !== "false" ||
        !bar.contains(button) || button.matches(":disabled") || !button.getClientRects().length) throw new VisioProblem(changed)
  }
}

export async function prepareImage(stage: Stage, text: string, openCreate: () => void) {
  if (!stage.look("#fast-video-prompt") && !stage.look('[aria-controls="create-panel-quick"]')) openCreate()
  const prompt = await openQuickForm(stage)
  if (prompt.value) throw new VisioProblem("Clear the current Create draft before making another image.")
  const toggle = stage.look(".workspace-generate-bar button", "Use the 4 steps")
  if (toggle) {
    await stage.press(toggle)
    stage.onCancel(() => stage.look(".workspace-generate-bar button", "Skip to video")?.click())
  }
  const button = stage.look(".workspace-generate-bar button", "Generate still")
  if (!button) throw new VisioProblem("Finish or dismiss the current still first.")
  await stage.type(prompt, text)
  const bar = await stage.find(".workspace-generate-bar")
  const check = guard(stage, prompt, text, bar)
  await stage.moveTo(button)
  check(button)
  let used = false
  return {
    question: `Generate one ${bar.dataset.shape} still${bar.dataset.look ? " in " + bar.dataset.look : ""} using one image unit?`,
    async submit() {
      if (used) throw new VisioProblem(changed)
      used = true
      await stage.press(button, () => {
        check(button)
        if (button.textContent?.trim() !== "Generate still") throw new VisioProblem(changed)
        button.click()
      })
      // Only say it started if Create actually started it; a refused or failed request ends quickly.
      let started = false
      for (let waited = 0; waited < 2500 && !started; waited += 100) {
        started = /Making your still/.test(button.textContent ?? "")
        if (!started) await new Promise((resolve) => setTimeout(resolve, 100))
      }
      if (!started) throw new VisioProblem("Create didn’t start the still. Check the message on the page.")
      return { line: "Your still is being made. Check it on Create before animating it." }
    },
  }
}

/** Visio's quick video: fills in the real Create page, asks, then presses the real button. */
export function createVideoShow({ openCreate, submit }: {
  openCreate: (link: HTMLElement) => void
  submit: (button: HTMLElement) => ReturnType<VisioShow["finish"]>
}): VisioShow {
  const pending = new WeakMap<Stage, (button: HTMLElement) => void>()
  return {
    async prepare(stage, command, narrate) {
      narrate("Opening Create…")
      if (!stage.look("#fast-video-prompt") && !stage.look('[aria-controls="create-panel-quick"]')) {
        const link = stage.look('[data-tour="nav-create"], a[href="/dashboard/fast-video"]')
        if (!link) throw new VisioProblem("Open Create first so I can prepare your video.")
        await stage.press(link, openCreate)
      }
      const prompt = await openQuickForm(stage)
      if (prompt.value) throw new VisioProblem("Clear the current Create draft first. I’ve left it untouched.")
      narrate("Writing your idea…")
      await stage.type(prompt, command.prompt)

      const length = (await stage.find("#fast-video-length")) as HTMLInputElement
      const seconds = Math.min(Number(length.max), Math.max(Number(length.min), command.seconds ?? 5))
      narrate(`Setting it to ${seconds} seconds…`)
      await stage.slide(length, seconds)

      const ratio = command.ratio ?? "16:9"
      narrate(`Choosing the ${ratio} shape…`)
      if (!stage.look('[role="radiogroup"][aria-label="Video shape"]')) {
        await stage.press(await stage.find('button[data-control="more-options"]'))
      }
      const previous = stage.look('[aria-label="Video shape"] [aria-checked=true]')
      const shape = await stage.find('[role="radiogroup"][aria-label="Video shape"] button', ratio)
      stage.onCancel(() => { if (previous?.isConnected && shape.getAttribute("aria-checked") === "true") previous.click() })
      await stage.press(shape)

      const skip = stage.look(".workspace-generate-bar button", "Skip to video")
      if (skip) {
        narrate("Going straight to video…")
        await stage.press(skip)
        stage.onCancel(() => { if (prompt.isConnected) stage.look(".workspace-generate-bar button", "Use the 4 steps")?.click() })
      }

      // Anything already chosen on the page still applies, so say it before it costs something.
      const bar = await stage.find(".workspace-generate-bar")
      if (Number(length.value) !== seconds || bar.dataset.shape !== ratio) throw new VisioProblem(changed)
      pending.set(stage, guard(stage, prompt, command.prompt, bar))
      const references = Number(bar.dataset.references ?? 0)
      const kept = [bar.dataset.look ? `the ${bar.dataset.look} style` : "", references ? `${references} ${references === 1 ? "reference" : "references"}` : ""].filter(Boolean).join(" and ")
      const units = fastTrackUnitsForDuration(seconds)
      return [
        `Ready: ${seconds} seconds, ${ratio}.`,
        command.seconds && command.seconds !== seconds ? `This model allows ${length.min} to ${length.max} seconds.` : "",
        kept ? `It keeps ${kept} from this page.` : "",
        `It will use ${units} ${units === 1 ? "generation" : "generations"}. Shall I go?`,
      ].filter(Boolean).join(" ")
    },
    async finish(stage, narrate) {
      const check = pending.get(stage)
      pending.delete(stage)
      if (!check) throw new VisioProblem(changed)
      narrate("Pressing Create video…")
      // The page may have changed while Visio asked: fail at once rather than wait for a button.
      const button = stage.look(".workspace-generate-bar button", "Create video")
      if (!button) throw new VisioProblem(changed)
      await stage.press(button, () => {})
      narrate("Sending it to the studio…")
      check(button)
      if (button.textContent?.trim() !== "Create video") throw new VisioProblem(changed)
      return submit(button)
    },
  }
}
