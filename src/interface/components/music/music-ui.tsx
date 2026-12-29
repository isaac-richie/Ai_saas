import { musicStyle } from "@/core/config/music"
import type { Voice } from "@/core/services/music/phrases"
import music from "./music.module.css"

/** Small pieces every Music Video screen shares. */
export const POLL_MS = 4000
export const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`
/** With tenths, for placing cuts. */
export const clockT = (s: number) => { const t = Math.round(s * 10); return `${Math.floor(t / 600)}:${String(Math.floor(t / 10) % 60).padStart(2, "0")}.${t % 10}` }
export const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`
export const words = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong. Try again.")

/** "16:9" as a number. */
export const ratioOf = (shape: string) => { const [w, h] = shape.split(":").map(Number); return w / h }
export function Tick({ on, set, marked, children }: { on: boolean; /** The lyrics choice, which Visio can also set. */ marked?: boolean; set(v: boolean): void; children: React.ReactNode }) {
  return <label className="flex min-h-11 cursor-pointer items-center gap-3 text-[14px] text-white/75"><input type="checkbox" data-music-captions={marked || undefined} checked={on} onChange={(e) => set(e.target.checked)} className="size-[18px] shrink-0 accent-[#d9c08a]" />{children}</label>
}

/** One picture per style: the start screen's frame, and what stands in for a shot before it has a picture. */
export const lookPicture = (style: string) => `/music/${musicStyle(style).id}.webp`

/** The song as it is, or the singing on its own. */
export function Hear({ vocals, set }: { vocals: boolean; set(vocals: boolean): void }) {
  return (
    <div className={`${music.tabs} ${music.small}`} role="radiogroup" aria-label="What to hear">
      {[false, true].map((v) => <button key={String(v)} type="button" role="radio" aria-checked={vocals === v} onClick={() => set(v)} className={music.tab}>{v ? "Vocals only" : "Full song"}</button>)}
    </div>
  )
}

/** Marks a singer by colour wherever their lines are. */
export function VoiceDot({ voice }: { voice: Voice }) { return <span data-voice={voice} className={music.voiceDot} aria-hidden /> }
