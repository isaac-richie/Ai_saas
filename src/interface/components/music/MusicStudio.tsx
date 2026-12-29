"use client"

import Image from "next/image"
import { useCallback, useEffect, useRef, useState } from "react"
import { MAX_IDEA_CHARS, MAX_SCENE_PICTURES, MIN_SONG_SECONDS, MUSIC_MODES, MUSIC_SHAPES, MUSIC_STYLES, musicEstimate, type MusicMode, type MusicShape, type MusicStyle } from "@/core/config/music"
import type { MusicReply, MusicVideoCard } from "@/core/actions/music-video"
import type { MusicView } from "@/core/services/music/engine"
import type { Voice } from "@/core/services/music/phrases"
import { FACE_PROBLEMS, type FaceProblem } from "@/core/services/music/face"
import { ArrowRight, ChevronDown, ImagePlus, Loader2, Music2, Pause, Play, Trash2, UserRound, X } from "@/interface/components/ui/icons"
import styles from "../reels/reels.module.css"
import music from "./music.module.css"
import { musicApi, type MusicApi } from "./music-api"
import { onVisioListening, shareMusicForm, shareMusicState } from "../visio/music-hooks"
import { TOO_SHORT, firstSection, lengthOf, sectionLabel, withLength, type Section } from "@/core/services/music/section"
import { MusicBoard } from "./MusicBoard"
import { CastPanel } from "./MusicCast"
import { MusicTrimmer } from "./MusicTrimmer"
import { KEEP, type MusicChange } from "@/core/services/music/revise"
import { useStepBack } from "../layout/step-back"
import { MUSIC_STEPS, ModeSwitch, StepBar, useAdvanced, type MusicStep } from "./MusicSteps"
import { cutSongFile, openSong, preparePicture, smallPhoto, songPeaks } from "./music-files"
import { count, Hear, lookPicture, POLL_MS, ratioOf, Tick, words, VoiceDot } from "./music-ui"
import { steadyLinks } from "./steady"
import { VideoModelPicker } from "../video-model/VideoModelPicker"
import { useVideoModel } from "../video-model/use-video-model"
import type { VideoModelChoice } from "@/core/config/kie-video-models"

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
  const [advanced, setAdvanced] = useAdvanced()
  /** The Advanced step the creator chose; until then it follows the video. */
  const [chosen, setChosen] = useState<MusicStep | null>(null)
  /** Gone back to: the first screen as it was filled in, or the words after the shots were planned. */
  const [back, setBack] = useState<{ to: "setup"; draft: Draft } | { to: "words" } | null>(null)
  /** What was chosen on this page for the video on screen. It still has the whole song, so its part can be moved. */
  const draft = useRef<{ id: string; draft: Draft } | null>(null)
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
      // A change to a video that already has pictures answers with the new one made beside it.
      if (reply.view && mine > shown.current) { shown.current = mine; setView(steady(reply.view)); if (reply.view.id !== video) remember(reply.view.id) }
      if (reply.error && name) setError(reply.error)
      return !reply.error
    } finally { if (name) setBusy(null) }
  }, [steady])

  /** Whether two people sing, as chosen on this page before the shots are planned. */
  const [two, setTwo] = useState<boolean | null>(null)
  const refreshPast = useCallback(() => { void api.list().then((r) => { setPast(r.videos); setKeepDays(r.keepDays); if (r.error && !r.videos.length) setError(r.error) }).catch(() => {}) }, [api])
  const openVideo = useCallback(async (id: string) => {
    remember(id); setOpening(true); setBack(null); setChosen(null); setTwo(null)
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
  const waiting = Boolean(view && ((view.stage === "listening" && !view.problem) || view.busy || view.shots.some((s) => s.still.state === "working" || s.clip.state === "working") || view.cast.some((p) => p.looks.some((l) => l.state === "working"))))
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
    problem: view?.stage === "listening" ? view.problem : null, hasSinger: Boolean(view?.hasSinger), cuts: (view?.shots ?? []).map((s) => `${s.key}:${s.end}:${s.sing}`).join(),
    shots: (view?.shots ?? []).map((s) => ({
      n: s.n, sing: s.sing, lyric: Boolean(s.lyric), hasPicture: Boolean(s.still.id), filmed: Boolean(s.clip.url && s.still.approved), working: s.still.state === "working" || s.clip.state === "working",
      failed: s.clip.state === "failed" || s.still.state === "failed", again: s.clip.freeRedo ? 0 : s.units,
    })),
  })), [view, opening, waiting])

  function close() { remember(null); setView(null); setBack(null); setChosen(null); setTwo(null); setError(null); refreshPast() }

  const steps = ["Song", "Words", "Pictures", "Film"]
  const at = !view || view.stage === "listening" ? 0 : view.stage === "lyrics" ? 1 : view.shots.every((s) => s.still.approved && s.still.state !== "working") ? 3 : 2

  const seen = back?.to === "setup" ? 0 : back?.to === "words" ? 1 : at

  const board = view?.stage === "storyboard", step: MusicStep = !board ? (chosen === "cast" && view?.stage === "lyrics" ? "cast" : "song") : chosen ?? (at === 3 ? "make" : "scenes")

  // ── Back: always one step, and nothing that was made is lost by it. ──
  const setup = back?.to === "setup" ? back.draft : null, rereading = board && back?.to === "words"
  /** The words are on the page but another step is open. */
  const away = Boolean(setup) || (advanced && step === "cast")
  const toSetup = { to: "song and style", off: Boolean(busy), go: () => { if (view) setBack({ to: "setup", draft: draftOf(view, draft.current?.id === view.id ? draft.current.draft : null) }) } }
  const before = advanced && !setup && !rereading ? MUSIC_STEPS[MUSIC_STEPS.findIndex((s) => s.id === step) - 1] : undefined
  const off = Boolean(busy)
  useStepBack(!view || opening ? null
    : setup ? { to: "all videos", off, go: close }
    : before ? { to: before.label.toLowerCase(), off, go: () => setChosen(before.id) }
    : board && !rereading && !advanced && view.lines.length ? { to: "the words", off, go: () => setBack({ to: "words" }) }
    : toSetup)

  return (
    <div className={`${styles.root} mx-auto ${setup ? "max-w-[1280px]" : rereading ? "max-w-[760px]" : at >= 2 ? "max-w-[1080px]" : view ? "max-w-[760px]" : "max-w-[1280px]"} pb-28 lg:pb-0`} data-testid="music-studio">
      {/* Shown from the first screen, so Advanced is never something to stumble on later. */}
      {!opening && (
        <div className="mb-5 lg:mb-8">
          <div className="flex min-h-11 items-center justify-between gap-4 text-[13px] text-white/50">
            <ModeSwitch advanced={advanced} set={setAdvanced} />
            {!advanced && view && <span aria-live="polite" className="mr-auto"><span className="max-sm:sr-only">Step </span>{seen + 1} of 4 · <span className="text-gold-200">{steps[seen]}</span></span>}
            {view && <button type="button" data-music-close onClick={close} className={`${styles.link} min-h-11 shrink-0`}>All <span className="max-sm:sr-only">music </span>videos</button>}
          </div>
          {advanced && !setup && !rereading && <StepBar step={step} open={board ? MUSIC_STEPS.map((s) => s.id) : view?.stage === "lyrics" ? ["song", "cast"] : ["song"]} onPick={setChosen} />}
        </div>
      )}

      {view?.section && !setup && <p data-testid="music-used" className="mb-5 text-[13px] tabular-nums text-white/50">From your song: {sectionLabel(view.section)}</p>}

      {error && (
        <p role="alert" className="sticky top-[76px] z-30 mx-auto mb-6 flex max-w-[760px] items-start gap-3 rounded-2xl bg-[#2a1413] py-3 pl-5 pr-3 text-[14px] leading-relaxed text-red-100">
          <span className="min-w-0 flex-1">{error}</span>
          <button type="button" onClick={() => setError(null)} aria-label="Dismiss" className="-my-2 grid size-11 shrink-0 place-items-center text-red-200/70 hover:text-red-100"><X className="size-4" aria-hidden /></button>
        </p>
      )}

      {opening ? <p className="flex items-center gap-2 text-sm text-white/50"><Loader2 className="size-4 animate-spin" aria-hidden />Opening…</p>
        : !view ? <Start api={api} advanced={advanced} busy={busy === "create"} onCreate={async (input, filled) => { const ok = await ask("create", () => api.create(input)); if (ok && current.current) draft.current = { id: current.current, draft: filled }; return ok }} onError={setError} past={past} keepDays={keepDays} onOpen={openVideo}
            onDelete={async (v) => { const r = await api.remove(v).catch(() => ({ error: "It couldn't be deleted. Try again." })); if (r.error) setError(r.error); refreshPast() }} />
        : <>
            {/* Whatever the server has moved on to meanwhile, this stays as it was opened until they leave it. */}
            {setup && (
              <Start key={`setup ${view.id}`} api={api} advanced={advanced} busy={busy === "revise"} from={setup} made={view.setup.made} planned={board} cast={view.setup.cast} onError={setError} onForward={() => setBack(null)}
                onRevise={async (input, filled) => {
                  if (!(await ask("revise", () => api.revise(view.id, input)))) return false
                  if (current.current) draft.current = { id: current.current, draft: filled }
                  setBack(null); setChosen(null); setTwo(null)
                  return true
                }} />
            )}
            {/* Kept while another step is open, so corrected words aren't lost. */}
            {view.stage === "lyrics" && <div key="words" hidden={away}><Lyrics key={view.id} view={view} away={away} label={advanced} onTwo={setTwo} busy={busy === "plan" || view.busy} onPlan={async (lines, voices) => { if (await ask("plan", () => api.plan(view.id, lines, voices))) { setChosen(null); setTwo(null) } }} /></div>}
            {setup ? null
              : view.stage === "listening" ? <Listening view={view} busy={busy} onRetry={() => ask("song", () => api.retrySong(view.id))} onScenes={() => ask("song", () => api.scenesOnly(view.id))} />
              : view.stage === "lyrics" ? (advanced && step === "cast" && (
                <div className={`${styles.enter} mx-auto max-w-[760px]`}>
                  <Title sub="Add everyone you want to see. The shots are then written around them." gold="in it">Who’s</Title>
                  <CastPanel two={view.hasSinger && (two ?? view.voices.two)} view={view} api={api} busy={busy} ask={ask} onError={setError} />
                  <button type="button" onClick={() => setChosen("song")} className={`${styles.link} mt-6 inline-flex min-h-11 items-center gap-2 text-[15px]`}>Next: check the words<ArrowRight className="size-4" aria-hidden /></button>
                </div>
              ))
              : rereading ? <Lyrics key={`again ${view.id}`} view={view} away={false} label={false} again onTwo={() => {}} busy={busy === "words"}
                  onPlan={async (lines) => { if (!lines || lines.every((l, i) => l === view.lines[i]?.text) || (await ask("words", () => api.words(view.id, lines)))) setBack(null) }} />
              : <MusicBoard key={view.id} view={view} api={api} busy={busy} ask={ask} onError={setError} step={advanced ? step : null} onStep={setChosen} />}
          </>}
    </div>
  )
}

/** Every step's heading: one plain phrase, and one in the studio's gold serif. */
function Title({ children, gold, sub }: { children: React.ReactNode; gold: string; sub: string }) {
  return (
    <>
      <h2 className="text-[clamp(38px,4.6vw,64px)] font-normal leading-[1.02] tracking-[-0.04em] text-balance text-[#f6f1e5]">{children} <span className="lux-serif tracking-[-0.02em] text-gold-200">{gold}</span></h2>
      <p className="mt-4 max-w-[44ch] text-[15px] leading-relaxed text-white/60 sm:text-[16px]">{sub}</p>
    </>
  )
}

// ── 1. Song, singer and look ─────────────────────────────────────────────────────────────────────

/** One already saved with the video has no file here, only a link to look at. */
type Picture = { url: string; blob?: Blob; file?: File; /** Cut again from one saved with the video, so permission was given already. */ again?: boolean }
type Song = { name: string; buffer: AudioBuffer; peaks: number[] }
/** Everything chosen on the first screen. */
type Draft = { song: Song | null; section: Section; singer: Picture | null; scenes: Picture[]; style: MusicStyle; shape: MusicShape; mode: MusicMode; model: VideoModelChoice; idea: string }
/** The first screen as the video stands now. What was picked on this page is used where it is still the same. */
function draftOf(view: MusicView, mine: Draft | null): Draft {
  const { singer, scenes, cast, model, idea } = view.setup
  return {
    song: mine?.song ?? null, section: mine?.section ?? { start: 0, end: 0 }, model, idea, style: view.style as MusicStyle, shape: view.shape, mode: view.mode,
    singer: singer && ((!cast && mine?.singer) || { url: singer.url ?? "" }), scenes: mine?.scenes.length === scenes.length ? mine.scenes : scenes.map((s) => ({ url: s.url ?? "" })),
  }
}
/** The whole picture a scene was cropped from, or the saved one. */
async function sourceOf(p: Picture) {
  if (p.file) return p.file
  const answer = await fetch(p.url)
  if (!answer.ok) throw new Error("One of your pictures couldn't be opened. Add it again.")
  return new File([await answer.blob()], "scene.jpg", { type: "image/jpeg" })
}
type CreateInput = { songPath: string; singer: string | null; scenes: string[]; style: MusicStyle; shape: MusicShape; mode: MusicMode; model: VideoModelChoice; idea: string; section: Section; songRights: true; photoRights: boolean }
type ReviseInput = MusicChange & { songRights: boolean; photoRights: boolean }
const BARS = 110
const FACE_WAIT_MS = 12_000

type StartProps = { api: MusicApi; /** Every choice is open from the start. */ advanced: boolean; busy: boolean; onError(m: string | null): void } & (
  | { from?: undefined; onCreate(input: CreateInput, filled: Draft): Promise<boolean>; past: MusicVideoCard[]; keepDays: number | null; onOpen(id: string): void; onDelete(id: string): Promise<void> }
  /** Come back to, for a video that already exists. */
  | { from: Draft; /** It has pictures or clips. */ made: boolean; /** Its shots are written. */ planned: boolean; /** Who is in it is chosen in Cast. */ cast: boolean; onRevise(input: ReviseInput, filled: Draft): Promise<boolean>; onForward(): void }
)
function Start(props: StartProps) {
  const { api, advanced, busy, onError, from } = props
  const [song, setSong] = useState<Song | null>(from?.song ?? null)
  const [section, setSection] = useState<Section>(from?.section ?? { start: 0, end: 0 })
  /** A length asked for by voice before there was a song. */
  const [asked, setAsked] = useState<number | null>(null)
  const [singer, setSinger] = useState<Picture | null>(from?.singer ?? null)
  const [scenes, setScenes] = useState<Picture[]>(from?.scenes ?? [])
  const [style, setStyle] = useState<MusicStyle>(from?.style ?? MUSIC_STYLES[0].id)
  /** Only looks that were opened are loaded, and they stay, so switching back fades. */
  const [seen, setSeen] = useState<MusicStyle[]>([style])
  const [shape, setShape] = useState<MusicShape>(from?.shape ?? "9:16")
  // A video keeps its own model; only a new one starts with the last one picked.
  const [usual, setUsual] = useVideoModel("music"), [own, setOwn] = useState(from?.model)
  const model = own ?? usual, setModel = from ? setOwn : setUsual
  const [mode, setMode] = useState<MusicMode>(from?.mode ?? "mix")
  const [idea, setIdea] = useState(from?.idea ?? "")
  /** What they agreed to. Adding a picture later asks again, because the words change. */
  const [agreed, setAgreed] = useState<"song" | "all" | null>(null)
  /** Opened or closed by hand; until then Advanced shows it and Quick doesn't. */
  const [opened, setMore] = useState<boolean | null>(null)
  const more = opened ?? advanced
  const [work, setWork] = useState<string | null>(null)
  const [playing, setPlaying] = useState(false)
  const [face, setFace] = useState<{ photo: Picture; problem: FaceProblem } | null>(null)
  const looked = useRef<{ photo: Picture; done: boolean; work: Promise<boolean> } | null>(null)
  const sound = useRef<{ stop(): void } | null>(null), head = useRef<HTMLSpanElement>(null), songInput = useRef<HTMLInputElement>(null)
  const total = song?.buffer.duration ?? 0, start = section.start, seconds = lengthOf(section)

  const hush = useCallback(() => { sound.current?.stop(); sound.current = null; setPlaying(false) }, [])
  useEffect(() => () => sound.current?.stop(), [])
  useEffect(() => onVisioListening(hush), [hush])

  function chooseLength(n: number) {
    hush()
    if (song) setSection((s) => withLength(s, n, total)); else setAsked(n)
  }
  function chooseLook(next: MusicStyle) { setStyle(next); setSeen((p) => (p.includes(next) ? p : [...p, next])) }
  function chooseShape(next: MusicShape) {
    if (next === shape) return
    setShape(next)
    // Scenes were cropped to the old shape, so they are cut again from the pictures they came from.
    if (scenes.length) void Promise.all(scenes.map(async (s) => { const file = await sourceOf(s), blob = await preparePicture(file, ratioOf(next)); return { file, blob, url: URL.createObjectURL(blob), again: s.again || from?.scenes.includes(s) } })).then(setScenes).catch((e) => onError(words(e)))
  }
  async function pickSong(file?: File) {
    if (!file) return
    hush(); onError(null); setWork("song")
    try {
      const buffer = await openSong(file)
      if (buffer.duration < MIN_SONG_SECONDS) throw new Error(TOO_SHORT)
      setSong({ name: file.name.replace(/\.[a-z0-9]{2,4}$/i, ""), buffer, peaks: songPeaks(buffer, BARS) }); setSection(firstSection(buffer.duration, asked ?? undefined)); setAsked(null)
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

  // ── What is different from the video they came back from ──
  const newSong = Boolean(from && song && (song !== from.song || section.start !== from.section.start || section.end !== from.section.end))
  const newSinger = Boolean(from && singer !== from.singer), newScenes = Boolean(from && (scenes.length !== from.scenes.length || scenes.some((s, i) => s !== from.scenes[i])))
  const rewritten = Boolean(from && (newSong || newSinger || newScenes || mode !== from.mode || idea.trim() !== from.idea.trim())), reshaped = Boolean(from && shape !== from.shape)
  const changed = Boolean(from && (rewritten || reshaped || style !== from.style || model !== from.model))
  /** Its pictures don't fit the change, so they stay with the video they were made for. */
  const beside = Boolean(from && props.from && props.made && (rewritten || reshaped))
  const added = (singer && singer !== from?.singer) || scenes.some((s) => !s.again && !from?.scenes.includes(s))

  const people = Boolean(singer || scenes.length), asks = !from || newSong || Boolean(added), ticked = !asks || (people ? agreed === "all" : agreed !== null)
  // The photo is only looked at once they've said they may use it. The answer advises; it never stops them.
  const allowed = agreed === "all" && singer !== from?.singer ? singer : null
  useEffect(() => { if (allowed) void lookAt(allowed) })
  /** Looks at each photo once. Resolves to true when it has just shown a warning. */
  function lookAt(photo: Picture): Promise<boolean> {
    if (looked.current?.photo !== photo) {
      const answer = smallPhoto(photo.blob!).then(api.face).catch(() => ({ problem: null }))
      const slow = new Promise<{ problem: null }>((ok) => setTimeout(() => ok({ problem: null }), FACE_WAIT_MS))
      looked.current = { photo, done: false, work: Promise.race([answer, slow]).then(({ problem }) => {
        const mine = looked.current?.photo === photo
        if (mine) { looked.current!.done = true; if (problem) setFace({ photo, problem }) }
        return mine && Boolean(problem)
      }) }
    }
    return looked.current!.done ? Promise.resolve(false) : looked.current!.work
  }
  const warning = singer && face?.photo === singer ? FACE_PROBLEMS[face.problem] : null
  useEffect(() => from ? undefined : shareMusicForm(() => ({ song: Boolean(song), agreed: ticked, singer: Boolean(singer), length: song ? seconds : (asked ?? 0), setLength: chooseLength, setShape: chooseShape, setMode })))
  async function begin() {
    if (props.from && !changed) return props.onForward()
    if ((!song && !from) || work || !ticked) return
    hush(); onError(null); setWork("upload")
    try {
      // Pressed before the photo was looked at: show what's wrong first. Pressing again goes ahead.
      if (allowed && (await lookAt(allowed))) return
      const filled: Draft = { song, section, singer, scenes, style, shape, mode, model, idea }
      if (props.from) {
        const { from } = props, kept = (p: Picture) => from.scenes.indexOf(p)
        const [path, face, ...places] = await Promise.all([
          newSong ? api.upload(cutSongFile(song!.buffer, start, seconds), "wav") : null, singer && singer !== from.singer ? api.upload(singer.blob!, "jpg") : singer ? KEEP : null,
          ...scenes.map((s) => (kept(s) >= 0 ? kept(s) : api.upload(s.blob!, "jpg"))),
        ])
        await props.onRevise({ ...(path ? { song: { path, section } } : {}), singer: face, scenes: places as (string | number)[], style, shape, mode, model, idea, songRights: newSong, photoRights: Boolean(added) || scenes.some((s) => s.again) }, filled)
        return
      }
      if (!song) return
      const [songPath, singerPath, ...scenePaths] = await Promise.all([
        api.upload(cutSongFile(song.buffer, start, seconds), "wav"), singer ? api.upload(singer.blob!, "jpg") : null, ...scenes.map((s) => api.upload(s.blob!, "jpg")),
      ])
      await props.onCreate({ songPath: songPath!, singer: singerPath, scenes: scenePaths as string[], style, shape, mode, model, idea, section, songRights: true, photoRights: people }, filled)
    } catch (e) { onError(words(e)) } finally { setWork(null) }
  }
  const guess = musicEstimate(seconds)
  const loading = busy || work === "upload"
  const extras = [scenes.length ? count(scenes.length, "scene") : null, idea.trim() ? "your idea" : null].filter(Boolean).join(" and ")

  return (
    <div className={`${styles.enter} ${music.start}`}>
      <div className={music.columns}>
        <div className={music.first}>
          {from ? <Title gold="as you left it." sub="Change anything you like. It’s free, and pictures you’ve already made are kept.">Everything’s</Title> : <Title gold="on film." sub={advanced ? "Add a song and a face. Once your song is read, you choose who sings each line, build a cast, move the cuts and watch a rough cut before anything is filmed." : "Add a song and a face. You approve every picture, and see the price, before anything is filmed."}>Your song,</Title>}

          <section aria-label="Your song" className={`${music.row} mt-8 sm:mt-10`}>
            <input ref={songInput} type="file" accept="audio/*,.mp3,.wav,.m4a" className="sr-only" tabIndex={-1} aria-label="Choose a song" onChange={(e) => { void pickSong(e.target.files?.[0]); e.target.value = "" }} />
            {!song ? (
              <Drop big busy={work === "song"} icon={<Music2 className="size-6" aria-hidden />} title={work === "song" ? "Opening your song" : from ? "Your song is saved" : "Add your song"} hint={from ? "Tap to use another song, or another part of it" : "MP3 or WAV"} onClick={() => songInput.current?.click()} onFiles={(f) => void pickSong(f[0])} />
            ) : (
              <div className="py-5">
                <div className="mb-5 flex items-center gap-4">
                  <button type="button" onClick={listen} aria-label={playing ? "Stop" : "Play this part"} className={`${styles.primary} size-14 shrink-0 justify-center !p-0`}>{playing ? <Pause className="size-5" aria-hidden /> : <Play className="size-5" aria-hidden />}</button>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[18px] text-white">{song.name}</span>
                    <span className="block text-[13px] tabular-nums text-gold-200" data-testid="music-section">{sectionLabel(section)}</span>
                  </span>
                  <button type="button" onClick={() => songInput.current?.click()} className={`${styles.link} min-h-11 shrink-0 text-[14px]`}>Change</button>
                </div>
                <MusicTrimmer key={song.name + total} peaks={song.peaks} total={total} section={section} onChange={(s) => { hush(); setSection(s) }} playing={playing} head={head} />
              </div>
            )}
          </section>

          <section aria-label="The singer" className={music.row}>
            {props.from && props.cast ? (
              <p className="py-5 text-[14px] leading-relaxed text-white/65">Everyone in your cast stays. To change them, use Cast in Advanced.</p>
            ) : singer ? (
              <>
              <div className="flex items-center gap-4 py-4">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={singer.url} alt="Your picture of the singer" className="size-16 shrink-0 rounded-full object-cover object-[50%_20%]" />
                <span className="min-w-0 flex-1"><span className="block text-[18px] text-white">Your singer</span><span className="block text-[13px] text-white/55">The same face in every shot</span></span>
                <button type="button" onClick={() => setSinger(null)} aria-label="Remove the singer" className={`${styles.link} min-h-11 shrink-0 text-[14px]`}>Remove</button>
              </div>
              {warning && <p role="alert" data-testid="music-face" className="-mt-1 pb-4 text-[14px] leading-relaxed text-gold-200">{warning} <span className="text-white/65">Lips match best with one clear face, looking at the camera. Try another photo, or start with this one.</span></p>}
              </>
            ) : <PictureDrop big label="Add the singer" hint="A photo of one face, looking at the camera" busy={work === "singer"} icon={<UserRound className="size-6" aria-hidden />} onPick={(f) => void pickPictures(f, "singer")} />}
          </section>
        </div>

        <section aria-label="The style" className={music.screen} data-shape={shape}>
          <Image src={lookPicture(style)} alt="" fill sizes="200px" className={music.glow} />
          <div className={music.room}>
            <div className={music.frame} style={{ "--ratio": ratioOf(shape) } as React.CSSProperties} data-testid="music-frame">
              {MUSIC_STYLES.filter((s) => seen.includes(s.id)).map((s) => <Image key={s.id} src={lookPicture(s.id)} alt="" fill priority={s.id === MUSIC_STYLES[0].id} sizes="(min-width: 1000px) 960px, 150vw" className={`${music.picture} ${style === s.id ? music.pictureOn : ""}`} />)}
              <div className={music.caption}>
                <span className="min-w-0">
                  <span className="lux-serif block text-[clamp(26px,2.6vw,40px)] leading-[1.05] text-[#f6f1e5]">{MUSIC_STYLES.find((s) => s.id === style)!.label}</span>
                  <span className="mt-1.5 block truncate text-[13px] text-white/70">{MUSIC_STYLES.find((s) => s.id === style)!.suits}</span>
                </span>
              </div>
            </div>
          </div>
          <div className={music.reel} role="radiogroup" aria-label="Style">
            {MUSIC_STYLES.map((s) => (
              <button key={s.id} type="button" role="radio" aria-checked={style === s.id} title={s.suits} data-music-look={s.id} onClick={(e) => { chooseLook(s.id); e.currentTarget.scrollIntoView({ block: "nearest", inline: "center" }) }} className={music.look}>
                <span className={music.tile}><Image src={lookPicture(s.id)} alt="" fill sizes="150px" className="object-cover object-[50%_28%]" /></span>{s.label}
              </button>
            ))}
          </div>
        </section>

        <div className={music.rest}>
          <Choice title="Shape" options={MUSIC_SHAPES} value={shape} onPick={chooseShape} name="shape" icon={(id) => <span className={music.glyph} style={{ aspectRatio: ratioOf(id) }} aria-hidden />} />
          {singer && <Choice<MusicMode> title="The singer" options={MUSIC_MODES} value={mode} onPick={setMode} name="mode" />}

          <section className={music.row}>
            <button type="button" data-music-more aria-expanded={more} onClick={() => setMore(!more)} className="flex min-h-[60px] w-full items-center justify-between gap-4 text-left text-[15px] text-white/75 transition-colors hover:text-white">
              {!more && extras ? `Added: ${extras}` : advanced ? "Your idea, scenes and AI model" : "Add an idea or your own scenes"}<ChevronDown className={`size-4 shrink-0 text-white/50 transition-transform duration-200 ${more ? "rotate-180" : ""}`} aria-hidden />
            </button>
            {more && (
              <div className={`${styles.enter} pb-6`}>
                <div className={styles.composer}>
                  <textarea data-music-idea value={idea} onChange={(e) => setIdea(e.target.value.slice(0, MAX_IDEA_CHARS))} rows={2} aria-label="Your idea for the video" placeholder="A rooftop at night. She’s leaving the city." className="w-full resize-none !bg-transparent px-4 py-3.5 text-[16px] leading-relaxed text-white shadow-none placeholder:text-white/40 focus:outline-none" />
                </div>
                <div className="mt-4 flex flex-wrap gap-3">
                  {scenes.map((s, i) => <Shown key={s.url} picture={s} label={`scene ${i + 1}`} onRemove={() => setScenes((p) => p.filter((x) => x !== s))} className="h-[128px]" style={{ width: Math.round(128 * ratioOf(shape)) }} />)}
                  {scenes.length < MAX_SCENE_PICTURES && <PictureDrop label={scenes.length ? "Add" : "Add scenes"} hint={scenes.length ? undefined : `Up to ${MAX_SCENE_PICTURES}, free to use`} many busy={work === "scene"} className={`h-[128px] ${scenes.length ? "!w-[72px]" : "!w-[190px]"}`} icon={<ImagePlus className="size-5 text-gold-200" aria-hidden />} onPick={(f) => void pickPictures(f, "scene")} />}
                </div>
                <div className="mt-6">
                  <VideoModelPicker value={model} onChange={setModel} needs={{ seconds: 6, exactFrame: true }} />
                  {singer && <p className="mt-2 text-[12.5px] text-white/50">For the scenes. Singing shots always use the model that follows the voice.</p>}
                </div>
              </div>
            )}
          </section>

          <div className={`${music.row} pt-5`}>
            {song && <p className="mb-3 text-[14px] leading-relaxed text-white/70" data-testid="music-estimate">About {count(guess.shots, "picture")}, then {count(guess.units, "unit")} to film. You approve each step first.</p>}
            {asks && <Tick on={ticked} set={(on) => setAgreed(on ? (people ? "all" : "song") : null)}>{people ? "I have permission to use this song, these pictures and anyone in them." : "I made this song or have permission to use it."}</Tick>}
            <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-3">
              {props.from ? (
                <>
                  <button type="button" data-music-forward onClick={() => void begin()} disabled={!ticked || Boolean(work) || busy} className={`${styles.primary} ${music.go}`}>
                    {loading && <Loader2 className="size-4 animate-spin" aria-hidden />}{loading ? "Saving" : !changed ? "Carry on" : beside ? "Start a new version" : "Save and carry on"}{!loading && <ArrowRight className="size-4" aria-hidden />}
                  </button>
                  {changed && <button type="button" data-music-leave onClick={() => { hush(); props.onForward() }} disabled={loading} className={`${styles.link} min-h-11 text-[14px]`}>Leave it as it was</button>}
                  <span className="basis-full text-[13px] leading-relaxed text-white/55" aria-live="polite">{!changed ? "Nothing has changed yet." : !ticked ? "Tick the box above first." : beside ? "Free. The pictures you’ve made don’t fit this change, so they stay with the video you have. You’ll find it in All videos."
                    : newSong ? "Free. We’ll listen to it first, then you check the words." : props.planned && rewritten ? "Free. Your shots will be planned again." : props.made ? "Free. Pictures you’ve made stay as they are until you make them again." : "Free."}</span>
                </>
              ) : <>
              <button type="button" data-music-action="start" onClick={() => void begin()} disabled={!song || !ticked || Boolean(work) || busy} className={`${styles.primary} ${music.go}`}>
                {loading && <Loader2 className="size-4 animate-spin" aria-hidden />}{loading ? "Sending your song" : "Start"}{!loading && <ArrowRight className="size-4" aria-hidden />}
              </button>
              <span className="text-[13px] text-white/55">{!song ? "Add a song first" : !ticked ? "Tick the box above to start" : warning ? <span className="text-gold-200">{warning} You can still start.</span> : singer ? "Free. You’ll check the words next" : "Free. Without a singer, it’s made of scenes only"}</span>
              </>}
            </div>
          </div>
        </div>
      </div>

      {!props.from && props.past.length > 0 && <Past past={props.past} onOpen={props.onOpen} onDelete={props.onDelete} />}
      {!props.from && props.keepDays !== null && <p className="mt-12 text-[12px] leading-relaxed text-white/45">Songs and pictures are deleted from Music Video {props.keepDays} days after you last open the video. Finished edits stay in the Editor.</p>}
    </div>
  )
}

function Choice<T extends string>({ title, options, value, onPick, name, icon }: { title: string; options: readonly { id: T; label: string; hint: string }[]; value: T; onPick(id: T): void; name: string; icon?(id: T): React.ReactNode }) {
  return (
    <section className={`${music.row} pb-5 pt-4`}>
      <div className="flex items-baseline justify-between gap-4 text-[13px]"><h3 className="text-white/75">{title}</h3><p className="text-right text-white/50">{options.find((o) => o.id === value)!.hint}</p></div>
      <div className={`${music.tabs} mt-2`} role="radiogroup" aria-label={title}>
        {options.map((o) => <button key={o.id} type="button" role="radio" aria-checked={value === o.id} data-music-choice={`${name} ${o.id}`} onClick={() => onPick(o.id)} className={music.tab}>{icon?.(o.id)}{o.label}</button>)}
      </div>
    </section>
  )
}

function Past({ past, onOpen, onDelete }: { past: MusicVideoCard[]; onOpen(id: string): void; onDelete(id: string): Promise<void> }) {
  const [sure, setSure] = useState<string | null>(null)
  return (
    <section className="mt-20">
      <h3 className="text-[24px] font-light tracking-[-0.02em] text-[#f6f1e5]">Your music videos</h3>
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

/** `big` is a full row with the icon in a ring; otherwise a small tile. */
function Drop({ icon, title, hint, busy, big, className, onClick, onFiles }: { icon: React.ReactNode; title: string; hint?: string; busy?: boolean; big?: boolean; className?: string; onClick(): void; onFiles(f: FileList): void }) {
  const [over, setOver] = useState(false)
  return (
    <button type="button" disabled={busy} onClick={onClick} onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); onFiles(e.dataTransfer.files) }} className={`${big ? music.add : music.drop} ${over ? music.dropOver : ""} ${className ?? ""}`}>
      {big ? (
        <>
          <span className={music.ring}>{busy ? <Loader2 className="size-5 animate-spin" aria-hidden /> : icon}</span>
          <span className="min-w-0 flex-1"><span className="block text-[20px] leading-tight text-white">{title}</span>{hint && <span className="mt-1 block text-[13px] leading-snug text-white/55">{hint}</span>}</span>
        </>
      ) : <>
      {busy ? <Loader2 className="size-6 animate-spin text-gold-200" aria-hidden /> : icon}
      <span className="text-[15px]">{title}</span>
      {hint && <span className="text-[12px] leading-snug text-white/50">{hint}</span>}
      </>}
    </button>
  )
}
function PictureDrop({ label, hint, icon, busy, many, big, className, onPick }: { label: string; hint?: string; icon: React.ReactNode; busy?: boolean; many?: boolean; big?: boolean; className?: string; onPick(f: FileList | null): void }) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" multiple={many} className="sr-only" tabIndex={-1} aria-label={many ? "Choose scene pictures" : "Choose the singer’s photo"} onChange={(e) => { onPick(e.target.files); e.target.value = "" }} />
      <Drop big={big} icon={icon} title={label} hint={hint} busy={busy} className={className} onClick={() => input.current?.click()} onFiles={onPick} />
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
      <Title sub={`${view.problem} Nothing was charged.`} gold="didn’t work">That</Title>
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
      <Title sub="Writing down the words and finding the beat. It takes a minute or two, and you can leave this page." gold="your song">Listening to</Title>
    </div>
  )
}

function Lyrics({ view, away, label, again, busy, onTwo, onPlan }: { view: MusicView; /** Another step is open. */ away: boolean; /** Show who sings each line. */ label: boolean; /** The shots are planned already; only the words change. */ again?: boolean; busy: boolean; onTwo(two: boolean): void; onPlan(lines: string[] | null, voices: Voice[] | null): void }) {
  const [voices, setVoices] = useState<Voice[] | null>(() => (view.voices.two ? view.lines.map((l) => l.by ?? 1) : null))
  const called = (v: Voice) => { const [a, b] = view.voices.singers; return (a !== b && view.cast.find((p) => p.id === view.voices.singers[v - 1])?.name) || `Singer ${v}` }
  const split = (next: Voice[] | null) => { setVoices(next); onTwo(Boolean(next)) }
  const [lines, setLines] = useState(() => view.lines.map((l) => l.text))
  const [line, setLine] = useState<number | null>(null)
  const audio = useRef<HTMLAudioElement>(null)
  const [voice, setVoice] = useState(false)
  const sound = voice && view.vocalsUrl ? view.vocalsUrl : view.songUrl
  useEffect(() => onVisioListening(() => audio.current?.pause()), [])
  useEffect(() => { if (away) audio.current?.pause() }, [away])
  function play(i: number) {
    const a = audio.current
    if (!a) return
    if (line === i) { a.pause(); return }
    a.currentTime = Math.max(0, view.lines[i].start - 0.2)
    void a.play().then(() => setLine(i)).catch(() => setLine(null))
  }
  return (
    <div className={`${styles.enter} mx-auto max-w-[760px]`}>
      <Title sub={lines.length ? "Fix anything that was heard wrong. Clear a line nobody sings." : view.hasSinger ? "No words were heard in this part, so the video will be made of scenes." : "No singer, so this video is made of scenes cut to your song."} gold={lines.length ? "the words" : "to plan"}>{lines.length ? "Check" : "Ready"}</Title>
      {lines.length > 0 && view.vocalsUrl && <div className="mt-5"><Hear vocals={voice} set={(v) => { audio.current?.pause(); setLine(null); setVoice(v) }} /></div>}
      {sound && <audio ref={audio} src={sound} preload="auto" onPause={() => setLine(null)} onTimeUpdate={(e) => { if (line !== null && e.currentTarget.currentTime >= view.lines[line].end + 0.2) e.currentTarget.pause() }} />}
      {label && view.hasSinger && lines.length > 0 && (
        <div className="mt-5 flex flex-wrap items-center gap-x-5 text-[14px] text-white/60" data-testid="music-two">
          <span>{voices ? "Two singers. Tap a name to change who sings a line." : "One singer."}</span>
          <button type="button" disabled={busy} data-music-action={voices ? "one-singer" : "two-singers"} onClick={() => split(voices ? null : view.lines.map((l) => l.by ?? 1))} className={`${styles.link} min-h-11`}>{voices ? "It’s one singer" : "Two people sing this"}</button>
        </div>
      )}
      {lines.length > 0 && (
        <ol className="mt-7">
          {lines.map((text, i) => (
            <li key={i} className={`flex items-start gap-2 rounded-xl transition-colors focus-within:bg-white/[0.04] ${line === i ? "bg-white/[0.04]" : ""}`}>
              <button type="button" onClick={() => play(i)} aria-label={line === i ? "Stop" : `Play line ${i + 1}`} className="mt-1 grid size-11 shrink-0 place-items-center text-gold-200 transition-colors hover:text-gold-100">{line === i ? <Pause className="size-4" aria-hidden /> : <Play className="size-4" aria-hidden />}</button>
              <textarea value={text} rows={1} maxLength={300} disabled={busy} aria-label={`Line ${i + 1}`} onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault() }} onChange={(e) => setLines((p) => p.map((x, k) => (k === i ? e.target.value.replace(/\n/g, " ") : x)))} className={`${styles.display} min-w-0 flex-1 resize-none !border-0 !bg-transparent py-3 pr-3 text-[19px] leading-snug text-white shadow-none [field-sizing:content] focus:outline-none sm:text-[22px]`} />
              {label && voices && <button type="button" data-music-voice={i + 1} disabled={busy} onClick={() => split(voices.map((v, k) => (k === i ? (v === 1 ? 2 : 1) : v)))} aria-label={`Line ${i + 1} is sung by ${called(voices[i])}. Change it`} className="mt-1 inline-flex min-h-11 max-w-[42%] shrink-0 items-center gap-2 pr-2 text-[13px] text-white/70 transition-colors hover:text-white"><VoiceDot voice={voices[i]} /><span className="truncate">{called(voices[i])}</span></button>}
            </li>
          ))}
        </ol>
      )}
      <div className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-3">
        {again ? <button type="button" data-music-forward onClick={() => { audio.current?.pause(); onPlan(lines, null) }} disabled={busy} className={`${styles.primary} ${styles.primaryLg}`}>{busy && <Loader2 className="size-4 animate-spin" aria-hidden />}{busy ? "Saving" : lines.some((l, i) => l !== view.lines[i]?.text) ? "Save the words" : "Back to my shots"}{!busy && <ArrowRight className="size-4" aria-hidden />}</button> : <button type="button" data-music-action="plan" onClick={() => { audio.current?.pause(); onPlan(lines, voices) }} disabled={busy} className={`${styles.primary} ${styles.primaryLg}`}>{busy && <Loader2 className="size-4 animate-spin" aria-hidden />}{busy ? "Planning your shots" : lines.length ? "The words are right" : "Plan my video"}{!busy && <ArrowRight className="size-4" aria-hidden />}</button>}
        <span className="text-[13px] text-white/55">{again ? "Free. Your shots and pictures stay" : "Free. Next, you’ll see the shots"}</span>
      </div>
    </div>
  )
}
