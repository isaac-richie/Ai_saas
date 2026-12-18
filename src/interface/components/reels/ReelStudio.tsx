"use client"

import Link from "next/link"
import { isVoiceAnimation } from "../visio/reel-steps"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { createClient } from "@/infrastructure/supabase/client"
import { STUDIO_VOICES, type StudioVoiceId } from "@/core/config/voices"
import { planReel, assembleReel, narrateReel, type PlannedReel } from "@/core/actions/reels"
import { startQuickImage, pollQuickImage } from "@/core/actions/quick-image"
import { generateFastVideo, pollFastVideoStatus } from "@/core/actions/fast-video"
import { getExportDownloadLink, getLatestRenderJob } from "@/core/actions/timeline"
import { clipPrompt, portraitPrompt, shotCast, stillPrompt, type ReelPlan } from "@/core/services/reels/director"
import {
  IMAGE_EXTS, MAX_BRIEF_CHARS, MAX_IMAGE_BYTES, MAX_REEL_IMAGES, MAX_VOICE_BYTES, MAX_VOICE_SEC, REEL_FORMATS, REEL_LENGTHS, REEL_VIBES, fitShotDurations,
  VOICE_EXTS, MAX_REFERENCE_VIDEO_BYTES, REFERENCE_VIDEO_EXTS, fileExt, type ReelFormat, type ReelLength,
} from "@/core/config/reels"
import type { ReelReference } from "@/core/services/reels/reference-video"
import {
  IDLE, REEL_STEPS, castToPortray, clipsReady, effectiveShots, portraitsReady, sanitizePortraits, sanitizeRuns, shouldRetryClip, stepFor, stillsReady, usageFor,
  type Job, type ShotRun,
} from "./reel-flow"
import {
  ArrowRight, Download, Film, ImagePlus, Loader2, Mic, Pencil, RefreshCw, Upload, Wand2, X,
} from "@/interface/components/ui/icons"
import styles from "./reels.module.css"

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
  /** A video whose format the Director copies, once studied. */
  const [reference, setReference] = useState<(ReelReference & { name: string }) | null>(null)
  const referenceInput = useRef<HTMLInputElement>(null)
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
  /** One key for every clip of this reel, so the beta daily cap counts the reel once. */
  const [reviewBeforeExport, setReviewBeforeExport] = useState(false)
  const [reelKey, setReelKey] = useState<string | null>(null)
  const [hookIndex, setHookIndex] = useState(0)
  const [planning, setPlanning] = useState(false)
  const [runs, setRuns] = useState<ShotRun[]>([])
  /** The cast's reference portraits, keyed by lower-case name. */
  const [portraits, setPortraits] = useState<Record<string, Job>>({})
  /** The AI voiceover for a reel without a voice note. */
  const [voiceId, setVoiceId] = useState<StudioVoiceId>("stefanie")
  const [narration, setNarration] = useState<{ status: "idle" | "working" | "failed"; error?: string }>({ status: "idle" })
  const [render, setRender] = useState<Render>({ phase: "idle" })
  const [captions, setCaptions] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [recent, setRecent] = useState<Recent[]>([])
  const [loaded, setLoaded] = useState(false)
  const [revision, setRevision] = useState("")
  const [selectedFrame, selectFrame] = useState<string | null>(null)
  const revisionLock = useRef(false)
  const [previewIndex, setPreviewIndex] = useState(0)

  const runsRef = useRef(runs); runsRef.current = runs
  const portraitsRef = useRef(portraits); portraitsRef.current = portraits
  const renderRef = useRef(render); renderRef.current = render
  const ticking = useRef(false)
  /** Prevent overlapping export requests. */
  const assembling = useRef(false)

  const shots = useMemo(() => (plan ? effectiveShots(plan, hookIndex) : []), [plan, hookIndex])
  const usage = useMemo(() => usageFor(shots), [shots])
  const castNeeded = useMemo(() => (plan ? castToPortray(plan, shots) : []), [plan, shots])
  const castReady = portraitsReady(castNeeded, portraits)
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
      if (saved.reference && typeof saved.reference === "object" && typeof (saved.reference as ReelReference).path === "string") setReference(saved.reference as ReelReference & { name: string })
      if (saved.planned && saved.plan) {
        setPlanned(saved.planned as PlannedReel); setPlan(saved.plan as ReelPlan)
        setReviewBeforeExport(saved.reviewBeforeExport === true)
        setReelKey(typeof saved.reelKey === "string" && REEL_KEY.test(saved.reelKey) ? saved.reelKey : newReelKey())
      }
      if (typeof saved.hookIndex === "number") setHookIndex(Math.min(2, Math.max(0, saved.hookIndex)))
      setRuns(sanitizeRuns(saved.runs))
      setPortraits(sanitizePortraits(saved.portraits))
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
      localStorage.setItem(STORE, JSON.stringify({ brief, format, lengthS, vibe, images, voice, reference, planned, plan, reelKey, reviewBeforeExport, hookIndex, runs, portraits, captions, render: render.phase === "assembling" ? { phase: "idle" } : render }))
    } catch { /* storage full: the reel still works this visit */ }
  }, [loaded, brief, format, lengthS, vibe, images, voice, reference, planned, plan, reelKey, reviewBeforeExport, hookIndex, runs, portraits, captions, render])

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

  async function addReference(file: File | null) {
    if (!file) return
    setError(null); setUploading("reference")
    try {
      const up = await uploadToReels(file, REFERENCE_VIDEO_EXTS, MAX_REFERENCE_VIDEO_BYTES, "an MP4, MOV or WebM video")
      const res = await fetch("/api/reels/reference", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path: up.path }) })
      const json = (await res.json().catch(() => ({}))) as { reference?: ReelReference; error?: string }
      if (!res.ok || !json.reference) throw new Error(json.error || "The video couldn't be studied. Try again.")
      setReference({ ...json.reference, name: file.name })
    } catch (e) { setError(e instanceof Error ? e.message : "The video couldn't be added.") } finally { setUploading(null) }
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
    const result = await planReel({ brief, format, lengthS, vibe, imagePaths: images.map((i) => i.path), voicePath: voice?.path ?? null, reference: reference ? { path: reference.path, durationS: reference.durationS, cuts: reference.cuts, cutRate: reference.cutRate, notes: reference.notes } : null }).catch(() => ({ error: "Couldn't reach the Director. Check your connection and try again." }))
    setPlanning(false)
    if (!("data" in result) || !result.data) { setError(result.error ?? "The Director couldn't plan this reel."); return }
    setPlanned(result.data); setPlan(result.data.plan); setReelKey(newReelKey()); setReviewBeforeExport(false); setHookIndex(0)
    if (!result.data.voice && result.data.plan.voiceover_script.trim()) void narrate(result.data.plan, voiceId)
    setRuns(result.data.plan.shots.map(() => ({ still: IDLE, clip: IDLE, approved: false })))
    setPortraits({})
    setRender({ phase: "idle" }); setPreviewIndex(0)
  }

  /** Reads the script aloud and times the shots to it, like a recorded voice note. */
  async function narrate(p: ReelPlan, id: StudioVoiceId) {
    setNarration({ status: "working" })
    const res = await narrateReel({ script: p.voiceover_script, targetS: p.total_s, voice: id }).catch(() => ({ error: "Couldn't reach the voice service. Try again." }))
    if (!("data" in res) || !res.data) { setNarration({ status: "failed", error: res.error ?? "The voiceover couldn't be made." }); return }
    const voice = res.data
    const fitted = fitShotDurations(p.shots.map((s) => s.duration_s), voice.durationS)
    if (!fitted) { setNarration({ status: "failed", error: "The voiceover runs longer than the shots can stretch. Pick a longer reel, or shorten the script." }); return }
    setPlanned((pl) => (pl ? { ...pl, voice } : pl))
    setPlan((pl) => (pl && pl.shots.length === fitted.length ? { ...pl, total_s: voice.durationS, shots: pl.shots.map((s, i) => ({ ...s, duration_s: fitted[i] })) } : pl))
    setNarration({ status: "idle" })
  }
  function dropNarration() {
    setPlanned((pl) => (pl?.voice?.ai ? { ...pl, voice: null } : pl))
    setNarration({ status: "idle" })
  }

  function editShot(i: number, patch: Partial<ReelPlan["shots"][number]>) {
    setPlan((p) => (p ? { ...p, shots: p.shots.map((s, k) => (k === i ? { ...s, ...patch } : s)) } : p))
  }
  function editHook(i: number, text: string) {
    setPlan((p) => (p ? { ...p, hooks: p.hooks.map((h, k) => (k === i ? { ...h, text } : h)) } : p))
  }

  // ── Cast portraits: one reference per character, attached to every still they appear in ──
  const patchPortrait = useCallback((key: string, job: Partial<Job>) => {
    setPortraits((prev) => ({ ...prev, [key]: { ...(prev[key] ?? IDLE), ...job } }))
  }, [])

  const startPortrait = useCallback(async (name: string) => {
    const member = plan?.cast?.find((c) => c.name.toLowerCase() === name.toLowerCase())
    if (!plan || !member) return
    const key = member.name.toLowerCase()
    patchPortrait(key, { status: "working", url: null, error: null, taskId: null, ticket: null })
    const res = await startQuickImage({ prompt: portraitPrompt(plan, member, vibe), aspectRatio: "3:4" }).catch(() => ({ error: "Couldn't start this portrait. Try again." }))
    if ("error" in res) patchPortrait(key, { status: "failed", error: res.error })
    else patchPortrait(key, { status: "working", taskId: res.data.taskId, ticket: res.data.ticket })
  }, [plan, vibe, patchPortrait])

  async function makePortraits() {
    setError(null)
    for (const c of castNeeded) {
      const j = portraitsRef.current[c.name.toLowerCase()]
      if (j?.status === "ready" || j?.status === "working") continue
      void startPortrait(c.name)
      await new Promise((r) => setTimeout(r, 250))
    }
  }

  async function replacePortrait(name: string, file: File | null) {
    if (!file) return
    const key = name.toLowerCase()
    setError(null); patchPortrait(key, { status: "working", taskId: null, ticket: null, error: null })
    try {
      const up = await uploadToReels(file, IMAGE_EXTS, MAX_IMAGE_BYTES, "a JPG, PNG or WebP image")
      patchPortrait(key, { status: "ready", url: up.url, own: true })
    } catch (e) { patchPortrait(key, { status: "failed", error: e instanceof Error ? e.message : "The upload didn't finish." }) }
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
    const references = shotCast(plan, shot).map((c) => portraitsRef.current[c.name.toLowerCase()]?.url).filter((u): u is string => Boolean(u))
    const res = await startQuickImage({ prompt: stillPrompt(plan, shot, vibe, references.length > 0), aspectRatio: "9:16", references }).catch(() => ({ error: "Couldn't start this still. Try again." }))
    if ("error" in res) patchRun(i, "still", { status: "failed", error: res.error })
    else patchRun(i, "still", { status: "working", taskId: res.data.taskId, ticket: res.data.ticket })
  }, [plan, planned, hookIndex, vibe, patchRun])

  async function reviseFrame(i: number) {
    const original = runsRef.current[i]?.still.url
    if (!plan || !original || selectedFrame !== original || !revision.trim() || revisionLock.current) return
    revisionLock.current = true
    const shot = effectiveShots(plan, hookIndex)[i]
    const references = shotCast(plan, shot).flatMap(c => portraitsRef.current[c.name.toLowerCase()]?.url || [])
    const prompt = [stillPrompt(plan, shot, vibe, true), "Edit reference one. Preserve the characters, faces, outfits and scene. Apply only this change:", revision.trim()].join("\n")
    try {
      const res = await startQuickImage({ prompt, references: [original, ...references], aspectRatio: "9:16" })
      if ("error" in res) { setError(res.error); return }
      setRuns(previous => previous.map((r, index) => index === i && r.still.url === original
        ? { ...r, still: { ...r.still, status: "working", taskId: res.data.taskId, ticket: res.data.ticket, own: false }, clip: IDLE, approved: false } : r))
      setRevision(""); selectFrame(null)
    } catch { setError("Check your shot before retrying the revision.") }
    finally { revisionLock.current = false }
  }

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
      settings: { duration_seconds: 5, ...(reelKey ? { batch_key: reelKey } : {}) },
    }).catch(() => ({ error: "Couldn't start this clip." }))
    if (!("data" in res) || !res.data) { patchRun(i, "clip", { status: "failed", error: ("error" in res && res.error) || "Couldn't start this clip." }); return }
    const d = res.data as { taskId?: string | null; url?: string | null; status?: string }
    if (d.url) patchRun(i, "clip", { status: "ready", url: d.url })
    else if (d.taskId) patchRun(i, "clip", { status: "working", taskId: d.taskId })
    else patchRun(i, "clip", { status: "failed", error: "The clip couldn't be started." })
  }, [plan, hookIndex, reelKey, patchRun])

  async function animateAll(fromVoice: boolean) {
    setReviewBeforeExport(fromVoice)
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

  useEffect(() => {
    if (loaded && plan && !reviewBeforeExport && render.phase === "idle" && clipsReady(runs) && runs.every(r => r.approved)) void assemble()
  }, [loaded, plan, reviewBeforeExport, runs, render.phase, assemble])

  // ── One loop checks everything that is generating, and picks work up again after a reload ──
  useEffect(() => {
    if (!loaded) return
    const tick = async () => {
      if (ticking.current) return
      ticking.current = true
      try {
        const list = runsRef.current
        await Promise.all(Object.entries(portraitsRef.current).map(async ([key, j]) => {
          if (j.status !== "working" || !j.taskId || !j.ticket) return
          const res = await pollQuickImage({ taskId: j.taskId, ticket: j.ticket }).catch(() => null)
          if (res && "data" in res) {
            if (res.data.status === "completed") patchPortrait(key, { status: "ready", url: res.data.url })
            else if (res.data.status === "failed") patchPortrait(key, { status: "failed", error: res.data.error })
          } else if (res && "error" in res && /unknown/i.test(res.error)) patchPortrait(key, { status: "failed", error: "This portrait was lost. Make it again." })
        }))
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
  }, [loaded, patchRun, patchPortrait, startClip, plan?.title])

  async function download() {
    if (!render.outputUrl) return
    const link = await getExportDownloadLink(render.outputUrl, plan?.title)
    if (link.url) window.location.href = link.url
    else setError(link.error ?? "Couldn't start the download.")
  }

  function startOver() {
    setPlanned(null); setPlan(null); setReelKey(null); setReviewBeforeExport(false); setRuns([]); setPortraits({}); setNarration({ status: "idle" }); setRender({ phase: "idle" }); setHookIndex(0); setError(null); setPreviewIndex(0)
  }

  const canPlan = !planning && !uploading && !recording && (brief.trim().length >= 3 || images.length > 0 || Boolean(voice) || Boolean(reference))
  const stillsDone = runs.filter((r) => r.still.status === "ready").length
  const clipsDone = runs.filter((r) => r.clip.status === "ready").length
  const working = Object.values(portraits).some((j) => j.status === "working") || runs.some((r) => r.still.status === "working" || r.clip.status === "working") || render.phase === "assembling" || render.phase === "rendering"

  if (!loaded) return <p className="flex items-center gap-2 text-sm text-white/50"><Loader2 className="size-4 animate-spin" aria-hidden />Loading Reels…</p>

  const busy = working || Boolean(uploading) || planning || narration.status === "working"
  const castCount = castNeeded.filter(c => portraits[c.name.toLowerCase()]?.status !== "ready").length
  const canExport = reviewBeforeExport && render.phase === "idle" && clipsReady(runs) && runs.every(r => r.approved)
  // Remount the action on edits so a pending voice confirmation cannot target a different draft.
  const actionKey = JSON.stringify([reelKey, plan, planned?.voice, planned?.imageUrls, hookIndex, vibe, portraits, runs, captions, render.phase, busy])
  const at = REEL_STEPS.findIndex((x) => x.id === step)
  const previewText = plan ? shots[previewIndex]?.on_screen ?? null : null

  return (
    <div className={`${styles.root} pb-28 lg:pb-0`} data-testid="reel-studio" data-reel-ready={Boolean(plan && planned && shots.length && shots.length === runs.length && !busy)} data-length={lengthS} data-genre={format} data-attached={Boolean(images.length || voice || reference || uploading || recording || planning)}>
      <div className="grid items-start gap-x-14 gap-y-10 lg:grid-cols-[minmax(0,1fr)_340px]">
        <section className="min-w-0">
          {/* Where you are, said quietly */}
          <ol className="mb-7 flex flex-wrap items-center gap-x-2 gap-y-3 font-mono text-[10px] uppercase tracking-[0.12em] sm:mb-10 sm:gap-3 sm:text-[11px] sm:tracking-[0.16em]" aria-label="Steps">
            {REEL_STEPS.map((s, i) => (
              <li key={s.id} aria-current={i === at ? "step" : undefined} className="flex items-center gap-2 sm:gap-3">
                <span className={i === at ? "text-gold-200" : i < at ? "text-white/55" : "text-white/25"}>{s.label}</span>
                {i < REEL_STEPS.length - 1 && <span className="h-px w-3 bg-white/15 sm:w-6" aria-hidden />}
              </li>
            ))}
            {step !== "brief" && render.phase !== "rendering" && render.phase !== "assembling" && (
              <li className="ml-auto"><button type="button" onClick={startOver} className={`${styles.link} inline-flex min-h-9 items-center text-[12px] normal-case tracking-normal sm:text-[13px]`}>New reel</button></li>
            )}
          </ol>

          {error && (
            <p role="alert" className="mb-8 flex items-start gap-3 border-l-2 border-red-400/70 pl-4 text-sm text-red-100">
              <span className="min-w-0 flex-1">{error}</span>
              <button type="button" onClick={() => setError(null)} aria-label="Dismiss" className="text-red-200/60 transition-colors hover:text-red-100"><X className="size-4" aria-hidden /></button>
            </p>
          )}

          {/* ── Brief: four plain questions, one button ── */}
          {step === "brief" && (
            <div className={styles.enter}>
              <h2 className={`${styles.display} text-[32px] leading-[1.05] text-white sm:text-[52px]`}>Make a reel</h2>
              <p className="mt-3 max-w-[56ch] text-[15px] leading-relaxed text-white/50">Answer what you can. The Director writes the hooks and shots; nothing is generated until you approve.</p>

              <Question n={1} title="Pick a genre">
                <div className="-mx-1 flex gap-3 overflow-x-auto px-1 pb-2 [scrollbar-width:none]" role="radiogroup" aria-label="Genre">
                  {REEL_FORMATS.map((f) => {
                    const sample = SAMPLES[f.id][1]
                    return (
                      <button data-format={f.id} key={f.id} type="button" role="radio" aria-checked={format === f.id} onClick={() => setFormat(f.id)} title={f.hint} className={`${styles.genre} ${format === f.id ? styles.genreOn : ""}`}>
                        <span className={styles.genreCard} style={{ background: sample.tone }}>
                          <GenreMotion format={f.id} />
                          <span className={styles.genreName}>{f.label}</span>
                        </span>
                      </button>
                    )
                  })}
                </div>
              </Question>

              <Question n={2} title="What's it about?">
                <div className={styles.composer}>
                  <textarea
                    data-reel-brief value={brief}
                    onChange={(e) => setBrief(e.target.value.slice(0, MAX_BRIEF_CHARS))}
                    rows={3}
                    placeholder="3 mistakes everyone makes with their morning coffee…"
                    aria-label="What's the reel about?"
                    className="w-full resize-none !bg-transparent px-4 pt-3.5 text-[16px] leading-relaxed text-white shadow-none placeholder:text-white/25 focus:outline-none"
                  />
                  <p className="px-4 pb-2.5 text-right font-mono text-[10px] tabular-nums text-white/25">{brief.length}/{MAX_BRIEF_CHARS}</p>
                </div>
                {!brief && (
                  <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5">
                    {EXAMPLES.map((ex) => <button key={ex} type="button" onClick={() => setBrief(ex)} className={`${styles.link} text-left text-[13px]`}>{ex.split(",")[0]}</button>)}
                  </div>
                )}
              </Question>

              <Question n={3} title="Who or what's in it?" hint="Your product, character or photos · optional">
                <div
                  className="flex flex-wrap items-center gap-2.5"
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => { e.preventDefault(); void addImages(e.dataTransfer.files) }}
                >
                  {images.map((img, i) => (
                    <div key={img.path} className="group relative">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={img.url} alt={`Image ${i + 1}`} className="h-[88px] w-[50px] rounded-md object-cover" />
                      <span className="absolute bottom-1 left-1 font-mono text-[9px] text-white [text-shadow:0_1px_2px_#000]">{i + 1}</span>
                      <button type="button" onClick={() => setImages((p) => p.filter((x) => x.path !== img.path))} aria-label={`Remove image ${i + 1}`} className="absolute -right-1.5 -top-1.5 grid size-5 place-items-center rounded-full bg-[#0b0c0b] text-white/70 opacity-0 ring-1 ring-white/20 transition-opacity group-hover:opacity-100 focus:opacity-100"><X className="size-3" aria-hidden /></button>
                    </div>
                  ))}
                  {images.length < MAX_REEL_IMAGES && (
                    <button type="button" onClick={() => imageInput.current?.click()} disabled={Boolean(uploading)} className={styles.dropTile}>
                      {uploading === "images" ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <ImagePlus className="size-4" aria-hidden />}
                      <span>{images.length ? "Add" : "Add or drop images"}</span>
                    </button>
                  )}
                </div>
              </Question>

              <Question n={4} title="Your voice" hint="It becomes the voiceover and word-by-word captions · optional">
                {voice ? (
                  <div className="flex items-center gap-3 text-[14px] text-gold-100">
                    <Mic className="size-4 text-gold-200" aria-hidden />
                    <span className="min-w-0 truncate">{voice.name}</span>
                    <button type="button" onClick={() => setVoice(null)} className={`${styles.link} text-[13px]`}>Remove</button>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                    <button type="button" onClick={() => void toggleRecording()} disabled={uploading === "voice"} className={`inline-flex min-h-10 items-center gap-2 text-[14px] transition-colors ${recording ? "text-red-200" : "text-white/70 hover:text-white"}`}>
                      {recording ? <><span className={styles.recDot} aria-hidden />Stop recording</> : <><Mic className="size-4" aria-hidden />Record</>}
                    </button>
                    <button type="button" onClick={() => voiceInput.current?.click()} disabled={Boolean(uploading) || Boolean(recording)} className={`${styles.link} inline-flex min-h-10 items-center gap-2 text-[14px]`}>
                      <Upload className="size-4" aria-hidden />Upload a file
                    </button>
                    {uploading === "voice" && <span className="inline-flex items-center gap-1.5 text-xs text-white/45"><Loader2 className="size-3.5 animate-spin" aria-hidden />Uploading</span>}
                  </div>
                )}
              </Question>

              <Question n={5} title="Copy a video" hint="A reel you like. The Director copies its hook, pacing, captions and look, never its words or people · optional">
                {reference ? (
                  <div className="max-w-[64ch]" data-testid="reel-reference">
                    <div className="flex items-center gap-3 text-[14px] text-gold-100">
                      <Film className="size-4 text-gold-200" aria-hidden />
                      <span className="min-w-0 truncate">{reference.name}</span>
                      <span className="shrink-0 font-mono text-[11px] text-white/40">{Math.round(reference.durationS)} s · {reference.cuts} cuts</span>
                      <button type="button" onClick={() => setReference(null)} className={`${styles.link} text-[13px]`}>Remove</button>
                    </div>
                    <dl className="mt-3 grid gap-1.5 border-l border-white/10 pl-4 text-[13px] leading-relaxed text-white/55">
                      {(["hook", "pacing", "look", "captions", "audio"] as const).map((k) => reference.notes[k] && (
                        <div key={k}><dt className="inline capitalize text-white/35">{k}: </dt><dd className="inline">{reference.notes[k]}</dd></div>
                      ))}
                    </dl>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                    <button type="button" onClick={() => referenceInput.current?.click()} disabled={Boolean(uploading) || Boolean(recording)} className={`${styles.link} inline-flex min-h-10 items-center gap-2 text-[14px]`}>
                      <Film className="size-4" aria-hidden />Add a video
                    </button>
                    {uploading === "reference" && <span className="inline-flex items-center gap-1.5 text-xs text-white/45"><Loader2 className="size-3.5 animate-spin" aria-hidden />Studying the video</span>}
                  </div>
                )}
              </Question>

              <Question n={6} title="What's the vibe?">
                <div className="flex flex-wrap gap-2">
                  {REEL_VIBES.map((v) => (
                    <button key={v} type="button" role="radio" aria-checked={vibe === v} onClick={() => setVibe(vibe === v ? null : v)} className={`${styles.pill} ${vibe === v ? styles.pillOn : ""}`}>{v}</button>
                  ))}
                </div>
              </Question>

              <input ref={imageInput} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={(e) => { void addImages(e.target.files); e.target.value = "" }} />
              <input ref={referenceInput} type="file" accept="video/mp4,video/quicktime,video/webm,.m4v" hidden onChange={(e) => { void addReference(e.target.files?.[0] ?? null); e.target.value = "" }} />
              <input ref={voiceInput} type="file" accept="audio/*,.m4a,.mp3,.wav,.webm" hidden onChange={(e) => { void setVoiceFile(e.target.files?.[0] ?? null); e.target.value = "" }} />

              <div className="mt-10 flex flex-wrap items-end justify-between gap-x-8 gap-y-5 border-t border-white/[0.07] pt-6">
                <dl className="space-y-3">
                  <div className="flex flex-wrap items-baseline gap-x-5 gap-y-2">
                    <dt className="w-16 font-mono text-[11px] uppercase tracking-[0.16em] text-white/35">Length</dt>
                    <dd className="flex flex-wrap items-baseline gap-x-5 gap-y-2">
                      {REEL_LENGTHS.map((n) => <Toggle key={n} on={lengthS === n} onClick={() => setLengthS(n)} disabled={Boolean(voice)}>{n}s</Toggle>)}
                      {voice && <span className="text-[12px] text-white/35">Set by your voice</span>}
                    </dd>
                  </div>
                </dl>
                <button type="button" data-reel-plan onClick={() => void runPlan()} disabled={!canPlan} className={`${styles.primary} ${styles.primaryLg}`}>
                  {planning ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
                  {planning ? (voice ? "Listening…" : "Directing…") : <>Direct my reel <ArrowRight className="size-4" aria-hidden /></>}
                </button>
              </div>

              {recent.length > 0 && (
                <div className="mt-14">
                  <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-white/35">Recent reels</p>
                  <ul className="mt-4 flex gap-3 overflow-x-auto pb-2">
                    {recent.map((r) => (
                      <li key={r.url} className="w-[96px] shrink-0">
                        <Link href={r.projectId ? `/dashboard/editor?project=${encodeURIComponent(r.projectId)}` : "#"} className="group block">
                          <video src={`${r.url}#t=0.5`} muted playsInline preload="metadata" className="aspect-[9/16] w-full rounded-lg bg-black object-cover opacity-80 transition-opacity duration-300 group-hover:opacity-100" onMouseEnter={(e) => void e.currentTarget.play().catch(() => {})} onMouseLeave={(e) => e.currentTarget.pause()} />
                          <span className="mt-1.5 block truncate text-[12px] text-white/50 transition-colors group-hover:text-white">{r.title}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {/* ── Plan ── */}
          {plan && step === "plan" && (
            <div className={styles.enter} data-testid="reel-plan">
              <p className="text-[13px] text-white/40">{REEL_FORMATS.find((f) => f.id === plan.format)?.label} · {plan.shots.length} shots · {Math.round(plan.total_s)} seconds</p>
              <h2 className={`${styles.display} mt-1.5 text-[28px] leading-[1.08] text-white sm:text-[44px]`}>{plan.title}</h2>

              <h3 className={styles.label}>Pick the hook</h3>
              <ol className="mt-3 divide-y divide-white/[0.07] border-y border-white/[0.07]" role="radiogroup" aria-label="Hooks">
                {plan.hooks.map((h, i) => (
                  <li key={i}>
                    <button type="button" role="radio" aria-checked={hookIndex === i} onClick={() => setHookIndex(i)} className={`${styles.hook} ${hookIndex === i ? styles.hookOn : ""}`}>
                      <span className="font-mono text-[11px] text-white/30">0{i + 1}</span>
                      <span className="min-w-0">
                        <span className={`${styles.display} block text-[22px] leading-snug sm:text-[26px]`}>{h.text}</span>
                        <span className="mt-1 block truncate text-[13px] text-white/35">{h.visual.replace(/,?\s*no text\.?$/i, "")}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ol>
              <label className="mt-3 flex items-center gap-2 text-white/40">
                <Pencil className="size-3.5 shrink-0" aria-hidden />
                <input value={plan.hooks[hookIndex]?.text ?? ""} onChange={(e) => editHook(hookIndex, e.target.value.slice(0, 60))} aria-label="Edit the chosen hook" className="min-w-0 flex-1 border-b border-transparent !bg-transparent shadow-none py-1 text-[14px] text-white/80 transition-colors hover:border-white/15 focus:border-gold-300/60 focus:outline-none" />
              </label>

              {castNeeded.length > 0 && (
                <>
                  <h3 className={styles.label}>Cast <span className="normal-case tracking-normal text-white/25">· one portrait each, so faces and clothes stay the same in every shot</span></h3>
                  <ul className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-4" data-testid="reel-cast">
                    {castNeeded.map((c) => {
                      const j = portraits[c.name.toLowerCase()] ?? IDLE
                      return (
                        <li key={c.name} className="min-w-0">
                          <div className={`${styles.frame} !aspect-[3/4]`}>
                            {j.status === "ready" && j.url
                              // eslint-disable-next-line @next/next/no-img-element
                              ? <img src={j.url} alt={`${c.name}'s portrait`} className={styles.fadeImg} onLoad={(e) => e.currentTarget.classList.add(styles.loaded)} />
                              : j.status === "working"
                                ? <span className={styles.shimmer} />
                                : j.status === "failed"
                                  ? <span className="absolute inset-0 grid place-items-center p-3 text-center text-[11px] leading-snug text-red-200/90">{j.error || "Didn't come through"}</span>
                                  : null}
                          </div>
                          <p className="mt-2 text-[14px] font-medium text-white">{c.name}</p>
                          <p className="line-clamp-3 text-[12px] leading-snug text-white/40" title={c.look}>{c.look}</p>
                          {j.status !== "idle" && (
                            <div className="mt-0.5 flex items-center justify-between text-[12px]">
                              <button type="button" disabled={j.status === "working"} onClick={() => void startPortrait(c.name)} className={`${styles.link} inline-flex min-h-9 items-center gap-1`} title="Make this portrait again (1 image)">
                                <RefreshCw className="size-3" aria-hidden />Redo
                              </button>
                              <label className={`${styles.link} inline-flex min-h-9 cursor-pointer items-center gap-1`}>
                                <Upload className="size-3" aria-hidden />Mine
                                <input type="file" accept="image/jpeg,image/png,image/webp" hidden disabled={j.status === "working"} onChange={(e) => { void replacePortrait(c.name, e.target.files?.[0] ?? null); e.target.value = "" }} />
                              </label>
                            </div>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                </>
              )}

              <h3 className={styles.label}>Shots <span className="normal-case tracking-normal text-white/25">· click any line to edit</span></h3>
              <ol className="mt-3 divide-y divide-white/[0.07] border-y border-white/[0.07]">
                {shots.map((s, i) => (
                  <li key={i} className="grid grid-cols-[32px_minmax(0,1fr)_auto] gap-3 py-3.5">
                    <span className="pt-0.5 font-mono text-[11px] tabular-nums text-white/30">{String(i + 1).padStart(2, "0")}</span>
                    <div className="min-w-0">
                      {i === 0
                        ? <p className="text-[15px] font-medium text-gold-100" title="The hook plays over this shot">{s.on_screen}</p>
                        : <input value={plan.shots[i].on_screen} onChange={(e) => editShot(i, { on_screen: e.target.value.slice(0, 60) })} placeholder="No on-screen text" aria-label={`Shot ${i + 1} on-screen text`} className="w-full !bg-transparent shadow-none text-[15px] font-medium text-white placeholder:font-normal placeholder:text-white/25 focus:outline-none" />}
                      <textarea value={plan.shots[i].visual} onChange={(e) => editShot(i, { visual: e.target.value.slice(0, 600) })} rows={1} aria-label={`Shot ${i + 1} visual`} disabled={i === 0 && plan.shots[0].image === null} className="mt-0.5 w-full resize-none !bg-transparent shadow-none text-[13px] leading-relaxed text-white/40 focus:text-white/75 focus:outline-none  [field-sizing:content]" />
                      {s.voiceover && <p className="mt-0.5 text-[13px] italic text-white/35">“{s.voiceover}”</p>}
                    </div>
                    <span className="pt-0.5 text-right font-mono text-[11px] tabular-nums text-white/35">
                      {s.duration_s.toFixed(1)}s
                      {s.image !== null && <span className="mt-1 block text-gold-300/70">img {s.image}</span>}
                    </span>
                  </li>
                ))}
              </ol>

              {!(planned?.voice && !planned.voice.ai) && plan.voiceover_script && (
                <section className="mt-2" data-testid="reel-voiceover">
                  <h3 className={styles.label}>Voiceover <span className="normal-case tracking-normal text-white/25">· read by an AI voice, with word-by-word captions</span></h3>
                  <div className="mt-3 flex flex-wrap items-center gap-2" role="radiogroup" aria-label="Voice">
                    {STUDIO_VOICES.map((v) => {
                      const on = planned?.voice?.ai === v.id || (!planned?.voice && narration.status === "working" && voiceId === v.id)
                      return (
                        <button key={v.id} type="button" role="radio" aria-checked={on} title={v.hint} disabled={narration.status === "working"}
                          onClick={() => { setVoiceId(v.id); void narrate(plan, v.id) }} className={`${styles.pill} ${on ? styles.pillOn : ""}`}>{v.label}</button>
                      )
                    })}
                    {narration.status === "working" && <span className="ml-1 inline-flex items-center gap-1.5 text-[13px] text-white/45"><Loader2 className="size-3.5 animate-spin" aria-hidden />Recording the voiceover…</span>}
                    {planned?.voice?.ai && narration.status !== "working" && (
                      <>
                        <audio controls src={planned.voice.url} className="h-8 max-w-[220px]" aria-label="Play the voiceover" />
                        <button type="button" onClick={dropNarration} className={`${styles.link} text-[13px]`}>No voiceover</button>
                      </>
                    )}
                  </div>
                  {narration.status === "failed" && <p role="alert" className="mt-2 text-[13px] text-red-200/85">{narration.error}</p>}
                  <p className="mt-3 max-w-[64ch] whitespace-pre-line border-l border-white/10 pl-4 text-[14px] leading-relaxed text-white/55">{plan.voiceover_script}</p>
                </section>
              )}
              {plan.warnings.length > 0 && <ul className="mt-4 space-y-1 text-[13px] text-amber-200/75">{plan.warnings.map((w) => <li key={w}>{w}</li>)}</ul>}

              {castNeeded.length > 0 && !castReady ? (
                <Footer note={<>Uses <b className="font-medium text-white">{castCount} image{castCount === 1 ? "" : "s"}</b> for the cast, then {usage.images} for the stills. Check each face before the stills are made.</>}>
                  <button key={actionKey} data-reel-action="cast" data-images={castCount} type="button" onClick={() => void makePortraits()} disabled={busy || !castCount} className={styles.primary}>
                    <ImagePlus className="size-4" aria-hidden />{castNeeded.some((c) => portraits[c.name.toLowerCase()]?.status === "working") ? "Making the cast…" : `Make the cast (${castCount})`}
                  </button>
                </Footer>
              ) : (
                <Footer note={<>Uses <b className="font-medium text-white">{usage.images} image{usage.images === 1 ? "" : "s"}</b> now{castNeeded.length ? ", each made with the cast's portraits" : ""}. Clips come after you approve the stills.</>}>
                  <button key={actionKey} data-reel-action="stills" data-images={usage.images} disabled={busy} type="button" onClick={() => void makeStills()} className={styles.primary}>
                    <ImagePlus className="size-4" aria-hidden />{usage.images ? `Make ${usage.images} stills` : "Use my images"}
                  </button>
                </Footer>
              )}
            </div>
          )}

          {/* ── Stills ── */}
          {plan && step === "stills" && (
            <div className={styles.enter} data-testid="reel-stills">
              <p className="text-[13px] tabular-nums text-white/40">{stillsDone} of {runs.length} ready</p>
              <h2 className={`${styles.display} mt-1.5 text-[28px] leading-[1.08] text-white sm:text-[44px]`}>Check each frame</h2>
              <p className="mt-2 max-w-[56ch] text-[15px] text-white/45">Tap a frame to see it with its text. Redo any you don&apos;t like, or swap in your own photo.</p>

              <ul className="mt-8 grid grid-cols-3 gap-3 sm:grid-cols-4 xl:grid-cols-5">
                {runs.map((r, i) => (
                  <li key={i}>
                    <button type="button" onClick={() => { setPreviewIndex(i); selectFrame(r.still.url ?? null); setRevision("") }} aria-label={`Preview shot ${i + 1}`} className={`${styles.frame} ${previewIndex === i ? styles.frameOn : ""}`}>
                      {r.still.status === "ready" && r.still.url
                        // eslint-disable-next-line @next/next/no-img-element
                        ? <img src={r.still.url} alt="" className={styles.fadeImg} onLoad={(e) => e.currentTarget.classList.add(styles.loaded)} />
                        : r.still.status === "working"
                          ? <span className={styles.shimmer} />
                          : r.still.status === "failed"
                            ? <span className="absolute inset-0 grid place-items-center p-3 text-center text-[11px] leading-snug text-red-200/90">{r.still.error || "Didn't come through"}</span>
                            : null}
                      <span className="absolute left-2 top-2 font-mono text-[10px] text-white/80 [text-shadow:0_1px_2px_#000]">{String(i + 1).padStart(2, "0")}</span>
                    </button>
                    <div className="mt-0.5 flex items-center justify-between text-[12px]">
                      <button type="button" disabled={r.still.status === "working"} onClick={() => void startStill(i)} className={`${styles.link} inline-flex min-h-9 items-center gap-1`} title={shots[i]?.image !== null ? "Use your image again" : "Make this still again (1 image)"}>
                        <RefreshCw className="size-3" aria-hidden />{shots[i]?.image !== null ? "Reset" : "Redo"}
                      </button>
                      <button type="button" disabled={r.still.status === "working"} onClick={() => { replaceIndex.current = i; replaceInput.current?.click() }} className={`${styles.link} inline-flex min-h-9 items-center gap-1`}>
                        <Upload className="size-3" aria-hidden />Mine
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
              {selectedFrame && selectedFrame === runs[previewIndex]?.still.url && runs[previewIndex]?.still.status === "ready" && (
                <div key={selectedFrame + previewIndex} className="my-4 grid gap-2">
                  <label htmlFor="shot-revision">Revise shot {previewIndex + 1}</label>
                  <textarea id="shot-revision" data-shot-revision={previewIndex + 1} value={revision} maxLength={500} disabled={busy} onChange={e => setRevision(e.target.value)} placeholder="Tell Visio “Revise this shot, make the note easier to read” or type here." />
                  <button key={actionKey} type="button" data-submit-revision disabled={busy || !revision.trim()} className={styles.primary} onClick={() => void reviseFrame(previewIndex)}>Revise frame · 1 image</button>
                </div>
              )}
              <input ref={replaceInput} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => { void replaceStill(e.target.files?.[0] ?? null); e.target.value = "" }} />

              <label className="mt-8 flex w-fit cursor-pointer items-center gap-3 text-[14px] text-white/70">
                <input type="checkbox" checked={captions} onChange={(e) => setCaptions(e.target.checked)} className="size-4 accent-[#d9c08a]" />
                Burn in the hook and captions
              </label>

              <Footer note={<>Animating uses <b className="font-medium text-white">{usage.clips} clips ({usage.videoUnits} video units)</b>. A clip that fails is retried free.</>}>
                <button key={actionKey} data-reel-action="clips" data-clips={usage.clips} data-units={usage.videoUnits} type="button" onClick={event => void animateAll(isVoiceAnimation(event.currentTarget))} disabled={busy || !stillsReady(runs)} className={styles.primary}>
                  <Wand2 className="size-4" aria-hidden />Approve & animate
                </button>
              </Footer>
            </div>
          )}

          {/* ── Reel ── */}
          {plan && step === "reel" && (
            <div className={styles.enter} data-testid="reel-build">
              <p className="text-[13px] tabular-nums text-white/40">
                {render.phase === "done" ? `${plan.title} · ${Math.round(plan.total_s)} seconds` : render.phase === "rendering" ? `${Math.round(render.progress ?? 0)}% · ${render.stage ?? "Exporting"}` : render.phase === "assembling" ? "Assembling" : `${clipsDone} of ${runs.length} clips`}
              </p>
              <h2 className={`${styles.display} mt-1.5 text-[28px] leading-[1.08] text-white sm:text-[44px]`}>
                {render.phase === "done" ? "Your reel is ready" : render.phase === "failed" ? "The reel stopped" : canExport ? "Ready to export" : "Building your reel"}
              </h2>

              <div className="mt-5 flex gap-1 sm:mt-8" aria-label="Shot progress">
                {runs.map((r, i) => (
                  <span key={i} title={`Shot ${i + 1}: ${r.clip.status === "working" ? ((r.clip.attempts ?? 1) > 1 ? "retrying" : "animating") : r.clip.status}`} className={`h-[3px] flex-1 transition-colors duration-500 ${r.clip.status === "ready" ? "bg-gold-200" : r.clip.status === "working" ? `${styles.pulse} bg-gold-300/40` : r.clip.status === "failed" ? "bg-red-400/70" : "bg-white/10"}`} />
                ))}
              </div>
              {render.phase === "rendering" && (
                <div className="mt-3 h-px bg-white/10" role="progressbar" aria-label="Export progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(render.progress ?? 0)}>
                  <span className="block h-px bg-gold-200 transition-[width] duration-500" style={{ width: `${Math.max(3, render.progress ?? 0)}%` }} />
                </div>
              )}

              {canExport && (
                <>
                  <div className="mt-6 grid grid-cols-3 gap-2">
                    {runs.map((run, i) => (
                      <video key={i} aria-label={`Clip ${i + 1}`} controls playsInline preload="none" poster={run.still.url ?? undefined} src={run.clip.url ?? undefined} className="aspect-[9/16] w-full rounded-lg" />
                    ))}
                  </div>
                  <Footer note="Export uses no additional image or video units.">
                    <button key={actionKey} data-reel-action="export" type="button" disabled={busy} onClick={() => void assemble()} className={styles.primary}>Export reel</button>
                  </Footer>
                </>
              )}
              {runs.some((r) => r.clip.status === "failed") && (
                <ul className="mt-6 space-y-2">
                  {runs.map((r, i) => r.clip.status === "failed" && (
                    <li key={i} className="flex flex-wrap items-center gap-3 border-l-2 border-red-400/60 pl-4 text-[14px] text-red-100">
                      Shot {i + 1}: {r.clip.error || "didn't come through"} · not charged
                      <button type="button" onClick={() => void startClip(i, 1)} className={`${styles.link} ml-auto`}>Try again</button>
                    </li>
                  ))}
                </ul>
              )}
              {render.phase === "failed" && (
                <p className="mt-6 flex flex-wrap items-center gap-3 border-l-2 border-red-400/60 pl-4 text-[14px] text-red-100">
                  {render.error}
                  <button key={actionKey} data-reel-action="export" disabled={busy} type="button" onClick={() => void retryExport()} className={`${styles.link} ml-auto`}>Export again</button>
                </p>
              )}

              {render.phase === "done" ? (
                <>
                  {/* Phones: the finished reel sits right under its title, not below the tips. */}
                  <div className="mt-6 lg:hidden">
                    <PhonePreview videoUrl={render.outputUrl ?? null} stillUrl={null} text={null} hook={false} empty={false} />
                  </div>
                  <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-3 lg:mt-8">
                    <button type="button" onClick={() => void download()} className={styles.primary}><Download className="size-4" aria-hidden />Download</button>
                    {render.projectId && <Link href={`/dashboard/editor?project=${encodeURIComponent(render.projectId)}`} className={`${styles.link} inline-flex min-h-10 items-center gap-2 text-[14px]`}><Pencil className="size-4" aria-hidden />Open in Editor</Link>}
                  </div>
                  <PostingChecklist voiced={Boolean(planned?.voice)} />
                </>
              ) : (
                working && <p className="mt-8 max-w-[56ch] text-[14px] text-white/40">You can leave this page. The reel keeps its place and carries on when you come back.</p>
              )}
            </div>
          )}
        </section>

        {/* ── The reel itself ── */}
        <aside className={`lg:sticky lg:top-20 ${render.phase === "done" && step === "reel" ? "hidden lg:block" : ""}`}>
          {step === "brief" ? <FormatSamples format={format} /> : <PhonePreview
            videoUrl={render.phase === "done" ? render.outputUrl ?? null : null}
            stillUrl={runs[previewIndex]?.still.url ?? null}
            text={previewText}
            hook={previewIndex === 0}
            empty={!plan}
          />}
          {plan && runs.length > 1 && render.phase !== "done" && (
            <div className="mt-2 flex justify-center gap-1">
              {runs.map((_, i) => <button key={i} type="button" onClick={() => setPreviewIndex(i)} aria-label={`Show shot ${i + 1}`} className="group grid h-8 place-items-center"><span className={`h-[3px] rounded-full transition-all duration-300 ${previewIndex === i ? "w-6 bg-gold-200" : "w-2 bg-white/20 group-hover:bg-white/45"}`} /></button>)}
            </div>
          )}
        </aside>
      </div>
    </div>
  )
}



function Toggle({ on, onClick, children, title, disabled }: { on: boolean; onClick: () => void; children: React.ReactNode; title?: string; disabled?: boolean }) {
  return (
    <button type="button" role="radio" aria-checked={on} onClick={onClick} title={title} disabled={disabled}
      className={`relative inline-flex min-h-10 items-end pb-1.5 text-[14px] transition-colors duration-200 disabled:cursor-not-allowed disabled:opacity-35 ${on ? "text-gold-100" : "text-white/50 hover:text-white"}`}>
      {children}
      <span className={`absolute inset-x-0 -bottom-px h-px origin-left bg-gold-200 transition-transform duration-300 ${on ? "scale-x-100" : "scale-x-0"}`} aria-hidden />
    </button>
  )
}

function Question({ n, title, hint, children }: { n: number; title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="mt-9 grid grid-cols-[28px_minmax(0,1fr)] gap-x-3">
      <span className="pt-1 font-mono text-[11px] tabular-nums text-gold-300/70">0{n}</span>
      <div className="min-w-0">
        <h3 className="text-[17px] font-medium text-white">{title}</h3>
        {hint && <p className="mt-0.5 text-[13px] text-white/35">{hint}</p>}
        <div className="mt-3.5">{children}</div>
      </div>
    </section>
  )
}

/** Before a plan exists: three sample reels for the chosen format, fanned like a hand of cards. */
const SAMPLES: Record<ReelFormat, { hook: string; line: string; tone: string }[]> = {
  auto: [
    { hook: "Nobody tells you this", line: "Wait for the last one", tone: "#1c1a16" },
    { hook: "3 things I wish I knew", line: "Number 2 changed everything", tone: "#141a1c" },
    { hook: "Watch this before you buy", line: "Here's the catch", tone: "#1a1416" },
  ],
  micro_drama: [
    { hook: "She wasn't supposed to see that", line: "Who sent this?", tone: "#1a1214" },
    { hook: "He lied about the ring", line: "I know what you did", tone: "#1c1416" },
    { hook: "The call came at 3am", line: "Don't open the door", tone: "#12141c" },
  ],
  short_film: [
    { hook: "The last lighthouse", line: "Coming soon", tone: "#10161c" },
    { hook: "Some doors stay closed", line: "This winter", tone: "#161216" },
    { hook: "One city. One night.", line: "Nobody sleeps", tone: "#14141a" },
  ],
  brand_film: [
    { hook: "Made slowly, on purpose", line: "Since day one", tone: "#1c1914" },
    { hook: "For the early risers", line: "This is for you", tone: "#181a16" },
    { hook: "Every stitch, by hand", line: "Worth the wait", tone: "#1a1612" },
  ],
  explainer: [
    { hook: "How compound interest works", line: "Step 1: start small", tone: "#121a1a" },
    { hook: "Why bread rises", line: "It's the yeast", tone: "#1a1812" },
    { hook: "Fix a slow laptop", line: "Step 2: clear startup", tone: "#14161c" },
  ],
  real_estate: [
    { hook: "Sea views from every room", line: "3 bed · 2 bath", tone: "#121a1c" },
    { hook: "The loft you've been waiting for", line: "Open-plan kitchen", tone: "#1a1814" },
    { hook: "A garden made for summers", line: "South-facing", tone: "#141a14" },
  ],
  travel: [
    { hook: "Kyoto before the crowds", line: "Go at 6am", tone: "#1a1416" },
    { hook: "48 hours in Lisbon", line: "Eat here first", tone: "#1c1a14" },
    { hook: "The quietest beach in Bali", line: "Worth the hike", tone: "#121a1a" },
  ],
  toy_world: [
    { hook: "A giant woke up in our town", line: "Then he looked at me", tone: "#13243a" },
    { hook: "My town has a secret basement", line: "Nobody goes down there", tone: "#2a1a12" },
    { hook: "We hid from the storm", line: "It wasn't a storm", tone: "#16202e" },
  ],
  cartoon: [
    { hook: "The cat who hated Mondays", line: "Until today", tone: "#2a1c12" },
    { hook: "Grandma's robot learned to bake", line: "It went too far", tone: "#1c2418" },
    { hook: "The smallest dragon in class", line: "Everyone laughed. Once.", tone: "#24161c" },
  ],
  anime: [
    { hook: "She had one last chance", line: "And she took it", tone: "#141c2c" },
    { hook: "The train left without him", line: "So he ran", tone: "#1c1424" },
    { hook: "They said I'd never fly", line: "Watch me", tone: "#121e26" },
  ],
  faceless_story: [
    { hook: "The town that vanished overnight", line: "Nobody saw it coming", tone: "#14181c" },
    { hook: "She found a letter from 1962", line: "Then she read the last line", tone: "#1c1814" },
    { hook: "Why Tokyo trains are never late", line: "It started with one rule", tone: "#161a16" },
  ],
  top_n: [
    { hook: "5 habits of calm people", line: "1. They leave early", tone: "#1a1814" },
    { hook: "3 coffee mistakes", line: "Mistake 1: boiling water", tone: "#1c1612" },
    { hook: "Top 4 hidden beaches", line: "4. Praia da Marinha", tone: "#121a1c" },
  ],
  product_demo: [
    { hook: "Still drinking cold coffee?", line: "Hot for 6 hours", tone: "#1c1814" },
    { hook: "This bag fits everything", line: "Even a 16-inch laptop", tone: "#14161c" },
    { hook: "Your desk, but calmer", line: "Link in bio", tone: "#161c18" },
  ],
  slideshow: [
    { hook: "Lisbon in 30 seconds", line: "Day 1", tone: "#1c1a14" },
    { hook: "Our first year", line: "January", tone: "#1a1418" },
    { hook: "Before the renovation", line: "Week 3", tone: "#141a18" },
  ],
}

/** A real still for each example reel, made with the same image model the reels use. */
/**
 * A genre card's picture that moves: a short muted loop over the still. It plays on hover with a mouse and,
 * on touch screens, while the card is in view; with reduced motion it stays a still.
 */
function GenreMotion({ format }: { format: ReelFormat }) {
  const ref = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const video = ref.current
    const card = video?.closest("button")
    if (!video || !card) return
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return
    const play = () => { video.play().catch(() => {}) }
    const stop = () => { video.pause() }
    if (window.matchMedia("(hover: hover)").matches) {
      card.addEventListener("pointerenter", play)
      card.addEventListener("pointerleave", stop)
      card.addEventListener("focus", play)
      card.addEventListener("blur", stop)
      return () => {
        card.removeEventListener("pointerenter", play)
        card.removeEventListener("pointerleave", stop)
        card.removeEventListener("focus", play)
        card.removeEventListener("blur", stop)
        stop()
      }
    }
    const seen = new IntersectionObserver(([entry]) => { if (entry.intersectionRatio >= 0.6) play(); else stop() }, { threshold: [0, 0.6] })
    seen.observe(card)
    return () => { seen.disconnect(); stop() }
  }, [])
  return (
    <video
      ref={ref}
      src={genreMotionSrc(format)}
      poster={sampleSrc(format, 1)}
      muted
      loop
      playsInline
      preload="none"
      aria-hidden
      tabIndex={-1}
      className={styles.genreImg}
    />
  )
}

function genreMotionSrc(format: ReelFormat) {
  return `/reels/motion/${format}.mp4`
}

const REEL_KEY = /^reel-[a-z0-9-]{8,60}$/
function newReelKey() {
  return `reel-${crypto.randomUUID()}`
}

function sampleSrc(format: ReelFormat, i: number) {
  return `/reels/samples/${format}-${i}.jpg`
}

function FormatSamples({ format }: { format: ReelFormat }) {
  const samples = SAMPLES[format]
  const [front, setFront] = useState(1)
  const order = [(front + 2) % 3, front, (front + 1) % 3]
  return (
    <div className="mx-auto w-full max-w-[340px] select-none">
      <div className={styles.fan} aria-label="Example reels for this format">
        {order.map((idx, pos) => {
          const s = samples[idx]
          return (
            <button key={`${format}-${idx}`} type="button" onClick={() => setFront(idx)} aria-label={`Example: ${s.hook}`}
              className={`${styles.fanCard} ${pos === 0 ? styles.fanLeft : pos === 2 ? styles.fanRight : styles.fanFront}`} style={{ background: s.tone }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={sampleSrc(format, idx)} alt="" decoding="async" className="absolute inset-0 size-full object-cover" />
              <span className="absolute inset-0 bg-black/25" aria-hidden />
              <span className="absolute left-3 top-3 font-mono text-[9px] uppercase tracking-[0.16em] text-white/45">Example</span>
              <span className="absolute inset-x-[14%] top-[17%] text-center text-[7.5cqw] font-extrabold leading-tight text-white [text-shadow:0_2px_6px_#000]">{s.hook}</span>
              <span className="absolute inset-x-[14%] bottom-[34%] text-center text-[6cqw] font-extrabold leading-tight text-[#ffe100] [text-shadow:0_2px_6px_#000]">{s.line}</span>
            </button>
          )
        })}
      </div>
      <p className="mt-5 text-center text-[13px] text-white/40">{REEL_FORMATS.find((f) => f.id === format)?.hint}</p>
    </div>
  )
}

function Footer({ note, children }: { note: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="mt-10 flex flex-wrap items-center justify-between gap-4 border-t border-white/[0.07] pt-6">
      <p className="max-w-[52ch] text-[14px] text-white/45">{note}</p>
      {children}
    </div>
  )
}

/** The reel at phone size, with the platforms' safe zone: text stays where the apps never cover it. */
function PhonePreview({ videoUrl, stillUrl, text, hook, empty }: { videoUrl: string | null; stillUrl: string | null; text: string | null; hook: boolean; empty: boolean }) {
  const [zones, setZones] = useState(false)
  return (
    <div className="mx-auto w-full max-w-[320px]">
      <div className={styles.phone}>
        {videoUrl ? (
          <video src={videoUrl} controls playsInline loop autoPlay muted className="size-full object-cover" />
        ) : stillUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={stillUrl} src={stillUrl} alt="" className={styles.fadeImg} onLoad={(e) => e.currentTarget.classList.add(styles.loaded)} />
        ) : (
          <div className="grid size-full place-items-center p-10 text-center">
            <p className={`${styles.display} text-[20px] leading-snug text-white/30`}>{empty ? "Your reel plays here." : "Frames appear here as they finish."}</p>
          </div>
        )}
        {!videoUrl && text && (
          <p className={`absolute inset-x-[18%] text-center font-extrabold leading-tight [text-shadow:0_0_6px_#000,0_2px_3px_#000] ${hook ? "top-[17%] text-[8cqw] text-white" : "bottom-[36%] text-[6.5cqw] text-[#ffe100]"}`}>{text}</p>
        )}
        {zones && (
          <div aria-hidden className="pointer-events-none absolute border border-dashed border-gold-200/70" style={{ left: `${(65 / 1080) * 100}%`, right: `${(190 / 1080) * 100}%`, top: `${(290 / 1920) * 100}%`, bottom: `${(670 / 1920) * 100}%` }} />
        )}
      </div>
      <button type="button" onClick={() => setZones((z) => !z)} aria-pressed={zones} className={`${styles.link} mx-auto mt-3 block text-[12px]`}>{zones ? "Hide" : "Show"} safe zone</button>
    </div>
  )
}

function PostingChecklist({ voiced }: { voiced: boolean }) {
  const items = [
    "Turn on the AI label when you post: “AI-generated content” on TikTok, “Altered or synthetic content” on YouTube, the AI info label on Instagram.",
    "Add the trending sound inside TikTok or Instagram, not before. Music baked into a file gets muted or claimed.",
    voiced ? "Keep that sound low under your voice so the captions still match what people hear." : "No voice? Pick a sound in the app that matches the cuts.",
    "Repeat the hook in your caption, and post when your audience is online.",
  ]
  return (
    <div className="mt-12">
      <h3 className="font-mono text-[11px] uppercase tracking-[0.16em] text-white/35">Before you post</h3>
      <ol className="mt-3 divide-y divide-white/[0.07] border-y border-white/[0.07]">
        {items.map((t, i) => (
          <li key={t} className="grid grid-cols-[32px_minmax(0,1fr)] py-3 text-[14px] leading-relaxed text-white/60">
            <span className="font-mono text-[11px] text-gold-300/70">0{i + 1}</span>{t}
          </li>
        ))}
      </ol>
    </div>
  )
}
