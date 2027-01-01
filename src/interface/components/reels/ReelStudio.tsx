"use client"

import { SIMPLE_STUDIO } from "@/core/config/studio-navigation"
import { StudioOptions } from "@/interface/components/layout/StudioOptions"
import { useVisioDraft } from "@/interface/components/visio/handoff"
import { VisualReview } from "@/interface/components/visio/VisualReview"
import { Audition } from "../voice/VoiceStudio"
import { useMyVoices, type VoiceId } from "../voice/use-my-voices"
import { VideoModelPicker } from "../video-model/VideoModelPicker"
import { useVideoModel } from "../video-model/use-video-model"
import { VISIO_ENABLED } from "@/core/config/feature-flags"
import { useReviewQueue } from "./ReviewQueue"
import { reviewOrder, routeShot, shotChecks } from "@/core/services/visio/production"
import Link from "next/link"
import { isVoiceAnimation, reelDrivers, type ReelDriver } from "../visio/reel-steps"
import { getCreativeMemory, rememberCastMember, rememberPreference, type MemoryView } from "@/core/actions/creative-memory"
import { announceMemory } from "../visio/memory-events"
import { castKey } from "@/core/services/visio/memory"
import { useStoredValue } from "@/interface/hooks/use-stored-value"
import { ratings } from "@/core/services/visio/outcomes"
import { startVisioBudget } from "@/core/actions/visio-jobs"
import { repairCost, repairPlan, type Repair } from "@/core/services/visio/repair"
import { RepairPanel } from "./RepairPanel"
import { ClipCheck } from "./ClipCheck"
import { replacementFailure } from "./reel-flow"
import { reelAdvice, reelJobPlan, reviewStop, type ReelJobState } from "@/core/services/visio/job"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { normalizeReferenceImage } from "../fast-video/normalize-image"
import { removeFromLibrary, uploadToLibrary, type UploadProgress } from "../fast-video/upload-reference"
import { MentionTextarea, type MentionReference } from "../fast-video/MentionTextarea"
import { ReelImages, IMAGE_ACCEPT } from "./ReelImages"
import { useReelImages, type ImageUploader, type Upload as ReelUpload } from "./use-reel-images"
import { STUDIO_VOICES, STUDIO_VOICE_IDS, type StudioVoiceId } from "@/core/config/voices"
import { planReel, assembleReel, narrateReel, type PlannedReel } from "@/core/actions/reels"
import { startQuickImage, pollQuickImage } from "@/core/actions/quick-image"
import { generateFastVideo, pollFastVideoStatus } from "@/core/actions/fast-video"
import { getExportDownloadLink, getLatestRenderJob } from "@/core/actions/timeline"
import { clipPrompt, portraitPrompt, revisionPrompt, shotCast, stillPrompt, type ReelPlan } from "@/core/services/reels/director"
import {
  MAX_BRIEF_CHARS, MAX_IMAGE_BYTES, MAX_REEL_IMAGES, MAX_VOICE_BYTES, MAX_VOICE_SEC, REEL_FORMATS, REEL_LENGTHS, REEL_VIBES, fitShotDurations,
  VOICE_EXTS, MAX_REFERENCE_VIDEO_BYTES, REFERENCE_VIDEO_EXTS, allowedExt, imageTag, imageTagProblem, retagBrief, type ReelFormat, type ReelLength,
} from "@/core/config/reels"
import type { ReelReference } from "@/core/services/reels/reference-video"
import {
  IDLE, REEL_STEPS, STEP_NAMES, castToPortray, clipsReady, effectiveShots, portraitsReady, sanitizePortraits, sanitizeRuns, shouldRetryClip, shownStep, stepBefore, stepFor, stillsReady, usageFor,
  type Job, type ReelStep, type ShotRun,
} from "./reel-flow"
import {
  ArrowRight, Download, Film, ImagePlus, Loader2, Mic, Pencil, RefreshCw, Upload, Wand2, X,
} from "@/interface/components/ui/icons"
import { useStepBack } from "../layout/step-back"
import { WorkspaceHeading } from "../layout/WorkspaceHeading"
import styles from "./reels.module.css"

/**
 * Reels (Phase 1): one brief (words, images, a voice note) becomes a finished vertical reel.
 * Brief → the Director's plan (three hooks + shots) → one still per shot to approve → each still
 * animated → assembled with the voice, hook and safe-zone captions → exported. Stills and clips use
 * Quick video's own generation, so they are held while they run and given back if they fail.
 */

type Render = { phase: "idle" | "assembling" | "rendering" | "done" | "failed"; projectId?: string; timelineId?: string; progress?: number; stage?: string | null; outputUrl?: string | null; /** What it was put together from. */ from?: string; error?: string | null }
type Recent = { title: string; url: string; projectId: string; at: string }

const STORE = "visiowave.reels.current"
const RECENT = "visiowave.reels.recent"
const TICK_MS = 4000

const EXAMPLES = [
  "3 mistakes everyone makes with their morning coffee, funny and fast",
  "A cozy rainy-day bookshop in Lisbon, calm voiceover about slowing down",
  "Our handmade ceramic mug: why it keeps coffee hot longer, with a call to action",
]

/** A voice note or video: straight to the creator's own reels folder. */
async function uploadToReels(file: File, exts: readonly string[], maxBytes: number, label: string, onProgress?: UploadProgress): Promise<ReelUpload> {
  const ext = allowedExt(file, exts)
  if (!ext) throw new Error(`Use ${label}.`)
  if (file.size > maxBytes) throw new Error(`That file is too large (max ${Math.round(maxBytes / 1024 / 1024)} MB).`)
  return { ...(await uploadToLibrary(file, { name: `reels/${crypto.randomUUID()}`, ext, onProgress })), name: file.name }
}

/** Any photo a phone or computer has: read by its contents, turned into JPG and made smaller if needed. */
const uploadPicture: ImageUploader = async (picked, onProgress, signal) => {
  if (picked.size > MAX_IMAGE_BYTES) throw new Error(`This picture is over ${MAX_IMAGE_BYTES / 1024 / 1024} MB. Try a smaller one.`)
  const file = await normalizeReferenceImage(picked)
  return { ...(await uploadToLibrary(file, { name: `reels/${crypto.randomUUID()}`, ext: file.type === "image/png" ? "png" : "jpg", onProgress, signal, isPrivate: true })), name: picked.name }
}

function readStore<T>(key: string): T | null {
  try { const raw = localStorage.getItem(key); return raw ? (JSON.parse(raw) as T) : null } catch { return null }
}

function StillPreview({url, label}: {url: string; label: string}) {
  const [failed, setFailed] = useState(false)
  if (failed) return <span role="img" aria-label={label + " unavailable"} className="text-xs">Preview unavailable</span>
  const proxy = url.startsWith("https://tempfile.aiquickdraw.com/") || (process.env.NEXT_PUBLIC_SUPABASE_URL && url.startsWith(process.env.NEXT_PUBLIC_SUPABASE_URL + "/"))
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={proxy ? "/api/media/proxy?url=" + encodeURIComponent(url) : url} alt={label} onError={() => setFailed(true)} className="absolute inset-0 size-full object-cover" />
}

/** Every reel clip brings one approved picture to life for five seconds. */
const REEL_CLIP = { seconds: 5, exactFrame: true }

export function ReelStudio({ userId, uploadImage = uploadPicture }: { userId?:string; uploadImage?: ImageUploader } = {}) {
  // ── Brief ──
  const [brief, setBrief] = useState("")
  const [format, setFormat] = useState<ReelFormat>("auto")
  const [lengthS, setLengthS] = useState<ReelLength>(30)
  const [vibe, setVibe] = useState<string | null>(null)
  const [images, setImages] = useState<ReelUpload[]>([])
  /** The creator ticked that they may use these pictures. */
  const [rights, setRights] = useState(false)
  const pictures = useReelImages({ count: images.length, add: (image) => setImages((prev) => [...prev, image]), upload: uploadImage })
  /** Problems with one question, shown beside it: the top of the page is out of sight from there. */
  const [notes, setNotes] = useState<{ voice?: string; reference?: string }>({})
  const [progress, setProgress] = useState(0)
  const [dropping, setDropping] = useState(false)
  const alertRef = useRef<HTMLParagraphElement>(null)
  const [voice, setVoice] = useState<ReelUpload | null>(null)
  /** A video whose format the Director copies, once studied. */
  const [reference, setReference] = useState<(ReelReference & { name: string }) | null>(null)
  const referenceInput = useRef<HTMLInputElement>(null)
  const [uploadingFile, setUploading] = useState<"voice" | "reference" | null>(null)
  const uploading = uploadingFile ?? (pictures.busy ? "images" : null)
  const [recording, setRecording] = useState<{ startedAt: number } | null>(null)
  const recorder = useRef<MediaRecorder | null>(null)
  const voiceInput = useRef<HTMLInputElement>(null)
  const replaceInput = useRef<HTMLInputElement>(null)
  const replaceIndex = useRef<number | null>(null)

  // ── Plan and production ──
  const [planned, setPlanned] = useState<PlannedReel | null>(null)
  const [plan, setPlan] = useState<ReelPlan | null>(null)
  /** One key for every clip of this reel, so the beta daily cap counts the reel once. */
  const [autoCheck, setAutoCheck] = useState(false)
  const [repairing,setRepairing]=useState(false)
  const [review, setReview] = useState(false)
  const [reviewBeforeExport, setReviewBeforeExport] = useState(false)
  const [reelKey, setReelKey] = useState<string | null>(null)
  const [hookIndex, setHookIndex] = useState(0)
  const [planning, setPlanning] = useState(false)
  const [runs, setRuns] = useState<ShotRun[]>([])
  /** The cast's reference portraits, keyed by lower-case name. */
  const [portraits, setPortraits] = useState<Record<string, Job>>({})
  /** The AI voiceover for a reel without a voice note. */
  const [voiceId, setVoiceId] = useState<VoiceId>("stefanie")
  const myVoices = useMyVoices()
  const voiceOptions = [...STUDIO_VOICES, ...myVoices.voices.map((v) => ({ id: v.id, label: v.name, hint: v.description }))]
  const voiceLabel = (id: string | undefined) => voiceOptions.find((v) => v.id === id)?.label ?? "Your voice"
  const [narration, setNarration] = useState<{ status: "idle" | "working" | "failed"; error?: string }>({ status: "idle" })
  const [render, setRender] = useState<Render>({ phase: "idle" })
  const [captions, setCaptions] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [recent, setRecent] = useState<Recent[]>([])
  const [loaded, setLoaded] = useState(false)
  const [previewIndex, setPreviewIndex] = useState(0)
  /** What Visio remembers (cast and voice), and a job handed to Visio with its unit limit. */
  const [memory, setMemory] = useState<MemoryView | null>(null)
  const [remembering, setRemembering] = useState<string | null>(null)
  const [job, setJob] = useState<{ budget: string; max: number; status: "running" | "done" | "stopped"; note?: string } | null>(null)
  const memoryRef = useRef(memory); memoryRef.current = memory
  /** Every image and clip started while a job runs counts against its budget on the server. */
  const budgetRef = useRef<string | null>(null); budgetRef.current = job?.status === "running" ? job.budget : null
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const jobKicked = useRef<string | null>(null)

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
  /** How far the reel is, and the earlier step they went back to, if any. Going back changes nothing by itself. */
  const reached = stepFor({ planned: Boolean(plan), runs, assembling: render.phase !== "idle" })
  const [peek, setPeek] = useState<ReelStep | null>(null)
  const step = shownStep(reached, peek), earlier = step !== reached
  const before = stepBefore(step)
  useStepBack(loaded && before ? { to: STEP_NAMES[before], off: planning || repairing, go: () => setPeek(before) } : null)
  /** Everything the finished video shows, so a change after it can be told. */
  const madeFrom = useMemo(() => JSON.stringify([shots.map((s) => [s.on_screen, s.duration_s]), captions, planned?.voice?.path ?? null, runs.map((r) => r.clip.url)]), [shots, captions, planned?.voice?.path, runs])
  const madeFromRef = useRef(madeFrom); madeFromRef.current = madeFrom

  // ── Keep the reel across visits ──
  useEffect(() => {
    const saved = readStore<Record<string, unknown>>(STORE)
    if (saved) {
      if (typeof saved.brief === "string") setBrief(saved.brief)
      if (REEL_FORMATS.some((f) => f.id === saved.format)) setFormat(saved.format as ReelFormat)
      if (REEL_LENGTHS.includes(saved.lengthS as ReelLength)) setLengthS(saved.lengthS as ReelLength)
      if (typeof saved.vibe === "string") setVibe(saved.vibe)
      if (Array.isArray(saved.images)) setImages((saved.images as ReelUpload[]).slice(0, MAX_REEL_IMAGES))
      setRights(saved.rights === true)
      if (saved.voice && typeof saved.voice === "object") setVoice(saved.voice as ReelUpload)
      if (saved.reference && typeof saved.reference === "object" && typeof (saved.reference as ReelReference).path === "string") setReference(saved.reference as ReelReference & { name: string })
      if (saved.planned && saved.plan) {
        setPlanned(saved.planned as PlannedReel); setPlan(saved.plan as ReelPlan)
        setReview(saved.review === true)
        setReviewBeforeExport(saved.reviewBeforeExport === true)
        setReelKey(typeof saved.reelKey === "string" && REEL_KEY.test(saved.reelKey) ? saved.reelKey : newReelKey())
      }
      if (typeof saved.hookIndex === "number") setHookIndex(Math.min(2, Math.max(0, saved.hookIndex)))
      setRuns(sanitizeRuns(saved.runs))
      setPortraits(sanitizePortraits(saved.portraits))
      const r = saved.render as Render | undefined
      if (r && ["rendering", "done", "failed"].includes(r.phase) && r.timelineId) setRender(r)
      if (typeof saved.captions === "boolean") setCaptions(saved.captions)
      // A job Visio was running carries on after a reload; the server still holds its budget.
      const j = saved.job as { budget?: unknown; max?: unknown; status?: unknown } | undefined
      if (saved.planned && saved.plan && j && typeof j.budget === "string" && /^[0-9a-f-]{36}$/i.test(j.budget) && Number.isInteger(j.max) && j.status === "running") {
        setJob({ budget: j.budget, max: j.max as number, status: "running" })
      }
    }
    setRecent(readStore<Recent[]>(RECENT) ?? [])
    setLoaded(true)
    void getCreativeMemory().then((r) => {
      if (!r.data) return
      setMemory(r.data)
      const v = r.data.voice
      if (v && (STUDIO_VOICE_IDS as readonly string[]).includes(v)) setVoiceId(v as StudioVoiceId)
      // A saved reel keeps its own caption setting; a new one starts with the remembered one.
      if (r.data.captions !== null && typeof saved?.captions !== "boolean") setCaptions(r.data.captions)
    }, () => {})
  }, [])

  useEffect(() => {
    if (!loaded) return
    try {
      localStorage.setItem(STORE, JSON.stringify({ brief, format, lengthS, vibe, images, rights, voice, reference, planned, plan, reelKey, review, reviewBeforeExport, hookIndex, runs, portraits, captions, render: render.phase === "assembling" ? { phase: "idle" } : render, job: job?.status === "running" ? { budget: job.budget, max: job.max, status: "running" } : null }))
    } catch { /* storage full: the reel still works this visit */ }
  }, [loaded, brief, format, lengthS, vibe, images, rights, voice, reference, planned, plan, reelKey, review, reviewBeforeExport, hookIndex, runs, portraits, captions, render, job])

  // The message sits at the top; whoever pressed a button further down must see it.
  useEffect(() => { if (error) alertRef.current?.scrollIntoView({ block: "center" }) }, [error])

  // A file dropped beside the box must never make the browser leave the page and lose the reel.
  useEffect(() => {
    const hold = (e: DragEvent) => { if (e.dataTransfer?.types.includes("Files")) e.preventDefault() }
    window.addEventListener("dragover", hold); window.addEventListener("drop", hold)
    return () => { window.removeEventListener("dragover", hold); window.removeEventListener("drop", hold) }
  }, [])

  const mentions = useMemo<MentionReference[]>(() => images.map((image, i) => ({
    id: String(i + 1), name: image.name, mediaType: "image", role: "", label: imageTag(i), previewUrl: image.url, title: `Image ${i + 1}`, detail: image.name,
  })), [images])

  const patchRun = useCallback((i: number, part: "still" | "clip", job: Partial<Job>) => {
    setRuns((prev) => prev.map((r, k) => (k === i ? { ...r, [part]: { ...r[part], ...job } } : r)))
  }, [])

  // ── Uploads and voice ──
  function removeImage(index: number) {
    const gone = images[index]
    if (!gone) return
    setImages((prev) => prev.filter((x) => x.path !== gone.path))
    if (images.length === 1) setRights(false)
    const next = retagBrief(brief, index)
    setBrief(next.brief)
    pictures.setNote(next.dropped ? `Your brief named Image ${index + 1}, so that tag was taken out. Check it still reads well.` : null)
    // A planned reel may still show this picture in a finished still, so only an unused one is deleted.
    if (!gone.used) void removeFromLibrary(gone)
  }

  /** Files dropped anywhere on the brief go to the question they answer. */
  function dropFiles(files: File[]) {
    const video = files.find((f) => allowedExt(f, REFERENCE_VIDEO_EXTS) && !f.type.startsWith("audio/"))
    const sound = files.find((f) => f !== video && allowedExt(f, VOICE_EXTS))
    pictures.addFiles(files.filter((f) => f !== video && f !== sound))
    if (uploadingFile || recording) return
    if (video && !reference) void addReference(video)
    else if (sound && !voice) void setVoiceFile(sound)
  }

  async function setVoiceFile(file: File | null) {
    if (!file) return
    setNotes((n) => ({ ...n, voice: undefined })); setProgress(0); setUploading("voice")
    try { setVoice(await uploadToReels(file, VOICE_EXTS, MAX_VOICE_BYTES, "an MP3, M4A, WAV or WebM voice note", setProgress)) }
    catch (e) { const voice = e instanceof Error ? e.message : "The upload didn't finish."; setNotes((n) => ({ ...n, voice })) }
    finally { setUploading(null) }
  }

  async function addReference(file: File | null) {
    if (!file) return
    setNotes((n) => ({ ...n, reference: undefined })); setProgress(0); setUploading("reference")
    try {
      const up = await uploadToReels(file, REFERENCE_VIDEO_EXTS, MAX_REFERENCE_VIDEO_BYTES, "an MP4, MOV or WebM video", setProgress)
      const res = await fetch("/api/reels/reference", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path: up.path }) })
      const json = (await res.json().catch(() => ({}))) as { reference?: ReelReference; error?: string }
      if (!res.ok || !json.reference) throw new Error(json.error || "The video couldn't be studied. Try again.")
      setReference({ ...json.reference, name: file.name })
    } catch (e) { const reference = e instanceof Error ? e.message : "The video couldn't be added."; setNotes((n) => ({ ...n, reference })) } finally { setUploading(null) }
  }

  async function toggleRecording() {
    if (recording) { recorder.current?.stop(); return }
    setNotes((n) => ({ ...n, voice: undefined }))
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
      setNotes((n) => ({ ...n, voice: "The microphone isn't available. Allow it in your browser, or upload a voice note instead." }))
    }
  }

  // ── Plan ──
  async function runPlan() {
    if (images.length && !rights) {
      pictures.setNote("Please confirm you have permission to use these pictures.")
      document.querySelector<HTMLElement>("[data-reel-rights]")?.focus()
      return
    }
    const tag = imageTagProblem(brief, images.length)
    if (tag) { setError(tag); alertRef.current?.scrollIntoView({ block: "center" }); return }
    pictures.setNote(null); setError(null); setPlanning(true)
    const remembered = (memoryRef.current?.cast ?? []).map((c) => ({ name: c.name, look: c.look }))
    const result = await planReel({ brief, format, lengthS, vibe, imagePaths: images.map((i) => i.path), imageRights: rights, voicePath: voice?.path ?? null, reference: reference ? { path: reference.path, durationS: reference.durationS, cuts: reference.cuts, cutRate: reference.cutRate, notes: reference.notes } : null, remembered }).catch(() => ({ error: "Couldn't reach the Director. Check your connection and try again." }))
    setPlanning(false)
    if (!("data" in result) || !result.data) { setError(result.error ?? "The Director couldn't plan this reel."); return }
    if (images.length) setImages((prev) => prev.map((i) => ({ ...i, used: true })))
    // Remembered cast keep their look and portrait, so they look the same as last time and cost nothing.
    const kept = memoryRef.current?.cast ?? []
    const reused = (result.data.plan.cast ?? []).flatMap((c) => { const m = kept.find((k) => castKey(k.name) === castKey(c.name)); return m ? [{ name: c.name, m }] : [] })
    const fresh = reused.length ? { ...result.data.plan, cast: result.data.plan.cast.map((c) => { const r = reused.find((x) => x.name === c.name); return r ? { ...c, look: r.m.look } : c }) } : result.data.plan
    qa.arm([]); setAutoCheck(false)
    setPlanned({ ...result.data, plan: fresh }); setPlan(fresh); setReelKey(newReelKey()); setReviewBeforeExport(false); setHookIndex(0); setJob(null); setPeek(null)
    if (!result.data.voice && fresh.voiceover_script.trim()) void narrate(fresh, voiceId)
    setRuns(fresh.shots.map(() => ({ still: IDLE, clip: IDLE, approved: false })))
    setPortraits(Object.fromEntries(reused.map((r) => [r.name.toLowerCase(), { ...IDLE, status: "ready" as const, url: r.m.url, own: true }])))
    setRender({ phase: "idle" }); setPreviewIndex(0)
  }

  /** Reads the script aloud and times the shots to it, like a recorded voice note. */
  async function narrate(p: ReelPlan, id: VoiceId) {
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
    patchPortrait(key, { status: "working", budgeted: !!budgetRef.current, url: null, error: null, taskId: null, ticket: null })
    const res = await startQuickImage({ prompt: portraitPrompt(plan, member, vibe), aspectRatio: "3:4", ...(budgetRef.current ? { budget: budgetRef.current } : {}) }).catch(() => ({ error: "Couldn't start this portrait. Try again." }))
    if ("error" in res) patchPortrait(key, { status: "failed", error: res.error })
    else patchPortrait(key, { status: "working", taskId: res.data.taskId, ticket: res.data.ticket })
  }, [plan, vibe, patchPortrait])

  /** A loop a job started ends the moment the job stops, so nothing starts outside its budget. */
  function jobEnded(started: string | null) { return !mounted.current || (started !== null && budgetRef.current !== started) }

  async function makePortraits() {
    setError(null)
    const started = budgetRef.current
    for (const c of castNeeded) {
      if (jobEnded(started)) break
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
      const up = await uploadImage(file)
      patchPortrait(key, { status: "ready", url: up.url, own: true })
    } catch (e) { patchPortrait(key, { status: "failed", error: e instanceof Error ? e.message : "The upload didn't finish." }) }
  }

  // ── Stills ──
  /** A clip was filmed from the picture before, so a new picture needs a new clip and a new export. */
  const dropClip = useCallback((i: number) => {
    if (runsRef.current[i]?.clip.status === "idle") return
    patchRun(i, "clip", { ...IDLE, attempts: undefined })
    if (renderRef.current.phase === "done" || renderRef.current.phase === "failed") setRender({ phase: "idle" })
  }, [patchRun])
  const startStill = useCallback(async (i: number) => {
    if (!plan || !planned) return
    dropClip(i)
    const shot = effectiveShots(plan, hookIndex)[i]
    if (shot.image !== null) {
      const url = planned.imageUrls[shot.image - 1]
      patchRun(i, "still", { status: url ? "ready" : "failed", url, own: true, error: url ? null : "That image is missing. Replace it." })
      return
    }
    patchRun(i, "still", { status: "working", budgeted: !!budgetRef.current, url: null, error: null, taskId: null, own: false, previous: null })
    const references = shotCast(plan, shot).map((c) => portraitsRef.current[c.name.toLowerCase()]?.url).filter((u): u is string => Boolean(u))
    const res = await startQuickImage({ prompt: stillPrompt(plan, shot, vibe, references.length > 0), aspectRatio: "9:16", references, ...(budgetRef.current ? { budget: budgetRef.current } : {}) }).catch(() => ({ error: "Couldn't start this still. Try again." }))
    if ("error" in res) patchRun(i, "still", { status: "failed", error: res.error })
    else patchRun(i, "still", { status: "working", taskId: res.data.taskId, ticket: res.data.ticket })
  }, [plan, planned, hookIndex, vibe, patchRun, dropClip])

  /** Point and speak: one change to one finished still, using that still as the base. */
  const reviseStill = useCallback((i: number, note: string): boolean => {
    const run = runsRef.current[i]
    const url = run?.still.status === "ready" ? run.still.url : null
    if (!plan || !planned || !url || runsRef.current.some((r) => r.clip.status !== "idle") || render.phase !== "idle") return false
    const shot = effectiveShots(plan, hookIndex)[i]
    const portraits = shotCast(plan, shot).map((c) => portraitsRef.current[c.name.toLowerCase()]?.url).filter((u): u is string => Boolean(u))
    // The earlier still stays on the run until the change arrives, so a failure can put it back.
    patchRun(i, "still", { status: "working", url: null, error: null, taskId: null, ticket: null, own: false, previous: url })
    void (async () => {
      const res = await startQuickImage({ prompt: revisionPrompt(plan, shot, note, portraits.length > 0), aspectRatio: "9:16", references: [url, ...portraits].slice(0, 8), ...(budgetRef.current ? { budget: budgetRef.current } : {}) })
        .catch(() => ({ error: "Couldn't start that change. Try again." }))
      if ("error" in res) patchRun(i, "still", { status: "ready", url, previous: null, error: res.error })
      else patchRun(i, "still", { status: "working", taskId: res.data.taskId, ticket: res.data.ticket })
    })()
    return true
  }, [plan, planned, hookIndex, render.phase, patchRun])
  /** Keeps cast members in Visio's memory: a copy of each portrait goes to the creator's library. */
  async function remember(name: string | null): Promise<string> {
    if (!plan) return "Plan a reel first."
    const members = (plan.cast ?? []).filter((c) => !name || castKey(c.name) === castKey(name))
    if (name && !members.length) return `There's no one called ${name} in this reel's cast.`
    const ready = members.flatMap((c) => { const j = portraitsRef.current[c.name.toLowerCase()]; return j?.status === "ready" && j.url ? [{ c, url: j.url }] : [] })
    if (!ready.length) return members.length ? "Make the cast portraits first, then I can remember them." : "This reel has no cast to remember."
    const kept: string[] = []
    let problem: string | null = null
    for (const { c, url } of ready) {
      setRemembering(c.name)
      const r: { data?: MemoryView; error?: string } = await rememberCastMember({ name: c.name, look: c.look, portraitUrl: url }).catch(() => ({ error: "Couldn't reach Visio's memory. Try again." }))
      if (r.data) { setMemory(r.data); announceMemory(r.data); kept.push(c.name) } else problem ??= r.error ?? "Couldn't remember that."
    }
    setRemembering(null)
    if (!kept.length) return problem ?? "Couldn't remember that."
    const who = kept.length === 1 ? kept[0] : `${kept.slice(0, -1).join(", ")} and ${kept[kept.length - 1]}`
    return `I'll remember ${who}. Name ${kept.length === 1 ? "them" : "any of them"} in a new reel, or pick them as a saved character in UGC.${problem ? ` ${problem}` : ""}`
  }

  const [clipModel, setClipModel] = useVideoModel("reels")
  const [rated,saveRated]=useStoredValue("visio.outcomes."+(userId??"demo"),"[]",v=>v)
  const history=useMemo(()=>{try{return ratings(JSON.parse(rated))}catch{return []}},[rated])
  const [repairStatus,setRepairStatus]=useState("")
  const repairLock=useRef<AbortController|null>(null)
  useEffect(()=>()=>repairLock.current?.abort(),[])
  /** What finishing this reel still takes, for Visio to price before a job. */
  function jobState(): ReelJobState | null {
    if (!plan || !planned) return null
    const list = effectiveShots(plan, hookIndex)
    const missingClips = list.filter((_, i) => runs[i]?.clip.status !== "ready")
    return {
      portraits: castToPortray(plan, list).filter((c) => portraits[c.name.toLowerCase()]?.status !== "ready").length,
      stills: list.filter((s, i) => s.image === null && runs[i]?.still.status !== "ready").length,
      clips: missingClips.length,
      clipUnits: usageFor(missingClips).videoUnits,
      review,
      revision: JSON.stringify([reelKey, plan, hookIndex, clipModel, rated, captions, portraits, runs, vibe, planned.voice, planned.imageUrls]),
      exported: render.phase === "done",
    }
  }

  useVisioDraft("reels", text => {
    if (!loaded || plan || planning || recording || uploading || brief.trim() || text.length > MAX_BRIEF_CHARS) return false
    setBrief(text)
    return true
  })
  const qa = useReviewQueue(runs,shots.map(s=>s.duration_s),clipsReady(runs))
  const estimate = jobState()
  const checks = shots.map((shot,i)=>shotChecks(shot,shots[i-1]))
  const warnings = checks.filter(row=>row.length).length
  const live = useRef({ reviseStill, remember, jobState, canJob: false })
  live.current = { reviseStill, remember, jobState, canJob: Boolean(plan && planned && !qa.busy && !repairing && job?.status !== "running" && !uploading && !recording && !runs.some(r => r.clip.status === "working" || r.still.status === "working") && !Object.values(portraits).some(p => p.status === "working") && render.phase === "idle" && !planning && narration.status !== "working") }
  const driver = useRef<ReelDriver>({
    stillUrl: (i) => { const r = runsRef.current[i]; return r?.still.status === "ready" ? r.still.url ?? null : null },
    revise: (i, note) => live.current.reviseStill(i, note),
    remember: (name) => live.current.remember(name),
    jobState: () => live.current.jobState(),
    startJob: (budget) => {
      // The ref changes at once, so a second start before the next render is refused too.
      if (!live.current.canJob || budgetRef.current) return false
      budgetRef.current = budget.id
      jobKicked.current = null
      setError(null)
      setJob({ budget: budget.id, max: budget.max, status: "running" })
      return true
    },
  })
  const registerReviser = useCallback((root: HTMLDivElement | null) => { if (root) reelDrivers.set(root, driver.current) }, [])

  async function makeStills() {
    setError(null)
    const started = budgetRef.current
    for (let i = 0; i < runs.length; i++) {
      if (jobEnded(started)) break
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
      const up = await uploadImage(file)
      dropClip(i)
      patchRun(i, "still", { status: "ready", url: up.url, own: true, taskId: null })
    } catch (e) { patchRun(i, "still", { status: "failed", error: e instanceof Error ? e.message : "The upload didn't finish." }) }
  }

  // ── Clips ──
  const startClip = useCallback(async (i: number, attempt = 1, fix?: { url: string; note: string; budget?:string }) => {
    if (!plan) return
    const run = runsRef.current[i]
    const shot = effectiveShots(plan, hookIndex)[i]
    if (!mounted.current || !run?.still.url || (run.clip.status === "working" && attempt === 1)) return
    if (fix && (budgetRef.current || !["idle","done"].includes(renderRef.current.phase) || run.clip.url !== fix.url || !fix.note.trim())) return
    const selected = routeShot(shot, clipModel, undefined, history)
    if (!selected) { setError("No available model supports this first frame. Check your model settings."); return }
    const previous = fix?.url ?? null
    const budget = fix?.budget ?? budgetRef.current
    const rating = {take:crypto.randomUUID(),profile:selected.profile,model:selected.model.id,units:selected.units}
    const prompt = fix ? ("Correction: " + fix.note.trim().slice(0, 400) + ". " + clipPrompt(shot)).slice(0, 1200) : clipPrompt(shot)
    patchRun(i, "clip", { status: "working", previous, rating, budgeted: !!budget, url: null, taskId: null, error: null, attempts: attempt })
    const res = await generateFastVideo({
      request_type: "fast_video",
      prompt_inputs: { text_subject: prompt, aspect_ratio: "9:16", reference_image: run.still.url, variation_setting: "balanced" },
      settings: { duration_seconds: 5, model: selected.model.i2vModel, ...(reelKey ? { batch_key: reelKey } : {}), ...(budget ? { visio_budget: budget } : {}) },
    }).catch(() => ({ error: "Couldn't start this clip." }))
    if (!("data" in res) || !res.data) { patchRun(i, "clip", replacementFailure(previous, ("error" in res && res.error) || "Couldn't start this clip.")); return }
    const d = res.data as { taskId?: string | null; url?: string | null; status?: string }
    if (d.url) patchRun(i, "clip", { status: "ready", url: d.url, previous: null })
    else if (d.taskId) patchRun(i, "clip", { status: "working", taskId: d.taskId })
    else patchRun(i, "clip", replacementFailure(previous, "The clip couldn't be started."))
    return d.url || d.taskId ? rating.take : undefined
  }, [plan, hookIndex, reelKey, patchRun, clipModel, history])

  const repairItems=repairPlan(qa.results,runs)
  const unit=usageFor([{image:null}]).videoUnits
  async function runRepairs(selected:Repair[],limit:number) {
    const cost=repairCost(selected,unit,limit)
    if (!cost || repairLock.current || budgetRef.current || qa.busy || !clipsReady(runsRef.current) ||
      !selected.every(s=>repairItems.some(r=>r.index===s.index && r.url===s.url && r.still===s.still))) return
    const controller=repairLock.current=new AbortController()
    setRepairing(true)
    setReviewBeforeExport(true)
    setRepairStatus("Checking your limit…")
    try {
      const result=await startVisioBudget(cost)
      if(!result.data) throw new Error()
      // Work backwards so a prior frame used as evidence has not yet been replaced.
      for(const item of [...selected].sort((a,b)=>b.index-a.index)) {
        controller.signal.throwIfAborted()
        const current=runsRef.current[item.index]
        if(!mounted.current || current?.clip.url!==item.url || current.still.url!==item.still) throw new Error()
        setRepairStatus("Repairing shot "+(item.index+1)+"…")
        const take=await startClip(item.index,1,{url:item.url,note:item.note,budget:result.data.id})
        if(!take) throw new Error()
        const deadline=Date.now()+600000
        while(true){
          await new Promise(resolve=>setTimeout(resolve,400))
          controller.signal.throwIfAborted()
          const clip=runsRef.current[item.index]?.clip
          if(Date.now()>deadline || !clip || clip.error || clip.status==="failed") throw new Error()
          if(clip.rating?.take!==take) {
            if(clip.url===item.url) continue
            throw new Error()
          }
          if(clip.status==="ready" && clip.url && clip.url!==item.url) break
        }
      }
      setRepairStatus("New takes ready. Check the repaired shots before exporting.")
    } catch {
      if(mounted.current) setRepairStatus("Repairs stopped. Check activity before retrying. Submitted takes may still finish.")
    } finally {
      repairLock.current=null
      if(mounted.current) setRepairing(false)
    }
  }

  async function animateAll(fromVoice: boolean) {
    setPeek(null)
    if (job?.status === "stopped") setJob(null)
    const inspect = autoCheck && !budgetRef.current && !fromVoice
    qa.arm(inspect ? reviewOrder(checks.map(row=>row.length)) : [])
    setAutoCheck(false)
    setReviewBeforeExport(fromVoice || review || inspect)
    setError(null)
    setRuns((prev) => prev.map((r) => ({ ...r, approved: true })))
    const started = budgetRef.current
    for (let i = 0; i < runsRef.current.length; i++) {
      if (jobEnded(started)) break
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
    const from = madeFromRef.current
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
    if (started) { setRender({ phase: "failed", projectId, timelineId, from, error: started }); return }
    setRender({ phase: "rendering", projectId, timelineId, from, progress: 0, stage: "Starting" })
  }

  /** While an export is being asked for, the last one's failure is still the newest on record. */
  const restarts = useRef(0)
  const retryExport = useCallback(async () => {
    const r = renderRef.current
    if (!r.timelineId) { void assemble(); return }
    restarts.current++
    setRender({ ...r, phase: "rendering", error: null, progress: 0, stage: "Starting" })
    const failed = await fetch("/api/timeline/render", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ timeline_id: r.timelineId }) })
      .then(async (x) => (x.ok ? null : ((await x.json().catch(() => ({}))) as { error?: string }).error || "The export couldn't start."))
      .catch(() => "The export couldn't start.")
    restarts.current++
    if (failed) setRender({ ...r, phase: "failed", error: failed })
  }, [assemble])

  useEffect(() => {
    if (loaded && plan && !review && job?.status !== "stopped" && !reviewBeforeExport && render.phase === "idle" && clipsReady(runs) && runs.every(r => r.approved)) void assemble()
  }, [loaded, plan, review, job?.status, reviewBeforeExport, runs, render.phase, assemble])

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
              if (res.data.status === "completed") patchRun(i, "still", { status: "ready", url: res.data.url, previous: null })
              else if (res.data.status === "failed") patchRun(i, "still", r.still.previous ? { status: "ready", url: r.still.previous, previous: null, error: "That change didn't come through. The earlier still is back." } : { status: "failed", error: res.data.error })
            } else if (res && "error" in res && /unknown/i.test(res.error)) patchRun(i, "still", r.still.previous ? { status: "ready", url: r.still.previous, previous: null, error: "That change was lost. The earlier still is back." } : { status: "failed", error: "This still was lost. Make it again." })
          }
          if (r.clip.status === "working" && r.clip.taskId) {
            const res = await pollFastVideoStatus(r.clip.taskId).catch(() => null)
            const d = res && "data" in res ? (res.data as { status?: string; url?: string | null; error?: string }) : null
            if (d?.status === "completed" && d.url) patchRun(i, "clip", { status: "ready", url: d.url, previous: null })
            else if (d?.status === "failed") {
              const failed: Job = { ...r.clip, status: "failed", error: d.error || "This clip didn't come through." }
              if (r.clip.previous) patchRun(i, "clip", replacementFailure(r.clip.previous, failed.error!))
              else if (shouldRetryClip(failed)) void startClip(i, (r.clip.attempts ?? 1) + 1)
              else patchRun(i, "clip", failed)
            }
          }
        }))
        const rd = renderRef.current
        if (rd.phase === "rendering" && rd.timelineId) {
          const asked = restarts.current
          const { job } = await getLatestRenderJob(rd.timelineId).catch(() => ({ job: null }))
          if (asked !== restarts.current || asked % 2) return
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
    repairLock.current?.abort(); setRepairStatus("")
    setJob(null)
    qa.arm([]); setAutoCheck(false)
    setPlanned(null); setPlan(null); setReelKey(null); setReviewBeforeExport(false); setRuns([]); setPortraits({}); setNarration({ status: "idle" }); setRender({ phase: "idle" }); setHookIndex(0); setError(null); setPreviewIndex(0); setPeek(null)
  }

  const stillsDone = runs.filter((r) => r.still.status === "ready").length
  const clipsDone = runs.filter((r) => r.clip.status === "ready").length
  const working = Object.values(portraits).some((j) => j.status === "working") || runs.some((r) => r.still.status === "working" || r.clip.status === "working") || render.phase === "assembling" || render.phase === "rendering"
  const canPlan = !repairing && !qa.busy && !(plan && (job?.status === "running" || working)) && !planning && !uploading && !recording && (brief.trim().length >= 3 || images.length > 0 || Boolean(voice) || Boolean(reference))
  /** Clips are being made from the pictures as they are, so those can't change underneath them. */
  const filming = runs.some((r) => r.clip.status === "working") || render.phase === "assembling" || render.phase === "rendering"
  const clipsMade = runs.filter((r) => r.clip.status === "ready").length
  /** Only what still needs a clip is charged. */
  const toFilm = usageFor(shots.filter((_, i) => runs[i]?.clip.status !== "ready"))

  // ── A job handed to Visio: each step starts once the one before has finished. Any failure stops it. ──
  const jobBusy = repairing || working || Boolean(uploading) || planning || narration.status === "working"
  useEffect(() => {
    if (!loaded || !plan || job?.status !== "running") return
    const end = (status: "done" | "stopped", note: string) => {
      budgetRef.current = null
      if (status === "stopped") setReviewBeforeExport(true)
      setJob((j) => (j?.status === "running" ? { ...j, status, note } : j))
    }
    if (render.phase === "done") return end("done", "Visio finished your reel. It's ready to download.")
    const failure = castNeeded.map((c) => portraits[c.name.toLowerCase()]).find((j) => j?.status === "failed")?.error
      ?? runs.find((r) => r.still.status === "failed")?.still.error
      ?? runs.find((r) => r.clip.status === "failed")?.clip.error
      ?? (render.phase === "failed" ? render.error : undefined)
    if (failure !== undefined) return end("stopped", `I stopped: ${failure || "something didn't come through."} Nothing else was started.`)
    if (jobBusy) return
    const next = !castReady ? "cast" : !stillsReady(runs) ? "stills" : !clipsReady(runs) ? "clips" : "export"
    const pause = reviewStop(next, review)
    if (pause) return end("stopped", pause)
    // Each step is started once. If it ends without finishing, stop instead of trying again.
    if (jobKicked.current === next) return end("stopped", `I couldn't finish the ${next} step, so I stopped.`)
    jobKicked.current = next
    if (next === "cast") void makePortraits()
    else if (next === "stills") void makeStills()
    else if (next === "clips") void animateAll(false)
    else void assemble()
  }, [loaded, plan, job?.status, render, castNeeded, portraits, runs, jobBusy, castReady]) // eslint-disable-line react-hooks/exhaustive-deps

  const intro = "Answer what you can. The Director writes the hooks and shots; nothing is generated until you approve."
  if (!loaded) return <><WorkspaceHeading label="Reels" title="Make a reel" description={intro} /><p className="flex items-center gap-2 text-sm text-white/50"><Loader2 className="size-4 animate-spin" aria-hidden />Loading Reels…</p></>

  const busy = repairing || (qa.busy && clipsReady(runs)) || working || Boolean(uploading) || planning || narration.status === "working"
  const castCount = castNeeded.filter(c => portraits[c.name.toLowerCase()]?.status !== "ready").length
  const canExport = (reviewBeforeExport || review || job?.status === "stopped") && render.phase === "idle" && clipsReady(runs) && runs.every(r => r.approved)
  // Remount the action on edits so a pending voice confirmation cannot target a different draft.
  const actionKey = JSON.stringify([reelKey, plan, planned?.voice, planned?.imageUrls, hookIndex, vibe, portraits, runs, captions, render.phase, busy, review, clipModel, rated])
  const at = REEL_STEPS.findIndex((x) => x.id === step)
  const heading = !plan || step === "brief" ? { title: "Make a reel", description: intro }
    : step === "plan" ? { title: plan.title, description: [REEL_FORMATS.find((f) => f.id === plan.format)?.label, `${plan.shots.length} shots`, `${Math.round(plan.total_s)} seconds`].filter(Boolean).join(" · ") }
    : step === "stills" ? { title: "Check each frame", description: "Tap a frame to see it with its text. Redo any you don't like, or swap in your own photo." }
    : {
        title: render.phase === "done" ? "Your reel is ready" : render.phase === "failed" ? "The reel stopped" : canExport ? "Ready to export" : "Building your reel",
        description: render.phase === "done" ? `${plan.title} · ${Math.round(plan.total_s)} seconds` : render.phase === "rendering" ? `${Math.round(render.progress ?? 0)}% · ${render.stage ?? "Exporting"}` : render.phase === "assembling" ? "Assembling" : `${clipsDone} of ${runs.length} clips`,
      }
  const previewText = plan ? shots[previewIndex]?.on_screen ?? null : null

  return (
    <div ref={registerReviser} className={`${styles.root} pb-28 lg:pb-0`} data-testid="reel-studio" data-total-shots={shots.length} data-picked={previewIndex + 1} data-revisable={Boolean(plan && !earlier && step === "stills" && render.phase === "idle" && !busy && runs.some((r) => r.still.status === "ready"))} data-reel-ready={Boolean(plan && !earlier && planned && shots.length && shots.length === runs.length && !busy)} data-length={lengthS} data-genre={format} data-attached={Boolean((plan && step === "brief") || images.length || voice || reference || uploading || recording || planning)}>
      <WorkspaceHeading label="Reels" {...heading} actions={earlier
        ? <button type="button" data-reel-forward onClick={() => setPeek(null)} className={`${styles.link} inline-flex min-h-11 items-center gap-1.5 text-[14px]`}>Return to {STEP_NAMES[reached]}<ArrowRight className="size-3.5" aria-hidden /></button>
        : step !== "brief" && render.phase !== "rendering" && render.phase !== "assembling" && <button type="button" onClick={startOver} className={`${styles.link} inline-flex min-h-11 items-center text-[14px]`}>New reel</button>} />
      <ol className="studio-steps" aria-label="Steps">
        {REEL_STEPS.map((s, i) => <li key={s.id} aria-current={i === at ? "step" : undefined} className="studio-step">{s.label}</li>)}
      </ol>
      <div className="grid items-start gap-x-14 gap-y-10 lg:grid-cols-[minmax(0,1fr)_340px]">
        <section className="min-w-0">
          {error && (
            <p ref={alertRef} role="alert" className="mb-8 flex items-start gap-3 border-l-2 border-red-400/70 pl-4 text-sm text-red-100">
              <span className="min-w-0 flex-1">{error}</span>
              <button type="button" onClick={() => setError(null)} aria-label="Dismiss" className="text-red-200/60 transition-colors hover:text-red-100"><X className="size-4" aria-hidden /></button>
            </p>
          )}

          {estimate && !estimate.exported && !earlier && (
            <details className="mb-3 rounded-xl border border-white/10 p-3 text-sm leading-6 text-white/75">
              <summary className="cursor-pointer text-white">Shot checks · {warnings ? warnings+" to review" : "No obvious risks"} · {clipModel==="auto"?"Auto routing":"Manual model"}</summary>
              <p>Local script checks. Verify character designs and motion before spending. Every five-second take uses one video unit.</p>
              {shots.map((shot,i)=>{
                const route=routeShot(shot,clipModel,undefined,history)
                return <div className="mt-2 border-t border-white/10 pt-2" key={i}>
                  <b>Shot {i+1}</b> · {runs[i]?.clip.status==="ready"?"Finished":route?route.model.label+" · "+route.reason:"No compatible model"}
                  {checks[i].map(note=><p key={note} className="text-amber-200">{note}</p>)}
                </div>
              })}
            </details>
          )}
          {estimate && !estimate.exported && !earlier && (
            <details className="mb-5 rounded-xl border border-white/10 p-3 text-sm leading-6 text-white/75">
              <summary className="cursor-pointer text-white">Production budget · {busy ? "In progress" : "≈ " + reelJobPlan(estimate).units + " units remaining"}{review ? " · Review on" : ""}</summary>
              {!busy && <p>{estimate.portraits + estimate.stills} image units · {estimate.clipUnits} video units. {reelAdvice(estimate)}</p>}
              <p>Auto picks a compatible model per shot. Switching models alone does not lower the app unit estimate.</p>
              <label className="mt-2 flex items-start gap-2"><input type="checkbox" className="mt-1" checked={review} disabled={busy || job?.status === "running" || !!clipsMade} onChange={e=>setReview(e.target.checked)} />Stop Visio before animation and check clips before export</label>
            </details>
          )}
          {job && (
            <p role="status" data-visio-job={job.status} className="mb-8 flex items-start gap-3 border-l-2 border-gold-300/60 pl-4 text-sm text-white/80">
              <span className="min-w-0 flex-1">{job.status === "running" ? <>Visio is finishing this reel on its own, within <b className="font-medium text-white">{job.max} units</b>. It stops if anything fails.</> : job.note}</span>
              {job.status === "running"
                ? <button type="button" onClick={() => { budgetRef.current = null; setReviewBeforeExport(true); setJob((j) => (j ? { ...j, status: "stopped", note: "Stopped. Anything already started will still finish." } : j)) }} className={`${styles.link} min-h-9 text-[13px]`}>Stop</button>
                : <button type="button" onClick={() => setJob(null)} aria-label="Dismiss" className="text-white/40 transition-colors hover:text-white"><X className="size-4" aria-hidden /></button>}
            </p>
          )}

          {/* ── Brief: four plain questions, one button ── */}
          {step === "brief" && (
            <div
              className={`${styles.enter} ${dropping ? styles.dropping : ""}`}
              data-testid="reel-brief"
              onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDropping(true) } }}
              onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false) }}
              onDrop={(e) => { if (!e.dataTransfer.files.length) return; e.preventDefault(); setDropping(false); dropFiles([...e.dataTransfer.files]) }}
            >
              <Question title="Pick a genre">
                <div className="-mx-1.5 -mt-1.5 flex gap-3 overflow-x-auto px-1.5 pt-1.5 pb-2 [scrollbar-width:none]" role="radiogroup" aria-label="Genre">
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

              <Question title="What's it about?">
                <div className={styles.composer}>
                  <MentionTextarea
                    data-reel-brief value={brief}
                    onChange={(value) => setBrief(value.slice(0, MAX_BRIEF_CHARS))}
                    references={mentions}
                    emptyHint="Add a picture below, then type @ to name it here."
                    rows={3}
                    placeholder="3 mistakes everyone makes with their morning coffee…"
                    aria-label="What's the reel about?"
                    className="w-full resize-none rounded-none border-0 !bg-transparent px-4 pb-0 pt-3.5 text-[16px] leading-relaxed text-white shadow-none placeholder:text-white/25 focus:outline-none focus-visible:ring-0 md:text-[16px]"
                  />
                  <p className="px-4 pb-2.5 text-right font-mono text-[10px] tabular-nums text-white/25">{brief.length}/{MAX_BRIEF_CHARS}</p>
                </div>
                {!brief && !SIMPLE_STUDIO && (
                  <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5">
                    {EXAMPLES.map((ex) => <button key={ex} type="button" onClick={() => setBrief(ex)} className={`${styles.link} min-h-9 text-left text-[13px]`}>{ex.split(",")[0]}</button>)}
                  </div>
                )}
              </Question>

              <div className={SIMPLE_STUDIO ? "mt-5" : "contents"}>
              <StudioOptions title="Media, references & style" summary={vibe ?? "Optional"}
                attention={Boolean(images.length || voice || reference || recording || uploading || pictures.busy || pictures.note || notes.voice || notes.reference)}>
              <Question title="Who or what's in it?" hint="Your product, character or photos · optional">
                <ReelImages
                  images={images} pending={pictures.pending} note={pictures.note} busy={pictures.busy} rights={rights}
                  onRights={(on) => { setRights(on); if (on) pictures.setNote(null) }}
                  onFiles={pictures.addFiles} onRemove={removeImage} onRetry={pictures.retry} onDrop={pictures.drop}
                  onTag={(i) => setBrief((b) => `${b.trimEnd()}${b.trim() ? " " : ""}${imageTag(i)} `.slice(0, MAX_BRIEF_CHARS))}
                />
              </Question>

              <Question title="Your voice" hint="It becomes the voiceover and word-by-word captions · optional">
                {voice ? (
                  <div className="flex items-center gap-3 text-[14px] text-gold-100">
                    <Mic className="size-4 text-gold-200" aria-hidden />
                    <span className="min-w-0 truncate">{voice.name}</span>
                    <button type="button" onClick={() => setVoice(null)} className={`${styles.link} min-h-9 text-[13px]`}>Remove</button>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                    <button type="button" onClick={() => void toggleRecording()} disabled={uploading === "voice"} className={`inline-flex min-h-10 items-center gap-2 text-[14px] transition-colors ${recording ? "text-red-200" : "text-white/70 hover:text-white"}`}>
                      {recording ? <><span className={styles.recDot} aria-hidden />Stop recording</> : <><Mic className="size-4" aria-hidden />Record</>}
                    </button>
                    <button type="button" onClick={() => voiceInput.current?.click()} disabled={Boolean(uploading) || Boolean(recording)} className={`${styles.link} inline-flex min-h-10 items-center gap-2 text-[14px]`}>
                      <Upload className="size-4" aria-hidden />Upload a file
                    </button>
                    {uploading === "voice" && <span className="inline-flex items-center gap-1.5 text-xs text-white/45"><Loader2 className="size-3.5 animate-spin" aria-hidden />Uploading {Math.round(progress * 100)}%</span>}
                  </div>
                )}
                {notes.voice && <p role="alert" className="mt-2 text-[13px] text-red-100">{notes.voice}</p>}
              </Question>

              <Question title="Copy a video" hint="A reel you like. The Director copies its hook, pacing, captions and look, never its words or people · optional">
                {reference ? (
                  <div className="max-w-[64ch]" data-testid="reel-reference">
                    <div className="flex items-center gap-3 text-[14px] text-gold-100">
                      <Film className="size-4 text-gold-200" aria-hidden />
                      <span className="min-w-0 truncate">{reference.name}</span>
                      <span className="shrink-0 font-mono text-[11px] text-white/40">{Math.round(reference.durationS)} s · {reference.cuts} cuts</span>
                      <button type="button" onClick={() => setReference(null)} className={`${styles.link} min-h-9 text-[13px]`}>Remove</button>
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
                    {uploading === "reference" && <span className="inline-flex items-center gap-1.5 text-xs text-white/45"><Loader2 className="size-3.5 animate-spin" aria-hidden />{progress < 1 ? `Uploading ${Math.round(progress * 100)}%` : "Studying the video"}</span>}
                  </div>
                )}
                {notes.reference && <p role="alert" className="mt-2 text-[13px] text-red-100">{notes.reference}</p>}
              </Question>

              <Question title="What's the vibe?">
                <div className="flex flex-wrap gap-2">
                  {REEL_VIBES.map((v) => (
                    <button key={v} type="button" role="radio" aria-checked={vibe === v} onClick={() => setVibe(vibe === v ? null : v)} className={`${styles.pill} ${vibe === v ? styles.pillOn : ""}`}>{v}</button>
                  ))}
                </div>
              </Question>

              </StudioOptions>
              </div>
              <input ref={referenceInput} type="file" accept="video/mp4,video/quicktime,video/webm,.m4v" hidden onChange={(e) => { void addReference(e.target.files?.[0] ?? null); e.target.value = "" }} />
              <input ref={voiceInput} type="file" accept="audio/*,.m4a,.mp3,.wav,.webm" hidden onChange={(e) => { void setVoiceFile(e.target.files?.[0] ?? null); e.target.value = "" }} />

              <div className={SIMPLE_STUDIO ? "mt-4 flex flex-wrap items-center justify-between gap-3" : "mt-10 flex flex-wrap items-end justify-between gap-x-8 gap-y-5 border-t border-white/[0.07] pt-6"}>
                <dl className="space-y-3">
                  <div className="flex flex-wrap items-baseline gap-x-5 gap-y-2">
                    <dt className="w-16 text-[14px] text-quiet">Length</dt>
                    <dd className="flex flex-wrap items-baseline gap-x-5 gap-y-2">
                      {REEL_LENGTHS.map((n) => <Toggle key={n} on={lengthS === n} onClick={() => setLengthS(n)} disabled={Boolean(voice)}>{n}s</Toggle>)}
                      {voice && <span className="text-[12px] text-white/35">Set by your voice</span>}
                    </dd>
                  </div>
                </dl>
                <button type="button" data-reel-plan onClick={() => void runPlan()} disabled={!canPlan} className={`${styles.primary} ${styles.primaryLg}`}>
                  {planning ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
                  {planning ? (voice ? "Listening…" : "Directing…") : <>{plan ? "Write a new script" : "Direct my reel"} <ArrowRight className="size-4" aria-hidden /></>}
                </button>
                {plan && <p className="max-w-[44ch] text-[13px] leading-relaxed text-white/50" data-testid="reel-replaces">A new script replaces the one you have{stillsDone ? `, and the ${stillsDone} picture${stillsDone === 1 ? "" : "s"}${clipsMade ? ` and ${clipsMade} clip${clipsMade === 1 ? "" : "s"}` : ""} made for it` : ""}.</p>}
              </div>

              {recent.length > 0 && (
                <div className="mt-14">
                  <h3 className="text-[17px] font-medium text-white">Recent reels</h3>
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
                              ? <StillPreview key={j.url} url={j.url} label={`${c.name} portrait`} />
                              : j.status === "working"
                                ? <span className={styles.shimmer} />
                                : j.status === "failed"
                                  ? <span className="absolute inset-0 grid place-items-center p-3 text-center text-[11px] leading-snug text-red-200/90">{j.error || "Didn't come through"}</span>
                                  : null}
                          </div>
                          <p className="mt-2 text-[14px] font-medium text-white">{c.name}</p>
                          <p className="line-clamp-3 text-[12px] leading-snug text-white/40" title={c.look}>{c.look}</p>
                          {j.status !== "idle" && (
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-3 text-[12px]">
                              <button type="button" disabled={j.status === "working"} onClick={() => void startPortrait(c.name)} className={`${styles.link} inline-flex min-h-9 items-center gap-1`} title="Make this portrait again (1 image)">
                                <RefreshCw className="size-3" aria-hidden />Redo
                              </button>
                              {j.status === "ready" && j.url && (
                                <button type="button" data-remember={c.name} disabled={remembering !== null} onClick={() => void remember(c.name).then((m) => { if (!m.startsWith("I'll remember")) setError(m) })} className={`${styles.link} inline-flex min-h-9 items-center gap-1`}
                                  title={memory?.cast.some((m) => castKey(m.name) === castKey(c.name)) ? "Update what Visio remembers with this portrait" : "Keep this character for later reels and UGC (free)"}>
                                  {remembering === c.name ? <Loader2 className="size-3 animate-spin" aria-hidden /> : null}
                                  {memory?.cast.some((m) => castKey(m.name) === castKey(c.name)) ? "Remembered" : "Remember"}
                                </button>
                              )}
                              <label className={`${styles.link} inline-flex min-h-9 cursor-pointer items-center gap-1`}>
                                <Upload className="size-3" aria-hidden />Mine
                                <input type="file" accept={IMAGE_ACCEPT} hidden disabled={j.status === "working"} onChange={(e) => { void replacePortrait(c.name, e.target.files?.[0] ?? null); e.target.value = "" }} />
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
                    {voiceOptions.map((v) => {
                      const on = voiceId === v.id
                      return (
                        <button key={v.id} type="button" role="radio" aria-checked={on} title={v.hint} disabled={narration.status === "working"}
                          onClick={() => setVoiceId(v.id)} className={`${styles.pill} ${on ? styles.pillOn : ""}`}>{v.label}</button>
                      )
                    })}
                    {narration.status === "working" && <span className="ml-1 inline-flex items-center gap-1.5 text-[13px] text-white/45"><Loader2 className="size-3.5 animate-spin" aria-hidden />Recording the voiceover…</span>}
                    {planned?.voice?.ai && narration.status !== "working" && (
                      <>
                        <audio controls src={planned.voice.url} className="h-8 max-w-[220px]" aria-label="Play the voiceover" />
                        <button type="button" onClick={dropNarration} className={`${styles.link} min-h-9 text-[13px]`}>No voiceover</button>
                      </>
                    )}
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
                    <button type="button" className={styles.pill} disabled={narration.status === "working"} onClick={() => {
                      if (STUDIO_VOICES.some((v) => v.id === voiceId)) void rememberPreference({ voice: voiceId }).catch(() => {})
                      void narrate(plan, voiceId)
                    }}>Apply voice to reel</button>
                    <Link href="/dashboard/voice" className={styles.link}>Voice Studio</Link>
                    {planned?.voice?.ai && <span>Current track · {voiceLabel(planned.voice.ai)}</span>}
                  </div>
                  <Audition voice={voiceId} label={voiceLabel(voiceId)} text={plan.voiceover_script}/>
                  {narration.status === "failed" && <p role="alert" className="mt-2 text-[13px] text-red-200/85">{narration.error}</p>}
                  <p className="mt-3 max-w-[64ch] whitespace-pre-line border-l border-white/10 pl-4 text-[14px] leading-relaxed text-white/55">{plan.voiceover_script}</p>
                </section>
              )}
              {plan.warnings.length > 0 && <ul className="mt-4 space-y-1 text-[13px] text-amber-200/75">{plan.warnings.map((w) => <li key={w}>{w}</li>)}</ul>}

              {earlier ? (
                <Footer note="Changed a shot? Its picture stays until you press Redo on it. Words on screen change by themselves.">
                  <button type="button" onClick={() => setPeek("stills")} className={styles.primary}>Next: the pictures<ArrowRight className="size-4" aria-hidden /></button>
                </Footer>
              ) : castNeeded.length > 0 && !castReady ? (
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

              <ul className="mt-4 grid grid-cols-3 gap-3 sm:grid-cols-4 xl:grid-cols-5">
                {runs.map((r, i) => (
                  <li key={i}>
                    <button type="button" data-shot={i + 1} onClick={() => setPreviewIndex(i)} aria-label={`Preview shot ${i + 1}`} className={`${styles.frame} ${previewIndex === i ? styles.frameOn : ""}`}>
                      {r.still.status === "ready" && r.still.url
                        ? <StillPreview key={r.still.url} url={r.still.url} label={`Shot ${i + 1}`} />
                        : r.still.status === "working"
                          ? <span className={styles.shimmer} />
                          : r.still.status === "failed"
                            ? <span className="absolute inset-0 grid place-items-center p-3 text-center text-[11px] leading-snug text-red-200/90">{r.still.error || "Didn't come through"}</span>
                            : null}
                      <span className="absolute left-2 top-2 font-mono text-[10px] text-white/80 [text-shadow:0_1px_2px_#000]">{String(i + 1).padStart(2, "0")}</span>
                    </button>
                    {r.still.status === "ready" && r.still.error ? <p role="status" className="mt-1 text-[11px] leading-snug text-amber-200/80">{r.still.error}</p> : null}
                    <div className="mt-0.5 flex flex-wrap items-center justify-between gap-x-2 text-[12px]">
                      <button type="button" disabled={r.still.status === "working" || filming} onClick={() => void startStill(i)} className={`${styles.link} inline-flex min-h-9 items-center gap-1`} title={shots[i]?.image !== null ? "Use your image again" : "Make this still again (1 image)"}>
                        <RefreshCw className="size-3" aria-hidden />{shots[i]?.image !== null ? "Reset" : "Redo"}
                      </button>
                      <button type="button" disabled={r.still.status === "working" || filming} onClick={() => { replaceIndex.current = i; replaceInput.current?.click() }} className={`${styles.link} inline-flex min-h-9 items-center gap-1`}>
                        <Upload className="size-3" aria-hidden />Mine
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
              <input ref={replaceInput} type="file" accept={IMAGE_ACCEPT} hidden onChange={(e) => { void replaceStill(e.target.files?.[0] ?? null); e.target.value = "" }} />

              <label className="mt-8 flex w-fit cursor-pointer items-center gap-3 text-[14px] text-white/70">
                <input type="checkbox" checked={captions} onChange={(e) => { setCaptions(e.target.checked); void rememberPreference({ captions: e.target.checked }).catch(() => {}) }} className="size-4 accent-gold-400" />
                Burn in the hook and captions
              </label>
              <div className="mt-6 max-w-xl"><VideoModelPicker value={clipModel} onChange={setClipModel} needs={REEL_CLIP} autoNote="Selects an exact first-frame model per shot. See Shot checks." autoTitle="Auto · Per shot" disabled={busy} /></div>

              {VISIO_ENABLED && !filming && !!toFilm.clips && job?.status !== "running" && <label className="mt-3 flex items-start gap-2 text-sm text-white/75">
                <input type="checkbox" className="mt-1" checked={autoCheck} onChange={e=>setAutoCheck(e.target.checked)} />
                Review up to {Math.min(3,shots.length)} shots after I click Approve &amp; animate. Send sampled frames, prior endings and stills to OpenAI in this tab. AI usage applies. Pause before export.
              </label>}
              {earlier && (filming || !toFilm.clips) ? (
                <Footer note={filming ? "Your clips are being made from these pictures. You can change one when they’re done." : "A new picture needs its clip made again. You’ll see the price first."}>
                  <button type="button" onClick={() => setPeek(null)} className={styles.primary}>Next: your reel<ArrowRight className="size-4" aria-hidden /></button>
                </Footer>
              ) : <Footer note={<>Animating uses <b className="font-medium text-white">{toFilm.clips} clip{toFilm.clips === 1 ? "" : "s"} ({toFilm.videoUnits} video units)</b>. {earlier ? "Your other clips are kept." : "A clip that fails is retried free."}</>}>
                <button key={actionKey} data-reel-action="clips" data-clips={toFilm.clips} data-units={toFilm.videoUnits} type="button" onClick={event => void animateAll(isVoiceAnimation(event.currentTarget))} disabled={busy || !stillsReady(runs)} className={styles.primary}>
                  <Wand2 className="size-4" aria-hidden />Approve & animate
                </button>
              </Footer>}
            </div>
          )}

          {/* ── Reel ── */}
          {plan && step === "reel" && (
            <div className={styles.enter} data-testid="reel-build">
              <div className="flex gap-1" aria-label="Shot progress">
                {runs.map((r, i) => (
                  <span key={i} title={`Shot ${i + 1}: ${r.clip.status === "working" ? ((r.clip.attempts ?? 1) > 1 ? "retrying" : "animating") : r.clip.status}`} className={`h-[3px] flex-1 transition-colors duration-500 ${r.clip.status === "ready" ? "bg-gold-200" : r.clip.status === "working" ? `${styles.pulse} bg-gold-300/40` : r.clip.status === "failed" ? "bg-red-400/70" : "bg-white/10"}`} />
                ))}
              </div>
              {render.phase === "rendering" && (
                <div className="mt-3 h-px bg-white/10" role="progressbar" aria-label="Export progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(render.progress ?? 0)}>
                  <span className="block h-px bg-gold-200 transition-[width] duration-500" style={{ width: `${Math.max(3, render.progress ?? 0)}%` }} />
                </div>
              )}

              {qa.notice}
              {repairStatus && <p role="status" className="my-2 text-sm">{repairStatus} {repairing && <button type="button" className="underline" onClick={()=>repairLock.current?.abort()}>Stop remaining repairs</button>}</p>}
              {!repairing && (canExport || render.phase==="done") && <RepairPanel key={JSON.stringify(repairItems)} items={repairItems} unit={unit} disabled={busy || job?.status==="running"} approve={runRepairs}/>}
              {userId && clipsReady(runs) && runs.some(r=>r.clip.rating && !r.clip.error) && <details className="my-2 text-sm">
                <summary className="cursor-pointer">Teach Auto which takes worked</summary>
                <p>Ratings stay on this device. Auto compares approvals per video unit for similar shots after three ratings. A manual model always takes priority.</p>
                {runs.map(({clip},i)=>{
                  const info=clip.rating
                  if(!info || clip.error) return null
                  const vote=history.find(r=>r.take===info.take)
                  return <div key={info.take}>Shot {i+1} · {info.model} · {info.units} units
                    {[true,false].map(kept=><button key={String(kept)} type="button" disabled={busy} aria-pressed={vote?.kept===kept} className="ml-2 rounded p-2 aria-pressed:bg-white/15" onClick={()=>saveRated(JSON.stringify(ratings([{...info,kept},...history])))}>{kept?"Keep":"Miss"}</button>)}
                  </div>
                })}
                <button type="button" className="underline" disabled={busy} onClick={()=>saveRated("[]")}>Clear ratings</button>
              </details>}
              {(canExport || (render.phase === "done" && render.from && runs.length && runs.length === shots.length)) ? (
                <ClipCheck results={qa.results} runs={runs} durations={shots.map(s => s.duration_s)} disabled={qa.busy || busy || job?.status === "running"} units={usageFor([{ image: null }]).videoUnits}
                    onFix={(i, url, note) => void startClip(i, 1, {url, note})} />
              ) : null}
              {canExport && (
                <>
                  <div className="mt-6 grid grid-cols-3 gap-2">
                    {runs.map((run, i) => (
                      <video key={i} aria-label={`Clip ${i + 1}`} controls playsInline preload="none" poster={run.still.url ?? undefined} src={run.clip.url ?? undefined} className="aspect-[9/16] w-full rounded-lg" />
                    ))}
                  </div>
                  <Footer note="Export uses no additional image or video units.">
                    <button key={actionKey} data-reel-action="export" type="button" disabled={busy || qa.busy} onClick={() => void assemble()} className={styles.primary}>Export reel</button>
                  </Footer>
                </>
              )}
              {!working && runs.some((r) => r.clip.status === "idle") && (
                <p className="mt-6 flex flex-wrap items-center gap-3 border-l-2 border-gold-300/60 pl-4 text-[14px] text-white/75">
                  You changed a picture, so its clip has to be made again.
                  <button type="button" onClick={() => setPeek("stills")} className={`${styles.link} ml-auto min-h-9`}>Go to the pictures</button>
                </p>
              )}
              {render.phase === "done" && render.from && render.from !== madeFrom && clipsReady(runs) && (
                <p data-testid="reel-stale" className="mt-6 flex flex-wrap items-center gap-3 border-l-2 border-gold-300/60 pl-4 text-[14px] text-white/75">
                  You changed this reel after it was made.
                  <button type="button" disabled={busy} onClick={() => void assemble()} className={`${styles.link} ml-auto min-h-9`}>Make it again, free</button>
                </p>
              )}
              {runs.some((r) => r.clip.status === "failed") && (
                <ul className="mt-6 space-y-2">
                  {runs.map((r, i) => r.clip.status === "failed" && (
                    <li key={i} className="flex flex-wrap items-center gap-3 border-l-2 border-red-400/60 pl-4 text-[14px] text-red-100">
                      Shot {i + 1}: {r.clip.error || "didn't come through"} · not charged
                      <button type="button" onClick={() => void startClip(i, 1)} className={`${styles.link} ml-auto`}>Try again</button>
                    </li>
                  ))}
                  <li className="max-w-xl"><VideoModelPicker value={clipModel} onChange={setClipModel} needs={REEL_CLIP} autoNote="Selects an exact first-frame model per shot. See Shot checks." autoTitle="Auto · Per shot" /></li>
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
                  {render.outputUrl && <VisualReview url={render.outputUrl} />}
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

function Question({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="mt-9 min-w-0 first:mt-0">
      <h3 className="text-[17px] font-medium text-white">{title}</h3>
      {hint && <p className="mt-0.5 text-[13px] text-quiet">{hint}</p>}
      <div className="mt-3.5">{children}</div>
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
              <span className="absolute left-3 top-3 text-[12px] text-white/60">Example</span>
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
          <StillPreview key={stillUrl} url={stillUrl} label="Selected shot" />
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
      <h3 className="text-[17px] font-medium text-white">Before you post</h3>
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
