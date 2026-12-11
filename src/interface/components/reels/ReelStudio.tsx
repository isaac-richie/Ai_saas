"use client"

import Link from "next/link"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { createClient } from "@/infrastructure/supabase/client"
import { planReel, assembleReel, type PlannedReel } from "@/core/actions/reels"
import { startQuickImage, pollQuickImage } from "@/core/actions/quick-image"
import { generateFastVideo, pollFastVideoStatus } from "@/core/actions/fast-video"
import { getExportDownloadLink, getLatestRenderJob } from "@/core/actions/timeline"
import { clipPrompt, stillPrompt, type ReelPlan } from "@/core/services/reels/director"
import {
  IMAGE_EXTS, MAX_BRIEF_CHARS, MAX_IMAGE_BYTES, MAX_REEL_IMAGES, MAX_VOICE_BYTES, MAX_VOICE_SEC, REEL_FORMATS, REEL_LENGTHS, REEL_VIBES,
  VOICE_EXTS, fileExt, type ReelFormat, type ReelLength,
} from "@/core/config/reels"
import {
  IDLE, REEL_STEPS, clipsReady, effectiveShots, sanitizeRuns, shouldRetryClip, stepFor, stillsReady, usageFor,
  type Job, type ShotRun,
} from "./reel-flow"
import {
  AlertCircle, Check, Download, ImagePlus, Loader2, Mic, Pencil, RefreshCw, Sparkles, Square, Upload, Wand2, X,
} from "@/interface/components/ui/icons"

/**
 * Reels (Phase 1): one brief (words, images, a voice note) becomes a finished vertical reel.
 * Brief → the Director's plan (three hooks + shots) → one still per shot to approve → each still
 * animated → assembled with the voice, hook and safe-zone captions → exported. Stills and clips use
 * Quick video's own generation, so they are held while they run and given back if they fail.
 */

type Upload = { path: string; url: string; name: string }
type Render = { phase: "idle" | "assembling" | "rendering" | "done" | "failed"; projectId?: string; timelineId?: string; progress?: number; stage?: string | null; outputUrl?: string | null; error?: string | null }
type Recent = { title: string; url: string; projectId: string; at: string }

const STORE = "visiowave.reels.current"
const RECENT = "visiowave.reels.recent"
const TICK_MS = 4000

const EXAMPLES = [
  "3 mistakes everyone makes with their morning coffee, funny and fast",
  "A cozy rainy-day bookshop in Lisbon, calm voiceover about slowing down",
  "Our handmade ceramic mug: why it keeps coffee hot longer, with a call to action",
]

async function uploadToReels(file: File, exts: readonly string[], maxBytes: number, label: string): Promise<Upload> {
  const ext = fileExt(file.name)
  if (!exts.includes(ext)) throw new Error(`Use ${label}.`)
  if (file.size > maxBytes) throw new Error(`That file is too large (max ${Math.round(maxBytes / 1024 / 1024)} MB).`)
  const db = createClient()
  const { data: { user } } = await db.auth.getUser()
  if (!user) throw new Error("Please sign in again.")
  const path = `${user.id}/reels/${crypto.randomUUID()}.${ext}`
  const { error } = await db.storage.from("elements").upload(path, file, { contentType: file.type || undefined, upsert: false })
  if (error) throw new Error("The upload didn't finish. Try again.")
  return { path, url: db.storage.from("elements").getPublicUrl(path).data.publicUrl, name: file.name }
}

function readStore<T>(key: string): T | null {
  try { const raw = localStorage.getItem(key); return raw ? (JSON.parse(raw) as T) : null } catch { return null }
}

export function ReelStudio() {
  // ── Brief ──
  const [brief, setBrief] = useState("")
  const [format, setFormat] = useState<ReelFormat>("auto")
  const [lengthS, setLengthS] = useState<ReelLength>(30)
  const [vibe, setVibe] = useState<string | null>(null)
  const [images, setImages] = useState<Upload[]>([])
  const [voice, setVoice] = useState<Upload | null>(null)
  const [uploading, setUploading] = useState<string | null>(null)
  const [recording, setRecording] = useState<{ startedAt: number } | null>(null)
  const recorder = useRef<MediaRecorder | null>(null)
  const imageInput = useRef<HTMLInputElement>(null)
  const voiceInput = useRef<HTMLInputElement>(null)
  const replaceInput = useRef<HTMLInputElement>(null)
  const replaceIndex = useRef<number | null>(null)

  // ── Plan and production ──
  const [planned, setPlanned] = useState<PlannedReel | null>(null)
  const [plan, setPlan] = useState<ReelPlan | null>(null)
  const [hookIndex, setHookIndex] = useState(0)
  const [planning, setPlanning] = useState(false)
  const [runs, setRuns] = useState<ShotRun[]>([])
  const [render, setRender] = useState<Render>({ phase: "idle" })
  const [captions, setCaptions] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [recent, setRecent] = useState<Recent[]>([])
  const [loaded, setLoaded] = useState(false)
  const [previewIndex, setPreviewIndex] = useState(0)

  const runsRef = useRef(runs); runsRef.current = runs
  const renderRef = useRef(render); renderRef.current = render
  const ticking = useRef(false)
  /** One assembly per finished set of clips, even if the effect runs twice. */
  const assembling = useRef(false)

  const shots = useMemo(() => (plan ? effectiveShots(plan, hookIndex) : []), [plan, hookIndex])
  const usage = useMemo(() => usageFor(shots), [shots])
  const step = stepFor({ planned: Boolean(plan), runs, assembling: render.phase !== "idle" })

  // ── Keep the reel across visits ──
  useEffect(() => {
    const saved = readStore<Record<string, unknown>>(STORE)
    if (saved) {
      if (typeof saved.brief === "string") setBrief(saved.brief)
      if (REEL_FORMATS.some((f) => f.id === saved.format)) setFormat(saved.format as ReelFormat)
      if (REEL_LENGTHS.includes(saved.lengthS as ReelLength)) setLengthS(saved.lengthS as ReelLength)
      if (typeof saved.vibe === "string") setVibe(saved.vibe)
      if (Array.isArray(saved.images)) setImages((saved.images as Upload[]).slice(0, MAX_REEL_IMAGES))
      if (saved.voice && typeof saved.voice === "object") setVoice(saved.voice as Upload)
      if (saved.planned && saved.plan) { setPlanned(saved.planned as PlannedReel); setPlan(saved.plan as ReelPlan) }
      if (typeof saved.hookIndex === "number") setHookIndex(Math.min(2, Math.max(0, saved.hookIndex)))
      setRuns(sanitizeRuns(saved.runs))
      const r = saved.render as Render | undefined
      if (r && ["rendering", "done", "failed"].includes(r.phase) && r.timelineId) setRender(r)
      if (typeof saved.captions === "boolean") setCaptions(saved.captions)
    }
    setRecent(readStore<Recent[]>(RECENT) ?? [])
    setLoaded(true)
  }, [])

  useEffect(() => {
    if (!loaded) return
    try {
      localStorage.setItem(STORE, JSON.stringify({ brief, format, lengthS, vibe, images, voice, planned, plan, hookIndex, runs, captions, render: render.phase === "assembling" ? { phase: "idle" } : render }))
    } catch { /* storage full: the reel still works this visit */ }
  }, [loaded, brief, format, lengthS, vibe, images, voice, planned, plan, hookIndex, runs, captions, render])

  const patchRun = useCallback((i: number, part: "still" | "clip", job: Partial<Job>) => {
    setRuns((prev) => prev.map((r, k) => (k === i ? { ...r, [part]: { ...r[part], ...job } } : r)))
  }, [])

  // ── Uploads and voice ──
  async function addImages(files: FileList | null) {
    if (!files?.length) return
    setError(null)
    const room = MAX_REEL_IMAGES - images.length
    if (room <= 0) { setError(`Up to ${MAX_REEL_IMAGES} images per reel.`); return }
    setUploading("images")
    try {
      for (const file of Array.from(files).slice(0, room)) {
        const up = await uploadToReels(file, IMAGE_EXTS, MAX_IMAGE_BYTES, "a JPG, PNG or WebP image")
        setImages((prev) => [...prev, up])
      }
    } catch (e) { setError(e instanceof Error ? e.message : "The upload didn't finish.") }
    finally { setUploading(null) }
  }

  async function setVoiceFile(file: File | null) {
    if (!file) return
    setError(null); setUploading("voice")
    try { setVoice(await uploadToReels(file, VOICE_EXTS, MAX_VOICE_BYTES, "an MP3, M4A, WAV or WebM voice note")) }
    catch (e) { setError(e instanceof Error ? e.message : "The upload didn't finish.") }
    finally { setUploading(null) }
  }

  async function toggleRecording() {
    if (recording) { recorder.current?.stop(); return }
    setError(null)
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const rec = new MediaRecorder(stream)
      const chunks: Blob[] = []
      rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data) }
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop())
        setRecording(null)
        const type = rec.mimeType || "audio/webm"
        const ext = type.includes("mp4") ? "mp4" : type.includes("ogg") ? "ogg" : "webm"
        if (chunks.length) void setVoiceFile(new File(chunks, `voice-note.${ext}`, { type }))
      }
      recorder.current = rec
      rec.start()
      setRecording({ startedAt: Date.now() })
      // A reel's voice is short; stop on its own at the limit.
      setTimeout(() => { if (rec.state === "recording") rec.stop() }, MAX_VOICE_SEC * 1000)
    } catch {
      setError("The microphone isn't available. Allow it in your browser, or upload a voice note instead.")
    }
  }

  // ── Plan ──
  async function runPlan() {
    setError(null); setPlanning(true)
    const result = await planReel({ brief, format, lengthS, vibe, imagePaths: images.map((i) => i.path), voicePath: voice?.path ?? null }).catch(() => ({ error: "Couldn't reach the Director. Check your connection and try again." }))
    setPlanning(false)
    if (!("data" in result) || !result.data) { setError(result.error ?? "The Director couldn't plan this reel."); return }
    setPlanned(result.data); setPlan(result.data.plan); setHookIndex(0)
    setRuns(result.data.plan.shots.map(() => ({ still: IDLE, clip: IDLE, approved: false })))
    setRender({ phase: "idle" }); setPreviewIndex(0)
  }

  function editShot(i: number, patch: Partial<ReelPlan["shots"][number]>) {
    setPlan((p) => (p ? { ...p, shots: p.shots.map((s, k) => (k === i ? { ...s, ...patch } : s)) } : p))
  }
  function editHook(i: number, text: string) {
    setPlan((p) => (p ? { ...p, hooks: p.hooks.map((h, k) => (k === i ? { ...h, text } : h)) } : p))
  }

  // ── Stills ──
  const startStill = useCallback(async (i: number) => {
    if (!plan || !planned) return
    const shot = effectiveShots(plan, hookIndex)[i]
    if (shot.image !== null) {
      const url = planned.imageUrls[shot.image - 1]
      patchRun(i, "still", { status: url ? "ready" : "failed", url, own: true, error: url ? null : "That image is missing. Replace it." })
      return
    }
    patchRun(i, "still", { status: "working", url: null, error: null, taskId: null, own: false })
    const res = await startQuickImage({ prompt: stillPrompt(plan, shot, vibe), aspectRatio: "9:16" }).catch(() => ({ error: "Couldn't start this still. Try again." }))
    if ("error" in res) patchRun(i, "still", { status: "failed", error: res.error })
    else patchRun(i, "still", { status: "working", taskId: res.data.taskId, ticket: res.data.ticket })
  }, [plan, planned, hookIndex, vibe, patchRun])

  async function makeStills() {
    setError(null)
    for (let i = 0; i < runs.length; i++) {
      if (runs[i].still.status === "ready" || runs[i].still.status === "working") continue
      void startStill(i)
      await new Promise((r) => setTimeout(r, 250))
    }
  }

  async function replaceStill(file: File | null) {
    const i = replaceIndex.current
    if (!file || i === null) return
    setError(null); patchRun(i, "still", { status: "working", taskId: null, error: null })
    try {
      const up = await uploadToReels(file, IMAGE_EXTS, MAX_IMAGE_BYTES, "a JPG, PNG or WebP image")
      patchRun(i, "still", { status: "ready", url: up.url, own: true, taskId: null })
    } catch (e) { patchRun(i, "still", { status: "failed", error: e instanceof Error ? e.message : "The upload didn't finish." }) }
  }

  // ── Clips ──
  const startClip = useCallback(async (i: number, attempt = 1) => {
    if (!plan) return
    const run = runsRef.current[i]
    const shot = effectiveShots(plan, hookIndex)[i]
    if (!run?.still.url) return
    patchRun(i, "clip", { status: "working", url: null, taskId: null, error: null, attempts: attempt })
    const res = await generateFastVideo({
      request_type: "fast_video",
      prompt_inputs: { text_subject: clipPrompt(shot), aspect_ratio: "9:16", reference_image: run.still.url, variation_setting: "balanced" },
      settings: { duration_seconds: 5 },
    }).catch(() => ({ error: "Couldn't start this clip." }))
    if (!("data" in res) || !res.data) { patchRun(i, "clip", { status: "failed", error: ("error" in res && res.error) || "Couldn't start this clip." }); return }
    const d = res.data as { taskId?: string | null; url?: string | null; status?: string }
    if (d.url) patchRun(i, "clip", { status: "ready", url: d.url })
    else if (d.taskId) patchRun(i, "clip", { status: "working", taskId: d.taskId })
    else patchRun(i, "clip", { status: "failed", error: "The clip couldn't be started." })
  }, [plan, hookIndex, patchRun])

  async function animateAll() {
    setError(null)
    setRuns((prev) => prev.map((r) => ({ ...r, approved: true })))
    for (let i = 0; i < runsRef.current.length; i++) {
      const c = runsRef.current[i].clip
      if (c.status === "ready" || c.status === "working") continue
      void startClip(i)
      await new Promise((r) => setTimeout(r, 400))
    }
  }

  // ── Assemble and export ──
  const assemble = useCallback(async () => {
    if (!plan || !planned || assembling.current) return
    assembling.current = true
    try { await assembleOnce() } finally { assembling.current = false }
  }, [plan, planned, hookIndex, captions]) // eslint-disable-line react-hooks/exhaustive-deps

  async function assembleOnce() {
    if (!plan || !planned) return
    setRender({ phase: "assembling" })
    const list = effectiveShots(plan, hookIndex)
    const res = await assembleReel({
      title: plan.title,
      hook: list[0]?.on_screen ?? "",
      captions,
      shots: list.map((s, i) => ({ clipUrl: runsRef.current[i].clip.url!, durationS: s.duration_s, onScreen: s.on_screen })),
      voice: planned.voice ? { path: planned.voice.path, durationS: planned.voice.durationS, words: planned.voice.words } : null,
    }).catch(() => ({ error: "Couldn't assemble the reel. Try again." }))
    if (!("data" in res) || !res.data) { setRender({ phase: "failed", error: res.error ?? "Couldn't assemble the reel." }); return }
    const { projectId, timelineId } = res.data
    const started = await fetch("/api/timeline/render", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ timeline_id: timelineId }) })
      .then(async (r) => (r.ok ? null : ((await r.json().catch(() => ({}))) as { error?: string }).error || "The export couldn't start."))
      .catch(() => "The export couldn't start. Check your connection.")
    if (started) { setRender({ phase: "failed", projectId, timelineId, error: started }); return }
    setRender({ phase: "rendering", projectId, timelineId, progress: 0, stage: "Starting" })
  }

  const retryExport = useCallback(async () => {
    const r = renderRef.current
    if (!r.timelineId) { void assemble(); return }
    setRender({ ...r, phase: "rendering", error: null, progress: 0, stage: "Starting" })
    const failed = await fetch("/api/timeline/render", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ timeline_id: r.timelineId }) })
      .then(async (x) => (x.ok ? null : ((await x.json().catch(() => ({}))) as { error?: string }).error || "The export couldn't start."))
      .catch(() => "The export couldn't start.")
    if (failed) setRender({ ...r, phase: "failed", error: failed })
  }, [assemble])

  // Once every clip is in, the reel assembles itself.
  useEffect(() => {
    if (loaded && plan && render.phase === "idle" && clipsReady(runs)) void assemble()
  }, [loaded, plan, runs, render.phase, assemble])

  // ── One loop checks everything that is generating, and picks work up again after a reload ──
  useEffect(() => {
    if (!loaded) return
    const tick = async () => {
      if (ticking.current) return
      ticking.current = true
      try {
        const list = runsRef.current
        await Promise.all(list.map(async (r, i) => {
          if (r.still.status === "working" && r.still.taskId && r.still.ticket) {
            const res = await pollQuickImage({ taskId: r.still.taskId, ticket: r.still.ticket }).catch(() => null)
            if (res && "data" in res) {
              if (res.data.status === "completed") patchRun(i, "still", { status: "ready", url: res.data.url })
              else if (res.data.status === "failed") patchRun(i, "still", { status: "failed", error: res.data.error })
            } else if (res && "error" in res && /unknown/i.test(res.error)) patchRun(i, "still", { status: "failed", error: "This still was lost. Make it again." })
          }
          if (r.clip.status === "working" && r.clip.taskId) {
            const res = await pollFastVideoStatus(r.clip.taskId).catch(() => null)
            const d = res && "data" in res ? (res.data as { status?: string; url?: string | null; error?: string }) : null
            if (d?.status === "completed" && d.url) patchRun(i, "clip", { status: "ready", url: d.url })
            else if (d?.status === "failed") {
              const failed: Job = { ...r.clip, status: "failed", error: d.error || "This clip didn't come through." }
              if (shouldRetryClip(failed)) void startClip(i, (r.clip.attempts ?? 1) + 1)
              else patchRun(i, "clip", failed)
            }
          }
        }))
        const rd = renderRef.current
        if (rd.phase === "rendering" && rd.timelineId) {
          const { job } = await getLatestRenderJob(rd.timelineId).catch(() => ({ job: null }))
          if (job?.status === "completed" && job.output_url) {
            setRender({ ...rd, phase: "done", progress: 100, outputUrl: job.output_url })
            const entry: Recent = { title: plan?.title ?? "Reel", url: job.output_url, projectId: rd.projectId ?? "", at: new Date().toISOString() }
            setRecent((prev) => {
              const next = [entry, ...prev.filter((p) => p.url !== entry.url)].slice(0, 12)
              try { localStorage.setItem(RECENT, JSON.stringify(next)) } catch { /* ignore */ }
              return next
            })
          } else if (job?.status === "failed") setRender({ ...rd, phase: "failed", error: job.error_message || "The export didn't finish." })
          else if (job) setRender({ ...rd, progress: job.progress ?? rd.progress, stage: job.stage ?? rd.stage })
        }
      } finally { ticking.current = false }
    }
    void tick()
    const t = setInterval(() => void tick(), TICK_MS)
    return () => clearInterval(t)
  }, [loaded, patchRun, startClip, plan?.title])

  async function download() {
    if (!render.outputUrl) return
    const link = await getExportDownloadLink(render.outputUrl, plan?.title)
    if (link.url) window.location.href = link.url
    else setError(link.error ?? "Couldn't start the download.")
  }

  function startOver() {
    setPlanned(null); setPlan(null); setRuns([]); setRender({ phase: "idle" }); setHookIndex(0); setError(null); setPreviewIndex(0)
  }

  const canPlan = !planning && !uploading && !recording && (brief.trim().length >= 3 || images.length > 0 || Boolean(voice))
  const stillsDone = runs.filter((r) => r.still.status === "ready").length
  const clipsDone = runs.filter((r) => r.clip.status === "ready").length
  const working = runs.some((r) => r.still.status === "working" || r.clip.status === "working") || render.phase === "assembling" || render.phase === "rendering"

  if (!loaded) return <p className="flex items-center gap-2 text-sm text-white/60"><Loader2 className="size-4 animate-spin" aria-hidden />Loading Reels…</p>

  return (
    <div className="space-y-6 pb-28 lg:pb-0" data-testid="reel-studio">
      {/* Step tracker */}
      <ol className="grid grid-cols-4 gap-2 sm:gap-3" aria-label="Steps">
        {REEL_STEPS.map((s, i) => {
          const at = REEL_STEPS.findIndex((x) => x.id === step)
          return (
            <li key={s.id} aria-current={i === at ? "step" : undefined} className="min-w-0">
              <span className={`block h-[2px] rounded-full transition-colors duration-500 ${i < at ? "bg-gold-300/60" : i === at ? "bg-gold-200" : "bg-white/10"}`} aria-hidden />
              <span className={`mt-2 flex items-baseline gap-1.5 truncate text-[12px] ${i === at ? "text-white" : i < at ? "text-white/60" : "text-white/35"}`}>
                <span className="font-mono text-[10px] tabular-nums text-white/35">0{i + 1}</span>{s.label}
              </span>
            </li>
          )
        })}
      </ol>

      {error && (
        <p role="alert" className="flex items-start gap-2 rounded-2xl border border-red-400/30 bg-red-500/10 px-4 py-3 text-sm text-red-100">
          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden /><span className="min-w-0 flex-1">{error}</span>
          <button type="button" onClick={() => setError(null)} aria-label="Dismiss" className="text-red-200/70 hover:text-red-100"><X className="size-4" aria-hidden /></button>
        </p>
      )}

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.5fr)_minmax(300px,380px)]">
        <section className="min-w-0 space-y-4">
          {/* ── Brief ── */}
          {step === "brief" ? (
            <div className="lux-glass space-y-4 rounded-[24px] p-4 sm:p-5">
              <div>
                <p className="text-[10px] uppercase tracking-[0.18em] text-gold-300/80">Step 1 · Brief</p>
                <h2 className="mt-1 text-xl font-semibold text-white">What&apos;s the reel about?</h2>
              </div>
              <div
                className="rounded-2xl border border-white/[0.08] bg-black/30 focus-within:border-gold-300/40"
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => { e.preventDefault(); void addImages(e.dataTransfer.files) }}
              >
                <textarea
                  value={brief}
                  onChange={(e) => setBrief(e.target.value.slice(0, MAX_BRIEF_CHARS))}
                  rows={4}
                  placeholder="Describe it, drop images here, or record your voice…"
                  aria-label="Describe your reel"
                  className="w-full resize-none bg-transparent px-4 pt-3 text-[15px] leading-relaxed text-white placeholder:text-white/35 focus:outline-none"
                />
                {(images.length > 0 || voice) && (
                  <ul className="flex flex-wrap gap-2 px-3 pb-2" aria-label="Attachments">
                    {images.map((img, i) => (
                      <li key={img.path} className="group relative">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={img.url} alt={`Image ${i + 1}`} className="h-14 w-10 rounded-lg object-cover ring-1 ring-white/10" />
                        <span className="absolute left-0.5 top-0.5 rounded bg-black/70 px-1 font-mono text-[9px] text-white">{i + 1}</span>
                        <button type="button" onClick={() => setImages((p) => p.filter((x) => x.path !== img.path))} aria-label={`Remove image ${i + 1}`} className="absolute -right-1.5 -top-1.5 grid size-5 place-items-center rounded-full bg-black text-white/80 ring-1 ring-white/20 hover:text-white"><X className="size-3" aria-hidden /></button>
                      </li>
                    ))}
                    {voice && (
                      <li className="flex h-14 items-center gap-2 rounded-lg border border-gold-300/25 bg-gold-300/[0.06] px-3 text-xs text-gold-50">
                        <Mic className="size-4 text-gold-200" aria-hidden />
                        <span className="max-w-[140px] truncate">{voice.name}</span>
                        <button type="button" onClick={() => setVoice(null)} aria-label="Remove voice note" className="text-white/60 hover:text-white"><X className="size-3.5" aria-hidden /></button>
                      </li>
                    )}
                  </ul>
                )}
                <div className="flex flex-wrap items-center gap-1.5 border-t border-white/[0.06] px-2 py-2">
                  <button type="button" onClick={() => imageInput.current?.click()} disabled={Boolean(uploading) || images.length >= MAX_REEL_IMAGES} className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[13px] text-white/75 hover:bg-white/[0.06] hover:text-white disabled:opacity-40">
                    <ImagePlus className="size-4" aria-hidden />Images
                  </button>
                  <button type="button" onClick={() => void toggleRecording()} disabled={uploading === "voice"} className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[13px] ${recording ? "bg-red-500/15 text-red-100" : "text-white/75 hover:bg-white/[0.06] hover:text-white"}`}>
                    {recording ? <Square className="size-3.5" aria-hidden /> : <Mic className="size-4" aria-hidden />}{recording ? "Stop recording" : "Record voice"}
                  </button>
                  <button type="button" onClick={() => voiceInput.current?.click()} disabled={Boolean(uploading) || Boolean(recording)} className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[13px] text-white/75 hover:bg-white/[0.06] hover:text-white disabled:opacity-40">
                    <Upload className="size-4" aria-hidden />Voice file
                  </button>
                  {uploading && <span className="ml-1 inline-flex items-center gap-1.5 text-xs text-white/50"><Loader2 className="size-3.5 animate-spin" aria-hidden />Uploading…</span>}
                  <span className="ml-auto pr-2 font-mono text-[10px] tabular-nums text-white/30">{brief.length}/{MAX_BRIEF_CHARS}</span>
                </div>
              </div>
              <input ref={imageInput} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={(e) => { void addImages(e.target.files); e.target.value = "" }} />
              <input ref={voiceInput} type="file" accept="audio/*,.m4a,.mp3,.wav,.webm" hidden onChange={(e) => { void setVoiceFile(e.target.files?.[0] ?? null); e.target.value = "" }} />

              {!brief && !images.length && !voice && (
                <div className="flex flex-wrap gap-2">
                  {EXAMPLES.map((ex) => (
                    <button key={ex} type="button" onClick={() => setBrief(ex)} className="rounded-full border border-white/[0.08] px-3 py-1.5 text-left text-xs text-white/60 hover:border-gold-300/30 hover:text-white">{ex}</button>
                  ))}
                </div>
              )}

              <div className="space-y-3">
                <Chips label="Format" value={format} onChange={(v) => setFormat(v as ReelFormat)} options={REEL_FORMATS.map((f) => ({ id: f.id, label: f.label, title: f.hint }))} />
                <div className="flex flex-wrap gap-x-6 gap-y-3">
                  <Chips label="Length" value={String(lengthS)} onChange={(v) => setLengthS(Number(v) as ReelLength)} options={REEL_LENGTHS.map((n) => ({ id: String(n), label: `${n}s`, title: voice ? "Your voice note sets the length" : undefined }))} disabled={Boolean(voice)} />
                  <Chips label="Vibe" value={vibe ?? ""} onChange={(v) => setVibe(v === vibe ? null : v)} options={REEL_VIBES.map((v) => ({ id: v, label: v }))} />
                </div>
                {voice && <p className="text-xs text-white/45">Your voice note sets the reel&apos;s length and becomes its voiceover and captions.</p>}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <p className="text-xs text-white/40">Planning is free. Nothing is generated until you approve.</p>
                <button type="button" onClick={() => void runPlan()} disabled={!canPlan} className="inline-flex items-center gap-2 rounded-full bg-gold-200 px-5 py-2.5 text-sm font-semibold text-[#1a160e] transition hover:bg-gold-100 disabled:cursor-not-allowed disabled:opacity-40">
                  {planning ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Sparkles className="size-4" aria-hidden />}{planning ? (voice ? "Listening and planning…" : "Planning…") : "Plan my reel"}
                </button>
              </div>
            </div>
          ) : (
            <Summary title="Brief" text={brief || (voice ? "From your voice note" : `${images.length} image${images.length === 1 ? "" : "s"}`)} action={step === "plan" ? { label: "Edit brief", run: startOver } : undefined} />
          )}

          {/* ── Plan ── */}
          {plan && step === "plan" && (
            <div className="lux-glass space-y-5 rounded-[24px] p-4 sm:p-5" data-testid="reel-plan">
              <div className="flex flex-wrap items-end justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[10px] uppercase tracking-[0.18em] text-gold-300/80">Step 2 · Plan</p>
                  <h2 className="mt-1 truncate text-xl font-semibold text-white">{plan.title}</h2>
                </div>
                <p className="text-xs text-white/50">{REEL_FORMATS.find((f) => f.id === plan.format)?.label} · {plan.shots.length} shots · {Math.round(plan.total_s)} s</p>
              </div>

              <div>
                <p className="mb-2 text-[12px] font-medium text-white/70">Pick a hook <span className="text-white/35">· the first 2 seconds</span></p>
                <div className="grid grid-cols-3 gap-2 sm:gap-3" role="radiogroup" aria-label="Hooks">
                  {plan.hooks.map((h, i) => (
                    <button key={i} type="button" role="radio" aria-checked={hookIndex === i} onClick={() => setHookIndex(i)} className={`group relative h-36 overflow-hidden rounded-2xl border p-2.5 sm:h-40 text-left transition ${hookIndex === i ? "border-gold-200 bg-gold-300/[0.08] shadow-[0_0_0_1px_rgba(217,192,138,0.4)]" : "border-white/[0.08] bg-black/40 hover:border-white/20"}`}>
                      <span className="absolute left-2.5 top-2.5 font-mono text-[10px] text-white/35">0{i + 1}</span>
                      {hookIndex === i && <Check className="absolute right-2.5 top-2.5 size-3.5 text-gold-200" aria-hidden />}
                      <span className="absolute inset-x-2.5 top-8 line-clamp-3 text-[13px] font-bold leading-snug text-white sm:text-[15px]">{h.text}</span>
                      <span className="absolute inset-x-2.5 bottom-2.5 line-clamp-2 text-[10px] leading-snug text-white/40">{h.visual}</span>
                    </button>
                  ))}
                </div>
                <label className="mt-2 flex items-center gap-2 text-xs text-white/50">
                  <Pencil className="size-3.5" aria-hidden />
                  <input value={plan.hooks[hookIndex]?.text ?? ""} onChange={(e) => editHook(hookIndex, e.target.value.slice(0, 60))} aria-label="Edit the chosen hook" className="min-w-0 flex-1 rounded-lg border border-white/[0.06] bg-black/30 px-2.5 py-1.5 text-[13px] text-white focus:border-gold-300/40 focus:outline-none" />
                </label>
              </div>

              <div>
                <p className="mb-2 text-[12px] font-medium text-white/70">Shots <span className="text-white/35">· edit anything</span></p>
                <ol className="divide-y divide-white/[0.05] overflow-hidden rounded-2xl border border-white/[0.06]">
                  {shots.map((s, i) => (
                    <li key={i} className="grid grid-cols-[28px_minmax(0,1fr)_auto] items-start gap-3 bg-black/20 px-3 py-2.5">
                      <span className="pt-1 font-mono text-[11px] tabular-nums text-white/35">{String(i + 1).padStart(2, "0")}</span>
                      <div className="min-w-0 space-y-1">
                        {i === 0
                          ? <p className="truncate text-[13px] font-semibold text-gold-100" title="The hook plays over this shot">{s.on_screen}</p>
                          : <input value={plan.shots[i].on_screen} onChange={(e) => editShot(i, { on_screen: e.target.value.slice(0, 60) })} placeholder="No on-screen text" aria-label={`Shot ${i + 1} on-screen text`} className="w-full bg-transparent text-[13px] font-semibold text-white placeholder:font-normal placeholder:text-white/25 focus:outline-none" />}
                        <textarea value={plan.shots[i].visual} onChange={(e) => editShot(i, { visual: e.target.value.slice(0, 600) })} rows={1} aria-label={`Shot ${i + 1} visual`} disabled={i === 0 && plan.shots[0].image === null} className="w-full resize-none bg-transparent text-xs leading-relaxed text-white/50 focus:text-white/80 focus:outline-none disabled:text-white/40 [field-sizing:content]" />
                        {s.voiceover && <p className="text-xs italic text-white/40">“{s.voiceover}”</p>}
                      </div>
                      <span className="flex items-center gap-1.5 pt-0.5">
                        {s.image !== null && <span className="rounded-full bg-white/[0.06] px-2 py-0.5 text-[10px] text-white/60">your image {s.image}</span>}
                        <span className="rounded-full bg-white/[0.06] px-2 py-0.5 font-mono text-[10px] tabular-nums text-white/60">{s.duration_s.toFixed(1)}s</span>
                      </span>
                    </li>
                  ))}
                </ol>
              </div>

              {!planned?.voice && plan.voiceover_script && (
                <details className="rounded-2xl border border-white/[0.06] bg-black/20 px-4 py-3 text-sm text-white/70">
                  <summary className="cursor-pointer text-[12px] font-medium text-white/70">Voiceover script to record <span className="text-white/35">· optional</span></summary>
                  <p className="mt-2 whitespace-pre-line leading-relaxed">{plan.voiceover_script}</p>
                  <p className="mt-2 text-xs text-white/40">Record it and start over with the voice note to get a voiced reel with word-by-word captions.</p>
                </details>
              )}
              {plan.warnings.length > 0 && <ul className="space-y-1 text-xs text-amber-200/80">{plan.warnings.map((w) => <li key={w}>· {w}</li>)}</ul>}

              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-white/50">Uses <span className="text-white">{usage.images} image{usage.images === 1 ? "" : "s"}</span> now, then <span className="text-white">{usage.clips} clips ({usage.videoUnits} video units)</span> after you approve the stills.</p>
                <button type="button" onClick={() => void makeStills()} className="inline-flex items-center gap-2 rounded-full bg-gold-200 px-5 py-2.5 text-sm font-semibold text-[#1a160e] transition hover:bg-gold-100">
                  <ImagePlus className="size-4" aria-hidden />{usage.images ? `Make ${usage.images} stills` : "Use my images"}
                </button>
              </div>
            </div>
          )}
          {plan && step !== "plan" && <Summary title="Plan" text={`${plan.title} · ${shots.length} shots · hook: “${shots[0]?.on_screen ?? ""}”`} />}

          {/* ── Stills ── */}
          {plan && step === "stills" && (
            <div className="lux-glass space-y-4 rounded-[24px] p-4 sm:p-5" data-testid="reel-stills">
              <div className="flex flex-wrap items-end justify-between gap-2">
                <div>
                  <p className="text-[10px] uppercase tracking-[0.18em] text-gold-300/80">Step 3 · Stills</p>
                  <h2 className="mt-1 text-xl font-semibold text-white">Check each frame</h2>
                </div>
                <p className="text-xs tabular-nums text-white/50">{stillsDone} of {runs.length} ready</p>
              </div>
              <ul className="flex snap-x gap-2.5 overflow-x-auto pb-2">
                {runs.map((r, i) => (
                  <li key={i} className="w-[112px] shrink-0 snap-start sm:w-[124px]">
                    <button type="button" onClick={() => setPreviewIndex(i)} className={`relative block aspect-[9/16] w-full overflow-hidden rounded-xl bg-black/50 ring-1 ${previewIndex === i ? "ring-gold-200" : "ring-white/10"}`} aria-label={`Preview shot ${i + 1}`}>
                      {r.still.status === "ready" && r.still.url
                        // eslint-disable-next-line @next/next/no-img-element
                        ? <img src={r.still.url} alt="" className="size-full object-cover" />
                        : r.still.status === "working"
                          ? <span className="absolute inset-0 animate-pulse bg-gradient-to-b from-white/[0.04] to-white/[0.09]" />
                          : r.still.status === "failed"
                            ? <span className="absolute inset-0 grid place-items-center p-2 text-center text-[10px] leading-snug text-red-200/90">{r.still.error || "Didn't come through"}</span>
                            : null}
                      <span className="absolute left-1.5 top-1.5 rounded bg-black/70 px-1 font-mono text-[9px] text-white">{i + 1}</span>
                    </button>
                    <div className="mt-1.5 flex justify-between">
                      <button type="button" disabled={r.still.status === "working"} onClick={() => void startStill(i)} className="inline-flex items-center gap-1 text-[11px] text-white/55 hover:text-white disabled:opacity-30" title={shots[i]?.image !== null ? "Uses your image" : "Make this still again (1 image)"}>
                        <RefreshCw className="size-3" aria-hidden />{shots[i]?.image !== null ? "Reset" : "Redo"}
                      </button>
                      <button type="button" disabled={r.still.status === "working"} onClick={() => { replaceIndex.current = i; replaceInput.current?.click() }} className="inline-flex items-center gap-1 text-[11px] text-white/55 hover:text-white disabled:opacity-30">
                        <Upload className="size-3" aria-hidden />Mine
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
              <input ref={replaceInput} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => { void replaceStill(e.target.files?.[0] ?? null); e.target.value = "" }} />
              <label className="flex items-center gap-2 text-sm text-white/70">
                <input type="checkbox" checked={captions} onChange={(e) => setCaptions(e.target.checked)} className="size-4 accent-[#d9c08a]" />
                Burn in the hook and captions
              </label>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-white/50">Animating uses <span className="text-white">{usage.clips} clips ({usage.videoUnits} video units)</span>. A clip that fails is retried free.</p>
                <button type="button" onClick={() => void animateAll()} disabled={!stillsReady(runs)} className="inline-flex items-center gap-2 rounded-full bg-gold-200 px-5 py-2.5 text-sm font-semibold text-[#1a160e] transition hover:bg-gold-100 disabled:cursor-not-allowed disabled:opacity-40">
                  <Wand2 className="size-4" aria-hidden />Approve & animate
                </button>
              </div>
            </div>
          )}

          {/* ── Reel ── */}
          {plan && step === "reel" && (
            <div className="lux-glass space-y-4 rounded-[24px] p-4 sm:p-5" data-testid="reel-build">
              <div className="flex flex-wrap items-end justify-between gap-2">
                <div>
                  <p className="text-[10px] uppercase tracking-[0.18em] text-gold-300/80">Step 4 · Reel</p>
                  <h2 className="mt-1 text-xl font-semibold text-white">{render.phase === "done" ? "Your reel is ready" : render.phase === "failed" ? "The reel stopped" : "Building your reel"}</h2>
                </div>
                {render.phase !== "done" && <p className="text-xs tabular-nums text-white/50">{render.phase === "rendering" ? `${Math.round(render.progress ?? 0)}% · ${render.stage ?? "Exporting"}` : render.phase === "assembling" ? "Assembling" : `${clipsDone} of ${runs.length} clips`}</p>}
              </div>
              <div className="flex gap-1" aria-label="Shot progress">
                {runs.map((r, i) => (
                  <span key={i} title={`Shot ${i + 1}: ${r.clip.status === "working" ? ((r.clip.attempts ?? 1) > 1 ? "retrying" : "animating") : r.clip.status}`} className={`h-1.5 flex-1 rounded-full transition-colors duration-500 ${r.clip.status === "ready" ? "bg-gold-200" : r.clip.status === "working" ? "animate-pulse bg-gold-300/40" : r.clip.status === "failed" ? "bg-red-400/70" : "bg-white/10"}`} />
                ))}
              </div>
              {render.phase === "rendering" && (
                <div className="h-1 overflow-hidden rounded-full bg-white/10" role="progressbar" aria-label="Export progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(render.progress ?? 0)}>
                  <span className="block h-full rounded-full bg-gold-200 transition-[width] duration-500" style={{ width: `${Math.max(4, render.progress ?? 0)}%` }} />
                </div>
              )}
              {runs.some((r) => r.clip.status === "failed") && (
                <ul className="space-y-1.5">
                  {runs.map((r, i) => r.clip.status === "failed" && (
                    <li key={i} className="flex flex-wrap items-center gap-2 rounded-xl border border-red-400/25 bg-red-500/[0.07] px-3 py-2 text-xs text-red-100">
                      Shot {i + 1}: {r.clip.error || "didn't come through"} · not charged
                      <button type="button" onClick={() => void startClip(i, 1)} className="ml-auto rounded-full border border-red-300/40 px-2.5 py-0.5 hover:bg-red-500/10">Try again</button>
                    </li>
                  ))}
                </ul>
              )}
              {render.phase === "failed" && (
                <p className="flex flex-wrap items-center gap-2 rounded-xl border border-red-400/25 bg-red-500/[0.07] px-3 py-2 text-sm text-red-100">
                  {render.error}
                  <button type="button" onClick={() => void retryExport()} className="ml-auto rounded-full border border-red-300/40 px-3 py-0.5 text-xs hover:bg-red-500/10">Export again</button>
                </p>
              )}
              {render.phase === "done" && (
                <>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" onClick={() => void download()} className="inline-flex items-center gap-2 rounded-full bg-gold-200 px-5 py-2.5 text-sm font-semibold text-[#1a160e] hover:bg-gold-100"><Download className="size-4" aria-hidden />Download</button>
                    {render.projectId && <Link href={`/dashboard/editor?project=${encodeURIComponent(render.projectId)}`} className="inline-flex items-center gap-2 rounded-full border border-white/15 px-5 py-2.5 text-sm text-white hover:bg-white/[0.06]"><Pencil className="size-4" aria-hidden />Open in Editor</Link>}
                    <button type="button" onClick={startOver} className="inline-flex items-center gap-2 rounded-full px-4 py-2.5 text-sm text-white/60 hover:text-white"><Sparkles className="size-4" aria-hidden />New reel</button>
                  </div>
                  <PostingChecklist voiced={Boolean(planned?.voice)} />
                </>
              )}
              {working && render.phase !== "done" && <p className="text-xs text-white/40">You can leave this page; the reel keeps its place and picks up when you come back.</p>}
            </div>
          )}

          {recent.length > 0 && step === "brief" && (
            <div className="space-y-2">
              <p className="text-[12px] font-medium text-white/60">Your recent reels</p>
              <ul className="flex gap-2.5 overflow-x-auto pb-2">
                {recent.map((r) => (
                  <li key={r.url} className="w-[104px] shrink-0">
                    <Link href={r.projectId ? `/dashboard/editor?project=${encodeURIComponent(r.projectId)}` : "#"} className="group block">
                      <video src={`${r.url}#t=0.5`} muted playsInline preload="metadata" className="aspect-[9/16] w-full rounded-xl bg-black object-cover ring-1 ring-white/10 transition group-hover:ring-gold-300/40" onMouseEnter={(e) => void e.currentTarget.play().catch(() => {})} onMouseLeave={(e) => e.currentTarget.pause()} />
                      <span className="mt-1 block truncate text-[11px] text-white/60">{r.title}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        {/* ── Phone preview ── */}
        <aside className="lg:sticky lg:top-20">
          <PhonePreview
            videoUrl={render.phase === "done" ? render.outputUrl ?? null : null}
            stillUrl={runs[previewIndex]?.still.url ?? runs[previewIndex]?.clip.url ?? null}
            text={plan ? (previewIndex === 0 ? shots[0]?.on_screen : shots[previewIndex]?.on_screen) ?? null : null}
            hook={previewIndex === 0}
            empty={!plan}
          />
          {plan && runs.length > 1 && render.phase !== "done" && (
            <div className="mt-3 flex justify-center gap-1">
              {runs.map((_, i) => <button key={i} type="button" onClick={() => setPreviewIndex(i)} aria-label={`Show shot ${i + 1}`} className={`h-1.5 rounded-full transition-all ${previewIndex === i ? "w-5 bg-gold-200" : "w-1.5 bg-white/20 hover:bg-white/40"}`} />)}
            </div>
          )}
        </aside>
      </div>
    </div>
  )
}

function Chips({ label, value, options, onChange, disabled }: { label: string; value: string; options: { id: string; label: string; title?: string }[]; onChange: (id: string) => void; disabled?: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label={label}>
      <span className="mr-1 w-14 text-[11px] uppercase tracking-[0.14em] text-white/35">{label}</span>
      {options.map((o) => (
        <button key={o.id} type="button" role="radio" aria-checked={value === o.id} title={o.title} disabled={disabled} onClick={() => onChange(o.id)}
          className={`rounded-full border px-3 py-1 text-[13px] transition disabled:cursor-not-allowed disabled:opacity-40 ${value === o.id ? "border-gold-200/70 bg-gold-300/[0.1] text-gold-50" : "border-white/[0.08] text-white/60 hover:border-white/20 hover:text-white"}`}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

function Summary({ title, text, action }: { title: string; text: string; action?: { label: string; run: () => void } }) {
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-white/[0.06] bg-black/20 px-4 py-2.5">
      <Check className="size-4 shrink-0 text-gold-300/70" aria-hidden />
      <span className="w-12 shrink-0 text-[11px] uppercase tracking-[0.14em] text-white/35">{title}</span>
      <span className="min-w-0 flex-1 truncate text-sm text-white/70">{text}</span>
      {action && <button type="button" onClick={action.run} className="shrink-0 text-xs text-gold-200/80 hover:text-gold-100">{action.label}</button>}
    </div>
  )
}

/** A 9:16 phone frame with the platform's safe zone: text stays where the apps never cover it. */
function PhonePreview({ videoUrl, stillUrl, text, hook, empty }: { videoUrl: string | null; stillUrl: string | null; text: string | null; hook: boolean; empty: boolean }) {
  const [zones, setZones] = useState(false)
  return (
    <div className="mx-auto w-full max-w-[300px]">
      <div className="relative aspect-[9/16] overflow-hidden rounded-[28px] border border-white/10 bg-black shadow-[0_30px_80px_-30px_rgba(0,0,0,0.9)] [container-type:inline-size]">
        {videoUrl ? (
          <video src={videoUrl} controls playsInline loop autoPlay muted className="size-full object-cover" />
        ) : stillUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={stillUrl} alt="" className="size-full object-cover" />
        ) : (
          <div className="grid size-full place-items-center bg-gradient-to-b from-white/[0.03] to-white/[0.07] p-8 text-center">
            <p className="text-[13px] leading-relaxed text-white/35">{empty ? "Your reel appears here, 1080 × 1920." : "Stills appear here as they finish."}</p>
          </div>
        )}
        {!videoUrl && text && (
          <p className={`absolute inset-x-[18%] text-center font-extrabold leading-tight [text-shadow:0_0_5px_#000,0_2px_3px_#000] ${hook ? "top-[17%] text-[8cqw] text-white" : "bottom-[36%] text-[6.5cqw] text-[#ffe100]"}`}>{text}</p>
        )}
        {zones && (
          <div aria-hidden className="pointer-events-none absolute border border-dashed border-gold-200/70" style={{ left: `${(65 / 1080) * 100}%`, right: `${(190 / 1080) * 100}%`, top: `${(290 / 1920) * 100}%`, bottom: `${(670 / 1920) * 100}%` }} />
        )}
      </div>
      <button type="button" onClick={() => setZones((z) => !z)} aria-pressed={zones} className="mx-auto mt-2 block text-[11px] text-white/40 hover:text-white/70">{zones ? "Hide" : "Show"} safe zone</button>
    </div>
  )
}

function PostingChecklist({ voiced }: { voiced: boolean }) {
  const items = [
    "Turn on the AI-generated label when you post: “AI-generated content” on TikTok, “Altered or synthetic content” on YouTube, the AI info label on Instagram.",
    "Add a trending sound inside the TikTok or Instagram app, not before. Music baked into a file gets muted or claimed.",
    voiced ? "Keep the trending sound low under your voice so the captions still match what people hear." : "No voice? Pick a sound in the app that matches the cuts.",
    "Write a caption that repeats the hook, and post when your audience is online.",
  ]
  return (
    <details className="rounded-2xl border border-white/[0.06] bg-black/20 px-4 py-3" open>
      <summary className="cursor-pointer text-[12px] font-medium text-white/70">Before you post</summary>
      <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-white/55">
        {items.map((t) => <li key={t} className="flex gap-2"><Check className="mt-0.5 size-3 shrink-0 text-gold-300/70" aria-hidden />{t}</li>)}
      </ul>
    </details>
  )
}
