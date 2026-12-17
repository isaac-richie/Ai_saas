/** Lets the rest of the studio hear how a Create submission went, without knowing the Create page. */
export type VideoSubmitted = { ok: true; taskId: string } | { ok: false; error: string }
const EVENT = "visiowave:video-submitted"

export function announceVideoSubmitted(detail: VideoSubmitted) {
  window.dispatchEvent(new CustomEvent(EVENT, { detail }))
}
export function onVideoSubmitted(listener: (detail: VideoSubmitted) => void): () => void {
  const handle = (event: Event) => listener((event as CustomEvent<VideoSubmitted>).detail)
  window.addEventListener(EVENT, handle)
  return () => window.removeEventListener(EVENT, handle)
}
