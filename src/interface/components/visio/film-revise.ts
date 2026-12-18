import { VisioProblem } from "./VisioAgent"
import type { Stage } from "./stage"
import { filmDrivers } from "./film-hooks"

const room = "[data-film-room]"
const changed = "The film changed. Review it and ask again."

/**
 * Point and speak for longer films: "in shot two, her coat should be red". The crew proposes a
 * corrected prompt for that shot's take (free); after a yes it is used for the shot's next take.
 * Generating that take stays its own confirmed step.
 */
export async function prepareFilmRevision(
  stage: Stage, command: { kind: "revise"; note: string; shot: number | null }, narrate: (line: string) => void,
): Promise<{ question: string; submit: () => Promise<{ line: string }> }> {
  await stage.ready()
  const root = stage.look(room)
  const driver = root && filmDrivers.get(root)
  if (!root || !driver) throw new VisioProblem("Open your film’s screening room first.")
  const shots = driver.shots()
  const n = command.shot === -1 ? shots : command.shot ?? driver.picked()
  if (!Number.isInteger(n) || n < 1 || n > shots) throw new VisioProblem(`This film has ${shots} shots. Which one should I change?`)
  const strip = root.querySelector<HTMLElement>(`[data-film-shot="${n}"]`)
  if (strip) await stage.press(strip)
  else driver.focus(n)
  const take = driver.takeFor(n)
  if (!take) throw new VisioProblem(`Shot ${n} has no finished take to correct yet.`)
  const note = command.note.trim()
  if (note.length > 600) throw new VisioProblem("Please describe the change in fewer words.")
  narrate(`Asking the crew how to fix shot ${n}…`)
  const proposal = await driver.propose(n, note)
  if ("error" in proposal) throw new VisioProblem(proposal.error)
  await stage.ready()
  const path = location.href
  function check() {
    if (location.href !== path || stage.look(room) !== root || filmDrivers.get(root!) !== driver || driver!.takeFor(n)?.id !== take!.id) throw new VisioProblem(changed)
  }
  check()
  const changes = proposal.changes.slice(0, 3).join(" ").trim()
  let used = false
  return {
    question: `For shot ${n}, take ${take.number}: ${changes || `“${note}”`} Use this fix for shot ${n}’s next take? Nothing is generated yet.`,
    async submit() {
      if (used) throw new VisioProblem("This confirmation was already used.")
      used = true
      await stage.ready()
      check()
      const failed = await driver.apply(n)
      if (failed) throw new VisioProblem(failed)
      return { line: `Done. Shot ${n}’s next take will use the fix. Say “generate next take” when you’re ready; it uses one generation.` }
    },
  }
}
