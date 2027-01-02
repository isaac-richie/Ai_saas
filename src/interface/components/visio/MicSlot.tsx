"use client"

import { useSyncExternalStore } from "react"

// The agent lives above navigation. Only its button moves when an editor
// replaces the studio header, so the recorder and audio player stay mounted.
let slot: HTMLDivElement | null = null
const listeners = new Set<() => void>()

function subscribe(notify: () => void) {
  listeners.add(notify)
  return () => { listeners.delete(notify) }
}

export function registerMicSlot(node: HTMLDivElement | null) {
  if (!node) return
  slot = node
  listeners.forEach(notify => notify())
  return () => {
    if (slot !== node) return
    slot = null
    listeners.forEach(notify => notify())
  }
}

export function useMicSlot() {
  return useSyncExternalStore(subscribe, () => slot, () => null)
}

export function MicSlot() {
  return <div ref={registerMicSlot} data-visio className="ml-auto shrink-0 empty:hidden" />
}
