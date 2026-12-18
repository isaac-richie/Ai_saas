import { REEL_FORMATS, REEL_LENGTHS } from "@/core/config/reels"
import type { VisioCommand } from "@/core/services/visio/command"
import { VisioProblem, type VisioShow } from "./VisioAgent"
import type { Stage } from "./stage"

import { prepareReelStep } from "./reel-steps"
import { prepareMimic } from "./mimic-show"
import { prepareProduction } from "./production-show"
import { prepareContinuation } from "./continuation"
import { prepareImage } from "./create-video-show"

type Request = Exclude<VisioCommand, {kind:"fast_video" | "unsupported" | "unclear"}>
const changed = "The project or request changed. Please ask again."

export function studioShow(openReels: () => void, openCreate: () => void, openMimic: () => void): VisioShow<Request> {
  const pending = new WeakMap<Stage, () => Promise<{ line: string }>>()
  return {
    async prepare(stage, command, narrate) {
      const edit = command.kind === "edit"
      const editor = location.pathname.startsWith("/dashboard/editor")
      if (command.kind === "revise_shot") {
        const field = stage.look("textarea[data-shot-revision]") as HTMLTextAreaElement | null
        if (!field || field.disabled || field.value) throw new VisioProblem("Tap a ready shot in the Reels stills view and clear any previous direction first.")
        const url = location.href
        await stage.type(field, command.prompt)
        const button = stage.look("button[data-submit-revision]") as HTMLButtonElement | null
        if (!button || button.disabled) throw new VisioProblem(changed)
        pending.set(stage, async () => {
          await stage.press(button, () => {
            if (location.href !== url || !field.isConnected || !button.isConnected || field.value !== command.prompt || button.disabled) throw new VisioProblem(changed)
            button.click()
          })
          return { line: "Revision requested. Review the new frame before animating." }
        })
        return `Revise shot ${field.dataset.shotRevision} using one image unit?`
      }
      if (command.kind === "continue") {
        const next = await prepareContinuation(stage, command.action, message => new VisioProblem(message))
        pending.set(stage, next.submit)
        return next.question
      }
      if (!edit && editor) throw new VisioProblem("Leave the editor first so we keep this edit intact.")
      if (command.kind !== "edit" && command.kind !== "reel") {
        narrate("Opening the studio…")
        const next = command.kind === "reel_step" ? await prepareReelStep(stage, command, openReels)
          : command.kind === "mimic" ? await prepareMimic(stage, command, openMimic)
          : command.kind === "image" ? await prepareImage(stage, command.prompt, openCreate)
          : await prepareProduction(stage, command, openCreate)
        pending.set(stage, next.submit)
        return next.question
      }
      if (edit && !editor) throw new VisioProblem("Open the project in AI Editor first so I edit the right video.")
      let prompt = command.prompt
      let question = "Send this instruction to AI Editor? It can change the current timeline."
      let unchanged = () => true
      if (command.kind === "reel") {
        const seconds = command.seconds ?? 30
        if (!REEL_LENGTHS.some(n => n === seconds)) throw new VisioProblem("Choose a 15, 30 or 60 second reel.")
        const genre = command.genre.toLowerCase().replace(/^toy world$/, "3d toy world")
        const format = REEL_FORMATS.find(f => f.label.toLowerCase() === genre) ?? REEL_FORMATS[0]
        if (genre && format.id === "auto") prompt = command.genre + ": " + prompt
        narrate("Setting up your reel.")
        if (!stage.look("[data-testid=reel-studio]")) openReels()
        const root = await stage.find("[data-testid=reel-studio]")
        const field = root.querySelector<HTMLTextAreaElement>("[data-reel-brief]")
        if (!field || field.value || root.dataset.attached !== "false") throw new VisioProblem("Start a blank reel first. I’ve left your current work alone.")
        const oldGenre = root.querySelector<HTMLElement>("[data-format][aria-checked=true]")
        const oldTime = stage.look("[data-testid=reel-studio] [role=radio]", root.dataset.length + "s")
        stage.onCancel(() => { if (root.isConnected) { if (root.dataset.genre === format.id) oldGenre?.click(); if (root.dataset.length === String(seconds)) oldTime?.click() } })
        await stage.press(await stage.find("[data-format=" + format.id + "]"))
        await stage.press(await stage.find("[data-testid=reel-studio] [role=radio]", seconds + "s"))
        unchanged = () => root.dataset.length === String(seconds) && root.dataset.genre === format.id && root.dataset.attached === "false"
        question = "Plan this " + seconds + " second reel " + (format.id === "auto" ? "with automatic genre selection" : "in " + format.label) + " and generate its voiceover? I’ll stop before making images or clips."
      } else {
        narrate("Preparing your edit.")
        if (!stage.look("textarea[aria-label='Describe your edit']")) await stage.press(await stage.find("button[title='AI edit'], button[data-editor-tool=ai]"))
      }
      const input = await stage.find(edit ? "textarea[aria-label='Describe your edit']" : "[data-reel-brief]") as HTMLTextAreaElement
      if (input.value) throw new VisioProblem("Clear the existing draft first. I’ve left it untouched.")
      if (prompt.length > 2000) throw new VisioProblem("Please shorten your request to 2,000 characters.")
      const url = location.href
      await stage.type(input, prompt)
      const button = edit ? input.form?.querySelector<HTMLButtonElement>("button[type=submit]") : document.querySelector<HTMLButtonElement>("[data-reel-plan]")
      if (!button) throw new VisioProblem(changed)
      await stage.moveTo(button)
      pending.set(stage, async () => {
        await stage.press(button, () => {
          if (!button.isConnected || button.disabled || !input.isConnected || location.href !== url || input.value !== prompt || !unchanged()) throw new VisioProblem(changed)
          button.click()
        })
        return { line: edit ? "Sent. Review the result in AI Editor." : "I’ve requested the plan. Stay here to review the shots and voiceover." }
      })
      return question
    },
    async finish(stage) {
      const submit = pending.get(stage)
      pending.delete(stage)
      if (!submit) throw new VisioProblem(changed)
      return submit()
    },
  }
}
