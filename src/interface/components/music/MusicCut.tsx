"use client"

import Image from "next/image"
import { useRef, useState } from "react"
import type { MusicReply } from "@/core/actions/music-video"
import type { MusicView } from "@/core/services/music/engine"
import type { ShotEdit } from "@/core/services/music/edit"
import { ArrowLeft, ArrowRight, Check, Loader2, Mic, Scissors } from "@/interface/components/ui/icons"
import reels from "../reels/reels.module.css"
import styles from "./music.module.css"
import type { MusicApi } from "./music-api"
import { clock, clockT, count, VoiceDot } from "./music-ui"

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
export function TimeLine({ view, look, on, at, head, off, onPick, onTrim }: { /** Nothing can be changed right now. */ off: boolean; /** Dragged the end of a shot. */ onTrim(shot: Shot, to: number): void; view: MusicView; look: string; on: number | null; at: number; head: React.Ref<HTMLDivElement>; onPick(n: number, at: number): void }) {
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
      {!off && view.shots.slice(0, -1).map((s, i) => s.can.ends.length > 1 && !working(s) && !working(view.shots[i + 1]) && <CutHandle key={`${s.key} ${s.end}`} shot={s} next={view.shots[i + 1]} seconds={view.seconds} onTrim={onTrim} />)}
      <div className={styles.voice} aria-hidden>{view.lines.map((l) => <span key={l.start} data-voice={l.by ?? undefined} style={{ left: pct(l.start), width: pct(l.end - l.start) }} />)}</div>
      <div ref={head} className={styles.playhead} style={{ left: pct(at) }} />
    </div>
  )
}

/** Drags the cut between two shots, from one good place to the next. The arrows in the shot's tools do the same without a pointer. */
function CutHandle({ shot, next, seconds, onTrim }: { shot: Shot; next: Shot; seconds: number; onTrim(shot: Shot, to: number): void }) {
  const [to, setTo] = useState<number | null>(null)
  const from = useRef<number | null>(null)
  /** The time is written where there is room for it. */
  const [left, setLeft] = useState(false)
  const place = to ?? shot.end
  // A scene that gets shorter keeps its clip. Singing keeps it only when it starts on the same word.
  const again = place !== shot.end && ((shot.clip.url && place > shot.end) || (next.clip.url && (next.sing || place < shot.end)))
  const drop = () => { from.current = null; setTo(null) }
  return (
    <div className={styles.cut} data-music-cut={shot.n} data-dragging={to !== null || undefined} data-left={left || undefined} style={{ left: `${(place / seconds) * 100}%` }} aria-hidden
      onPointerDown={(e) => { if (e.button) return; e.currentTarget.setPointerCapture(e.pointerId); from.current = e.clientX; setTo(shot.end) }}
      onPointerMove={(e) => {
        if (from.current === null) return
        const row = e.currentTarget.parentElement!.parentElement!.getBoundingClientRect()
        setLeft(e.clientX > row.left + row.width / 2)
        const wanted = shot.end + ((e.clientX - from.current) / e.currentTarget.parentElement!.clientWidth) * seconds
        setTo(shot.can.ends.reduce((best, p) => (Math.abs(p - wanted) < Math.abs(best - wanted) ? p : best)))
      }}
      onPointerUp={() => { const moved = from.current !== null && to !== null && to !== shot.end; if (moved) onTrim(shot, to); drop() }} onPointerCancel={drop}>
      <span />
      {to !== null && <em>{clockT(place)}{again ? " · films again" : ""}</em>}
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
      </div>
      <p className="text-[13px] leading-relaxed text-white/50">{shot.clip.url ? (shot.sing ? "Already filmed. Ending it sooner is free; any other change to its length means filming it again." : "Already filmed. Making it shorter is free; making it longer means filming it again.") : "Cuts land between words. Changing them is free."}</p>
    </div>
  )
}

export function SongStep({ view, at, api, busy, ask, onTouch, onSeek }: { view: MusicView; at: number; api: MusicApi; busy: string | null; ask(name: string, work: () => Promise<MusicReply>): Promise<boolean>; onTouch(): void; onSeek(at: number): void }) {
  /** The lines being corrected. */
  const [texts, setTexts] = useState<string[] | null>(null)
  const making = view.shots.some(working)
  if (!view.lines.length) return <p className="mt-6 max-w-[48ch] text-[15px] leading-relaxed text-white/60">No words were heard in this part of the song.</p>
  // Lines that changed somewhere else are read again, not saved over.
  if (texts && texts.length === view.lines.length) return (
    <form className="mt-6 max-w-[560px]" data-testid="music-fix-words" onSubmit={async (e) => { e.preventDefault(); if (await ask("words", () => api.words(view.id, texts))) setTexts(null) }}>
      <p className="text-[14px] leading-relaxed text-white/60">Free. Nothing is filmed again, because the lips follow the recording. Clear a line nobody sings.</p>
      <ol className="mt-3">
        {view.lines.map((l, i) => (
          <li key={l.start} className="flex items-center gap-4 border-b border-white/[0.07]">
            <span className="w-9 shrink-0 text-[13px] tabular-nums text-white/45">{clock(l.start)}</span>{l.by && <VoiceDot voice={l.by} />}
            <input data-music-line={i} value={texts[i]} onChange={(e) => setTexts(texts.map((t, k) => (k === i ? e.target.value.slice(0, 300) : t)))} aria-label={`Line at ${clock(l.start)}`} className={`${reels.display} min-h-11 min-w-0 flex-1 !border-0 !bg-transparent !px-0 text-[18px] text-white shadow-none focus:outline-none`} />
          </li>
        ))}
      </ol>
      <div className="mt-4 flex flex-wrap items-center gap-x-6">
        <button type="submit" data-music-action="savewords" disabled={Boolean(busy) || making || texts.every((t, i) => t === view.lines[i].text)} className={reels.primary}>{busy === "words" && <Loader2 className="size-4 animate-spin" aria-hidden />}Save the words</button>
        <button type="button" onClick={() => setTexts(null)} className={`${reels.link} min-h-11 text-[14px]`}>Cancel</button>
      </div>
    </form>
  )
  return (
    <>
    <button type="button" data-music-action="fixwords" disabled={Boolean(busy) || making} title={making ? "Wait for what's being made to finish" : undefined} onClick={() => { onTouch(); setTexts(view.lines.map((l) => l.text)) }} className={`${reels.link} mt-4 min-h-11 text-[14px]`}>Fix the words</button>
    <ol className="mt-1 max-w-[560px]">
      {view.lines.map((l) => {
        const now = at >= l.start - 0.2 && at < l.end + 0.2
        return (
          <li key={l.start}>
            <button type="button" onClick={() => onSeek(Math.max(0, l.start - 0.1))} aria-current={now || undefined} className={`flex min-h-11 w-full items-baseline gap-4 py-2 text-left transition-colors hover:text-white ${now ? "text-gold-100" : "text-white/65"}`}>
              <span className="w-9 shrink-0 text-[13px] tabular-nums text-white/45">{clock(l.start)}</span>{l.by && <span className="shrink-0"><VoiceDot voice={l.by} /><span className="sr-only">Singer {l.by}: </span></span>}<span className={`${reels.display} text-[18px] leading-snug [overflow-wrap:anywhere]`}>{l.text}</span>
            </button>
          </li>
        )
      })}
    </ol>
    </>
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
