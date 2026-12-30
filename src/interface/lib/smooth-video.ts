/**
 * Plays a silent backdrop film without stop-start. The still picture stays up until the browser says it
 * can play to the end without waiting; if the connection drops later, the film rests until it can again.
 * It plays only while on screen. Returns a function that stops all of this.
 */

/** A wait shorter than this is a loop or a seek, not a slow connection. */
const STALL_MS = 350
const CHECK_MS = 1000

/** Browsers guess early on slow lines, so this much of the film must be here before it starts. */
const HEAD_START = 0.5

const ENOUGH = 4 // HTMLMediaElement.HAVE_ENOUGH_DATA
const IDLE = 1 // HTMLMediaElement.NETWORK_IDLE

const ready = (film: HTMLVideoElement) => {
  if (film.readyState < ENOUGH) return false
  // Finished loading, or the browser has chosen to stop there: more waiting brings nothing.
  if (film.networkState === IDLE) return true
  const { buffered } = film
  return buffered.length > 0 && buffered.end(buffered.length - 1) >= film.duration * HEAD_START
}

export function playSmoothly(film: HTMLVideoElement, { threshold = 0.25 }: { threshold?: number } = {}): () => void {
  let visible = false
  // Someone paused it themselves (a media key, a control): never fight them.
  let paused = false
  // We paused it, to let more arrive.
  let holding = false
  let stall: ReturnType<typeof setTimeout> | undefined

  const wanted = () => visible && !paused && document.visibilityState === "visible"
  const start = () => {
    if (!wanted() || !film.paused) return
    if (ready(film)) {
      holding = false
      void film.play().catch(() => null)
      return
    }
    if (film.preload !== "auto") film.preload = "auto"
    if (film.readyState === 0 && film.networkState !== 2) film.load()
  }
  const hold = () => {
    if (film.paused || film.readyState >= ENOUGH) return
    holding = true
    film.pause()
  }
  const onWaiting = () => { clearTimeout(stall); stall = setTimeout(hold, STALL_MS) }
  const onPlay = () => { paused = false; holding = false }
  const onPause = () => {
    clearTimeout(stall)
    if (!holding && visible && document.visibilityState === "visible" && !film.ended) paused = true
  }

  const observer = new IntersectionObserver(([entry]) => {
    if (entry.isIntersecting) { visible = true; start(); return }
    visible = false
    // With the sound on, someone is listening: let it carry on.
    if (film.muted) film.pause()
  }, { threshold })
  observer.observe(film)

  // Phones may refuse to load ahead until told to play. If it has gone quiet with something ready, just play.
  const check = setInterval(() => {
    if (wanted() && film.paused && film.networkState === IDLE && film.readyState > 0) void film.play().catch(() => null)
  }, CHECK_MS)

  const events: [string, () => void][] = [["canplaythrough", start], ["progress", start], ["suspend", start], ["waiting", onWaiting], ["play", onPlay], ["pause", onPause]]
  for (const [name, handler] of events) film.addEventListener(name, handler)
  document.addEventListener("visibilitychange", start)
  return () => {
    clearTimeout(stall)
    clearInterval(check)
    observer.disconnect()
    for (const [name, handler] of events) film.removeEventListener(name, handler)
    document.removeEventListener("visibilitychange", start)
  }
}
