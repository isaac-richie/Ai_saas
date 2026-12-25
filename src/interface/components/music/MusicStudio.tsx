"use client"

import Link from "next/link"
import { useCallback, useEffect, useRef, useState } from "react"
import { MAX_IDEA_CHARS, MAX_SCENE_PICTURES, MIN_SONG_SECONDS, MUSIC_LENGTHS, MUSIC_STYLES, type MusicStyle } from "@/core/config/music"
import type { MusicReply, MusicVideoCard } from "@/core/actions/music-video"
import type { MusicView } from "@/core/services/music/engine"
import { ArrowRight, Download, ImagePlus, Loader2, Play, RefreshCw, Trash2, Upload, X } from "@/interface/components/ui/icons"
import styles from "../reels/reels.module.css"
import { musicApi, type MusicApi } from "./music-api"
import { cutSongFile, openSong, preparePicture, songPeaks } from "./music-files"

/**
 * Music Video: a song and a few pictures become a finished vertical video. The server keeps everything,
 * so this page only shows where a video stands and asks for the next step. Prices are on the buttons.
 */

const POLL_MS = 4000
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`
const words = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong. Try again.")

export function MusicStudio({ api = musicApi }: { api?: MusicApi }) {
  const [view, setView] = useState<MusicView | null>(null)
  const [opening, setOpening] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [past, setPast] = useState<MusicVideoCard[]>([])
  const [keepDays, setKeepDays] = useState<number | null>(null)
  const turn = useRef(0), shown = useRef(0), current = useRef<string | null>(null)

  const remember = (id: string | null) => {
    current.current = id
    const url = new URL(window.location.href)
    if (id) url.searchParams.set("v", id); else url.searchParams.delete("v")
    window.history.replaceState(null, "", url)
  }
  /** Runs one request. A slow, older answer never replaces a newer one or another video. */
  const ask = useCallback(async (name: string | null, work: () => Promise<MusicReply>) => {
    const mine = ++turn.current, video = current.current
    if (name) { setBusy(name); setError(null) }
    try {
      const reply = await work().catch(() => ({ error: name ? "Something went wrong. Check your connection and try again." : undefined }) as { error: string; view?: undefined })
      if (current.current !== video) return false
      if (reply.view && mine > shown.current) { shown.current = mine; setView(reply.view); if (!video) remember(reply.view.id) }
      if (reply.error && name) setError(reply.error)
      return !reply.error
    } finally { if (name) setBusy(null) }
  }, [])

  const refreshPast = useCallback(() => { void api.list().then((r) => { setPast(r.videos); setKeepDays(r.keepDays); if (r.error && !r.videos.length) setError(r.error) }).catch(() => {}) }, [api])
  const openVideo = useCallback(async (id: string) => {
    remember(id); setOpening(true)
    const ok = await ask("open", () => api.check(id))
    if (!ok && current.current === id) remember(null)
    setOpening(false)
  }, [api, ask])

  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("v")
    refreshPast()
    if (id) void openVideo(id); else setOpening(false)
  }, [openVideo, refreshPast])

  // While anything is being made, ask how it's going. One question at a time.
  const waiting = Boolean(view && ((view.stage === "listening" && !view.problem) || view.busy || view.shots.some((s) => s.still.state === "working" || s.clip.state === "working")))
  const id = view?.id
  useEffect(() => {
    if (!waiting || !id) return
    let live = true
    let timer = setTimeout(async function tick() {
      if (!document.hidden) await ask(null, () => api.check(id))
      if (live) timer = setTimeout(tick, POLL_MS)
    }, POLL_MS)
    return () => { live = false; clearTimeout(timer) }
  }, [waiting, id, api, ask])

  function close() { remember(null); setView(null); setError(null); refreshPast() }

  const steps = ["Song", "Lyrics", "Pictures", "Film"]
  const at = !view || view.stage === "listening" ? 0 : view.stage === "lyrics" ? 1 : view.shots.every((s) => s.still.approved && s.still.state !== "working") ? 3 : 2

  return (
    <div className={`${styles.root} pb-28 lg:pb-0`} data-testid="music-studio">
      <ol className="mb-7 flex flex-wrap items-center gap-x-2 gap-y-3 font-mono text-[10px] uppercase tracking-[0.12em] sm:mb-10 sm:gap-3 sm:text-[11px] sm:tracking-[0.16em]" aria-label="Steps">
        {steps.map((s, i) => (
          <li key={s} aria-current={i === at ? "step" : undefined} className="flex items-center gap-2 sm:gap-3">
            <span className={i === at ? "text-gold-200" : i < at ? "text-white/55" : "text-white/40"}>{s}</span>
            {i < steps.length - 1 && <span className="h-px w-3 bg-white/15 sm:w-6" aria-hidden />}
          </li>
        ))}
        {view && <li className="ml-auto"><button type="button" onClick={close} className={`${styles.link} inline-flex min-h-9 items-center text-[13px] normal-case tracking-normal`}>New music video</button></li>}
      </ol>

      {error && (
        <p role="alert" className="mb-8 flex items-start gap-3 border-l-2 border-red-400/70 pl-4 text-sm text-red-100">
          <span className="min-w-0 flex-1">{error}</span>
          <button type="button" onClick={() => setError(null)} aria-label="Dismiss" className="grid size-9 -mt-2 place-items-center text-red-200/60 hover:text-red-100"><X className="size-4" aria-hidden /></button>
        </p>
      )}

      {opening ? <p className="flex items-center gap-2 text-sm text-white/50"><Loader2 className="size-4 animate-spin" aria-hidden />Opening…</p>
        : !view ? <Start api={api} busy={busy === "create"} onCreate={(input) => ask("create", () => api.create(input))} onError={setError} past={past} keepDays={keepDays} onOpen={openVideo}
            onDelete={async (v) => { const r = await api.remove(v).catch(() => ({ error: "It couldn't be deleted. Try again." })); if (r.error) setError(r.error); refreshPast() }} />
        : view.stage === "listening" ? <Listening view={view} busy={busy} onRetry={() => ask("song", () => api.retrySong(view.id))} onScenes={() => ask("song", () => api.scenesOnly(view.id))} />
        : view.stage === "lyrics" ? <Lyrics key={view.id} view={view} busy={busy === "plan" || view.busy} onPlan={(lines) => ask("plan", () => api.plan(view.id, lines))} />
        : <Board key={view.id} view={view} api={api} busy={busy} ask={ask} onError={setError} />}
    </div>
  )
}

function Title({ children, sub }: { children: React.ReactNode; sub: string }) {
  return (
    <>
      <h2 className={`${styles.display} text-[32px] leading-[1.05] text-white [overflow-wrap:anywhere] sm:text-[52px]`}>{children}</h2>
      <p className="mt-3 max-w-[56ch] text-[15px] leading-relaxed text-white/55">{sub}</p>
    </>
  )
}

function Question({ n, title, hint, children }: { n: number; title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="mt-9 grid grid-cols-[28px_minmax(0,1fr)] gap-x-3">
      <span className="pt-1 font-mono text-[11px] tabular-nums text-gold-300/70">0{n}</span>
      <div className="min-w-0">
        <h3 className="text-[17px] font-medium text-white">{title}</h3>
        {hint && <p className="mt-0.5 text-[13px] text-white/45">{hint}</p>}
        <div className="mt-3.5">{children}</div>
      </div>
    </section>
  )
}

// ── 1. Song and pictures ─────────────────────────────────────────────────────────────────────────

type Picture = { url: string; blob: Blob }
type CreateInput = { songPath: string; singer: string | null; scenes: string[]; style: MusicStyle; idea: string; songRights: true; photoRights: boolean }

function Start({ api, busy, onCreate, onError, past, keepDays, onOpen, onDelete }: {
  api: MusicApi; busy: boolean; onCreate(input: CreateInput): Promise<boolean>; onError(m: string | null): void
  past: MusicVideoCard[]; keepDays: number | null; onOpen(id: string): void; onDelete(id: string): Promise<void>
}) {
  const [song, setSong] = useState<{ name: string; buffer: AudioBuffer; peaks: number[] } | null>(null)
  const [start, setStart] = useState(0)
  const [length, setLength] = useState<number>(30)
  const [singer, setSinger] = useState<Picture | null>(null)
  const [scenes, setScenes] = useState<Picture[]>([])
  const [style, setStyle] = useState<MusicStyle>("cinematic")
  const [idea, setIdea] = useState("")
  const [songRights, setSongRights] = useState(false)
  const [photoRights, setPhotoRights] = useState(false)
  const [work, setWork] = useState<string | null>(null)
  const [playing, setPlaying] = useState(false)
  const [sure, setSure] = useState<string | null>(null)
  const sound = useRef<{ stop(): void } | null>(null)
  const songInput = useRef<HTMLInputElement>(null)
  const total = song?.buffer.duration ?? 0, seconds = Math.min(length, total)

  const hush = useCallback(() => { sound.current?.stop(); sound.current = null; setPlaying(false) }, [])
  useEffect(() => () => sound.current?.stop(), [])

  async function pickSong(file?: File) {
    if (!file) return
    hush(); onError(null); setWork("song")
    try {
      const buffer = await openSong(file)
      if (buffer.duration < MIN_SONG_SECONDS) throw new Error(`Use a song of at least ${MIN_SONG_SECONDS} seconds.`)
      setSong({ name: file.name, buffer, peaks: songPeaks(buffer, 120) }); setStart(0)
    } catch (e) { onError(words(e)) } finally { setWork(null) }
  }
  function listen() {
    if (playing) return hush()
    if (!song) return
    const context = new AudioContext(), source = context.createBufferSource()
    source.buffer = song.buffer; source.connect(context.destination); source.start(0, start, seconds)
    source.onended = () => { if (sound.current === handle) hush() }
    const handle = { stop: () => { source.onended = null; void context.close() } }
    sound.current = handle; setPlaying(true)
  }
  async function pickPictures(list: FileList | null, kind: "singer" | "scene") {
    const files = [...(list ?? [])]
    if (!files.length) return
    onError(null); setWork(kind)
    try {
      for (const file of kind === "singer" ? files.slice(0, 1) : files.slice(0, MAX_SCENE_PICTURES - scenes.length)) {
        const blob = await preparePicture(file, kind === "scene"), picture = { blob, url: URL.createObjectURL(blob) }
        if (kind === "singer") setSinger(picture); else setScenes((p) => [...p, picture].slice(0, MAX_SCENE_PICTURES))
      }
    } catch (e) { onError(words(e)) } finally { setWork(null) }
  }
  async function begin() {
    if (!song || work) return
    hush(); onError(null); setWork("upload")
    try {
      const [songPath, singerPath, ...scenePaths] = await Promise.all([
        api.upload(cutSongFile(song.buffer, start, seconds), "wav"), singer ? api.upload(singer.blob, "jpg") : null, ...scenes.map((s) => api.upload(s.blob, "jpg")),
      ])
      await onCreate({ songPath: songPath!, singer: singerPath, scenes: scenePaths as string[], style, idea, songRights: true, photoRights })
    } catch (e) { onError(words(e)) } finally { setWork(null) }
  }

  const people = Boolean(singer || scenes.length)
  const missing = !song ? "Add a song first" : !songRights ? "Confirm you may use the song" : people && !photoRights ? "Confirm you may use the pictures" : null
  const loading = busy || work === "upload"

  return (
    <div className={styles.enter}>
      <Title sub="Bring a song and a picture of the singer. You approve every picture and the price before anything is filmed.">Make a music video</Title>

      <Question n={1} title="Your song" hint="MP3 or WAV. Only the part you choose is uploaded">
        <input ref={songInput} type="file" accept="audio/*,.mp3,.wav,.m4a" className="sr-only" aria-label="Choose a song" onChange={(e) => { void pickSong(e.target.files?.[0]); e.target.value = "" }} />
        {!song ? (
          <button type="button" className={styles.dropTile} onClick={() => songInput.current?.click()} disabled={work === "song"} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void pickSong(e.dataTransfer.files[0]) }}>
            {work === "song" ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Upload className="size-4" aria-hidden />}{work === "song" ? "Opening your song" : "Add or drop a song"}
          </button>
        ) : (
          <div className="max-w-[640px]">
            <div className="flex items-center gap-3 text-[14px] text-gold-100">
              <span className="min-w-0 flex-1 truncate">{song.name}</span>
              <button type="button" onClick={() => songInput.current?.click()} className={`${styles.link} min-h-9 text-[13px]`}>Change</button>
            </div>
            <div className="relative mt-3 flex h-16 items-center gap-px" aria-hidden>
              {song.peaks.map((p, i) => {
                const t = (i / song.peaks.length) * total
                return <span key={i} className={`min-w-0 flex-1 rounded-full ${t >= start && t < start + seconds ? "bg-gold-300" : "bg-white/15"}`} style={{ height: `${Math.max(6, p * 100)}%` }} />
              })}
            </div>
            {total > seconds + 0.1 && (
              <input type="range" min={0} max={Math.floor((total - seconds) * 10) / 10} step={0.1} value={start} onChange={(e) => { hush(); setStart(Number(e.target.value)) }} aria-label="Where the video starts in the song" aria-valuetext={`Starts at ${clock(start)}`} className="mt-2 h-9 w-full accent-[#d9c08a]" />
            )}
            <div className="mt-2 flex flex-wrap items-center gap-2.5">
              {MUSIC_LENGTHS.map((n) => (
                <button key={n} type="button" aria-pressed={length === n} onClick={() => { hush(); setLength(n); setStart((s) => Math.max(0, Math.min(s, Math.floor((total - n) * 10) / 10))) }} className={`${styles.pill} min-h-10 ${length === n ? styles.pillOn : ""}`}>{total < n ? `Up to ${n} s` : `${n} s`}</button>
              ))}
              <button type="button" onClick={listen} className={`${styles.link} inline-flex min-h-10 items-center gap-2 text-[14px]`}>{playing ? <X className="size-4" aria-hidden /> : <Play className="size-4" aria-hidden />}{playing ? "Stop" : "Play this part"}</button>
              <span className="font-mono text-[12px] tabular-nums text-white/45">{clock(start)} to {clock(start + seconds)}</span>
            </div>
          </div>
        )}
      </Question>

      <Question n={2} title="Who sings?" hint="One person, facing the camera, mouth clearly visible. Leave it out for scenes only">
        {singer ? <Thumb picture={singer} label="the singer" onRemove={() => setSinger(null)} tall /> : <PictureInput label="Add the singer" busy={work === "singer"} onPick={(f) => pickPictures(f, "singer")} />}
      </Question>

      <Question n={3} title="Scene pictures" hint={`Up to ${MAX_SCENE_PICTURES} of your own, used as they are · optional`}>
        <div className="flex flex-wrap items-center gap-2.5">
          {scenes.map((s, i) => <Thumb key={s.url} picture={s} label={`scene ${i + 1}`} onRemove={() => setScenes((p) => p.filter((x) => x !== s))} />)}
          {scenes.length < MAX_SCENE_PICTURES && <PictureInput label={scenes.length ? "Add" : "Add pictures"} many busy={work === "scene"} onPick={(f) => pickPictures(f, "scene")} />}
        </div>
      </Question>

      <Question n={4} title="The look">
        <div className="flex flex-wrap gap-2.5" role="radiogroup" aria-label="Style">
          {MUSIC_STYLES.map((s) => <button key={s.id} type="button" role="radio" aria-checked={style === s.id} onClick={() => setStyle(s.id)} className={`${styles.pill} min-h-10 ${style === s.id ? styles.pillOn : ""}`}>{s.label}</button>)}
        </div>
        <div className={`${styles.composer} mt-4 max-w-[640px]`}>
          <textarea value={idea} onChange={(e) => setIdea(e.target.value.slice(0, MAX_IDEA_CHARS))} rows={2} aria-label="Your idea for the video" placeholder="Your idea, if you have one. A rooftop at night, she's leaving the city…" className="w-full resize-none !bg-transparent px-4 py-3.5 text-[16px] leading-relaxed text-white shadow-none placeholder:text-white/35 focus:outline-none" />
        </div>
      </Question>

      <div className="mt-9 grid gap-1 pl-0 sm:pl-10">
        <Tick on={songRights} set={setSongRights}>I made this song or have permission to use it.</Tick>
        {people && <Tick on={photoRights} set={setPhotoRights}>I have permission to use these pictures and anyone in them.</Tick>}
        <div className="mt-4 flex flex-wrap items-center gap-4">
          <button type="button" onClick={() => void begin()} disabled={Boolean(missing) || Boolean(work) || busy} className={`${styles.primary} ${styles.primaryLg}`}>
            {loading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}{loading ? "Sending your song" : "Listen to my song"}{!loading && <ArrowRight className="size-4" aria-hidden />}
          </button>
          <span className="text-[13px] text-white/45">{missing ?? "This step is free."}</span>
          {keepDays !== null && <span className="basis-full text-[13px] text-white/45">Your song and pictures are deleted from Music Video {keepDays} days after you last open this video. Finished edits stay in the Editor.</span>}
        </div>
      </div>

      {past.length > 0 && (
        <section className="mt-16 border-t border-white/[0.07] pt-6">
          <h3 className="text-[17px] font-medium text-white">Your music videos</h3>
          <ul className="mt-2 max-w-[640px] divide-y divide-white/[0.07]">
            {past.map((v) => (
              <li key={v.id} className="flex min-h-12 items-center gap-4">
                <button type="button" onClick={() => onOpen(v.id)} className="min-w-0 flex-1 truncate py-3 text-left text-[15px] text-white/75 transition-colors hover:text-white">{v.title === "Untitled" ? "New song" : v.title}</button>
                <span className={`shrink-0 text-[12px] ${v.daysLeft !== null && v.daysLeft <= 7 ? "text-gold-200" : "text-white/45"}`}>{v.daysLeft !== null && v.daysLeft <= 7 ? `Deletes in ${count(v.daysLeft, "day")}` : v.done ? "Finished" : v.stage === "storyboard" ? "Pictures" : "Song"}</span>
                {sure === v.id
                  ? <span className="flex shrink-0 gap-3 text-[13px]"><button type="button" onClick={() => { setSure(null); void onDelete(v.id) }} className="min-h-10 text-red-200 hover:text-red-100">Delete for good</button><button type="button" onClick={() => setSure(null)} className={`${styles.link} min-h-10`}>Keep</button></span>
                  : <button type="button" onClick={() => setSure(v.id)} aria-label={`Delete ${v.title}`} className="grid size-10 shrink-0 place-items-center text-white/40 transition-colors hover:text-white"><Trash2 className="size-4" aria-hidden /></button>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

function Tick({ on, set, children }: { on: boolean; set(v: boolean): void; children: React.ReactNode }) {
  return <label className="flex min-h-10 cursor-pointer items-center gap-3 text-[14px] text-white/70"><input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} className="size-4 shrink-0 accent-[#d9c08a]" />{children}</label>
}
function PictureInput({ label, busy, many, onPick }: { label: string; busy?: boolean; many?: boolean; onPick(f: FileList | null): void }) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" multiple={many} className="sr-only" aria-label={label} onChange={(e) => { onPick(e.target.files); e.target.value = "" }} />
      <button type="button" className={styles.dropTile} disabled={busy} onClick={() => input.current?.click()} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); onPick(e.dataTransfer.files) }}>
        {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <ImagePlus className="size-4" aria-hidden />}{label}
      </button>
    </>
  )
}
function Thumb({ picture, label, onRemove, tall }: { picture: Picture; label: string; onRemove(): void; tall?: boolean }) {
  return (
    <div className="relative w-fit">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={picture.url} alt={`Your picture of ${label}`} className={`${tall ? "h-[120px] max-w-[160px]" : "h-[88px] w-[50px]"} rounded-md object-cover`} />
      <button type="button" onClick={onRemove} aria-label={`Remove ${label}`} className="absolute -right-3 -top-3 grid size-9 place-items-center"><span className="grid size-6 place-items-center rounded-full bg-[#0b0c0b] text-white/80 ring-1 ring-white/25"><X className="size-3" aria-hidden /></span></button>
    </div>
  )
}

// ── 2. Listening and lyrics ──────────────────────────────────────────────────────────────────────

function Listening({ view, busy, onRetry, onScenes }: { view: MusicView; busy: string | null; onRetry(): void; onScenes(): void }) {
  if (view.problem) return (
    <div className={styles.enter} role="status">
      <Title sub={`${view.problem} Nothing was charged.`}>That didn’t work</Title>
      <div className="mt-8 flex flex-wrap items-center gap-5">
        <button type="button" onClick={onRetry} disabled={Boolean(busy)} className={`${styles.primary} ${styles.primaryLg}`}>{busy && <Loader2 className="size-4 animate-spin" aria-hidden />}Try again</button>
        <button type="button" onClick={onScenes} disabled={Boolean(busy)} className={`${styles.link} min-h-11 text-[14px]`}>Make it with scenes only</button>
      </div>
    </div>
  )
  return (
    <div className={styles.enter} role="status">
      <Title sub="Separating the singing from the music, then writing down the words. It usually takes a minute or two, and you can leave this page.">Listening to your song</Title>
      <div className="mt-10 flex h-12 max-w-[320px] items-center gap-1.5" aria-hidden>
        {Array.from({ length: 24 }, (_, i) => <span key={i} className={`${styles.pulse} flex-1 rounded-full bg-gold-300/70`} style={{ height: `${25 + 70 * Math.abs(Math.sin(i * 1.7))}%`, animationDelay: `${i * 70}ms` }} />)}
      </div>
    </div>
  )
}

function Lyrics({ view, busy, onPlan }: { view: MusicView; busy: boolean; onPlan(lines: string[] | null): void }) {
  const [lines, setLines] = useState(() => view.lines.map((l) => l.text))
  const audio = useRef<HTMLAudioElement>(null)
  const until = useRef(0)
  function play(i: number) {
    const a = audio.current
    if (!a) return
    until.current = view.lines[i].end + 0.2; a.currentTime = Math.max(0, view.lines[i].start - 0.2); void a.play().catch(() => {})
  }
  return (
    <div className={styles.enter}>
      <Title sub={lines.length ? "Fix any word that was heard wrong. The timing stays the same. Clear a line that nobody sings." : view.hasSinger ? "No words were heard in this part of the song, so the video will be made of scenes." : "This video has no singer, so it’s made of scenes cut to your song."}>{lines.length ? "Are these the words?" : "Ready to plan"}</Title>
      {view.songUrl && <audio ref={audio} src={view.songUrl} preload="auto" onTimeUpdate={(e) => { if (e.currentTarget.currentTime >= until.current) e.currentTarget.pause() }} />}
      {lines.length > 0 && (
        <ol className="mt-8 max-w-[640px] divide-y divide-white/[0.07]">
          {lines.map((text, i) => (
            <li key={i} className="flex items-center gap-2">
              <button type="button" onClick={() => play(i)} aria-label={`Play line ${i + 1}`} className="grid size-11 shrink-0 place-items-center text-gold-200 transition-colors hover:text-gold-100"><Play className="size-4" aria-hidden /></button>
              <span className="w-10 shrink-0 font-mono text-[11px] tabular-nums text-white/45">{clock(view.lines[i].start)}</span>
              <input value={text} maxLength={300} disabled={busy} aria-label={`Line ${i + 1}`} onChange={(e) => setLines((p) => p.map((x, k) => (k === i ? e.target.value : x)))} className="min-w-0 flex-1 !border-0 !bg-transparent py-3 text-[16px] text-white shadow-none focus:outline-none focus-visible:underline focus-visible:decoration-gold-300 focus-visible:underline-offset-8" />
            </li>
          ))}
        </ol>
      )}
      <div className="mt-8 flex flex-wrap items-center gap-4">
        <button type="button" onClick={() => onPlan(lines)} disabled={busy} className={`${styles.primary} ${styles.primaryLg}`}>{busy && <Loader2 className="size-4 animate-spin" aria-hidden />}{busy ? "Planning the shots" : "Plan the shots"}{!busy && <ArrowRight className="size-4" aria-hidden />}</button>
        <span className="text-[13px] text-white/45">This step is free.</span>
      </div>
    </div>
  )
}

// ── 3 and 4. Pictures, clips and the finished video ──────────────────────────────────────────────

type Ask = (name: string | null, work: () => Promise<MusicReply>) => Promise<boolean>
type Shot = MusicView["shots"][number]
type Export = { state: "none" | "working" | "done" | "failed"; progress: number; stage: string | null; url: string | null; error: string | null }
const NO_EXPORT: Export = { state: "none", progress: 0, stage: null, url: null, error: null }

function Board({ view, api, busy, ask, onError }: { view: MusicView; api: MusicApi; busy: string | null; ask: Ask; onError(m: string | null): void }) {
  const [picked, setPicked] = useState(1)
  const panel = useRef<HTMLDivElement>(null)
  /** On a phone the shot's details sit below the pictures, so go to them. */
  const pick = (n: number) => {
    setPicked(n)
    if (window.matchMedia("(min-width: 1024px)").matches) return
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    requestAnimationFrame(() => panel.current?.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "start" }))
  }
  const [captions, setCaptions] = useState(view.finished?.captions ?? true)
  const shots = view.shots, shot = shots[picked - 1] ?? shots[0]
  const id = view.id
  const unapproved = shots.filter((s) => s.still.id && !s.still.approved && s.still.state !== "working")
  const drawing = shots.filter((s) => s.still.state === "working").length, filming = shots.filter((s) => s.clip.state === "working").length
  const allApproved = shots.every((s) => s.still.approved && s.still.state !== "working"), allFilmed = shots.every((s) => s.clip.url) && !filming && !drawing
  const failedClips = shots.filter((s) => s.clip.state === "failed").length

  // The export belongs to the edit it was started from. A new edit starts with none.
  const timeline = view.finished?.current && view.finished.captions === captions ? view.finished.timeline : null
  const [exports, setExports] = useState<Record<string, Export>>({})
  const exported = (timeline && exports[timeline]) || NO_EXPORT
  const setExport = useCallback((t: string, e: Export) => setExports((p) => ({ ...p, [t]: e })), [])
  const look = useCallback(async (t: string) => {
    const job = await api.exportState(t).catch(() => undefined)
    if (job === undefined) return
    if (!job) return setExport(t, NO_EXPORT)
    setExport(t, job.status === "completed" && job.output_url ? { ...NO_EXPORT, state: "done", url: job.output_url }
      : job.status === "failed" || job.status === "cancelled" ? { ...NO_EXPORT, state: "failed", error: job.error_message || "The video didn't finish." }
      : { ...NO_EXPORT, state: "working", progress: job.progress ?? 0, stage: job.stage })
  }, [api, setExport])
  // eslint-disable-next-line react-hooks/set-state-in-effect -- reads the export's state from the server
  useEffect(() => { if (timeline) void look(timeline) }, [timeline, look])
  useEffect(() => {
    if (!timeline || exported.state !== "working") return
    const timer = setInterval(() => void look(timeline), POLL_MS)
    return () => clearInterval(timer)
  }, [timeline, exported.state, look])

  const start = async (t: string) => {
    setExport(t, { ...NO_EXPORT, state: "working", stage: "Starting" })
    const failed = await api.startExport(t).catch(() => "The export couldn't start. Check your connection.")
    if (failed) setExport(t, { ...NO_EXPORT, state: "failed", error: failed })
  }
  const finish = async () => {
    let made: string | null = timeline
    if (!made) await ask("finish", async () => { const r = await api.assemble(id, captions); made = r.view && !r.error ? r.view.finished?.timeline ?? null : null; return r })
    if (made) await start(made)
  }

  const primary = view.price.pictures > 0
    ? { label: `Make ${count(view.price.pictures, "picture")}`, note: `Uses ${count(view.price.pictures, "picture generation")}. Nothing is filmed yet.`, run: () => ask("pictures", () => api.pictures(id)), name: "pictures", off: false }
    : unapproved.length ? { label: `Approve ${unapproved.length === 1 ? "this picture" : `all ${unapproved.length} pictures`}`, note: "Look at each one first. Approved pictures become the video.", run: () => ask("approve", () => api.approve(id, unapproved.map((s) => s.still.id!))), name: "approve", off: drawing > 0 }
    : allApproved && view.price.clips > 0 ? { label: `Film ${count(view.price.clips, "shot")} · ${count(view.price.units, "unit")}`, note: "Shots that fail are given back.", run: () => ask("clips", () => api.clips(id, view.price.units)), name: "clips", off: false }
    : allFilmed && exported.state !== "done" && exported.state !== "working" ? { label: exported.state === "failed" ? "Try the export again" : "Put it together", note: "Your original song goes over every shot. This step is free.", run: finish, name: "finish", off: false }
    : null

  return (
    <div className={styles.enter}>
      <Title sub={exported.state === "done" ? "Your music video is ready." : `${count(shots.length, "shot")}, ${view.seconds} seconds. Each one is cut between the words of your song.`}>{view.title}</Title>

      <div className="mt-8 grid items-start gap-x-12 gap-y-10 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="min-w-0">
          <div className="mb-7 flex flex-wrap items-center gap-x-5 gap-y-3" aria-live="polite">
            {primary && <button type="button" onClick={() => void primary.run()} disabled={Boolean(busy) || primary.off} className={`${styles.primary} ${styles.primaryLg}`}>{busy === primary.name && <Loader2 className="size-4 animate-spin" aria-hidden />}{primary.label}</button>}
            {(drawing > 0 || filming > 0) && <span className="inline-flex items-center gap-2 text-[14px] text-white/70"><Loader2 className="size-4 animate-spin" aria-hidden />{drawing ? `Making ${count(drawing, "picture")}` : `Filming ${count(filming, "shot")}. You can leave this page`}</span>}
            {exported.state === "working" && <span className="inline-flex items-center gap-2 text-[14px] text-white/70"><Loader2 className="size-4 animate-spin" aria-hidden />{exported.stage || "Putting it together"} · {Math.round(exported.progress)}%</span>}
            {primary && <span className="text-[13px] text-white/45">{primary.note}</span>}
            {failedClips > 0 && !filming && <span className="basis-full text-[13px] text-red-200">{count(failedClips, "shot")} didn’t come through and {failedClips === 1 ? "was" : "were"} given back.</span>}
            {exported.state === "failed" && <span role="alert" className="basis-full text-[13px] text-red-200">{exported.error}</span>}
            {allFilmed && view.shots.some((s) => s.lyric) && exported.state !== "working" && <Tick on={captions} set={setCaptions}>Show the lyrics on screen</Tick>}
          </div>

          {exported.state === "done" && exported.url && (
            <div className="mb-9 flex flex-wrap items-end gap-6" data-testid="music-done">
              <video src={exported.url} controls playsInline className="aspect-[9/16] w-full max-w-[260px] rounded-[20px] bg-black" />
              <div className="flex flex-col items-start gap-3">
                <button type="button" onClick={async () => { const r = await api.download(exported.url!, view.title); if (r.url) window.location.href = r.url; else onError(r.error ?? "Couldn't start the download.") }} className={`${styles.primary} ${styles.primaryLg}`}><Download className="size-4" aria-hidden />Download</button>
                <Link href={`/dashboard/editor?project=${view.finished!.project}`} className={`${styles.link} inline-flex min-h-11 items-center text-[14px]`}>Open in the Editor</Link>
              </div>
            </div>
          )}

          <ul className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 xl:grid-cols-4">
            {shots.map((s) => (
              <li key={s.n} className="min-w-0">
                <button type="button" onClick={() => pick(s.n)} aria-pressed={s.n === shot.n} aria-label={`Shot ${s.n}, ${s.sing ? "singing" : "scene"}`} className={`${styles.frame} ${s.n === shot.n ? styles.frameOn : ""}`}>
                  {s.still.state === "working" || s.clip.state === "working" ? <span className={styles.shimmer} aria-hidden /> : null}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {s.still.url && <img src={s.still.url} alt="" className={`absolute inset-0 size-full object-cover ${s.still.state === "working" || s.clip.state === "working" ? "opacity-40" : ""}`} />}
                  {!s.still.url && s.still.state !== "working" && <span className="absolute inset-0 grid place-items-center px-3 text-center text-[12px] text-white/45">{s.still.state === "failed" ? "Didn’t come through" : "No picture yet"}</span>}
                </button>
                <p className="mt-2 flex items-center justify-between gap-2 font-mono text-[11px] text-white/45"><span>{clock(s.start)} · {s.sing ? "Singing" : "Scene"}</span><span className={s.clip.url ? "text-gold-200" : s.clip.state === "failed" || s.still.state === "failed" ? "text-red-200" : ""}>{s.clip.state === "working" ? "Filming" : s.clip.url ? "Filmed" : s.clip.state === "failed" ? "Failed" : s.still.approved ? "Approved" : ""}</span></p>
                <p className="mt-0.5 truncate text-[13px] text-white/65">{s.lyric || "Instrumental"}</p>
              </li>
            ))}
          </ul>
        </div>
        <div ref={panel} className="min-w-0 scroll-mt-20 lg:sticky lg:top-6"><ShotPanel key={shot.n} shot={shot} view={view} api={api} busy={busy} ask={ask} onError={onError} /></div>
      </div>
    </div>
  )
}

function ShotPanel({ shot, view, api, busy, ask, onError }: { shot: Shot; view: MusicView; api: MusicApi; busy: string | null; ask: Ask; onError(m: string | null): void }) {
  const [note, setNote] = useState("")
  const [playing, setPlaying] = useState(false)
  const [sending, setSending] = useState(false)
  const video = useRef<HTMLVideoElement>(null), audio = useRef<HTMLAudioElement>(null), file = useRef<HTMLInputElement>(null)
  const id = view.id, n = shot.n, working = shot.still.state === "working" || shot.clip.state === "working", off = Boolean(busy) || working || sending
  const redoUnits = shot.clip.freeRedo ? 0 : shot.units

  const pause = useCallback(() => { video.current?.pause(); audio.current?.pause(); setPlaying(false) }, [])
  /** The clip with the real song under it, from the same moment: the only honest way to judge the lips. */
  async function play() {
    const v = video.current, a = audio.current
    if (!v || !a) return
    if (playing) return pause()
    v.currentTime = 0; a.currentTime = shot.start
    try { await Promise.all([v.play(), a.play()]); a.currentTime = shot.start + v.currentTime; setPlaying(true) } catch { pause() }
  }
  async function replace(f?: File) {
    if (!f) return
    onError(null); setSending(true)
    try { const path = await api.upload(await preparePicture(f, true), "jpg"); await ask("replace", () => api.replace(id, n, path)) } catch (e) { onError(words(e)) } finally { setSending(false) }
  }

  return (
    <aside className="min-w-0" aria-label={`Shot ${n}`}>
      <div className={`${styles.phone} mx-auto w-full max-w-[300px]`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {shot.still.url && <img src={shot.still.url} alt={shot.visual} className="absolute inset-0 size-full object-cover" />}
        {shot.clip.url && <video key={shot.clip.url} ref={video} src={shot.clip.url} muted playsInline preload="auto" onTimeUpdate={(e) => { if (e.currentTarget.currentTime >= shot.end - shot.start) pause() }} onEnded={pause} className="absolute inset-0 size-full object-cover" />}
        {working && <span className={styles.shimmer} style={{ opacity: 0.6 }} aria-hidden />}
      </div>
      {view.songUrl && <audio ref={audio} src={view.songUrl} preload="auto" />}

      <p className="mt-5 font-mono text-[11px] text-white/45">Shot {n} · {clock(shot.start)} to {clock(shot.end)} · {Math.round((shot.end - shot.start) * 10) / 10} s</p>
      <p className="mt-1.5 text-[15px] leading-relaxed text-white [overflow-wrap:anywhere]">{shot.lyric || "Instrumental"}</p>
      <p className="mt-2 text-[13px] leading-relaxed text-white/50 [overflow-wrap:anywhere]">{shot.visual}</p>
      {(shot.still.error || shot.clip.error) && !working && <p role="alert" className="mt-3 border-l-2 border-red-400/70 pl-3 text-[13px] text-red-100 [overflow-wrap:anywhere]">{shot.clip.error || shot.still.error}</p>}

      <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-1 text-[14px]">
        {shot.clip.url && <button type="button" onClick={() => void play()} className={`${styles.link} inline-flex min-h-11 items-center gap-2`}>{playing ? <X className="size-4" aria-hidden /> : <Play className="size-4" aria-hidden />}{playing ? "Stop" : "Play with the song"}</button>}
        {shot.still.id && !shot.still.approved && <button type="button" disabled={off} onClick={() => ask("approve", () => api.approve(id, [shot.still.id!]))} className={`${styles.link} min-h-11 text-gold-200`}>Approve</button>}
        {!shot.still.id && !working && <button type="button" disabled={off} onClick={() => ask("pictures", () => api.pictures(id, n))} className={`${styles.link} min-h-11`}>Make picture · 1</button>}
        {shot.clip.url && shot.still.approved && <button type="button" disabled={off} onClick={() => { pause(); void ask("redo", () => api.redo(id, n, redoUnits)) }} className={`${styles.link} inline-flex min-h-11 items-center gap-2`}><RefreshCw className="size-4" aria-hidden />{redoUnits ? `Film again · ${count(redoUnits, "unit")}` : "Film again · free"}</button>}
        <button type="button" disabled={off} onClick={() => file.current?.click()} className={`${styles.link} min-h-11`}>{sending ? "Sending" : "Use my own picture"}</button>
        <input ref={file} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" aria-label={`Replace the picture for shot ${n}`} onChange={(e) => { void replace(e.target.files?.[0]); e.target.value = "" }} />
        {view.hasSinger && shot.lyric && <button type="button" disabled={off} onClick={() => ask("switch", () => api.switchShot(id, n, !shot.sing))} className={`${styles.link} min-h-11`}>{shot.sing ? "Make it a scene" : "Make it a singing shot"}</button>}
      </div>

      {shot.still.id && (
        <form className="mt-3 flex items-center gap-3 border-b border-white/15 focus-within:border-gold-300/60" onSubmit={async (e) => { e.preventDefault(); if (note.trim().length >= 3 && !off && (await ask("change", () => api.change(id, n, note)))) setNote("") }}>
          <input value={note} onChange={(e) => setNote(e.target.value.slice(0, 300))} disabled={off} aria-label="Change this picture" placeholder="Change something: make it rain" className="min-w-0 flex-1 !border-0 !bg-transparent py-3 text-[16px] text-white shadow-none placeholder:text-white/35 focus:outline-none sm:text-[14px]" />
          <button type="submit" disabled={off || note.trim().length < 3} className={`${styles.link} min-h-11 shrink-0 text-[14px]`}>Change · 1</button>
        </form>
      )}
    </aside>
  )
}
