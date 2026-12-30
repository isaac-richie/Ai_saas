"use client"

import Image from "next/image"
import Link from "next/link"
import { useCallback, useEffect, useRef, useState } from "react"
import type { MusicReply } from "@/core/actions/music-video"
import type { MusicView } from "@/core/services/music/engine"
import { Download, Loader2, Pause, Play, Undo2 } from "@/interface/components/ui/icons"
import { onVisioListening, shareMusicFilm } from "../visio/music-hooks"
import reels from "../reels/reels.module.css"
import styles from "./music.module.css"
import type { MusicApi } from "./music-api"
import { preparePicture } from "./music-files"
import { clock, clockT, count, Hear, lookPicture, POLL_MS, ratioOf, Tick, words } from "./music-ui"
import { MANY_CHANGES } from "@/core/config/music"
import { CastPanel, SceneTools, SingersPanel } from "./MusicCast"
import { CutTools, label, MakeStep, ShotFace, SongStep, TimeLine, working, type Shot } from "./MusicCut"
import type { MusicStep } from "./MusicSteps"
import type { ShotEdit } from "@/core/services/music/edit"

/**
 * The video as it stands: one stage that plays the shots to the real song, the shots in a row, and the
 * one next step. Whatever isn't filmed yet plays as its picture, so the cut can be judged before paying.
 * Advanced shows the same video on a time line, one step at a time.
 */

export type Ask = (name: string | null, work: () => Promise<MusicReply>) => Promise<boolean>
type Export = { state: "none" | "working" | "done" | "failed"; progress: number; url: string | null; error: string | null }
const NO_EXPORT: Export = { state: "none", progress: 0, url: null, error: null }

export function MusicBoard({ view, api, busy, ask, onError, step, onStep }: { view: MusicView; api: MusicApi; busy: string | null; ask: Ask; onError(m: string | null): void; /** The Advanced step; null in Quick. */ step: MusicStep | null; onStep(step: MusicStep): void }) {
  const [picked, setPicked] = useState(1)
  const [playing, setPlaying] = useState(false)
  const [editing, setEditing] = useState(false)
  const [captions, setCaptions] = useState(view.finished?.captions ?? true)
  const [vocals, setVocals] = useState(false)
  /** Only the first seconds, as a cheap first look. */
  const [trial, setTrial] = useState(false)
  /** Where the song stands while it is paused. */
  const [at, setAt] = useState(0)
  const song = useRef<HTMLAudioElement>(null), voice = useRef<HTMLAudioElement>(null), audio = useRef<HTMLAudioElement>(null)
  const strip = useRef<HTMLDivElement>(null), head = useRef<HTMLDivElement>(null)
  /** Playing one shot on its own stops here. */
  const until = useRef<number | null>(null)
  const advanced = step !== null
  const { id, shots } = view, look = lookPicture(view.style)
  const shot = shots[picked - 1] ?? shots[shots.length - 1]

  // ── The export belongs to the edit it was started from. A new edit starts with none. ──
  const timeline = view.finished?.current && view.finished.captions === captions ? view.finished.timeline : null
  const [exports, setExports] = useState<Record<string, Export>>({})
  const exported = (timeline && exports[timeline]) || NO_EXPORT
  const setExport = useCallback((t: string, e: Export) => setExports((p) => ({ ...p, [t]: e })), [])
  /** Moves on when an export is asked for and again when it has begun, so it is odd in between. What was read before or in between is out of date. */
  const starts = useRef(0)
  const readExport = useCallback(async (t: string) => {
    const asked = starts.current
    const job = await api.exportState(t).catch(() => undefined)
    if (job === undefined || asked % 2 || asked !== starts.current) return
    if (!job) return setExport(t, NO_EXPORT)
    setExport(t, job.status === "completed" && job.output_url ? { ...NO_EXPORT, state: "done", url: job.output_url }
      : job.status === "failed" || job.status === "cancelled" ? { ...NO_EXPORT, state: "failed", error: job.error_message || "The video didn't finish." }
      : { ...NO_EXPORT, state: "working", progress: job.progress ?? 0 })
  }, [api, setExport])
  useEffect(() => { if (timeline) void readExport(timeline) }, [timeline, readExport])
  useEffect(() => {
    if (!timeline || exported.state !== "working") return
    const timer = setInterval(() => void readExport(timeline), POLL_MS)
    return () => clearInterval(timer)
  }, [timeline, exported.state, readExport])
  const finish = async () => {
    let made: string | null = timeline
    if (!made) await ask("finish", async () => { const r = await api.assemble(id, captions); made = r.view && !r.error ? r.view.finished?.timeline ?? null : null; return r })
    if (!made) return
    setEditing(false)
    starts.current++
    setExport(made, { ...NO_EXPORT, state: "working" })
    const failed = await api.startExport(made).catch(() => "The export couldn't start. Check your connection.")
    starts.current++
    if (failed) setExport(made, { ...NO_EXPORT, state: "failed", error: failed })
  }
  const watching = exported.state === "done" && !editing && (!advanced || step === "preview" || step === "make")

  // ── Playing: the song is the clock, the shots follow it. ──
  const songAt = useCallback(() => audio.current?.currentTime ?? 0, [])
  const pause = useCallback(() => { until.current = null; audio.current?.pause(); setPlaying(false); setAt(songAt()) }, [songAt])
  const seek = useCallback((to: number) => { until.current = null; if (audio.current) audio.current.currentTime = to; setAt(to) }, [])
  useEffect(() => { audio.current ??= song.current }, [])
  const show = useCallback((n: number) => {
    setPicked(n)
    const row = strip.current, frame = row?.querySelector<HTMLElement>(`[data-music-shot="${n}"]`)
    if (row && frame) row.scrollTo({ left: frame.offsetLeft - row.clientWidth / 2 + frame.clientWidth / 2, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" })
  }, [])
  useEffect(() => onVisioListening(pause), [pause])
  useEffect(() => shareMusicFilm(() => ({ export: exported.state, picked: shot.n })), [exported.state, shot.n])
  function pick(n: number, to = shots[n - 1].start) {
    setEditing(true); show(n); seek(to)
  }
  /** Swaps the song for the singing alone, or back, without losing the place. */
  const hear = useCallback((alone: boolean) => {
    const from = audio.current, to = alone ? voice.current : song.current
    setVocals(alone)
    if (!to || to === from) return
    const go = Boolean(from && !from.paused)
    to.currentTime = from?.currentTime ?? 0
    from?.pause(); audio.current = to
    if (go) void to.play().catch(() => { pause(); onError("The singing couldn't be played. Try again.") })
  }, [pause, onError])
  // Quick always plays the song itself.
  useEffect(() => { if (!advanced) hear(false) }, [advanced, hear])
  async function play(from: number, to: number | null) {
    const a = audio.current
    if (!a) return
    seek(from); until.current = to
    try { await a.play(); setPlaying(true) } catch { pause(); onError("The song couldn't be played. Try again.") }
  }
  /** One change to the cut. The page then stays on the shot that was changed. */
  async function edit(on: Shot, change: ShotEdit, then: number) {
    pause()
    if (await ask("edit", () => api.edit(id, on.key, change))) { setEditing(true); show(then) }
  }
  async function toggle() {
    if (playing) return pause()
    const now = songAt()
    await play(now < shot.start || now >= shot.end - 0.05 ? shot.start : now, null)
  }
  useEffect(() => {
    if (!playing) return
    let read = -1
    let frame = requestAnimationFrame(function follow() {
      const a = audio.current
      if (!a) return
      const now = shots.findIndex((s) => a.currentTime < s.end)
      if (until.current !== null && (a.ended || a.currentTime >= until.current - 0.03)) { pause(); seek(shot.start); return }
      if (a.ended || now < 0) { pause(); show(1); seek(0); return }
      if (head.current) head.current.style.left = `${(a.currentTime / view.seconds) * 100}%`
      // The words light up as they are sung.
      if (step === "song" && Math.abs(a.currentTime - read) > 0.2) { read = a.currentTime; setAt(read) }
      if (now + 1 !== picked) show(now + 1)
      frame = requestAnimationFrame(follow)
    })
    return () => cancelAnimationFrame(frame)
  }, [playing, picked, shots, shot.start, view.seconds, step, pause, show, seek])

  // ── What comes next: always one thing. ──
  const opening = advanced && trial ? view.opening : null, wanted = opening ? shots.slice(0, opening.shots) : shots, price = opening ?? view.price
  const drawing = shots.filter((s) => s.still.state === "working").length, filming = shots.filter((s) => s.clip.state === "working").length
  const unapproved = wanted.filter((s) => s.still.id && !s.still.approved && s.still.state !== "working")
  const approved = wanted.every((s) => s.still.approved && s.still.state !== "working"), filmed = shots.every((s) => s.clip.url) && !filming && !drawing
  const failed = shots.filter((s) => !working(s) && (s.clip.state === "failed" || (s.still.state === "failed" && !s.still.id))).length
  const old = wanted.filter((s) => s.still.old && !s.clip.url).length
  const next = price.pictures > 0
    ? { name: "pictures", label: `Make ${count(price.pictures, "picture")}`, count: price.pictures, units: 0, note: `Uses ${count(price.pictures, "picture generation")}. Nothing is filmed yet.`, run: () => ask("pictures", () => (opening ? api.pictures(id, null, true) : api.pictures(id))) }
    : drawing || filming ? null
    : unapproved.length ? { name: "approve", label: unapproved.length === 1 ? "Approve this picture" : `Approve all ${unapproved.length}`, count: unapproved.length, units: 0, note: "Play it through first. Change any picture you don’t like.", run: () => ask("approve", () => api.approve(id, unapproved.map((s) => s.still.id!))) }
    : approved && price.clips > 0 ? { name: "clips", label: `Film ${count(price.clips, "shot")} · ${count(price.units, "unit")}`, count: price.clips, units: price.units, note: `${old ? `${old === 1 ? "1 shot was" : `${old} shots were`} changed after ${old === 1 ? "its picture was" : "their pictures were"} made, and will be filmed as pictured. ` : ""}If a shot fails, we try it again free, or give its units back.`, run: () => ask("clips", () => (opening ? api.clips(id, price.units, true) : api.clips(id, price.units))) }
    : filmed && (exported.state === "none" || exported.state === "failed") ? { name: "finish", label: exported.state === "failed" ? "Try again" : "Finish my video", count: shots.length, units: 0, note: "Joins every shot under your original song. Free.", run: finish }
    : null
  const status = drawing ? `Making ${count(drawing, "picture")}` : filming ? `Filming. ${shots.filter((s) => s.clip.url && s.clip.state !== "working").length} of ${shots.length} shots ready` : exported.state === "working" ? `Finishing your video · ${Math.round(exported.progress)}%` : null

  const again = shots.filter((s) => s.still.again || s.clip.again).length

  const off = Boolean(busy)
  const row = advanced ? (
    <div className="min-w-0">
      <div ref={strip} className={`${styles.strip} relative`} role="group" aria-label="Shots">
        <TimeLine view={view} look={look} on={watching ? null : shot.n} at={at} head={head} off={off} onTrim={(s, to) => void edit(s, { do: "trim", edge: "end", to }, s.n)} onPick={(n, to) => { if (playing) pause(); pick(n, to); if (step !== "scenes") onStep("scenes") }} />
      </div>
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-5 text-[14px]">
        {view.vocalsUrl ? <Hear vocals={vocals} set={hear} /> : <span />}
        <span className="flex items-center gap-5">
          {view.canUndo && <button type="button" data-music-action="undo" disabled={off || shots.some(working)} onClick={() => { pause(); void ask("undo", () => api.undo(id)) }} className={`${reels.link} inline-flex min-h-11 items-center gap-2`}><Undo2 className="size-4" aria-hidden />Undo</button>}
          {!playing && <span className="tabular-nums text-white/50">{clockT(at)} / {clock(view.seconds)}</span>}
        </span>
      </div>
    </div>
  ) : (
    <div ref={strip} className={`${styles.strip} relative`} role="group" aria-label="Shots">
      {shots.map((s) => (
        <button key={s.key} type="button" data-music-shot={s.n} onClick={() => pick(s.n)} aria-pressed={!watching && s.n === shot.n} aria-label={`Shot ${s.n}, ${s.sing ? "singing" : "scene"}, ${label(s)}`} className={`${styles.shot} ${!watching && s.n === shot.n ? styles.shotOn : ""}`}><ShotFace shot={s} look={look} /></button>
      ))}
    </div>
  )

  return (
    <div className={reels.enter} data-shape={view.shape} data-step={step ?? undefined}>
      <h2 className={`mb-6 text-center text-[clamp(30px,4vw,54px)] font-normal leading-[1.05] tracking-[-0.035em] text-balance text-[#f6f1e5] [overflow-wrap:anywhere] lg:mb-9 ${step === "preview" ? "" : "lg:text-left"}`}>{view.title}</h2>
      {view.songUrl && <audio ref={song} src={view.songUrl} preload="auto" />}
      {advanced && view.vocalsUrl && <audio ref={voice} src={view.vocalsUrl} preload="none" />}
      <div className={`grid items-start gap-x-14 gap-y-5 ${step === "preview" ? "mx-auto max-w-[860px]" : view.shape === "9:16" ? "lg:grid-cols-[minmax(0,340px)_minmax(0,1fr)]" : "lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]"}`}>
        {watching
          ? <div className={styles.stage} data-testid="music-done"><video src={exported.url!} controls playsInline className="absolute inset-0 size-full bg-black object-contain" /></div>
          : <Stage look={look} shots={shots} shot={shot} at={at} playing={playing} songAt={songAt} onToggle={() => void toggle()} />}

        <div className="min-w-0">
          {row}
          {step === "preview" && !watching && <button type="button" onClick={() => { show(1); void play(0, null) }} className={`${reels.link} min-h-11 text-[14px]`}>Play from the start</button>}

          {view.opening && (step === "preview" || step === "make") && !watching && (
            <div className="mt-4 lg:mt-6" data-testid="music-opening">
              <div className={styles.tabs} role="radiogroup" aria-label="How much to make">
                {[false, true].map((v) => <button key={String(v)} type="button" role="radio" data-music-opening={v} aria-checked={trial === v} onClick={() => setTrial(v)} className={styles.tab}>{v ? `First ${Math.round(view.opening!.end)} seconds` : "Whole video"}</button>)}
              </div>
              {opening && <p className="mt-2 text-[13px] leading-relaxed text-white/50">{!wanted.every((s) => s.clip.url && !working(s)) ? `Make ${count(opening.shots, "shot")} first and see how it looks. You won’t pay for ${opening.shots === 1 ? "it" : "them"} again.` : <>The first {Math.round(opening.end)} seconds are filmed. <button type="button" data-music-action="playopening" onClick={() => { show(1); void play(0, opening.end) }} className="min-h-11 text-white underline underline-offset-4">Play them</button>, then choose Whole video to make the rest.</>}</p>}
            </div>
          )}

          <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-3 lg:mt-7" aria-live="polite">
            {next && <button type="button" data-music-next data-music-action={next.name} data-count={next.count} data-units={next.units} onClick={() => { pause(); void next.run() }} disabled={off} className={`${reels.primary} ${reels.primaryLg}`}>{busy === next.name && <Loader2 className="size-4 animate-spin" aria-hidden />}{next.label}</button>}
            {watching && (
              <>
                <button type="button" onClick={async () => { const r = await api.download(exported.url!, view.title); if (r.url) window.location.href = r.url; else onError(r.error ?? "Couldn't start the download.") }} className={`${reels.primary} ${reels.primaryLg}`}><Download className="size-4" aria-hidden />Download</button>
                <Link href={`/dashboard/editor?project=${view.finished!.project}`} className={`${reels.link} inline-flex min-h-11 items-center text-[14px]`}>Open in the Editor</Link>
              </>
            )}
            {exported.state === "done" && !watching && <button type="button" onClick={() => { pause(); setEditing(false); if (advanced) onStep("preview") }} className={`${reels.primary} ${reels.primaryLg}`}>Watch the finished video</button>}
            {status && <span className="inline-flex min-h-11 items-center gap-2.5 text-[15px] text-white/80"><Loader2 className="size-4 animate-spin text-gold-200" aria-hidden />{status}</span>}
            <span className="basis-full text-[13px] leading-relaxed text-white/50">
              {failed > 0 && !status ? <span className="text-red-200">{count(failed, "shot")} didn’t come through. You got {failed === 1 ? "it" : "them"} back. </span> : null}
              {exported.state === "failed" ? <span role="alert" className="text-red-200">{exported.error} </span> : null}
              {status ? `${again ? `${count(again, "shot")} didn’t come through, so we’re trying again, free. ` : ""}You can leave this page and come back.` : watching ? "Tap a shot to change it." : next?.note}
            </span>
          </div>
          {filmed && exported.state !== "working" && shots.some((s) => s.lyric) && <Tick marked on={captions} set={setCaptions}>Show the lyrics on screen</Tick>}

          {step === "song" && <SongStep view={view} at={at} api={api} busy={busy} ask={ask} onTouch={pause} onSeek={(to) => { show(shots.findIndex((s) => to < s.end) + 1 || 1); void play(to, null) }} />}
          {step === "cast" && <><CastPanel two={view.hasSinger && view.voices.two} view={view} api={api} busy={busy} ask={ask} onError={onError} /><SingersPanel view={view} api={api} busy={busy} ask={ask} onError={onError} onTouch={pause} /></>}
          {step === "make" && !watching && <MakeStep view={view} onPick={(s) => { pick(s.n); onStep("scenes") }} />}
          {!watching && (!advanced || step === "scenes") && (
            <ShotTools key={shot.key} shot={shot} view={view} api={api} busy={busy} ask={ask} onError={onError} onTouch={pause}>
              {advanced && <CutTools shot={shot} view={view} off={off || working(shot)} at={at} onPlay={() => void play(shot.start, shot.end)} onEdit={(change, then) => void edit(change.do === "join" ? shots[then - 1] : shot, change, then)} />}
              {advanced && <SceneTools key={`${shot.key} ${shot.place}`} shot={shot} view={view} api={api} busy={busy} ask={ask} onError={onError} off={off || working(shot)} onTouch={pause} onEdit={(change, then) => void edit(shot, change, then)} />}
            </ShotTools>
          )}
        </div>
      </div>
    </div>
  )
}

/** Shows the current shot. The next clip waits underneath, so a cut doesn't stop to load. */
function Stage({ look, shots, shot, at, playing, songAt, onToggle }: { look: string; shots: Shot[]; shot: Shot; /** Changes when the place in the song is moved by hand. */ at: number; playing: boolean; songAt(): number; onToggle(): void }) {
  const clips = useRef(new Map<number, HTMLVideoElement>())
  /** Puts the clip where the song is. */
  const { n, start, end } = shot
  const follow = useCallback(() => {
    const v = clips.current.get(n)
    for (const [other, clip] of clips.current) if (other !== n) clip.pause()
    if (!v) return
    const at = Math.max(0, Math.min(songAt(), end) - start)
    if (Math.abs(v.currentTime - at) > 0.12) v.currentTime = at
    if (playing) void v.play().catch(() => {}); else v.pause()
  }, [songAt, n, start, end, playing])
  useEffect(() => {
    follow()
    if (!playing) return
    const timer = setInterval(follow, 500)
    return () => clearInterval(timer)
  }, [follow, playing, at])

  return (
    <div className={styles.stage}>
      {!shot.still.url && <Image src={look} alt="" fill sizes="200px" className={styles.waiting} />}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {shot.still.url && <img src={shot.still.url} alt={shot.visual} className="absolute inset-0 size-full object-cover" />}
      {shots.filter((s) => s.clip.url && (s.n === shot.n || s.n === shot.n + 1)).map((s) => (
        <video key={`${s.n}-${s.clip.url}`} ref={(v) => { if (v) clips.current.set(s.n, v); else clips.current.delete(s.n) }} src={s.clip.url!} muted playsInline preload="auto" onLoadedData={follow} className={`absolute inset-0 size-full object-cover ${s.n === shot.n ? "" : "invisible"}`} />
      ))}
      {!shot.still.url && <p className="absolute inset-0 grid place-items-center px-8 text-center text-[15px] leading-relaxed text-white/85">{working(shot) ? "Making this picture" : shot.visual}</p>}
      {working(shot) && <span className={reels.shimmer} style={{ opacity: 0.45 }} aria-hidden />}
      <button type="button" onClick={onToggle} aria-label={playing ? "Pause" : `Play from shot ${shot.n}`} className="group absolute inset-0 grid place-items-end p-3 focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-white">
        <span className={`grid size-12 place-items-center rounded-full bg-[#d9c08a] text-[#15120b] transition-opacity duration-200 ${playing ? "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100" : ""}`}>{playing ? <Pause className="size-5" aria-hidden /> : <Play className="size-5" aria-hidden />}</span>
      </button>
    </div>
  )
}

function ShotTools({ shot, view, api, busy, ask, onError, onTouch, children }: { children?: React.ReactNode; shot: Shot; view: MusicView; api: MusicApi; busy: string | null; ask: Ask; onError(m: string | null): void; onTouch(): void }) {
  const [note, setNote] = useState("")
  const [sending, setSending] = useState(false), [sure, setSure] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const { id } = view, { n, key } = shot, off = Boolean(busy) || working(shot) || sending
  const redo = shot.clip.freeRedo ? 0 : shot.units
  const error = working(shot) ? null : shot.clip.error || shot.still.error

  async function replace(f?: File) {
    if (!f) return
    onError(null); setSending(true)
    try { const path = await api.upload(await preparePicture(f, ratioOf(view.shape)), "jpg"); await ask("replace", () => api.replace(id, key, path)) } catch (e) { onError(words(e)) } finally { setSending(false) }
  }

  return (
    <section data-music-tools={n} aria-label={`Shot ${n}`} className="mt-6 max-w-[560px] border-t border-white/[0.07] pt-5 lg:mt-8 lg:pt-6">
      <p className="text-[13px] text-white/50">Shot {n} · {shot.sing ? "Singing" : "Scene"} · {clock(shot.start)} to {clock(shot.end)}</p>
      <p className={`${reels.display} mt-1.5 text-[21px] leading-snug text-white [overflow-wrap:anywhere] sm:text-[24px]`}>{shot.lyric || "Instrumental"}</p>
      <p className="mt-1.5 text-[14px] leading-relaxed text-white/55 [overflow-wrap:anywhere]">{shot.visual}</p>
      {error && <p role="alert" className="mt-3 text-[13px] text-red-200 [overflow-wrap:anywhere]">{error}</p>}

      {children}

      {shot.still.id && shot.still.old && !working(shot) && <p role="status" className="mt-4 text-[13px] leading-relaxed text-gold-200">You changed this shot after its picture was made. Make a new picture to see it.</p>}
      {shot.still.changes >= MANY_CHANGES && !working(shot) && <p className="mt-4 text-[13px] leading-relaxed text-white/60">{shot.still.changes} changes to one picture. If it’s drifting, <button type="button" data-music-action="fresh" disabled={off} onClick={() => { onTouch(); void ask("fresh", () => api.fresh(id, key)) }} className="min-h-11 text-white underline underline-offset-4">go back to the first one</button>. Free.</p>}
      {shot.still.id && (
        <form className={`${reels.composer} mt-4 flex items-center pr-2`} onSubmit={async (e) => { e.preventDefault(); if (note.trim().length >= 3 && !off && (await ask("change", () => api.change(id, key, note)))) setNote("") }}>
          <input data-music-note value={note} onFocus={onTouch} onChange={(e) => setNote(e.target.value.slice(0, 300))} disabled={off} aria-label="Change this picture" placeholder="Change this picture: make it rain" className="min-w-0 flex-1 !border-0 !bg-transparent px-4 py-3.5 text-[16px] text-white shadow-none placeholder:text-white/40 focus:outline-none sm:text-[15px]" />
          {note.trim().length >= 3 && <button type="submit" data-music-action="change" disabled={off} className={reels.primary}>Change · 1</button>}
        </form>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-x-6 text-[14px]">
        {shot.clip.url && shot.still.approved && <button type="button" data-music-action="refilm" data-units={redo} disabled={off} onClick={() => { onTouch(); void ask("redo", () => api.redo(id, key, redo)) }} className={`${reels.link} min-h-11`}>{redo ? `Film again · ${count(redo, "unit")}` : "Film again · free"}</button>}
        {!shot.clip.url && shot.still.approved && view.price.clips > 1 && !working(shot) && <button type="button" data-music-action="filmone" data-units={shot.units} disabled={off} onClick={() => { onTouch(); void ask("redo", () => api.redo(id, key, shot.units)) }} className={`${reels.link} min-h-11`}>Film only this one · {count(shot.units, "unit")}</button>}
        {shot.still.id && !working(shot) && (sure
          ? <span className="inline-flex flex-wrap items-center gap-x-4"><span className="text-white/70">Replace the picture you approved?</span><button type="button" disabled={off} onClick={() => { setSure(false); void ask("pictures", () => api.pictures(id, key)) }} className="min-h-11 text-gold-200 hover:text-gold-100">Yes · 1 picture</button><button type="button" onClick={() => setSure(false)} className={`${reels.link} min-h-11`}>Keep it</button></span>
          : <button type="button" data-music-action="newpicture" disabled={off} onClick={() => { onTouch(); if (shot.still.approved) setSure(true); else void ask("pictures", () => api.pictures(id, key)) }} className={`${reels.link} min-h-11 ${shot.still.old ? "!text-gold-200" : ""}`}>New picture · 1 picture</button>)}
        <button type="button" disabled={off} onClick={() => { onTouch(); file.current?.click() }} className={`${reels.link} min-h-11`}>{sending ? "Sending" : "Use my own picture"}</button>
        {view.hasSinger && (shot.lyric || shot.sing) && <button type="button" data-music-action="switch" disabled={off} onClick={() => { onTouch(); void ask("switch", () => api.switchShot(id, key, !shot.sing)) }} className={`${reels.link} min-h-11`}>{shot.sing ? "Make it a scene" : "Make it singing"}</button>}
        <input ref={file} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" tabIndex={-1} aria-label={`Replace the picture for shot ${n}`} onChange={(e) => { void replace(e.target.files?.[0]); e.target.value = "" }} />
      </div>
    </section>
  )
}
