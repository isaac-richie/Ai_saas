import type { MusicMode, MusicShape } from "@/core/config/music"

/** What the Music Video page lets Visio do and see, kept off the page markup. */
export type MusicStep = "start" | "retry" | "plan" | "pictures" | "approve" | "clips" | "finish"
export type MusicState = {
  /** null while the start form is showing. */
  id: string | null
  stage: "start" | "opening" | "listening" | "lyrics" | "shots"
  /** Something is being made right now. */
  working: boolean
  problem: string | null
  shots: { n: number; sing: boolean; lyric: boolean; hasPicture: boolean; filmed: boolean; working: boolean; failed: boolean; /** Units to film it again; 0 when free. */ again: number }[]
  /** Changes whenever a cut moves. */
  cuts: string
  hasSinger: boolean
}
type StartForm = { song: boolean; agreed: boolean; singer: boolean; setLength(seconds: number): void; length: number; setShape(shape: MusicShape): void; setMode(mode: MusicMode): void }

let state: (() => MusicState) | null = null
let form: (() => StartForm) | null = null
let film: (() => { export: "none" | "working" | "done" | "failed"; picked: number }) | null = null

/** Each part of the page registers itself while it is on screen, and takes itself away after. */
export const shareMusicState = (read: () => MusicState) => { state = read; return () => { if (state === read) state = null } }
export const shareMusicForm = (read: () => StartForm) => { form = read; return () => { if (form === read) form = null } }
export const shareMusicFilm = (read: () => { export: "none" | "working" | "done" | "failed"; picked: number }) => { film = read; return () => { if (film === read) film = null } }
export const musicState = () => state?.() ?? null
export const musicForm = () => form?.() ?? null
export const musicFilm = () => film?.() ?? null

/** How many shots a plain change ("make it rain") can be about; null when none has a picture yet. */
export function musicRevisionContext(): { shots: number } | null {
  const now = musicState()
  return now?.stage === "shots" && now.shots.some((s) => s.hasPicture) ? { shots: now.shots.length } : null
}

/** Visio has started listening, so the page stops its music: a song is full of words. */
const LISTENING = "visio:listening"
export const announceListening = () => window.dispatchEvent(new Event(LISTENING))
export function onVisioListening(stop: () => void) {
  window.addEventListener(LISTENING, stop)
  return () => window.removeEventListener(LISTENING, stop)
}
