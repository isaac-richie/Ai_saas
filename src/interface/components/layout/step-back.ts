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
let pages: string[] = []
export const seePage = (page: string) => { pages = visit(pages, page) }
export const cameFrom = () => pages.length > 1

/** The pages opened since the studio was loaded. Going to the one before counts as going back, not as a new page. */
export function visit(pages: readonly string[], page: string): string[] {
  if (pages.at(-1) === page) return [...pages]
  return pages.at(-2) === page ? pages.slice(0, -1) : [...pages, page].slice(-50)
}
