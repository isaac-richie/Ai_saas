"use client"

import Image from "next/image"
import { useCallback, useEffect, useRef, useState } from "react"
import { MAX_IDEA_CHARS, MAX_SCENE_PICTURES, MIN_SONG_SECONDS, MUSIC_LENGTHS, MUSIC_MODES, MUSIC_SHAPES, MUSIC_STYLES, lengthLabel, musicEstimate, type MusicMode, type MusicShape, type MusicStyle } from "@/core/config/music"
import type { MusicReply, MusicVideoCard } from "@/core/actions/music-video"
import type { MusicView } from "@/core/services/music/engine"
import { ArrowRight, ChevronDown, ImagePlus, Loader2, Music2, Pause, Play, Trash2, UserRound, X } from "@/interface/components/ui/icons"
import styles from "../reels/reels.module.css"
import music from "./music.module.css"
import { musicApi, type MusicApi } from "./music-api"
import { onVisioListening, shareMusicForm, shareMusicState } from "../visio/music-hooks"
import { MusicBoard } from "./MusicBoard"
import { cutSongFile, openSong, preparePicture, songPeaks } from "./music-files"
import { clock, count, POLL_MS, ratioOf, Tick, words } from "./music-ui"
import { steadyLinks } from "./steady"

/**
 * Music Video: a song and a few pictures become a finished video. The server keeps everything,
 * so this page only shows where a video stands and asks for the next step. Prices are on the buttons.
 */

export function MusicStudio({ api = musicApi }: { api?: MusicApi }) {
  const [view, setView] = useState<MusicView | null>(null)
  const [opening, setOpening] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [past, setPast] = useState<MusicVideoCard[]>([])
  const [keepDays, setKeepDays] = useState<number | null>(null)
  const [steady] = useState(() => steadyLinks())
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
      if (reply.view && mine > shown.current) { shown.current = mine; setView(steady(reply.view)); if (!video) remember(reply.view.id) }
      if (reply.error && name) setError(reply.error)
      return !reply.error
    } finally { if (name) setBusy(null) }
  }, [steady])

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

  // What Visio needs to know to help by voice.
  useEffect(() => shareMusicState(() => ({
    id: view?.id ?? null, stage: opening ? "opening" : !view ? "start" : view.stage === "storyboard" ? "shots" : view.stage, working: waiting,
    problem: view?.stage === "listening" ? view.problem : null, hasSinger: Boolean(view?.hasSinger),
    shots: (view?.shots ?? []).map((s) => ({
      n: s.n, sing: s.sing, lyric: Boolean(s.lyric), hasPicture: Boolean(s.still.id), filmed: Boolean(s.clip.url && s.still.approved), working: s.still.state === "working" || s.clip.state === "working",
      failed: s.clip.state === "failed" || s.still.state === "failed", again: s.clip.freeRedo ? 0 : s.units,
    })),
  })), [view, opening, waiting])

  function close() { remember(null); setView(null); setError(null); refreshPast() }

  const steps = ["Song", "Words", "Pictures", "Film"]
  const at = !view || view.stage === "listening" ? 0 : view.stage === "lyrics" ? 1 : view.shots.every((s) => s.still.approved && s.still.state !== "working") ? 3 : 2

  return (
    <div className={`${styles.root} mx-auto ${at >= 2 ? "max-w-[1080px]" : "max-w-[760px]"} pb-28 lg:pb-0`} data-testid="music-studio">
      {view && (
        <div className="mb-5 flex min-h-11 items-center justify-between gap-4 text-[13px] text-white/50 lg:mb-8">
          <span aria-live="polite">Step {at + 1} of 4 · <span className="text-gold-200">{steps[at]}</span></span>
          <button type="button" data-music-close onClick={close} className={`${styles.link} min-h-11`}>All music videos</button>
        </div>
      )}

      {error && (
        <p role="alert" className="sticky top-[76px] z-30 mx-auto mb-6 flex max-w-[760px] items-start gap-3 rounded-2xl bg-[#2a1413] py-3 pl-5 pr-3 text-[14px] leading-relaxed text-red-100">
          <span className="min-w-0 flex-1">{error}</span>
          <button type="button" onClick={() => setError(null)} aria-label="Dismiss" className="-my-2 grid size-11 shrink-0 place-items-center text-red-200/70 hover:text-red-100"><X className="size-4" aria-hidden /></button>
        </p>
      )}

      {opening ? <p className="flex items-center gap-2 text-sm text-white/50"><Loader2 className="size-4 animate-spin" aria-hidden />Opening…</p>
        : !view ? <Start api={api} busy={busy === "create"} onCreate={(input) => ask("create", () => api.create(input))} onError={setError} past={past} keepDays={keepDays} onOpen={openVideo}
            onDelete={async (v) => { const r = await api.remove(v).catch(() => ({ error: "It couldn't be deleted. Try again." })); if (r.error) setError(r.error); refreshPast() }} />
        : view.stage === "listening" ? <Listening view={view} busy={busy} onRetry={() => ask("song", () => api.retrySong(view.id))} onScenes={() => ask("song", () => api.scenesOnly(view.id))} />
        : view.stage === "lyrics" ? <Lyrics key={view.id} view={view} busy={busy === "plan" || view.busy} onPlan={(lines) => ask("plan", () => api.plan(view.id, lines))} />
        : <MusicBoard key={view.id} view={view} api={api} busy={busy} ask={ask} onError={setError} />}
    </div>
  )
}

function Title({ children, sub }: { children: React.ReactNode; sub: string }) {
  return (
    <>
      <h2 className={`${styles.display} text-[34px] leading-[1.05] text-white [overflow-wrap:anywhere] sm:text-[52px]`}>{children}</h2>
      <p className="mt-3 max-w-[52ch] text-[15px] leading-relaxed text-white/60">{sub}</p>
    </>
  )
}

// ── 1. Song, singer and look ─────────────────────────────────────────────────────────────────────

type Picture = { url: string; blob: Blob; file: File }
type CreateInput = { songPath: string; singer: string | null; scenes: string[]; style: MusicStyle; shape: MusicShape; mode: MusicMode; idea: string; songRights: true; photoRights: boolean }
const LOOKS: Record<MusicStyle, string> = {
  cinematic: "/presets/style_golden_hour_film.jpg", neon: "/presets/style_cyberpunk_neon.jpg", anime: "/anime/shojo.webp", dreamy: "/presets/style_fantasy_ethereal.jpg",
  seventies: "/presets/style_retro_70s.jpg", noir: "/presets/style_classic_noir_bw.jpg", underwater: "/presets/style_underwater_blue.jpg", wasteland: "/presets/style_post_apocalypse.jpg",
}
const BARS = 110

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
  const [shape, setShape] = useState<MusicShape>("9:16")
  const [mode, setMode] = useState<MusicMode>("mix")
  const [idea, setIdea] = useState("")
  /** What they agreed to. Adding a picture later asks again, because the words change. */
  const [agreed, setAgreed] = useState<"song" | "all" | null>(null)
  const [more, setMore] = useState(false)
  const [work, setWork] = useState<string | null>(null)
  const [playing, setPlaying] = useState(false)
  const sound = useRef<{ stop(): void } | null>(null), head = useRef<HTMLSpanElement>(null), songInput = useRef<HTMLInputElement>(null)
  const total = song?.buffer.duration ?? 0, seconds = Math.min(length, total)

  const hush = useCallback(() => { sound.current?.stop(); sound.current = null; setPlaying(false) }, [])
  useEffect(() => () => sound.current?.stop(), [])
  useEffect(() => onVisioListening(hush), [hush])

  function chooseLength(n: number) {
    hush(); setLength(n); setStart((s) => Math.max(0, Math.min(s, Math.floor((total - n) * 10) / 10)))
  }
  function chooseShape(next: MusicShape) {
    if (next === shape) return
    setShape(next)
    // Scenes were cropped to the old shape, so they are cut again from the pictures they came from.
    if (scenes.length) void Promise.all(scenes.map(async (s) => { const blob = await preparePicture(s.file, ratioOf(next)); return { file: s.file, blob, url: URL.createObjectURL(blob) } })).then(setScenes).catch((e) => onError(words(e)))
  }
  async function pickSong(file?: File) {
    if (!file) return
    hush(); onError(null); setWork("song")
    try {
      const buffer = await openSong(file)
      if (buffer.duration < MIN_SONG_SECONDS) throw new Error(`Use a song of at least ${MIN_SONG_SECONDS} seconds.`)
      setSong({ name: file.name.replace(/\.[a-z0-9]{2,4}$/i, ""), buffer, peaks: songPeaks(buffer, BARS) }); setStart(0)
    } catch (e) { onError(words(e)) } finally { setWork(null) }
  }
  function listen() {
    if (playing) return hush()
    if (!song) return
    const context = new AudioContext(), source = context.createBufferSource()
    source.buffer = song.buffer; source.connect(context.destination); source.start(0, start, seconds)
    let frame = requestAnimationFrame(function move() {
      if (head.current) head.current.style.left = `${((start + Math.min(context.currentTime, seconds)) / total) * 100}%`
      frame = requestAnimationFrame(move)
    })
    const handle = { stop: () => { source.onended = null; cancelAnimationFrame(frame); void context.close() } }
    source.onended = () => { if (sound.current === handle) hush() }
    sound.current = handle; setPlaying(true)
  }
  async function pickPictures(list: FileList | null, kind: "singer" | "scene") {
    const files = [...(list ?? [])]
    if (!files.length) return
    onError(null); setWork(kind)
    try {
      for (const file of kind === "singer" ? files.slice(0, 1) : files.slice(0, MAX_SCENE_PICTURES - scenes.length)) {
        const blob = await preparePicture(file, kind === "scene" ? ratioOf(shape) : null), picture = { blob, file, url: URL.createObjectURL(blob) }
        if (kind === "singer") setSinger(picture); else setScenes((p) => [...p, picture].slice(0, MAX_SCENE_PICTURES))
      }
    } catch (e) { onError(words(e)) } finally { setWork(null) }
  }

  const people = Boolean(singer || scenes.length), ticked = people ? agreed === "all" : agreed !== null
  useEffect(() => shareMusicForm(() => ({ song: Boolean(song), agreed: ticked, singer: Boolean(singer), length, setLength: chooseLength, setShape: chooseShape, setMode })))
  async function begin() {
    if (!song || work || !ticked) return
    hush(); onError(null); setWork("upload")
    try {
      const [songPath, singerPath, ...scenePaths] = await Promise.all([
        api.upload(cutSongFile(song.buffer, start, seconds), "wav"), singer ? api.upload(singer.blob, "jpg") : null, ...scenes.map((s) => api.upload(s.blob, "jpg")),
      ])
      await onCreate({ songPath: songPath!, singer: singerPath, scenes: scenePaths as string[], style, shape, mode, idea, songRights: true, photoRights: people })
    } catch (e) { onError(words(e)) } finally { setWork(null) }
  }
  const guess = musicEstimate(seconds || length)
  const loading = busy || work === "upload"
  const extras = [scenes.length ? count(scenes.length, "scene") : null, idea.trim() ? "your idea" : null].filter(Boolean).join(" and ")

  return (
    <div className={`${styles.enter} mx-auto max-w-[760px]`}>
      <Title sub="Add a song and a photo of the singer. You see every picture, and the price, before anything is filmed.">Make a music video</Title>

      <section aria-label="Your song" className="mt-8 sm:mt-10">
        <input ref={songInput} type="file" accept="audio/*,.mp3,.wav,.m4a" className="sr-only" tabIndex={-1} aria-label="Choose a song" onChange={(e) => { void pickSong(e.target.files?.[0]); e.target.value = "" }} />
        {!song ? (
          <Drop className="h-[168px]" busy={work === "song"} icon={<Music2 className="size-7 text-gold-200" aria-hidden />} title={work === "song" ? "Opening your song" : "Add your song"} hint="MP3 or WAV" onClick={() => songInput.current?.click()} onFiles={(f) => void pickSong(f[0])} />
        ) : (
          <>
            <div className="mb-4 flex items-center gap-4">
              <button type="button" onClick={listen} aria-label={playing ? "Stop" : "Play this part"} className={`${styles.primary} size-12 shrink-0 justify-center !p-0`}>{playing ? <Pause className="size-5" aria-hidden /> : <Play className="size-5" aria-hidden />}</button>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[16px] text-white">{song.name}</span>
                <span className="block text-[13px] tabular-nums text-white/55">{clock(start)} to {clock(start + seconds)}</span>
              </span>
              <button type="button" onClick={() => songInput.current?.click()} className={`${styles.link} min-h-11 shrink-0 text-[14px]`}>Change</button>
            </div>
            <div className={music.wave}>
              <div className={music.bars} aria-hidden>
                {song.peaks.map((p, i) => { const t = ((i + 0.5) / BARS) * total; return <span key={i} className={`${music.bar} ${t >= start && t <= start + seconds ? music.barOn : ""}`} style={{ height: `${Math.max(5, p * 100)}%` }} /> })}
              </div>
              {playing && <span ref={head} className={music.playhead} style={{ left: `${(start / total) * 100}%` }} aria-hidden />}
              {total > seconds + 0.1 && <input type="range" min={0} max={Math.floor((total - seconds) * 10) / 10} step={0.1} value={start} onChange={(e) => { hush(); setStart(Number(e.target.value)) }} aria-label="Where the video starts in the song" aria-valuetext={`Starts at ${clock(start)}`} className={music.slider} />}
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-2.5" role="radiogroup" aria-label="Length">
              {MUSIC_LENGTHS.filter((n, i) => !i || total > MUSIC_LENGTHS[i - 1]).map((n) => (
                <button key={n} type="button" role="radio" aria-checked={length === n} onClick={() => chooseLength(n)} className={`${styles.pill} min-h-11 ${length === n ? styles.pillOn : ""}`}>{lengthLabel(n)}</button>
              ))}
              {total > seconds + 0.1 && <span className="text-[13px] text-white/50">Drag the wave to choose the part</span>}
            </div>
            <p className="mt-3 text-[13px] text-white/55" data-testid="music-estimate">About {count(guess.shots, "picture")}, then {count(guess.units, "unit")} to film. You approve each step first.</p>
          </>
        )}
      </section>

      <div className="mt-8 grid gap-x-6 gap-y-8 sm:grid-cols-[200px_minmax(0,1fr)]">
        <section aria-label="The singer">
          <h3 className="mb-3 text-[15px] text-white">Who sings?</h3>
          {singer
            ? <Shown picture={singer} label="the singer" onRemove={() => setSinger(null)} className="h-[220px] w-[176px] sm:h-[272px] sm:w-full" />
            : <PictureDrop label="Add a photo" hint="One face, looking at the camera" busy={work === "singer"} className="h-[132px] px-4 sm:h-[272px]" icon={<UserRound className="size-6 text-gold-200" aria-hidden />} onPick={(f) => void pickPictures(f, "singer")} />}
        </section>
        <section aria-label="The look">
          <h3 className="mb-3 text-[15px] text-white">Pick a look</h3>
          <div className="grid grid-cols-4 gap-x-2.5 gap-y-4 sm:gap-x-3" role="radiogroup" aria-label="Look">
            {MUSIC_STYLES.map((s) => (
              <span key={s.id} className="min-w-0">
                <button type="button" role="radio" aria-checked={style === s.id} aria-label={s.label} data-music-look={s.id} onClick={() => setStyle(s.id)} className={`${music.look} block w-full ${style === s.id ? music.lookOn : ""}`}><Image src={LOOKS[s.id]} alt="" fill sizes="150px" className="object-cover" /></button>
                <span aria-hidden className={`mt-2.5 block text-[12px] leading-tight sm:text-[13px] ${style === s.id ? "text-gold-100" : "text-white/55"}`}>{s.label}</span>
              </span>
            ))}
          </div>
        </section>
      </div>

      <div className="mt-8 grid gap-x-10 gap-y-8 sm:grid-cols-2">
        <Choice title="Shape" options={MUSIC_SHAPES} value={shape} onPick={chooseShape} name="shape" />
        {singer && <Choice<MusicMode> title="What does the singer do?" options={MUSIC_MODES} value={mode} onPick={setMode} name="mode" />}
      </div>

      <section className="mt-6">
        <button type="button" data-music-more aria-expanded={more} onClick={() => setMore((m) => !m)} className="inline-flex min-h-11 items-center gap-2 text-[14px] text-white/60 transition-colors hover:text-white">
          <ChevronDown className={`size-4 transition-transform duration-200 ${more ? "rotate-180" : ""}`} aria-hidden />{!more && extras ? `Added: ${extras}` : "Add an idea or your own scenes"}
        </button>
        {more && (
          <div className={`${styles.enter} mt-2`}>
            <div className={styles.composer}>
              <textarea data-music-idea value={idea} onChange={(e) => setIdea(e.target.value.slice(0, MAX_IDEA_CHARS))} rows={2} aria-label="Your idea for the video" placeholder="A rooftop at night. She’s leaving the city." className="w-full resize-none !bg-transparent px-4 py-3.5 text-[16px] leading-relaxed text-white shadow-none placeholder:text-white/40 focus:outline-none" />
            </div>
            <div className="mt-4 flex flex-wrap gap-3">
              {scenes.map((s, i) => <Shown key={s.url} picture={s} label={`scene ${i + 1}`} onRemove={() => setScenes((p) => p.filter((x) => x !== s))} className="h-[128px]" style={{ width: Math.round(128 * ratioOf(shape)) }} />)}
              {scenes.length < MAX_SCENE_PICTURES && <PictureDrop label={scenes.length ? "Add" : "Add scenes"} hint={scenes.length ? undefined : `Up to ${MAX_SCENE_PICTURES}, free to use`} many busy={work === "scene"} className={`h-[128px] ${scenes.length ? "!w-[72px]" : "!w-[190px]"}`} icon={<ImagePlus className="size-5 text-gold-200" aria-hidden />} onPick={(f) => void pickPictures(f, "scene")} />}
            </div>
          </div>
        )}
      </section>

      <div className="mt-6 border-t border-white/[0.07] pt-5">
        <Tick on={ticked} set={(on) => setAgreed(on ? (people ? "all" : "song") : null)}>{people ? "I have permission to use this song, these pictures and anyone in them." : "I made this song or have permission to use it."}</Tick>
        <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-3">
          <button type="button" data-music-action="start" onClick={() => void begin()} disabled={!song || !ticked || Boolean(work) || busy} className={`${styles.primary} ${styles.primaryLg}`}>
            {loading && <Loader2 className="size-4 animate-spin" aria-hidden />}{loading ? "Sending your song" : "Start"}{!loading && <ArrowRight className="size-4" aria-hidden />}
          </button>
          <span className="text-[13px] text-white/55">{!song ? "Add a song first" : !ticked ? "Tick the box above to start" : singer ? "Free. You’ll check the words next" : "Free. Without a singer, it’s made of scenes only"}</span>
        </div>
      </div>

      {past.length > 0 && <Past past={past} onOpen={onOpen} onDelete={onDelete} />}
      {keepDays !== null && <p className="mt-10 text-[12px] leading-relaxed text-white/45">Songs and pictures are deleted from Music Video {keepDays} days after you last open the video. Finished edits stay in the Editor.</p>}
    </div>
  )
}

function Choice<T extends string>({ title, options, value, onPick, name }: { title: string; options: readonly { id: T; label: string; hint: string }[]; value: T; onPick(id: T): void; name: string }) {
  return (
    <section>
      <h3 className="mb-3 text-[15px] text-white">{title}</h3>
      <div className="flex flex-wrap gap-2.5" role="radiogroup" aria-label={title}>
        {options.map((o) => <button key={o.id} type="button" role="radio" aria-checked={value === o.id} data-music-choice={`${name} ${o.id}`} onClick={() => onPick(o.id)} className={`${styles.pill} min-h-11 ${value === o.id ? styles.pillOn : ""}`}>{o.label}</button>)}
      </div>
      <p className="mt-2.5 text-[13px] text-white/50">{options.find((o) => o.id === value)!.hint}</p>
    </section>
  )
}

function Past({ past, onOpen, onDelete }: { past: MusicVideoCard[]; onOpen(id: string): void; onDelete(id: string): Promise<void> }) {
  const [sure, setSure] = useState<string | null>(null)
  return (
    <section className="mt-14">
      <h3 className="text-[17px] text-white">Your music videos</h3>
      <ul className="mt-2 divide-y divide-white/[0.07]">
        {past.map((v) => (
          <li key={v.id} className="flex min-h-14 items-center gap-4">
            <button type="button" onClick={() => onOpen(v.id)} className="min-w-0 flex-1 truncate py-3 text-left text-[15px] text-white/80 transition-colors hover:text-white">{v.title === "Untitled" ? "New song" : v.title}</button>
            {sure === v.id
              ? <span className="flex shrink-0 gap-4 text-[13px]"><button type="button" onClick={() => { setSure(null); void onDelete(v.id) }} className="min-h-11 text-red-200 hover:text-red-100">Delete for good</button><button type="button" onClick={() => setSure(null)} className={`${styles.link} min-h-11`}>Keep</button></span>
              : <>
                  <span className={`shrink-0 text-[13px] ${v.daysLeft !== null && v.daysLeft <= 7 ? "text-gold-200" : "text-white/50"}`}>{v.daysLeft !== null && v.daysLeft <= 7 ? `Deletes in ${count(v.daysLeft, "day")}` : v.done ? "Finished" : "In progress"}</span>
                  <button type="button" onClick={() => setSure(v.id)} aria-label={`Delete ${v.title}`} className="grid size-11 shrink-0 place-items-center text-white/45 transition-colors hover:text-white"><Trash2 className="size-4" aria-hidden /></button>
                </>}
          </li>
        ))}
      </ul>
    </section>
  )
}

function Drop({ icon, title, hint, busy, className, onClick, onFiles }: { icon: React.ReactNode; title: string; hint?: string; busy?: boolean; className?: string; onClick(): void; onFiles(f: FileList): void }) {
  const [over, setOver] = useState(false)
  return (
    <button type="button" disabled={busy} onClick={onClick} onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); onFiles(e.dataTransfer.files) }} className={`${music.drop} ${over ? music.dropOver : ""} ${className ?? ""}`}>
      {busy ? <Loader2 className="size-6 animate-spin text-gold-200" aria-hidden /> : icon}
      <span className="text-[15px]">{title}</span>
      {hint && <span className="text-[12px] leading-snug text-white/50">{hint}</span>}
    </button>
  )
}
function PictureDrop({ label, hint, icon, busy, many, className, onPick }: { label: string; hint?: string; icon: React.ReactNode; busy?: boolean; many?: boolean; className?: string; onPick(f: FileList | null): void }) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" multiple={many} className="sr-only" tabIndex={-1} aria-label={many ? "Choose scene pictures" : "Choose the singer’s photo"} onChange={(e) => { onPick(e.target.files); e.target.value = "" }} />
      <Drop icon={icon} title={label} hint={hint} busy={busy} className={className} onClick={() => input.current?.click()} onFiles={onPick} />
    </>
  )
}
function Shown({ picture, label, onRemove, className, style }: { picture: Picture; label: string; onRemove(): void; className: string; style?: React.CSSProperties }) {
  return (
    <div className={`relative ${className}`} style={style}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={picture.url} alt={`Your picture of ${label}`} className="size-full rounded-[16px] object-cover object-[50%_25%]" />
      <button type="button" onClick={onRemove} aria-label={`Remove ${label}`} className="absolute right-0 top-0 grid size-11 place-items-center"><span className="grid size-7 place-items-center rounded-full bg-black/70 text-white"><X className="size-3.5" aria-hidden /></span></button>
    </div>
  )
}

// ── 2. Listening and words ───────────────────────────────────────────────────────────────────────

function Listening({ view, busy, onRetry, onScenes }: { view: MusicView; busy: string | null; onRetry(): void; onScenes(): void }) {
  if (view.problem) return (
    <div className={`${styles.enter} mx-auto max-w-[760px]`} role="status">
      <Title sub={`${view.problem} Nothing was charged.`}>That didn’t work</Title>
      <div className="mt-8 flex flex-wrap items-center gap-5">
        <button type="button" data-music-action="retry" onClick={onRetry} disabled={Boolean(busy)} className={`${styles.primary} ${styles.primaryLg}`}>{busy && <Loader2 className="size-4 animate-spin" aria-hidden />}Try again</button>
        <button type="button" onClick={onScenes} disabled={Boolean(busy)} className={`${styles.link} min-h-11 text-[14px]`}>Make it with scenes only</button>
      </div>
    </div>
  )
  return (
    <div className={`${styles.enter} mx-auto flex max-w-[760px] flex-col items-center py-14 text-center sm:py-24`} role="status">
      <div className="mb-10 flex h-20 w-full max-w-[300px] items-center gap-1.5" aria-hidden>
        {Array.from({ length: 28 }, (_, i) => <span key={i} className={`${styles.pulse} flex-1 rounded-full bg-gold-300`} style={{ height: `${18 + 78 * Math.abs(Math.sin(i * 1.7))}%`, animationDelay: `${i * 70}ms` }} />)}
      </div>
      <Title sub="Writing down the words and finding the beat. It takes a minute or two, and you can leave this page.">Listening to your song</Title>
    </div>
  )
}

function Lyrics({ view, busy, onPlan }: { view: MusicView; busy: boolean; onPlan(lines: string[] | null): void }) {
  const [lines, setLines] = useState(() => view.lines.map((l) => l.text))
  const [line, setLine] = useState<number | null>(null)
  const audio = useRef<HTMLAudioElement>(null)
  useEffect(() => onVisioListening(() => audio.current?.pause()), [])
  function play(i: number) {
    const a = audio.current
    if (!a) return
    if (line === i) { a.pause(); return }
    a.currentTime = Math.max(0, view.lines[i].start - 0.2)
    void a.play().then(() => setLine(i)).catch(() => setLine(null))
  }
  return (
    <div className={`${styles.enter} mx-auto max-w-[760px]`}>
      <Title sub={lines.length ? "Fix anything that was heard wrong. Clear a line nobody sings." : view.hasSinger ? "No words were heard in this part, so the video will be made of scenes." : "No singer, so this video is made of scenes cut to your song."}>{lines.length ? "Check the words" : "Ready to plan"}</Title>
      {view.songUrl && <audio ref={audio} src={view.songUrl} preload="auto" onPause={() => setLine(null)} onTimeUpdate={(e) => { if (line !== null && e.currentTarget.currentTime >= view.lines[line].end + 0.2) e.currentTarget.pause() }} />}
      {lines.length > 0 && (
        <ol className="mt-7">
          {lines.map((text, i) => (
            <li key={i} className={`flex items-start gap-2 rounded-xl transition-colors focus-within:bg-white/[0.04] ${line === i ? "bg-white/[0.04]" : ""}`}>
              <button type="button" onClick={() => play(i)} aria-label={line === i ? "Stop" : `Play line ${i + 1}`} className="mt-1 grid size-11 shrink-0 place-items-center text-gold-200 transition-colors hover:text-gold-100">{line === i ? <Pause className="size-4" aria-hidden /> : <Play className="size-4" aria-hidden />}</button>
              <textarea value={text} rows={1} maxLength={300} disabled={busy} aria-label={`Line ${i + 1}`} onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault() }} onChange={(e) => setLines((p) => p.map((x, k) => (k === i ? e.target.value.replace(/\n/g, " ") : x)))} className={`${styles.display} min-w-0 flex-1 resize-none !border-0 !bg-transparent py-3 pr-3 text-[19px] leading-snug text-white shadow-none [field-sizing:content] focus:outline-none sm:text-[22px]`} />
            </li>
          ))}
        </ol>
      )}
      <div className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-3">
        <button type="button" data-music-action="plan" onClick={() => { audio.current?.pause(); onPlan(lines) }} disabled={busy} className={`${styles.primary} ${styles.primaryLg}`}>{busy && <Loader2 className="size-4 animate-spin" aria-hidden />}{busy ? "Planning your shots" : lines.length ? "The words are right" : "Plan my video"}{!busy && <ArrowRight className="size-4" aria-hidden />}</button>
        <span className="text-[13px] text-white/55">Free. Next, you’ll see the shots</span>
      </div>
    </div>
  )
}
