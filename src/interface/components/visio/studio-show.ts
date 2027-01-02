import { REEL_FORMATS, REEL_LENGTHS } from "@/core/config/reels"
import { VISIO_PLACES, type VisioCommand } from "@/core/services/visio/command"
import { VisioAnswer, VisioProblem, type VisioShow } from "./VisioAgent"
import type { Stage } from "./stage"

import { prepareReelJob, prepareReelStep, prepareRevision, reelRevisionContext, runMemory } from "./reel-steps"
import { prepareFilmRevision } from "./film-revise"
import { prepareMusic, prepareMusicRevision } from "./music-show"
import { musicRevisionContext } from "./music-hooks"
import { prepareMimic } from "./mimic-show"
import { prepareProduction } from "./production-show"
import { prepareContinuation } from "./continuation"
import { pickModel, prepareImage } from "./create-video-show"
import { awaitOutcome, pageAlerts, plainProblem } from "./outcome"

type Request = Exclude<VisioCommand, {kind:"fast_video" | "unsupported" | "unclear"}>
const changed = "The project or request changed. Please ask again."

export function studioShow(openReels: () => void, openCreate: (ads?: boolean) => void, openMimic: () => void, go: (path: string) => void = (path) => { location.href = path }, tell: (line: string) => void = () => {}): VisioShow<Request> {
  const pending = new WeakMap<Stage, (narrate: (line: string) => void) => Promise<{ line: string }>>()
  return {
    async prepare(stage, command, narrate) {
      if (command.kind === "open") {
        if (command.place === "anime" && process.env.NEXT_PUBLIC_ANIME_STUDIO !== "true") throw new VisioAnswer("Anime Studio is still in private testing.")
        if (command.place === "music" && process.env.NEXT_PUBLIC_MUSIC_VIDEO !== "true") throw new VisioAnswer("Music Video is still in private testing.")
        const place = VISIO_PLACES[command.place]
        const here = location.pathname + location.search
        if (here === place.path || (place.path !== "/dashboard" && !place.path.includes("?") && location.pathname.startsWith(place.path) && !location.search.includes("mode=film"))) throw new VisioAnswer(`You’re already in ${place.label}.`)
        go(place.path)
        throw new VisioAnswer(`Here’s ${place.label}.`)
      }
      if (command.kind === "model") {
        const picked = await pickModel(stage, command.model, { undo: false })
        throw new VisioAnswer(picked ? `${picked} is picked for this page.` : "There’s no model to pick here. Open Create, Reels or Music Video first, then say it again.")
      }
      const edit = command.kind === "edit"
      const editor = location.pathname.startsWith("/dashboard/editor")
      if (command.kind === "continue") {
        const next = await prepareContinuation(stage, command.action, message => new VisioProblem(message))
        pending.set(stage, next.submit)
        return next.question
      }
      if (!edit && editor) throw new VisioProblem("Leave the editor first so we keep this edit intact.")
      if (command.kind !== "edit" && command.kind !== "reel") {
        narrate("Opening the studio…")
        const next = command.kind === "reel_step" ? await prepareReelStep(stage, command, openReels)
          // A change goes to the reel being checked; otherwise to the film on screen.
          : command.kind === "revise" ? (musicRevisionContext() ? await prepareMusicRevision(stage, command, tell) : !reelRevisionContext() && stage.look("[data-film-room]") ? await prepareFilmRevision(stage, command, narrate) : await prepareRevision(stage, command, openReels))
          : command.kind === "reel_job" ? await prepareReelJob(stage, command, openReels)
          : command.kind === "memory" ? await runMemory(stage, command, openReels)
          : command.kind === "music_video" || command.kind === "music_step" || command.kind === "music_shot" ? await prepareMusic(stage, command, () => go("/dashboard/music"), tell)
          : command.kind === "mimic" ? await prepareMimic(stage, command, openMimic)
          : command.kind === "image" ? await prepareImage(stage, command.prompt, openCreate, command.ratio)
          : await prepareProduction(stage, command, openCreate)
        pending.set(stage, next.submit)
        return next.question
      }
      if (edit && !editor) throw new VisioProblem("Open the project in AI Editor first so I edit the right video.")
      let prompt = command.prompt
      let question = "Send this instruction to AI Editor? It can change the current timeline."
      let unchanged = () => true
      if (command.kind === "reel") {
        const wanted = command.seconds ?? 30
        // The nearest length a reel comes in; the shorter one when it's a tie, as it costs less.
        const seconds = REEL_LENGTHS.reduce<number>((best, n) => Math.abs(n - wanted) < Math.abs(best - wanted) ? n : best, REEL_LENGTHS[0])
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
        question = (seconds === wanted ? "" : "Reels are " + REEL_LENGTHS.slice(0, -1).join(", ") + " or " + REEL_LENGTHS.at(-1) + " seconds, so this is " + seconds + ". ") + "Plan this " + seconds + " second reel " + (format.id === "auto" ? "with automatic genre selection" : "in " + format.label) + " and generate its voiceover? I’ll stop before making images or clips."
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
      pending.set(stage, async (narrate) => {
        const before = pageAlerts()
        const replies = () => [...document.querySelectorAll<HTMLElement>("[data-agent-log] [data-agent-reply]")]
        const repliesBefore = replies().length
        await stage.press(button, () => {
          if (!button.isConnected || button.disabled || !input.isConnected || location.href !== url || input.value !== prompt || !unchanged()) throw new VisioProblem(changed)
          button.click()
        })
        if (edit) {
          // Wait for the AI editor's answer, then say what it did or why it couldn't.
          narrate("The editor is working on it…")
          const log = () => document.querySelector<HTMLElement>("[data-agent-log]")
          const settled = () => log()?.getAttribute("aria-busy") !== "true" && replies().length > repliesBefore
          const outcome = await awaitOutcome(stage, { before, timeoutMs: 3 * 60_000, done: settled })
          if (outcome.ok === false) return { line: `The edit didn’t work: ${outcome.reason}` }
          if (outcome.ok === "slow") return { line: "The editor is still working on it. The result will appear in the AI edit panel." }
          const fresh = replies().slice(repliesBefore)
          const say = (el: HTMLElement) => (el.querySelector("[data-agent-text]")?.textContent ?? "").replace(/\s+/g, " ").trim()
          const failed = fresh.find((el) => el.dataset.agentReply === "error")
          if (failed) return { line: `The edit didn’t work: ${plainProblem(say(failed))}` }
          const summary = plainProblem(fresh.map(say).filter(Boolean).join(" "))
          return { line: `${summary || "Done."} You can undo it in the edit panel.` }
        }
        // Wait for the Director's answer instead of assuming it worked.
        narrate("The Director is planning your reel…")
        const root = () => document.querySelector<HTMLElement>("[data-testid=reel-studio]")
        const outcome = await awaitOutcome(stage, { before, timeoutMs: 3 * 60_000, done: () => root()?.dataset.reelReady === "true" })
        if (outcome.ok === true) {
          const shots = root()?.querySelectorAll("[data-shot]").length
          return { line: `Your reel is planned${shots ? ` with ${shots} shots` : ""}. Check the shots and voiceover, then say “make the cast” or “make the stills”.` }
        }
        if (outcome.ok === false) return { line: `The plan didn’t work: ${outcome.reason}` }
        return { line: "The Director is still planning. The shots and voiceover will appear here when it’s done." }
      })
      return question
    },
    async finish(stage, narrate) {
      const submit = pending.get(stage)
      pending.delete(stage)
      if (!submit) throw new VisioProblem(changed)
      return submit(narrate)
    },
  }
}
