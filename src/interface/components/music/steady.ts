import type { MusicView } from "@/core/services/music/engine"

/** Private links last two hours. One is reused for less than that. */
const KEEP_MS = 90 * 60_000

/**
 * The server signs a new link to every private file each time it is asked. Swapping them in would stop the
 * song and load every picture again every few seconds, so a link is kept while it is for the same file.
 */
export function steadyLinks(now: () => number = Date.now) {
  const kept = new Map<string, { url: string; at: number }>()
  const keep = (file: string, url: string | null) => {
    const old = kept.get(file)
    if (old && now() - old.at < KEEP_MS) return old.url
    if (url) kept.set(file, { url, at: now() })
    return url
  }
  return (view: MusicView): MusicView => ({
    ...view, songUrl: keep(`song ${view.id}`, view.songUrl), vocalsUrl: keep(`vocals ${view.id}`, view.vocalsUrl), singerUrl: keep(`singer ${view.id}`, view.singerUrl),
    cast: view.cast.map((p) => ({ ...p, photoUrl: keep(`person ${view.id} ${p.id}`, p.photoUrl), looks: p.looks.map((l) => (l.picture ? { ...l, url: keep(l.picture, l.url) } : l)) })),
    shots: view.shots.map((s) => (s.still.id ? { ...s, still: { ...s.still, url: keep(s.still.id, s.still.url) } } : s)),
  })
}
