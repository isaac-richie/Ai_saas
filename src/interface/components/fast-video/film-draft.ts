const LEGACY = "aisas.production-desk.v1"

export function filmKey(owner: string) {
  return `${LEGACY}:${owner}`
}

type Session = Record<string, unknown>

function read(key: string): Session | null {
  try {
    const data = JSON.parse(window.localStorage.getItem(key) ?? "null")
    return data && typeof data === "object" && !Array.isArray(data) ? data : null
  } catch { return null }
}

export function filmSession(owner: string, jobs?: readonly { id: string }[]) {
  const current = read(filmKey(owner))
  if (!jobs || (current && "selectedId" in current)) return current
  // Only import an old browser-wide session when the selected film belongs to this account.
  const legacy = read(LEGACY)
  if (!legacy || !jobs.some(job => job.id === legacy.selectedId)) return current
  // A brief typed during an outage wins, while verified settings still return.
  return { ...legacy, ...current }
}

// The project list may be slow or unavailable. Never replace saved assets or
// settings with the initial empty UI while persisting a newly typed brief.
export function saveFilmDraft(owner: string, brief: string, restored?: Session) {
  try {
    const previous = restored ?? read(filmKey(owner))
    if (!restored && previous?.brief === brief) return true
    window.localStorage.setItem(filmKey(owner), JSON.stringify({ ...previous, brief }))
    return true
  } catch { return false }
}
