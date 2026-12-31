export type Preferences = { id: string | null; discuss: boolean; premium: boolean }

export function directorPreferences(userId?: string) {
  const key = "visiowave.visio.director." + userId
  function read(): Preferences {
    try {
      const saved = userId && JSON.parse(localStorage.getItem(key) ?? "null")
      return {
        id: typeof saved?.id === "string" && /^[a-f0-9-]{36}$/i.test(saved.id) ? saved.id : null,
        discuss: saved?.discuss === true,
        premium: saved?.premium === true,
      }
    } catch {
      return { id: null, discuss: false, premium: false }
    }
  }
  function save(change: Partial<Preferences>) {
    if (!userId) return
    try {
      localStorage.setItem(key, JSON.stringify({ ...read(), ...change }))
    } catch {
      // Storage can be disabled. In-memory controls still work.
    }
  }
  return { read, save }
}
