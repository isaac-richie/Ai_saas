import { fastTrackUnitsForDuration } from "@/core/config/kie-video-models"
import type { VisioShow } from "./VisioAgent"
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

/** Visio's quick video: fills in the real Create page, asks, then presses the real button. */
export function createVideoShow({ openCreate, submit }: {
  openCreate: (link: HTMLElement) => void
  submit: (button: HTMLElement) => ReturnType<VisioShow["finish"]>
}): VisioShow {
  return {
    async prepare(stage, command, narrate) {
      narrate("Opening Create…")
      await stage.press(await stage.find('[data-tour="nav-create"]'), openCreate)
      const prompt = await openQuickForm(stage)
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
      await stage.press(await stage.find('[role="radiogroup"][aria-label="Video shape"] button', ratio))

      const skip = stage.look(".workspace-generate-bar button", "Skip to video")
      if (skip) {
        narrate("Going straight to video…")
        await stage.press(skip)
      }

      // Anything already chosen on the page still applies, so say it before it costs something.
      const bar = await stage.find(".workspace-generate-bar")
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
      narrate("Pressing Create video…")
      const button = await stage.find(".workspace-generate-bar button", "Create video")
      await stage.press(button, () => {})
      narrate("Sending it to the studio…")
      return submit(button)
    },
  }
}
