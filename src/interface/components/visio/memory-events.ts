import type { MemoryView } from "@/core/actions/creative-memory"

const EVENT = "visio:memory"

/** Tells any open memory view (Settings) that Visio changed what it remembers. */
export function announceMemory(view: MemoryView | undefined) {
  if (view) window.dispatchEvent(new CustomEvent<MemoryView>(EVENT, { detail: view }))
}

export function onMemoryChange(listener: (view: MemoryView) => void) {
  const handle = (event: Event) => listener((event as CustomEvent<MemoryView>).detail)
  window.addEventListener(EVENT, handle)
  return () => window.removeEventListener(EVENT, handle)
}
