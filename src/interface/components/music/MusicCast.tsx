"use client"

import { useRef, useState } from "react"
import { MAX_CAST_PEOPLE, MAX_IN_SCENE, MAX_NAME_CHARS, MAX_OUTFITS, MAX_OUTFIT_CHARS, MAX_PLACE_CHARS, MUSIC_ROLES, MUSIC_SIZES, MUSIC_STYLES, type MusicRole, type MusicStyle } from "@/core/config/music"
import type { MusicView } from "@/core/services/music/engine"
import { FACE_PROBLEMS, type FaceProblem } from "@/core/services/music/face"
import { Check, ChevronDown, ImagePlus, Loader2, Pencil, Plus, Trash2, UserRound, X } from "@/interface/components/ui/icons"
import reels from "../reels/reels.module.css"
import styles from "./music.module.css"
import type { MusicApi } from "./music-api"
import type { Ask } from "./MusicBoard"
import { preparePicture, smallPhoto } from "./music-files"
import { clock, count, Tick, VoiceDot, words } from "./music-ui"
import { working, type Shot } from "./MusicCut"

/** Who is in the video, what they wear, and who is seen in each shot. */

type Person = MusicView["cast"][number]
type Tools = { view: MusicView; api: MusicApi; busy: string | null; ask: Ask; onError(m: string | null): void }
const roleOf = (role: MusicRole) => MUSIC_ROLES.find((r) => r.id === role)!.label

function Face({ url, className }: { url: string | null; className: string }) {
  return url
    // eslint-disable-next-line @next/next/no-img-element
    ? <img src={url} alt="" className={`${className} shrink-0 rounded-full object-cover object-[50%_25%]`} />
    : <span className={`${className} grid shrink-0 place-items-center rounded-full bg-white/[0.06] text-white/45`}><UserRound className="size-1/2" aria-hidden /></span>
}
function Pick({ label, value, onChange, disabled, children, hidden }: { label: string; value: string; onChange(v: string): void; disabled?: boolean; children: React.ReactNode; /** For when the words beside it already say it. */ hidden?: boolean }) {
  return (
    <label className="flex min-w-0 max-w-full flex-wrap items-center gap-x-3 py-1 text-[14px] text-white/60">
      <span className={hidden ? "sr-only" : ""}>{label}</span>
      <select value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} className={styles.select}>{children}</select>
    </label>
  )
}

/** Who the song's two singers are. */
function VoicesPanel({ view, api, busy, ask }: Tools) {
  const singers = view.cast.filter((p) => p.role !== "group")
  if (!singers.length) return null
  return (
    <section className="mt-8" aria-label="Voices" data-testid="music-voices">
      <h3 className="text-[15px] text-white/85">Voices</h3>
      <div className="mt-2 divide-y divide-white/[0.07] border-y border-white/[0.07]">
        {([1, 2] as const).map((v) => (
          <div key={v} className="flex min-h-14 items-center justify-between gap-4">
            <span className="flex items-center gap-3 text-[15px] text-white/80"><VoiceDot voice={v} />Singer {v}</span>
            <Pick hidden label={`Who is singer ${v}`} disabled={Boolean(busy)} value={String(view.voices.singers[v - 1] ?? "")} onChange={(id) => void ask("cast", () => api.cast(view.id, { do: "voice", voice: v, person: Number(id) }))}>{singers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Pick>
          </div>
        ))}
      </div>
      <p className="mt-3 text-[13px] leading-relaxed text-white/50">{singers.length < 2 ? "Two people sing in this song. Add the second singer to give them their own lines." : "Each singing shot shows whoever sings that line. Someone you choose for a shot yourself stays."}</p>
    </section>
  )
}

export function CastPanel(p: Tools & { /** Two people sing in this song. */ two: boolean }) {
  const { view, api, busy, ask } = p
  const [open, setOpen] = useState<number | null>(null), [adding, setAdding] = useState(false)
  const off = Boolean(busy)
  return (
    <section className="mt-6 max-w-[620px]" aria-label="Cast" data-testid="music-cast">
      {!view.cast.length && !adding && <p className="mb-4 max-w-[48ch] text-[15px] leading-relaxed text-white/60">Nobody yet. Add the people you want to see, and choose which shots they’re in.</p>}
      {view.cast.length > 0 && (
        <ul className="divide-y divide-white/[0.07] border-y border-white/[0.07]">
          {view.cast.map((person) => (
            <li key={person.id} data-music-person={person.name}>
              <div className="flex items-center gap-4 py-3">
                <Face url={person.photoUrl} className="size-14" />
                <p className="min-w-0 flex-1 text-[17px] text-white [overflow-wrap:anywhere]">{person.name}<span className="mt-0.5 block text-[13px] text-white/55">{roleOf(person.role)}{view.shots.length ? ` · ${person.shots ? `in ${count(person.shots, "shot")}` : "not in a shot yet"}` : ""}{person.looks.length > 1 ? ` · ${person.looks.length} outfits` : ""}</span></p>
                <button type="button" aria-expanded={open === person.id} onClick={() => setOpen(open === person.id ? null : person.id)} aria-label={`Change ${person.name}`} className="grid size-11 shrink-0 place-items-center text-white/55 transition-colors hover:text-white">{open === person.id ? <X className="size-4" aria-hidden /> : <Pencil className="size-4" aria-hidden />}</button>
              </div>
              {open === person.id && <PersonForm key={person.id} {...p} person={person} onGone={() => setOpen(null)} />}
            </li>
          ))}
        </ul>
      )}
      {adding ? <AddPerson {...p} onDone={() => setAdding(false)} />
        : view.cast.length < MAX_CAST_PEOPLE ? <button type="button" disabled={off} onClick={() => { setAdding(true); setOpen(null) }} className={`${reels.link} mt-2 inline-flex min-h-11 items-center gap-2 text-[15px]`}><Plus className="size-4" aria-hidden />Add a person or a group</button>
        : <p className="mt-3 text-[13px] text-white/50">A video can have {MAX_CAST_PEOPLE} people at most.</p>}
      {p.two && !adding && <VoicesPanel {...p} />}
      {view.canReplan && !adding && (
        <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2">
          <button type="button" disabled={off || view.busy} onClick={() => void ask("replan", () => api.replan(view.id))} className={reels.primary}>{busy === "replan" && <Loader2 className="size-4 animate-spin" aria-hidden />}{busy === "replan" ? "Writing the shots" : "Write them into the shots"}</button>
          <span className="text-[13px] text-white/50">Free. Only shots without a picture change.</span>
        </div>
      )}
    </section>
  )
}

function AddPerson({ view, api, busy, ask, onError, onDone }: Tools & { onDone(): void }) {
  const [photo, setPhoto] = useState<{ blob: Blob; url: string } | null>(null), [name, setName] = useState("")
  const [role, setRole] = useState<MusicRole>(view.cast.some((p) => p.role === "lead") ? "second" : "lead")
  const [agreed, setAgreed] = useState(false), [sending, setSending] = useState(false)
  const [face, setFace] = useState<{ blob: Blob; problem: FaceProblem | null } | null>(null)
  const file = useRef<HTMLInputElement>(null)
  const off = Boolean(busy) || sending, warning = role !== "group" && photo && face?.blob === photo.blob && face.problem ? FACE_PROBLEMS[face.problem] : null

  /** Only looked at once they've said they may use it. It advises; it never stops them. */
  function look(blob: Blob) { void smallPhoto(blob).then(api.face).then((r) => setFace({ blob, problem: r.problem })).catch(() => {}) }
  async function pick(f?: File) {
    if (!f) return
    onError(null)
    try { const blob = await preparePicture(f, null); setPhoto((old) => { if (old) URL.revokeObjectURL(old.url); return { blob, url: URL.createObjectURL(blob) } }); setAgreed(false) } catch (e) { onError(words(e)) }
  }
  async function add() {
    if (!photo) return
    setSending(true); onError(null)
    try {
      const path = await api.upload(photo.blob, "jpg")
      if (await ask("cast", () => api.cast(view.id, { do: "add", name, role, photo: path, rights: true }))) { URL.revokeObjectURL(photo.url); onDone() }
    } catch (e) { onError(words(e)) } finally { setSending(false) }
  }
  return (
    <form data-testid="music-add-person" className="border-b border-white/[0.07] py-5" onSubmit={(e) => { e.preventDefault(); if (photo && name.trim() && agreed && !off) void add() }}>
      <div className="flex items-start gap-5">
        <button type="button" disabled={off} onClick={() => file.current?.click()} aria-label={photo ? "Change the photo" : "Choose a photo"} className="grid size-24 shrink-0 place-items-center overflow-hidden rounded-2xl bg-white/[0.05] text-white/60 transition-colors hover:text-white focus-visible:outline-2 focus-visible:outline-white">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {photo ? <img src={photo.url} alt="" className="size-full object-cover object-[50%_25%]" /> : <ImagePlus className="size-6" aria-hidden />}
        </button>
        <input ref={file} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" tabIndex={-1} aria-label="Photo of this person" onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = "" }} />
        <div className="min-w-0 flex-1">
          <label className="block text-[13px] text-white/55">Name<input value={name} disabled={off} maxLength={MAX_NAME_CHARS} onChange={(e) => setName(e.target.value)} className={styles.line} autoComplete="off" /></label>
          <p className="mt-2 text-[13px] leading-relaxed text-white/50">{role === "group" ? "Use one photo with the whole group in it." : "Use a clear photo of one face, looking at the camera."}</p>
        </div>
      </div>
      <div className={`${styles.tabs} ${styles.small} mt-3`} role="radiogroup" aria-label="Role">
        {MUSIC_ROLES.map((r) => <button key={r.id} type="button" role="radio" aria-checked={role === r.id} disabled={off} onClick={() => setRole(r.id)} className={styles.tab}>{r.label}</button>)}
      </div>
      {photo && <Tick on={agreed} set={(v) => { setAgreed(v); if (v && role !== "group" && face?.blob !== photo.blob) look(photo.blob) }}>I may use this photo, and everyone in it agrees. They aren’t famous.</Tick>}
      {warning && <p role="status" className="mt-1 text-[13px] leading-relaxed text-gold-200">{warning} You can still use it, but shots may not look like them.</p>}
      <div className="mt-3 flex items-center gap-6">
        <button type="submit" disabled={off || !photo || !name.trim() || !agreed} className={reels.primary}>{off && <Loader2 className="size-4 animate-spin" aria-hidden />}Add to the cast</button>
        <button type="button" disabled={off} onClick={onDone} className={`${reels.link} min-h-11 text-[14px]`}>Cancel</button>
      </div>
    </form>
  )
}

function PersonForm({ view, api, busy, ask, person, onGone }: Tools & { person: Person; onGone(): void }) {
  const [name, setName] = useState(person.name), [outfit, setOutfit] = useState(""), [sure, setSure] = useState(false)
  const off = Boolean(busy), them = person.role === "group" ? "the group" : person.name
  const rename = () => { const next = name.trim(); if (!off && next && next !== person.name) void ask("cast", () => api.cast(view.id, { do: "change", person: person.id, name: next })) }
  return (
    <div data-testid="music-person-form" className="pb-5 sm:pl-[72px]">
      <form onSubmit={(e) => { e.preventDefault(); rename() }} className="flex flex-wrap items-end gap-x-6 gap-y-2">
        <label className="block min-w-[180px] flex-1 text-[13px] text-white/55">Name<input value={name} disabled={off} maxLength={MAX_NAME_CHARS} onChange={(e) => setName(e.target.value)} onBlur={rename} className={styles.line} autoComplete="off" /></label>
        <Pick label="Role" value={person.role} disabled={off} onChange={(role) => void ask("cast", () => api.cast(view.id, { do: "change", person: person.id, role: role as MusicRole }))}>{MUSIC_ROLES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}</Pick>
      </form>

      <p className="mt-5 text-[13px] text-white/55">Outfits</p>
      <ul>
        {person.looks.map((l, i) => (
          <li key={l.id} className="flex items-center gap-4 py-2">
            <span className="relative h-20 w-[46px] shrink-0 overflow-hidden rounded-lg bg-white/[0.05]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {l.url && <img src={l.url} alt={`${person.name}, full length`} className="absolute inset-0 size-full object-cover" />}
              {l.state === "working" && <span className="absolute inset-0 grid place-items-center bg-black/40"><Loader2 className="size-4 animate-spin text-white/80" aria-hidden /></span>}
            </span>
            <div className="min-w-0 flex-1 text-[14px] leading-snug text-white/80 [overflow-wrap:anywhere]">
              {l.words || "The clothes in the photo"}
              {l.state === "failed" && l.error && <p role="alert" className="mt-0.5 text-[12px] text-red-200">{l.error}</p>}
              <button type="button" disabled={off || l.state === "working"} onClick={() => void ask("outfit", () => api.outfit(view.id, l.id))} className={`${reels.link} block min-h-9 text-[13px]`}>{l.state === "working" ? "Making the picture" : l.url ? "Make it again · 1 picture" : "Make a full-length picture · 1 picture"}</button>
            </div>
            {i > 0 && <button type="button" disabled={off || l.state === "working"} aria-label={`Remove outfit: ${l.words}`} onClick={() => void ask("cast", () => api.cast(view.id, { do: "drop", look: l.id }))} className="grid size-11 shrink-0 place-items-center text-white/45 transition-colors hover:text-white"><Trash2 className="size-4" aria-hidden /></button>}
          </li>
        ))}
      </ul>
      <p className="text-[13px] leading-relaxed text-white/50">A full-length picture keeps {them} and the clothes the same from shot to shot.</p>
      {person.looks.length < MAX_OUTFITS && (
        <form className="mt-1 flex items-end gap-4" onSubmit={async (e) => { e.preventDefault(); if (!off && outfit.trim().length >= 3 && (await ask("cast", () => api.cast(view.id, { do: "outfit", person: person.id, words: outfit })))) setOutfit("") }}>
          <input value={outfit} disabled={off} maxLength={MAX_OUTFIT_CHARS} onChange={(e) => setOutfit(e.target.value)} aria-label={`Another outfit for ${person.name}`} placeholder="Another outfit: long red coat, black boots" className={`${styles.line} flex-1`} />
          <button type="submit" disabled={off || outfit.trim().length < 3} className={`${reels.link} min-h-11 text-[14px]`}>Add</button>
        </form>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-x-6 text-[14px]">
        {sure ? <>
          <span className="text-white/70">Remove {them} and the photo from this video?</span>
          <button type="button" disabled={off} onClick={async () => { if (await ask("cast", () => api.cast(view.id, { do: "remove", person: person.id }))) onGone(); else setSure(false) }} className="min-h-11 text-red-200 transition-colors hover:text-red-100">Remove</button>
          <button type="button" onClick={() => setSure(false)} className={`${reels.link} min-h-11`}>Keep</button>
        </> : <button type="button" disabled={off} onClick={() => setSure(true)} className={`${reels.link} min-h-11`}>Remove from the video</button>}
      </div>
    </div>
  )
}

/** Which lines are sung to the camera, and by whom. */
export function SingersPanel({ view, api, busy, ask, onTouch }: Tools & { onTouch(): void }) {
  const sung = view.shots.filter((s) => s.lyric), singers = view.cast.filter((p) => p.role !== "group")
  if (!view.shots.length) return null
  if (!view.hasSinger) return <p className="mt-6 max-w-[48ch] text-[14px] leading-relaxed text-white/55">Nobody sings to the camera in this video. For that, start a new one with the singer’s photo.</p>
  return (
    <section className="mt-8 max-w-[620px]" aria-label="Who sings">
      <h3 className="text-[15px] text-white/85">Who sings</h3>
      <ul className="mt-2 divide-y divide-white/[0.07] border-y border-white/[0.07]">
        {sung.map((s) => {
          const off = Boolean(busy) || working(s), now = singers.find((p) => p.looks.some((l) => l.id === s.who?.[0]))
          return (
            <li key={s.key} className="grid min-h-14 grid-cols-[minmax(0,1fr)_minmax(0,auto)] items-center gap-4">
              <p className="min-w-0 py-2 text-[14px] leading-snug text-white/75"><span className="block truncate">{s.lyric}</span><span className="flex items-center gap-2 text-[12px] text-white/45">{s.voice && <VoiceDot voice={s.voice} />}<span>Shot {s.n} · {clock(s.start)}{s.both ? " · both voices" : ""}</span></span></p>
              <Pick hidden label={`Who sings in shot ${s.n}`} disabled={off} value={s.sing ? String(now?.id ?? "") : ""} onChange={async (v) => {
                onTouch()
                const person = singers.find((p) => String(p.id) === v)
                if (!person) return void ask("switch", () => api.switchShot(view.id, s.key, false))
                if (!s.sing && !(await ask("switch", () => api.switchShot(view.id, s.key, true)))) return
                if (person !== now || !s.sing) void ask("scene", () => api.scene(view.id, s.key, { do: "who", who: [person.looks[0].id] }))
              }}>
                {singers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                <option value="">Nobody, a scene</option>
              </Pick>
            </li>
          )
        })}
      </ul>
      <p className="mt-3 text-[13px] leading-relaxed text-white/50">Changing this is free, but the shot needs a new picture.{sung.some((s) => s.sing && s.both) ? " Where both voices are heard, the lips follow the one you see. To show each of them, split the shot between their lines." : ""}</p>
    </section>
  )
}

/** Who, how close and where, for one shot. All of it free until a new picture is made. */
export function SceneTools({ shot, view, api, busy, ask, off, onTouch, onEdit }: Tools & { shot: Shot; off: boolean; onTouch(): void; onEdit(edit: Parameters<MusicApi["edit"]>[2], then: number): void }) {
  const [place, setPlace] = useState(shot.place), [more, setMore] = useState(false)
  const { id } = view, who = shot.who ?? []
  const send = (command: Parameters<MusicApi["scene"]>[2]) => { onTouch(); return ask("scene", () => api.scene(id, shot.key, command)) }
  const savePlace = () => { if (!off && place.trim() !== shot.place) void send({ do: "place", place }) }
  const wears = (p: Person) => p.looks.find((l) => who.includes(l.id))
  const people = shot.sing ? view.cast.filter((p) => p.role !== "group") : view.cast
  const others = view.shots.filter((s) => s.sing === shot.sing && s.n !== shot.n), full = !shot.sing && who.length >= MAX_IN_SCENE
  return (
    <div className="mt-4 border-t border-white/[0.07] pt-3" data-testid="music-scene-tools" aria-busy={busy === "scene"}>
      {people.length > 0 && (
        <div role="group" aria-label="Who is in it">
          <p className="text-[13px] text-white/55">{shot.sing ? "Who sings" : "Who is in it"}</p>
          <div className="mt-1 flex flex-wrap gap-x-5">
            {people.map((p) => {
              const on = wears(p)
              return (
                <span key={p.id} className="inline-flex max-w-full flex-wrap items-center gap-x-3">
                  <button type="button" data-music-who={p.name} aria-pressed={Boolean(on)} disabled={off || (!on && full) || (shot.sing && Boolean(on))} onClick={() => void send({ do: "who", who: shot.sing ? [p.looks[0].id] : on ? who.filter((l) => l !== on.id) : [...who, p.looks[0].id] })} className={`${styles.tab} !gap-2`}>
                    <Face url={p.photoUrl} className="size-7" />{p.name}{on && <Check className="size-3.5" aria-hidden />}
                  </button>
                  {on && p.looks.length > 1 && <Pick hidden label={`What ${p.name} wears`} value={String(on.id)} disabled={off} onChange={(v) => void send({ do: "who", who: who.map((l) => (l === on.id ? Number(v) : l)) })}>{p.looks.map((l) => <option key={l.id} value={l.id}>{l.words || "Clothes in the photo"}</option>)}</Pick>}
                </span>
              )
            })}
          </div>
          {full && <p className="text-[13px] leading-relaxed text-white/50">{MAX_IN_SCENE} people is the most one shot can show well. For more, split the shot in two.</p>}
          {!shot.sing && shot.who === null && <p className="text-[13px] leading-relaxed text-white/50">Nobody chosen, so the description decides.</p>}
        </div>
      )}
      <div className={`${styles.tabs} ${styles.small} mt-2`} role="radiogroup" aria-label="How close the camera is">
        {[null, ...MUSIC_SIZES.filter((s) => !shot.sing || s.sings)].map((s) => <button key={s?.id ?? "auto"} type="button" role="radio" data-music-size={s?.id ?? "auto"} aria-checked={shot.size === (s?.id ?? null)} disabled={off} onClick={() => { if (shot.size !== (s?.id ?? null)) void send({ do: "size", size: s?.id ?? null }) }} className={styles.tab}>{s?.label ?? "Auto"}</button>)}
      </div>
      <form className="mt-2 flex items-center gap-4" onSubmit={(e) => { e.preventDefault(); savePlace() }}>
        <input value={place} disabled={off} maxLength={MAX_PLACE_CHARS} onFocus={onTouch} onChange={(e) => setPlace(e.target.value)} onBlur={savePlace} aria-label="Where, and the mood" placeholder="Where, and the mood: empty beach at dawn, calm" className={`${styles.line} flex-1`} />
        {place.trim() !== shot.place && <button type="submit" data-music-action="place" disabled={off} className={`${reels.link} min-h-11 text-[14px]`}>Save</button>}
      </form>
      <div className="mt-2 flex flex-wrap items-center gap-x-6 text-[14px]">
        {shot.n > 1 && <button type="button" data-music-action="same" disabled={off} onClick={() => void send({ do: "same" })} className={`${reels.link} min-h-11`}>Same as shot {shot.n - 1}</button>}
        <button type="button" aria-expanded={more} onClick={() => setMore(!more)} className={`${reels.link} inline-flex min-h-11 items-center gap-1.5`}>More options<ChevronDown className={`size-4 transition-transform duration-200 ${more ? "rotate-180" : ""}`} aria-hidden /></button>
      </div>
      {more && (
        <div className="flex flex-col items-start gap-1">
          <Pick label="Look of this shot" value={shot.look ?? ""} disabled={off} onChange={(v) => void send({ do: "look", look: (v || null) as MusicStyle | null })}><option value="">Same as the video</option>{MUSIC_STYLES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</Pick>
          <Pick label="Look of the whole video" value={MUSIC_STYLES.some((s) => s.id === view.style) ? view.style : ""} disabled={Boolean(busy) || view.shots.some((s) => s.still.state === "working")} onChange={(v) => { onTouch(); void ask("style", () => api.style(id, v as MusicStyle)) }}>{!MUSIC_STYLES.some((s) => s.id === view.style) && <option value="" disabled>An earlier look</option>}{MUSIC_STYLES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</Pick>
          {others.length > 0 && <Pick label="Trade places with" value="" disabled={off} onChange={(v) => { const other = others.find((s) => String(s.key) === v); if (other) onEdit({ do: "swap", with: other.key }, other.n) }}><option value="" disabled>Choose a shot</option>{others.map((s) => <option key={s.key} value={s.key} disabled={working(s)}>Shot {s.n}, {clock(s.start)}</option>)}</Pick>}
          <button type="button" data-music-action="remove" disabled={off || !shot.can.remove} title={shot.can.remove ? undefined : "The shots beside it can't fill its time"} onClick={() => onEdit({ do: "remove" }, Math.max(1, shot.n - 1))} className={`${reels.link} min-h-11 text-[14px]`}>{shot.can.remove ? "Remove this shot" : "Can’t remove: the shots beside it are too long"}</button>
        </div>
      )}
    </div>
  )
}
