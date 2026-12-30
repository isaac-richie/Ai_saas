"use client"

import { useCallback, useSyncExternalStore } from "react"
import music from "./music.module.css"

/** Quick shows one next step. Advanced opens the same video, with every step and the cut itself, to change by hand. */
export const MUSIC_STEPS = [
  { id: "song", label: "Song" }, { id: "cast", label: "Cast" }, { id: "scenes", label: "Scenes" }, { id: "preview", label: "Preview" }, { id: "make", label: "Make" },
] as const
export type MusicStep = (typeof MUSIC_STEPS)[number]["id"]

// The choice is kept on this device. Without storage it lasts as long as the page.
const KEY = "visio:music-advanced", CHANGED = "visio:music-mode"
let unsaved = false
const read = () => { try { return localStorage.getItem(KEY) === "1" } catch { return unsaved } }
const watch = (tell: () => void) => { window.addEventListener(CHANGED, tell); window.addEventListener("storage", tell); return () => { window.removeEventListener(CHANGED, tell); window.removeEventListener("storage", tell) } }
export function useAdvanced(): [boolean, (on: boolean) => void] {
  const on = useSyncExternalStore(watch, read, () => false)
  const set = useCallback((next: boolean) => {
    unsaved = next
    try { localStorage.setItem(KEY, next ? "1" : "0") } catch { /* private browsing */ }
    window.dispatchEvent(new Event(CHANGED))
  }, [])
  return [on, set]
}

export function ModeSwitch({ advanced, set }: { advanced: boolean; set(on: boolean): void }) {
  return (
    <div className={`${music.tabs} ${music.small} shrink-0`} role="radiogroup" aria-label="How much to show">
      {[false, true].map((on) => <button key={String(on)} type="button" role="radio" aria-checked={advanced === on} data-music-mode={on ? "advanced" : "quick"} onClick={() => set(on)} className={music.tab}>{on ? "Advanced" : "Quick"}</button>)}
    </div>
  )
}

export function StepBar({ step, open, onPick }: { step: MusicStep; open: readonly MusicStep[]; onPick(step: MusicStep): void }) {
  return (
    <nav aria-label="Steps" className="studio-steps">
      {MUSIC_STEPS.map((s) => <button key={s.id} type="button" data-music-tab={s.id} disabled={!open.includes(s.id)} aria-current={s.id === step ? "step" : undefined} onClick={() => onPick(s.id)} className="studio-step">{s.label}</button>)}
    </nav>
  )
}
