/**
 * Who is in a music video, and what the creator chose for each shot. Pure: a video in, its changed parts out.
 * An outfit has its own number, and a shot names the outfits it shows, so one number says who and in what.
 */
import { MAX_CAST_PEOPLE, MAX_IN_SCENE, MAX_NAME_CHARS, MAX_OUTFITS, MAX_OUTFIT_CHARS, MAX_PLACE_CHARS, MUSIC_ROLES, MUSIC_SIZES, MUSIC_STYLES, type MusicRole, type MusicSize, type MusicStyle } from "@/core/config/music"
import { realPersonProblem } from "@/core/services/reels/director"
import type { MusicShot, MusicTask, MusicVideo } from "./engine"
import { anotherAngle, keyOf, settled } from "./edit"
import { othersIn, voicesIn, type SungWord, type Voice } from "./phrases"

export type Outfit = { id: number; /** Empty: the clothes in their photo. */ words: string }
export type Person = { id: number; name: string; role: MusicRole; photo: string; /** When the creator confirmed they may use this photo. */ rights?: string; outfits: Outfit[]; /** Which of the two singers in the song they are, once somebody chose. */ voices?: Voice[] }
type Brief = MusicVideo["brief"]
type Cast = { brief: Brief; shots: MusicShot[] }

/** The database allows look numbers up to here. */
const MAX_NUMBER = 500

/** Everyone in the video. One made before there was a cast has its singer, or nobody. */
export function castOf(brief: Brief): Person[] {
  return brief.cast ?? (brief.singer ? [{ id: 1, name: "Your singer", role: "lead", photo: brief.singer, outfits: [{ id: 2, words: "" }] }] : [])
}
/** Who sings when a shot doesn't say. A group shares one picture, so it can't. */
export const leadOf = (cast: Person[]) => cast.find((p) => p.role === "lead") ?? cast.find((p) => p.role !== "group")
/** Who sings as singer 1 or 2. Until somebody chooses, the lead is the first and the second singer the second. */
export function singerOf(cast: Person[], voice?: Voice) {
  const able = cast.filter((p) => p.role !== "group")
  return (voice && (able.find((p) => p.voices?.includes(voice)) ?? (voice === 2 ? able.find((p) => p.role === "second") : undefined))) || leadOf(cast)
}
/** Notes who is heard in each singing shot, wherever its cut is now. */
export const withVoices = (shots: MusicShot[], words: SungWord[]): MusicShot[] => shots.map((s) => { const { voice } = voicesIn(words, s.start, s.end); return s.voice === voice ? s : { ...s, voice } })
/** What to silence in a shot's singing, so the lips only follow the one who is seen. Nothing when they sing both parts, or were chosen for the other's line. */
export function quietIn(words: SungWord[], cast: Person[], shot: MusicShot, until: number): [number, number][] {
  if (!shot.sing || !shot.voice) return []
  const person = wearing(cast, whoOf(shot, cast)?.[0] ?? -1)?.person, mine = ([1, 2] as const).filter((v) => singerOf(cast, v) === person)
  return mine.length === 1 ? othersIn(words, mine[0], shot.start, until) : []
}
export function wearing(cast: Person[], look: number) {
  for (const person of cast) { const outfit = person.outfits.find((o) => o.id === look); if (outfit) return { person, outfit } }
  return null
}
/** The outfits seen in a shot. Null when nobody chose and the description decides. People since removed are left out. */
export function whoOf(shot: MusicShot, cast: Person[]): number[] | null {
  const known = shot.who?.filter((id) => wearing(cast, id))
  if (!shot.sing) return known ?? null
  const singer = known?.find((id) => wearing(cast, id)!.person.role !== "group") ?? singerOf(cast, shot.voice)?.outfits[0].id
  return singer === undefined ? [] : [singer]
}

/** Everything chosen for a shot that changes how its picture looks. */
export const settingsOf = (shot: MusicShot, brief: Brief) =>
  JSON.stringify([whoOf(shot, castOf(brief)), shot.size ?? null, shot.place ?? null, shot.look ?? brief.style, shot.like ?? null])
/** Whether something was chosen since this picture was made. The creator's own pictures are always right. */
export function outdated(still: MusicTask, shot: MusicShot, brief: Brief) {
  const { as } = still.made_from
  if (as) return as !== settingsOf(shot, brief)
  // Pictures from before settings were written down.
  return Boolean(still.task) && Boolean(shot.size || shot.place || shot.look || shot.like || (brief.began ?? brief.style) !== brief.style || (shot.who && (!shot.sing || whoOf(shot, castOf(brief))![0] !== 2)))
}

// ── Changing the cast ──

export type CastCommand =
  | { do: "add"; name: string; role: MusicRole; photo: string; at: string }
  | { do: "change"; person: number; name?: string; role?: MusicRole }
  | { do: "remove"; person: number }
  | { do: "outfit"; person: number; words: string }
  | { do: "drop"; look: number }
  /** Who one of the song's two singers is. */
  | { do: "voice"; voice: Voice; person: number }

const FAMOUS = "Music videos can't show real or famous people. Use an original name."
function nameProblem(name: string, others: Person[]) {
  if (!name || name.length > MAX_NAME_CHARS || !/^[\p{L}\p{N}][\p{L}\p{M}\p{N} .'’-]*$/u.test(name)) return `Give them a name of up to ${MAX_NAME_CHARS} letters.`
  if (realPersonProblem(name)) return FAMOUS
  return others.some((p) => p.name.toLowerCase() === name.toLowerCase()) ? "Someone in this video already has that name." : null
}

export function castCommand({ brief, shots }: Cast, c: CastCommand): Cast | { error: string } {
  const cast = castOf(brief), next = brief.next ?? 3
  /** The photo the singing is made from always belongs to whoever leads. */
  const done = (people: Person[], more: Partial<Brief> = {}, changed = shots): Cast => ({ shots: changed, brief: { ...brief, ...more, cast: people, singer: brief.singer && (leadOf(people)?.photo ?? brief.singer) } })
  const oneLead = (people: Person[], lead: number) => people.map((p) => (p.id !== lead && p.role === "lead" ? { ...p, role: "second" as const } : p))

  if (c.do === "add") {
    if (cast.length >= MAX_CAST_PEOPLE) return { error: `A video can have ${MAX_CAST_PEOPLE} people at most.` }
    if (next + 1 > MAX_NUMBER) return { error: "This video's cast has changed too many times." }
    const name = c.name.trim(), problem = nameProblem(name, cast)
    if (problem) return { error: problem }
    const person: Person = { id: next, name, role: c.role, photo: c.photo, rights: c.at, outfits: [{ id: next + 1, words: "" }] }
    const people = [...cast, person]
    return done(c.role === "lead" ? oneLead(people, person.id) : people, { next: next + 2 })
  }
  if (c.do === "voice") {
    const chosen = cast.find((p) => p.id === c.person)
    if (!chosen) return { error: "They aren't in this video any more." }
    if (chosen.role === "group") return { error: "A group can't sing to the camera. Choose one person." }
    // Both are written down, so choosing one never moves the other.
    const now = { 1: singerOf(cast, 1), 2: singerOf(cast, 2), [c.voice]: chosen }
    return done(cast.map((p) => ({ ...p, voices: ([1, 2] as const).filter((v) => now[v]?.id === p.id) })))
  }
  if (c.do === "drop") {
    const worn = wearing(cast, c.look)
    if (!worn) return { error: "That outfit isn't there any more." }
    if (worn.person.outfits[0].id === c.look) return { error: "The clothes in their photo always stay." }
    const own = worn.person.outfits[0].id
    // They stay in their shots, back in the clothes from their photo.
    return done(cast.map((p) => (p === worn.person ? { ...p, outfits: p.outfits.filter((o) => o.id !== c.look) } : p)), {}, shots.map((s) => (s.who?.includes(c.look) ? { ...s, who: s.who.map((id) => (id === c.look ? own : id)) } : s)))
  }
  const person = cast.find((p) => p.id === c.person)
  if (!person) return { error: "They aren't in this video any more." }
  const others = cast.filter((p) => p !== person)
  if (c.do === "outfit") {
    const words = c.words.trim().replace(/\s+/g, " ")
    if (words.length < 3 || words.length > MAX_OUTFIT_CHARS) return { error: `Describe the outfit in 3 to ${MAX_OUTFIT_CHARS} letters.` }
    if (realPersonProblem(words)) return { error: FAMOUS }
    if (person.outfits.length >= MAX_OUTFITS) return { error: `Each person can have ${MAX_OUTFITS} outfits at most.` }
    if (next > MAX_NUMBER) return { error: "This video's cast has changed too many times." }
    return done(cast.map((p) => (p === person ? { ...p, outfits: [...p.outfits, { id: next, words }] } : p)), { next: next + 1 })
  }
  const nobody = brief.singer && !others.some((p) => p.role !== "group")
  if (c.do === "remove") {
    if (nobody) return { error: "This video needs someone to sing. Add another singer first." }
    const gone = new Set(person.outfits.map((o) => o.id))
    return done(others, { gone: [...(brief.gone ?? []), person.photo] }, shots.map((s) => {
      if (!s.who?.some((id) => gone.has(id))) return s
      const who = s.who.filter((id) => !gone.has(id))
      return { ...s, who: s.sing && !who.length ? undefined : who }
    }))
  }
  const name = c.name === undefined ? person.name : c.name.trim(), problem = c.name === undefined ? null : nameProblem(name, others)
  if (problem) return { error: problem }
  if (c.role === "group" && nobody) return { error: "This video needs one person to sing, not a group." }
  const people = cast.map((p) => (p === person ? { ...p, name, role: c.role ?? p.role } : p))
  return done(c.role === "lead" ? oneLead(people, person.id) : people)
}

// ── Changing one shot ──

export type SceneCommand =
  | { do: "who"; who: number[] }
  | { do: "size"; size: MusicSize | null }
  | { do: "place"; place: string }
  | { do: "look"; look: MusicStyle | null }
  /** The same people and place as the shot before it. */
  | { do: "same" }

export function sceneCommand({ brief, shots: input }: Cast, key: number, c: SceneCommand): { shots: MusicShot[] } | { error: string } {
  const shots = settled(input), i = shots.findIndex((_, k) => keyOf(shots, k) === key), shot = shots[i], cast = castOf(brief)
  if (!shot) return { error: "That shot isn't there any more. Look again and retry." }
  const put = (change: Partial<MusicShot>) => ({ shots: shots.map((s, k) => (k === i ? { ...s, ...change } : s)) })
  if (c.do === "who") {
    const worn = c.who.map((id) => wearing(cast, id))
    if (worn.some((w) => !w)) return { error: "Someone you chose isn't in this video any more." }
    if (new Set(worn.map((w) => w!.person.id)).size !== worn.length) return { error: "Choose one outfit for each person." }
    if (shot.sing && (worn.length !== 1 || worn[0]!.person.role === "group")) return { error: "A singing shot shows one singer." }
    if (worn.length > MAX_IN_SCENE) return { error: `More than ${MAX_IN_SCENE} people in one shot come out wrong. Split the shot in two instead.` }
    return put({ who: c.who })
  }
  if (c.do === "size") {
    if (c.size && shot.sing && !MUSIC_SIZES.find((s) => s.id === c.size)?.sings) return { error: "The mouth has to be easy to see in a singing shot." }
    return put({ size: c.size ?? undefined })
  }
  if (c.do === "place") {
    const place = c.place.trim().replace(/\s+/g, " ")
    if (place.length > MAX_PLACE_CHARS) return { error: `Keep it under ${MAX_PLACE_CHARS} letters.` }
    if (realPersonProblem(place)) return { error: "Music videos can't show real or famous people. Describe an original idea instead." }
    return put({ place: place || undefined })
  }
  if (c.do === "look") {
    if (c.look && !MUSIC_STYLES.some((s) => s.id === c.look)) return { error: "Choose one of the looks." }
    return put({ look: c.look && c.look !== brief.style ? c.look : undefined })
  }
  const last = shots[i - 1]
  if (!last) return { error: "There's no shot before this one." }
  return put({
    like: keyOf(shots, i - 1), place: last.place, look: last.look,
    // A singing shot keeps its own singer and framing; the picture before it shows the place.
    ...(shot.sing ? {} : { who: whoOf(last, cast) ?? undefined, ...(last.sing ? {} : { visual: anotherAngle(last.visual) }) }),
  })
}

/** Singing shows one person with an easy mouth to see. A scene keeps whoever was there. */
export function switched(shot: MusicShot, sing: boolean, cast: Person[]): MusicShot {
  if (!sing) return { ...shot, sing }
  const singer = shot.who?.find((id) => { const w = wearing(cast, id); return w && w.person.role !== "group" })
  return { ...shot, sing, who: singer === undefined ? undefined : [singer], size: MUSIC_SIZES.find((s) => s.id === shot.size)?.sings ? shot.size : undefined }
}

/** What the planner chose, by its place in the cast, as something that can be filmed. */
export function plannedWho(people: number[], sing: boolean, cast: Person[]): number[] | undefined {
  const chosen = [...new Set(people)].map((n) => cast[n - 1]).filter((p): p is Person => Boolean(p) && !(sing && p.role === "group"))
  if (sing && !chosen.length) return undefined
  return chosen.slice(0, sing ? 1 : MAX_IN_SCENE).map((p) => p.outfits[0].id)
}
/** Whether the planner should be told who there is. A video with only its first singer is planned as it always was. */
export const hasCast = (brief: Brief) => Boolean(brief.cast?.length)
export const roleLabel = (role: MusicRole) => MUSIC_ROLES.find((r) => r.id === role)!.label
