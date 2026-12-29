"use client"

import { createContext, useContext, useEffect, useRef, useSyncExternalStore } from "react"

/**
 * One Back button for the whole studio, in the page header. A section with steps says where Back leads from the
 * step on screen; everywhere else it goes to the page before this one.
 */
export type BackStep = { /** Where it leads, as the button says it: "Back to the words". */ to: string; go(): void; /** Shown but not pressable, while something is being saved. */ off?: boolean }

let steps: BackStep[] = []
const watchers = new Set<() => void>()
const tell = () => watchers.forEach((w) => w())
const watch = (w: () => void) => { watchers.add(w); return () => { watchers.delete(w) } }

export function offerBack(step: BackStep) {
  steps = [...steps, step]; tell()
  return () => { steps = steps.filter((s) => s !== step); tell() }
}
export const backStep = () => steps.at(-1) ?? null
export const useBackStep = () => useSyncExternalStore(watch, backStep, () => null)

/** Off for a section that is kept on the page but hidden, so its steps don't answer for the one on screen. */
export const OnScreen = createContext(true)

/** Null on the first step: Back then leaves the section. */
export function useStepBack(step: BackStep | null) {
  const shown = useContext(OnScreen), latest = useRef(step)
  useEffect(() => { latest.current = step })
  const to = shown ? step?.to ?? null : null, off = Boolean(step?.off)
  useEffect(() => (to === null ? undefined : offerBack({ to, off, go: () => latest.current?.go() })), [to, off])
}

/** Kept here, not in the header: the editor has no header, and coming back from it must not forget the way. */
let pages: string[] | null = null
/** Pages at or below this many were opened before the studio last loaded in full, so the browser's own way back may leave it. */
let before = 0
const TRAIL = "visiowave.trail"
export function seePage(page: string) {
  if (!pages) { pages = visit(saved(), page); before = pages.length } else pages = visit(pages, page)
  before = Math.min(before, pages.length)
  try { sessionStorage.setItem(TRAIL, JSON.stringify(pages)) } catch { /* Private windows can refuse; Back still works until a reload. */ }
}
/** A refresh or a new version reloads everything; the way back is kept with the tab. */
function saved(): string[] {
  try {
    const list: unknown = JSON.parse(sessionStorage.getItem(TRAIL) ?? "[]")
    return Array.isArray(list) ? list.filter((p): p is string => typeof p === "string" && /^\/(dashboard|dev)(\/|$)/.test(p)) : []
  } catch { return [] }
}
/** "history" for a page opened since the studio loaded; otherwise the page to open. */
export function wayBack(): "history" | string {
  if (!pages || pages.length < 2) return "/dashboard"
  return pages.length > before ? "history" : pages[pages.length - 2]
}

/** The pages opened in this tab. Going to the one before counts as going back, not as a new page. */
export function visit(pages: readonly string[], page: string): string[] {
  if (pages.at(-1) === page) return [...pages]
  return pages.at(-2) === page ? pages.slice(0, -1) : [...pages, page].slice(-50)
}
