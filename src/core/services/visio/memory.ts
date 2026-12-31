/**
 * Visio's memory: the creative choices a creator wants kept between tools and sessions.
 * Today that is the cast (a name, a fixed look and one portrait stored in the creator's private
 * reference library) and the narration voice. Pure helpers here; storage lives in the actions.
 */
export const MAX_REMEMBERED_CAST = 12
export const MAX_LOOK = 300

export type RememberedCast = { id: string; name: string; look: string; path: string; savedAt: string }
export type Pronunciation = { word: string; as: string }
export const brandFields = ["product", "audience", "palette", "tone", "avoid"] as const
export type Brand = Record<typeof brandFields[number], string>
export function readBrand(value: unknown): Brand | undefined {
  if (!value || typeof value !== "object") return
  const brand = {} as Brand
  for (const key of brandFields) {
    const field = (value as Record<string, unknown>)[key]
    if (typeof field !== "string" || field.length > 120 || /@|https?:|www\.|(?:\d[ .()-]?){9}/i.test(field)) return
    brand[key] = field.trim()
  }
  return brand.product ? brand : undefined
}
export type CreativeMemory = { brand?: Brand; cast: RememberedCast[]; voice: string | null; captions: boolean | null; say: Pronunciation[] }
export const MAX_PRONUNCIATIONS = 30
/** A name and how to say it: single words, letters with ' or -, so they can be swapped and swapped back. */
export const SAY_WORD = /^[\p{L}][\p{L}'’-]{0,29}$/u

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"
const PATH = new RegExp(`^${UUID}/${UUID}\\.(png|jpg|webp)$`, "i")

export const emptyMemory = (): CreativeMemory => ({ cast: [], voice: null, captions: null, say: [] })

export const castKey = (name: string) => name.trim().toLowerCase().replace(/\s+/g, " ")

/** Reads what the database holds, dropping anything malformed or not in this creator's folder. */
export function readMemory(raw: unknown, userId: string): CreativeMemory {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {}
  const seen = new Set<string>()
  const cast: RememberedCast[] = []
  for (const c of Array.isArray(o.cast) ? o.cast : []) {
    if (!c || typeof c !== "object") continue
    const m = c as Record<string, unknown>
    const name = typeof m.name === "string" ? m.name.trim().slice(0, 24) : ""
    const look = typeof m.look === "string" ? m.look.trim().slice(0, MAX_LOOK) : ""
    const path = typeof m.path === "string" ? m.path : ""
    const id = typeof m.id === "string" && new RegExp(`^${UUID}$`, "i").test(m.id) ? m.id : ""
    if (!name || !look || !id || !PATH.test(path) || !path.startsWith(`${userId}/`) || seen.has(castKey(name))) continue
    seen.add(castKey(name))
    cast.push({ id, name, look, path, savedAt: typeof m.savedAt === "string" ? m.savedAt : "" })
    if (cast.length >= MAX_REMEMBERED_CAST) break
  }
  const voice = typeof o.voice === "string" && /^[a-z0-9_-]{2,40}$/i.test(o.voice) ? o.voice : null
  const captions = typeof o.captions === "boolean" ? o.captions : null
  const said = new Set<string>()
  const say: Pronunciation[] = []
  for (const p of Array.isArray(o.say) ? o.say : []) {
    const m = p && typeof p === "object" ? (p as Record<string, unknown>) : {}
    if (typeof m.word !== "string" || typeof m.as !== "string" || !SAY_WORD.test(m.word) || !SAY_WORD.test(m.as) || said.has(m.word.toLowerCase())) continue
    said.add(m.word.toLowerCase())
    say.push({ word: m.word, as: m.as })
    if (say.length >= MAX_PRONUNCIATIONS) break
  }
  const brand = readBrand(o.brand)
  return { cast, voice, captions, say, ...(brand ? { brand } : {}) }
}

export function withPronunciation(memory: CreativeMemory, p: Pronunciation): CreativeMemory {
  const rest = memory.say.filter((x) => x.word.toLowerCase() !== p.word.toLowerCase())
  return { ...memory, say: [p, ...rest].slice(0, MAX_PRONUNCIATIONS) }
}
export function withoutPronunciation(memory: CreativeMemory, word: string): CreativeMemory {
  return { ...memory, say: memory.say.filter((x) => x.word.toLowerCase() !== word.toLowerCase()) }
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
/** The text to send to the voice: each remembered name spelled the way it should sound. */
export function sayAsRemembered(text: string, say: Pronunciation[]): string {
  let out = text
  for (const p of say) out = out.replace(new RegExp(`(?<![\\p{L}])${escape(p.word)}(?![\\p{L}])`, "giu"), p.as)
  return out
}
const bare = (s: string) => s.toLowerCase().replace(/[^\p{L}]/gu, "")
/** Captions come from hearing the voice: put the real spelling back where the sound-alike was heard. */
export function spellAsWritten<T extends { word: string }>(words: T[], say: Pronunciation[]): T[] {
  if (!say.length) return words
  const back = new Map(say.map((p) => [bare(p.as), p.word]))
  return words.map((w) => {
    const real = back.get(bare(w.word))
    if (!real) return w
    const lead = w.word.match(/^[^\p{L}]*/u)?.[0] ?? "", tail = w.word.match(/[^\p{L}]*$/u)?.[0] ?? ""
    return { ...w, word: lead + real + tail }
  })
}

/** Adds or replaces a member by name; the newest comes first. Returns the paths no longer used. */
export function withMember(memory: CreativeMemory, member: RememberedCast): { memory: CreativeMemory; dropped: string[] } {
  const key = castKey(member.name)
  const others = memory.cast.filter((c) => castKey(c.name) !== key)
  const replaced = memory.cast.filter((c) => castKey(c.name) === key).map((c) => c.path)
  const cast = [member, ...others]
  const dropped = [...replaced, ...cast.slice(MAX_REMEMBERED_CAST).map((c) => c.path)]
  return { memory: { ...memory, cast: cast.slice(0, MAX_REMEMBERED_CAST) }, dropped }
}

export function withoutMember(memory: CreativeMemory, name: string): { memory: CreativeMemory; dropped: string[] } {
  const key = castKey(name)
  return { memory: { ...memory, cast: memory.cast.filter((c) => castKey(c.name) !== key) }, dropped: memory.cast.filter((c) => castKey(c.name) === key).map((c) => c.path) }
}

/** The image type from its first bytes, so only real images are kept. */
export function imageKind(bytes: Uint8Array): "png" | "jpg" | "webp" | null {
  if (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "png"
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpg"
  if (bytes.length > 12 && String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP") return "webp"
  return null
}

/** Which planned cast members are remembered ones, matched by name. */
export function rememberedFor<T extends { name: string }>(planCast: T[], remembered: { name: string }[]): T[] {
  const keys = new Set(remembered.map((r) => castKey(r.name)))
  return planCast.filter((c) => keys.has(castKey(c.name)))
}
