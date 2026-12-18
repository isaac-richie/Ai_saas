/** What the film screening room lets Visio do, kept off the page markup. */
export type FilmDriver = {
  /** Number of shots, and the one on screen (1-based). */
  shots: () => number
  picked: () => number
  /** The take on screen for shot n, if it is finished. */
  takeFor: (n: number) => { id: string; number: number } | null
  /** Shows shot n. */
  focus: (n: number) => void
  /** Asks the crew for a corrected prompt (free). Returns the planned changes, or what went wrong. */
  propose: (n: number, note: string) => Promise<{ changes: string[] } | { error: string }>
  /** Uses the proposed prompt for shot n's next take. Null when it worked. */
  apply: (n: number) => Promise<string | null>
}
export const filmDrivers = new WeakMap<HTMLElement, FilmDriver>()

export function filmRevisionContext(): { shots: number } | null {
  const root = document.querySelector<HTMLElement>("[data-film-room]")
  const driver = root && filmDrivers.get(root)
  if (!driver) return null
  const shots = driver.shots()
  return shots > 0 && driver.takeFor(driver.picked()) ? { shots } : null
}
