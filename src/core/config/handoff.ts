/** sessionStorage key: a prompt sent from Scene Builder to Fast Track. Read once, then cleared. */
export const FAST_TRACK_HANDOFF_KEY = "visiowave:fast-track-prompt"
/** sessionStorage key: an idea typed on Home for Longer film. Read once, then cleared. */
export const FILM_HANDOFF_KEY = "visiowave:film-brief"

/** An idea sent from Home joins the film brief. A brief already being written is never replaced. */
export function joinBrief(saved: string, idea: string) {
  const [before, added] = [saved.trim(), idea.trim()]
  if (!added || before.endsWith(added)) return saved
  return before ? `${before}\n\n${added}` : added
}
