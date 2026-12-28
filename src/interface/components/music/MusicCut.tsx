"use client"

import Image from "next/image"
import type { MusicView } from "@/core/services/music/engine"
import type { ShotEdit } from "@/core/services/music/edit"
import { ArrowLeft, ArrowRight, Check, Loader2, Mic, Scissors } from "@/interface/components/ui/icons"
import reels from "../reels/reels.module.css"
import styles from "./music.module.css"
import { clock, clockT, count } from "./music-ui"

/** The Advanced parts of the board: the cut on a time line, and what each step shows. */

export type Shot = MusicView["shots"][number]
export const working = (s: Shot) => s.still.state === "working" || s.clip.state === "working"
const missed = (s: Shot) => s.clip.state === "failed" || (s.still.state === "failed" && !s.still.id)
export const label = (s: Shot) => (s.still.again || s.clip.again ? "trying again, free" : s.still.state === "working" ? "making the picture" : s.clip.state === "working" ? "filming" : s.clip.url ? "filmed" : missed(s) ? "didn’t come through" : s.still.approved ? "approved" : s.still.id ? "to approve" : "no picture yet")

/** What a shot looks like wherever it is small: its picture, and one mark for how far it is. */
export function ShotFace({ shot: s, look }: { shot: Shot; look: string }) {
  return (
    <>
      {!s.still.url && <Image src={look} alt="" fill sizes="100px" className={styles.waiting} />}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {s.still.url && <img src={s.still.url} alt="" className={`absolute inset-0 size-full object-cover ${working(s) ? "opacity-35" : ""}`} />}
      {working(s) && <span className="absolute inset-0 grid place-items-center"><Loader2 className="size-4 animate-spin text-white/80" aria-hidden /></span>}
      {!working(s) && s.clip.url && <span className="absolute bottom-1 right-1 grid size-4 place-items-center rounded-full bg-[#d9c08a] text-[#15120b]"><Check className="size-2.5" aria-hidden /></span>}
      {!working(s) && !s.clip.url && (s.clip.state === "failed" || s.still.state === "failed") && <span className="absolute bottom-1 right-1 size-2.5 rounded-full bg-red-400" />}
      {s.sing && <Mic className="absolute left-1 top-1 size-3 text-white drop-shadow" aria-hidden />}
    </>
  )
}

/** The whole song from left to right: every shot as long as it lasts, the singing under it, and where the song is. */
export function TimeLine({ view, look, on, at, head, onPick }: { view: MusicView; look: string; on: number | null; at: number; head: React.Ref<HTMLDivElement>; onPick(n: number, at: number): void }) {
  const pct = (s: number) => `${(s / view.seconds) * 100}%`
  return (
    <div className={styles.track} style={{ width: `${view.seconds * 17}px` }}>
      {view.shots.map((s) => (
        <button key={s.key} type="button" data-music-shot={s.n} aria-pressed={s.n === on} aria-label={`Shot ${s.n}, ${s.sing ? "singing" : "scene"}, ${label(s)}, ${clock(s.start)} to ${clock(s.end)}`}
          // A press from the keyboard or from Visio has no place, so it means the start of the shot.
          onClick={(e) => { const box = e.currentTarget.getBoundingClientRect(); onPick(s.n, e.detail ? s.start + Math.max(0, Math.min(0.98, (e.clientX - box.left) / box.width)) * (s.end - s.start) : s.start) }}
          className={`${styles.block} ${s.n === on ? styles.blockOn : ""}`} style={{ left: pct(s.start), width: pct(s.end - s.start) }}>
          <span className={styles.blockFace}><ShotFace shot={s} look={look} /></span>
        </button>
      ))}
      <div className={styles.voice} aria-hidden>{view.lines.map((l) => <span key={l.start} style={{ left: pct(l.start), width: pct(l.end - l.start) }} />)}</div>
      <div ref={head} className={styles.playhead} style={{ left: pct(at) }} />
    </div>
  )
}

/** Where a shot starts and ends, and cutting it in two, joining it or moving it. All of it free. */
export function CutTools({ shot, view, off, at, onEdit, onPlay }: { shot: Shot; view: MusicView; off: boolean; /** Where the song is. */ at: number; onEdit(edit: ShotEdit, then: number): void; onPlay(): void }) {
  const { can, n } = shot
  // Where the creator paused, or else the middle.
  const inside = at > shot.start + 0.2 && at < shot.end - 0.2, wanted = inside ? at : (shot.start + shot.end) / 2
  const split = can.splits.length ? can.splits.reduce((best, p) => (Math.abs(p - wanted) < Math.abs(best - wanted) ? p : best)) : null
  const edge = (name: "start" | "end") => (
    <div className="flex items-center gap-1">
      <span className="w-12 text-[13px] text-white/50">{name === "start" ? "Starts" : "Ends"}</span>
      {(["earlier", "later"] as const).map((way) => (
        <button key={way} type="button" data-music-trim={`${name} ${way}`} disabled={off || can[name][way] === null} onClick={() => onEdit({ do: "trim", edge: name, to: can[name][way]! }, n)} aria-label={`${name === "start" ? "Start" : "End"} shot ${n} ${way}`} className={`${styles.nudge} ${way === "earlier" ? "" : "order-last"}`}>
          {way === "earlier" ? <ArrowLeft className="size-4" aria-hidden /> : <ArrowRight className="size-4" aria-hidden />}
        </button>
      ))}
      <span className="min-w-[58px] text-center text-[15px] tabular-nums text-white/90">{clockT(shot[name])}</span>
    </div>
  )
  const last = view.shots[n - 2]
  return (
    <div className="mt-3">
      <div className="flex flex-wrap items-center gap-x-8 gap-y-1">{edge("start")}{edge("end")}<span className="text-[13px] tabular-nums text-white/50">{(shot.end - shot.start).toFixed(1)} s</span></div>
      <div className="mt-1 flex flex-wrap items-center gap-x-6 text-[14px]">
        <button type="button" onClick={onPlay} className={`${reels.link} min-h-11`}>Play this shot</button>
        <button type="button" data-music-action="split" data-at={split === null ? undefined : clockT(split)} disabled={off || split === null} onClick={() => onEdit({ do: "split", at: split! }, n)} className={`${reels.link} inline-flex min-h-11 items-center gap-2`}><Scissors className="size-3.5" aria-hidden />{split === null ? "Too short to split" : `Split at ${clockT(split)}`}</button>
        {n < view.shots.length
          ? <button type="button" data-music-action="join" data-with={n + 1} disabled={off || !can.join} title={can.join ? undefined : "Together they would be longer than 10 seconds"} onClick={() => onEdit({ do: "join" }, n)} className={`${reels.link} min-h-11`}>Join with shot {n + 1}</button>
          : last && <button type="button" data-music-action="join" data-with={n - 1} disabled={off || !last.can.join} title={last.can.join ? undefined : "Together they would be longer than 10 seconds"} onClick={() => onEdit({ do: "join" }, n - 1)} className={`${reels.link} min-h-11`}>Join with shot {n - 1}</button>}
        {!shot.sing && (["earlier", "later"] as const).map((way) => can.move[way] && <button key={way} type="button" disabled={off} onClick={() => onEdit({ do: "move", by: way === "earlier" ? -1 : 1 }, can.move[way]!)} className={`${reels.link} min-h-11`}>Swap with shot {can.move[way]}</button>)}
      </div>
      <p className="text-[13px] leading-relaxed text-white/50">{shot.clip.url ? (shot.sing ? "Already filmed. Ending it sooner is free; any other change to its length means filming it again." : "Already filmed. Making it shorter is free; making it longer means filming it again.") : "Cuts land between words. Changing them is free."}</p>
    </div>
  )
}

export function SongStep({ view, at, onSeek }: { view: MusicView; at: number; onSeek(at: number): void }) {
  if (!view.lines.length) return <p className="mt-6 max-w-[48ch] text-[15px] leading-relaxed text-white/60">No words were heard in this part of the song.</p>
  return (
    <ol className="mt-6 max-w-[560px]">
      {view.lines.map((l) => {
        const now = at >= l.start - 0.2 && at < l.end + 0.2
        return (
          <li key={l.start}>
            <button type="button" onClick={() => onSeek(Math.max(0, l.start - 0.1))} aria-current={now || undefined} className={`flex min-h-11 w-full items-baseline gap-4 py-2 text-left transition-colors hover:text-white ${now ? "text-gold-100" : "text-white/65"}`}>
              <span className="w-9 shrink-0 text-[13px] tabular-nums text-white/45">{clock(l.start)}</span><span className={`${reels.display} text-[18px] leading-snug [overflow-wrap:anywhere]`}>{l.text}</span>
            </button>
          </li>
        )
      })}
    </ol>
  )
}

export function CastStep({ view, off, onSwitch }: { view: MusicView; off: boolean; onSwitch(shot: Shot): void }) {
  const sung = view.shots.filter((s) => s.lyric)
  if (!view.hasSinger) return <p className="mt-6 max-w-[48ch] text-[15px] leading-relaxed text-white/60">This video has no singer, so every shot is a scene. To add one, start a new video with their photo.</p>
  return (
    <section className="mt-6 max-w-[560px]" aria-label="Cast">
      <div className="flex items-center gap-4">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {view.singerUrl && <img src={view.singerUrl} alt="Your singer" className="size-16 shrink-0 rounded-full object-cover object-[50%_25%]" />}
        <p className="text-[17px] text-white">Your singer<span className="mt-0.5 block text-[13px] text-white/55">Sings in {view.shots.filter((s) => s.sing).length} of {count(view.shots.length, "shot")}</span></p>
      </div>
      <ul className="mt-4 divide-y divide-white/[0.07] border-y border-white/[0.07]">
        {sung.map((s) => (
          <li key={s.key} className="flex min-h-14 items-center gap-4">
            <p className="min-w-0 flex-1 py-2 text-[14px] leading-snug text-white/75"><span className="block truncate">{s.lyric}</span><span className="text-[12px] text-white/45">Shot {s.n} · {clock(s.start)}</span></p>
            <div className={`${styles.tabs} ${styles.small} shrink-0`} role="radiogroup" aria-label={`Shot ${s.n}`}>
              {[true, false].map((sing) => <button key={String(sing)} type="button" role="radio" aria-checked={s.sing === sing} disabled={off || working(s)} onClick={() => { if (s.sing !== sing) onSwitch(s) }} className={styles.tab}>{sing ? "Sings" : "Scene"}</button>)}
            </div>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-[13px] leading-relaxed text-white/50">Changing this is free, but the shot needs a new picture.</p>
    </section>
  )
}

/** What every shot costs, and where it stands. Adds up to the number on the button. */
export function MakeStep({ view, onPick }: { view: MusicView; onPick(shot: Shot): void }) {
  return (
    <ul className="mt-6 max-w-[560px] divide-y divide-white/[0.07] border-y border-white/[0.07]" aria-label="What each shot costs">
      {view.shots.map((s) => (
        <li key={s.key}>
          <button type="button" onClick={() => onPick(s)} className="flex min-h-12 w-full items-center gap-4 py-2 text-left text-[14px] text-white/75 transition-colors hover:text-white">
            <span className="w-14 shrink-0">Shot {s.n}</span>
            <span className="min-w-0 flex-1 truncate text-[13px] text-white/50">{s.sing ? "Singing" : "Scene"} · {(s.end - s.start).toFixed(1)} s · {label(s)}</span>
            <span className="shrink-0 tabular-nums">{s.clip.url ? "Paid" : s.clip.again ? "Trying again" : s.clip.state === "working" ? "Filming" : count(s.units, "unit")}</span>
          </button>
        </li>
      ))}
    </ul>
  )
}
