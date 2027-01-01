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

// Home and Create share a client runtime across Next.js navigations. Keep a
// one-use copy for browsers that block storage. Never put the brief in a URL.
const pending = new Map<string, string>()
export function sendIdea(key: string, idea: string) {
  const text = idea.trim()
  if (!text) return
  pending.set(key, text)
  try {
    window.sessionStorage.removeItem(key)
    window.sessionStorage.setItem(key, text)
  } catch { /* the in-memory handoff still works */ }
}

export function takeIdea(key: string) {
  let text = pending.get(key)
  pending.delete(key)
  try {
    text ??= window.sessionStorage.getItem(key) ?? undefined
    window.sessionStorage.removeItem(key)
  } catch { /* keep any text already read */ }
  return text?.trim() ?? ""
}
