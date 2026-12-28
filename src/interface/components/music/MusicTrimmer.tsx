"use client"

import { useRef, useState } from "react"
import { SECTION_NOTES, lengthOf, moveEdge, plainLength, quickLengths, sectionLabel, slide, timeLabel, typedSection, usable, withLength, type Section } from "@/core/services/music/section"
import music from "./music.module.css"

type Part = "start" | "end" | "all"
const NAMES: Record<Part, string> = { start: "Start of your part", end: "End of your part", all: "Move your part" }

/** The whole song, with the part the video uses lit. Drag either end, drag the middle, type the times, or pick a length. */
export function MusicTrimmer({ peaks, total, section, onChange, playing, head }: {
  peaks: number[]; total: number; section: Section; onChange(s: Section): void; playing: boolean; head: React.RefObject<HTMLSpanElement | null>
}) {
  const track = useRef<HTMLDivElement>(null), drag = useRef<{ part: Part; x: number; from: Section } | null>(null)
  const [note, setNote] = useState<keyof typeof SECTION_NOTES | null>(null)
  /** What is being typed, until it is used. */
  const [draft, setDraft] = useState<{ start: string; end: string } | null>(null)
  const at = (s: number) => `${(s / total) * 100}%`
  const length = lengthOf(section), quick = quickLengths(total), fixed = quick.length === 1 && quick[0].seconds === length

  function put(next: Section, why: keyof typeof SECTION_NOTES | null = null) {
    setNote(why); setDraft(null)
    if (next.start !== section.start || next.end !== section.end) onChange(next)
  }
  function shift(part: Part, from: Section, by: number) {
    if (part === "all") return put(slide(from, from.start + by, total))
    const moved = moveEdge(from, part, from[part] + by, total)
    put(moved.section, moved.limit)
  }
  function down(e: React.PointerEvent, part: Part) {
    if (e.button !== 0) return
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    let from = section
    // Pressing outside the part brings it there.
    if (part === "all" && e.currentTarget === track.current) {
      const box = track.current!.getBoundingClientRect()
      from = slide(section, ((e.clientX - box.left) / box.width) * total - length / 2, total)
      put(from)
    }
    drag.current = { part, x: e.clientX, from }
  }
  function move(e: React.PointerEvent) {
    if (!drag.current) return
    e.stopPropagation()
    shift(drag.current.part, drag.current.from, ((e.clientX - drag.current.x) / track.current!.getBoundingClientRect().width) * total)
  }
  const up = () => { drag.current = null }
  function key(e: React.KeyboardEvent, part: Part) {
    const step = e.shiftKey ? 1 : 0.1
    const by = { ArrowLeft: -step, ArrowDown: -step, ArrowRight: step, ArrowUp: step, PageDown: -5, PageUp: 5, Home: -total, End: total }[e.key]
    if (by === undefined) return
    e.preventDefault()
    shift(part, section, by)
  }
  function applyTyped() {
    if (!draft) return
    const next = typedSection(section, draft.start, draft.end, total)
    put(next ?? section, next ? null : "range")
  }
  const grip = (part: Part) => ({
    role: "slider", tabIndex: 0, "aria-label": NAMES[part], "aria-valuemin": 0, "aria-valuemax": usable(total), "aria-valuenow": part === "end" ? section.end : section.start,
    "aria-valuetext": part === "all" ? sectionLabel(section) : timeLabel(section[part]), "data-music-grip": part,
    onPointerDown: (e: React.PointerEvent) => down(e, part), onKeyDown: (e: React.KeyboardEvent) => key(e, part),
  })

  return (
    <div data-testid="music-trimmer">
      <div className={music.wave}>
        <div ref={track} className={music.track} onPointerDown={(e) => down(e, "all")} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up}>
          <div className={music.bars} aria-hidden>
            {peaks.map((p, i) => { const t = ((i + 0.5) / peaks.length) * total; return <span key={i} className={`${music.bar} ${t >= section.start && t <= section.end ? music.barOn : ""}`} style={{ height: `${Math.max(5, p * 100)}%` }} /> })}
          </div>
          <div {...grip("all")} className={music.part} style={{ left: at(section.start), width: at(length) }} />
          {playing && <span ref={head} className={music.playhead} style={{ left: at(section.start) }} aria-hidden />}
          {(["start", "end"] as const).map((edge) => <div key={edge} {...grip(edge)} className={`${music.grip} ${edge === "end" ? music.gripEnd : ""}`} style={{ left: at(section[edge]) }} />)}
        </div>
      </div>
      <div className="mt-2 flex justify-between text-[13px] tabular-nums text-white/50" aria-hidden><span>0:00</span><span>{timeLabel(usable(total))}</span></div>

      <div className="mt-3 flex flex-wrap items-end gap-x-7 gap-y-3">
        <div className="flex gap-3" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) applyTyped() }}>
          {(["start", "end"] as const).map((edge) => (
            <label key={edge} className="block text-[13px] text-white/55">{edge === "start" ? "Start" : "End"}
              <input value={draft?.[edge] ?? timeLabel(section[edge])} autoComplete="off" enterKeyHint="done" maxLength={8} data-music-time={edge}
                onFocus={(e) => e.currentTarget.select()} onChange={(e) => setDraft({ start: timeLabel(section.start), end: timeLabel(section.end), ...draft, [edge]: e.target.value })}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); applyTyped() } else if (e.key === "Escape") { setDraft(null); setNote(null) } }}
                className={music.time} />
            </label>
          ))}
        </div>
        {!fixed && (
          <div role="group" aria-label="Quick length" className={`${music.tabs} min-w-0`}>
            {quick.map((q) => <button key={q.label} type="button" aria-pressed={length === q.seconds} onClick={() => put(withLength(section, q.seconds, total))} className={music.tab}>{q.label}</button>)}
          </div>
        )}
      </div>
      <p role="status" data-testid="music-trim-note" className={`mt-2 min-h-[20px] text-[13px] ${note ? "text-gold-200" : "text-white/50"}`}>{note ? SECTION_NOTES[note] : fixed ? `Your whole song, ${plainLength(length)}.` : "Drag the ends to trim, or the middle to move it."}</p>
    </div>
  )
}
