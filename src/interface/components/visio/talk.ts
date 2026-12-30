"use client"

import { useSyncExternalStore } from "react"

/**
 * Lets a page put "Talk to Visio" where people type. While that button is on screen the floating mic
 * steps aside, so it covers nothing. There is nothing to press until Visio is ready on this page.
 */
type Talk = () => void
let talk: Talk | null = null
const listeners = new Set<() => void>()

export function offerTalk(next: Talk): () => void {
  talk = next
  listeners.forEach((tell) => tell())
  return () => {
    if (talk !== next) return
    talk = null
    listeners.forEach((tell) => tell())
  }
}

export function useTalk(): Talk | null {
  return useSyncExternalStore(
    (tell) => { listeners.add(tell); return () => listeners.delete(tell) },
    () => talk,
    () => null,
  )
}

/** True while a page's own talk button can be seen, clear of the bars at the top and bottom. */
export function talkInView(height: number): boolean {
  for (const button of document.querySelectorAll<HTMLElement>("[data-visio-talk]")) {
    const rect = button.getBoundingClientRect()
    if (rect.width && rect.height && rect.top >= 56 && rect.bottom <= height - 72) return true
  }
  return false
}
