"use client"

import { VisualReview } from "@/interface/components/visio/VisualReview"
import { voiceAction } from "../visio/continuation"
import { CorrectionBox, type CorrectionClip } from "./CorrectionBox"
import { filmDrivers, type FilmDriver } from "../visio/film-hooks"
import type { MentionReference } from "./MentionTextarea"
import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { toast } from "sonner"
import { approveTake } from "@/core/actions/takes"
import { cancelGenerationJob } from "@/core/actions/generation-jobs"
import { listProductionShots, pollProductionGeneration, queueProductionShot } from "@/core/actions/production"
import { preflightFilmLocks, type ShotLockStatus } from "@/core/actions/long-form-locks"
import { applyTakeCorrection, proposeTakeCorrection, recordTakeInspection, submitProductionEvaluation } from "@/core/actions/production-review"
import styles from "./ProductionDesk.module.css"
import { recoverFromStaleServerAction } from "@/interface/lib/server-action-recovery"
import { needsProductionTake } from "@/core/utils/production/retry-eligibility"

type Take = { id: string; take_number: number; status: string; output_url: string | null; model_version_used: string | null; review_status?: string; review_notes?: string | null; media_inspection?: unknown; parameters?: unknown; first_frame_url?: string | null; last_frame_url?: string | null; created_at?: string }
type Job = { id: string; status: string; progress: number; error_message: string | null; provider_task_id: string | null; take_id: string | null; created_at?: string }
type Shot = { id: string; name: string; model: string | null; aspect_ratio?: string | null; duration_target: number | null; approved_take_id: string | null; previous_shot_id: string | null; shot_generations: Take[]; generation_jobs: Job[] }
type Correction = { revisionId: string; revisedPrompt: string; changes: string[]; retainedAnchors: string[] }
type ContinuityGate = { shotId: string; takeId: string; nextShotName: string | null; action: "inspect" | "approve" }
type CapturedKeyframes = { frames: string[]; timestamps: number[] }
type EndFrameMatch = { ssim: number | null; passed: boolean; threshold: number }

/** The start and end frames a take was asked to travel between, named by their @tags. */
function takeFrames(take: Take, references: MentionReference[]) {
  const params = (take.parameters || {}) as { start_frame_url?: unknown; end_frame_url?: unknown }
  const tagFor = (url: unknown) => typeof url === "string" && url ? references.find(ref => ref.previewUrl === url)?.label || "previous shot's last frame" : null
  const match = (take.media_inspection as { endFrameMatch?: EndFrameMatch } | null)?.endFrameMatch ?? null
  return { start: tagFor(params.start_frame_url), end: tagFor(params.end_frame_url), match }
}

const active = new Set(["queued", "preparing", "submitted", "generating", "downloading", "processing"])

const CLIENT_KEYFRAME_EDGE = 768
const CLIENT_KEYFRAME_BYTES = 700 * 1024

function waitForVideoReady(video: HTMLVideoElement) {
  return new Promise<void>((resolve, reject) => {
    const timeout = window.setTimeout(() => finish(new Error("The video took too long to prepare a frame. Refresh the take and retry.")), 30_000)
    const finish = (error?: Error) => {
      window.clearTimeout(timeout)
      video.removeEventListener("loadeddata", onSuccess)
      video.removeEventListener("canplay", onSuccess)
      video.removeEventListener("error", onError)
      if (error) reject(error)
      else resolve()
    }
    const onSuccess = () => finish()
    const onError = () => finish(new Error("The video could not be read for continuity review."))
    video.addEventListener("loadeddata", onSuccess, { once: true })
    video.addEventListener("canplay", onSuccess, { once: true })
    video.addEventListener("error", onError, { once: true })
    if (video.readyState >= 2) finish()
    else {
      video.preload = "auto"
      video.load()
    }
  })
}

function seekVideo(video: HTMLVideoElement, timestamp: number) {
  return new Promise<void>((resolve, reject) => {
    if (Math.abs(video.currentTime - timestamp) <= 0.02) { resolve(); return }
    const timeout = window.setTimeout(() => finish(new Error("The video took too long to seek to a review frame.")), 15_000)
    const finish = (error?: Error) => {
      window.clearTimeout(timeout)
      video.removeEventListener("seeked", onSeeked)
      video.removeEventListener("error", onError)
      if (error) reject(error)
      else resolve()
    }
    const onSeeked = () => finish()
    const onError = () => finish(new Error("The video could not seek to a continuity frame."))
    video.addEventListener("seeked", onSeeked, { once: true })
    video.addEventListener("error", onError, { once: true })
    video.currentTime = timestamp
    if (!video.seeking && Math.abs(video.currentTime - timestamp) <= 0.02) finish()
  })
}

/** Width / height for a shot's requested frame ("16:9" → 1.78). */
function aspectValue(aspect: string | null | undefined) {
  const [w, h] = (aspect || "16:9").split(":").map(Number)
  return w > 0 && h > 0 ? w / h : 16 / 9
}

/**
 * Samples three keyframes, conformed to the shot's requested canvas: when the model rendered a
 * different shape, the frame is centre-cropped (never stretched or letterboxed), so the ending frame
 * that anchors the next shot always has the film's shape.
 */
/** The take player in the shot's own shape, at most 560px tall, so vertical takes aren't shown in a wide box. */
export function takeFrameStyle(aspect: string | null | undefined) {
  const value = aspectValue(aspect)
  return { aspectRatio: String(value), width: `min(100%, ${Math.round(560 * value)}px)` }
}

async function captureTakeKeyframes(video: HTMLVideoElement, aspect: string | null | undefined): Promise<CapturedKeyframes> {
  if (video.readyState < 2) await waitForVideoReady(video)
  if (!Number.isFinite(video.duration) || video.duration <= 0 || !video.videoWidth || !video.videoHeight) {
    throw new Error("The video is not ready for keyframe review yet.")
  }
  const originalTime = video.currentTime
  const timestamps = [Math.min(0.15, video.duration / 10), video.duration / 2, Math.max(0, video.duration - 0.15)]
  const target = aspectValue(aspect)
  const rendered = video.videoWidth / video.videoHeight
  // Source window: the largest centred region with the target shape.
  const sw = rendered > target ? video.videoHeight * target : video.videoWidth
  const sh = rendered > target ? video.videoHeight : video.videoWidth / target
  const sx = (video.videoWidth - sw) / 2
  const sy = (video.videoHeight - sh) / 2
  const scale = Math.min(1, CLIENT_KEYFRAME_EDGE / Math.max(sw, sh))
  const canvas = document.createElement("canvas")
  canvas.width = Math.max(1, Math.round(sw * scale))
  canvas.height = Math.max(1, Math.round(sh * scale))
  const context = canvas.getContext("2d")
  if (!context) throw new Error("Your browser cannot prepare keyframes for review.")
  try {
    const frames: string[] = []
    for (const timestamp of timestamps) {
      await seekVideo(video, timestamp)
      context.drawImage(video, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height)
      const dataUrl = canvas.toDataURL("image/jpeg", 0.72)
      const bytes = Math.ceil((dataUrl.length - "data:image/jpeg;base64,".length) * 3 / 4)
      if (bytes > CLIENT_KEYFRAME_BYTES) throw new Error("This video frame is too detailed to inspect in the browser. Please retry once playback is stable.")
      frames.push(dataUrl)
    }
    return { frames, timestamps }
  } finally {
    video.currentTime = originalTime
  }
}

// A later shot cannot be generated until its predecessor has a reviewed ending frame.
function findContinuityGate(shots: Shot[]): ContinuityGate | null {
  for (let index = 0; index < shots.length; index += 1) {
    const shot = shots[index]
    if (shot.approved_take_id) continue

    const take = shot.shot_generations
      .filter(candidate => candidate.status === "completed" && Boolean(candidate.output_url))
      .sort((a, b) => b.take_number - a.take_number)[0]

    // This is the first unresolved shot. A later shot must never become the next action.
    if (!take) return null
    return {
      shotId: shot.id,
      takeId: take.id,
      nextShotName: shots[index + 1]?.name || null,
      action: take.last_frame_url ? "approve" : "inspect",
    }
  }
  return null
}

export function ProductionRunPanel({ productionId, projectId, sceneId, sequenceId, references = [], onFocusShot }: { productionId: string; projectId: string; sceneId: string; sequenceId?: string | null; references?: MentionReference[]; onFocusShot?: (shotNumber: number) => void }) {
  const [shots, setShots] = useState<Shot[]>([])
  const [busy, setBusy] = useState(false)
  // A batch held back because some shots' locked images can't be sent: nothing is submitted until the creator chooses.
  const [heldBatch, setHeldBatch] = useState<{ ready: Shot[]; blocked: { shot: Shot; number: number; issues: string[] }[]; newTake: boolean } | null>(null)
  const [error, setError] = useState("")
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({})
  const [corrections, setCorrections] = useState<Record<string, Correction>>({})
  const [correcting, setCorrecting] = useState<string | null>(null)
  const [scores, setScores] = useState({ story: 5, continuity: 5, visual: 5, editability: 5, notes: "" })
  const [evaluationSaved, setEvaluationSaved] = useState(false)
  const [inspectingTake, setInspectingTake] = useState<string | null>(null)
  const [focusedShot, setFocusedShot] = useState<string | null>(null)
  // Tell the desk which shot is open, so "Adjust production direction" applies to it by default.
  const focusedIndex = shots.findIndex(shot => shot.id === (focusedShot || shots[0]?.id))
  useEffect(() => { if (focusedIndex >= 0) onFocusShot?.(focusedIndex + 1) }, [focusedIndex, onFocusShot])
  const [focusedTakes, setFocusedTakes] = useState<Record<string, string>>({})
  const activeJobKey = shots
    .flatMap(shot => shot.generation_jobs.filter(job => active.has(job.status) && job.provider_task_id).map(job => job.id))
    .sort()
    .join(",")

  // Each shot's current locks, to mark takes made with different locks as outdated (history is kept).
  const [lockChecks, setLockChecks] = useState<Record<number, ShotLockStatus>>({})
  const refresh = useCallback(async () => {
    const [result, checks] = await Promise.all([listProductionShots(productionId), preflightFilmLocks(productionId).catch(() => null)])
    if (result.error) setError(result.error)
    else { setShots(result.data as Shot[]); setError("") }
    if (checks?.data) setLockChecks(Object.fromEntries(checks.data.map(check => [check.shotNumber, check])))
  }, [productionId])

  useEffect(() => { void refresh() }, [refresh])
  useEffect(() => {
    const ids = activeJobKey ? activeJobKey.split(",") : []
    if (!ids.length) return
    let polling = false
    const pollActiveJobs = async () => {
      if (polling) return
      polling = true
      try {
        await Promise.all(ids.map(id => pollProductionGeneration(id)))
        await refresh()
      } catch (cause) {
        if (!recoverFromStaleServerAction(cause)) setError("Status check interrupted. Existing generations are still tracked; retrying shortly.")
      } finally {
        polling = false
      }
    }
    void pollActiveJobs()
    const timer = window.setInterval(() => { void pollActiveJobs() }, 4000)
    return () => window.clearInterval(timer)
  }, [activeJobKey, refresh])

  async function generate(shotsToRun: Shot[], newTake = false, preflighted = false) {
    setBusy(true); setError("")
    // Batch preflight: every shot's locks are checked first. By default one blocked shot holds the whole batch.
    if (!preflighted && shotsToRun.length > 1) {
      const checks = await preflightFilmLocks(productionId).catch(() => null)
      if (!checks || checks.error || !checks.data) { setBusy(false); toast.error(checks?.error || "Could not check locked images. Nothing was submitted."); return }
      const blocked = shotsToRun.flatMap(shot => {
        const number = shots.findIndex(item => item.id === shot.id) + 1
        const check = checks.data!.find(item => item.shotNumber === number)
        return check?.status === "blocked" ? [{ shot, number, issues: check.issues }] : []
      })
      if (blocked.length) {
        setHeldBatch({ ready: shotsToRun.filter(shot => !blocked.some(item => item.shot.id === shot.id)), blocked, newTake })
        setBusy(false)
        return
      }
    }
    try {
      const results = await Promise.allSettled(shotsToRun.map(async shot => ({
        shot,
        result: await queueProductionShot({ productionId, shotId: shot.id, newTake }),
      })))
      results.forEach((outcome, index) => {
        if (outcome.status === "rejected") {
          if (!recoverFromStaleServerAction(outcome.reason)) toast.error(`${shotsToRun[index].name}: submission interrupted. Refresh its status before retrying.`)
          return
        }
        const { shot, result } = outcome.value
        if (result.error) toast.error(`${shot.name}: ${result.error}`)
      })
      await refresh()
    } catch (cause) {
      if (!recoverFromStaleServerAction(cause)) toast.error("Could not submit the production. Refresh and try again.")
    }
    finally { setBusy(false) }
  }

  async function proposeCorrection(take: Take, { imageUrls: referenceImageUrls = [], clips: referenceClips = [] }: { imageUrls?: string[]; clips?: CorrectionClip[] } = {}) {
    setCorrecting(take.id)
    const result = await proposeTakeCorrection({ takeId: take.id, reviewerNote: reviewNotes[take.id] || "", referenceImageUrls, referenceClips }).finally(() => setCorrecting(null))
    if (result.error || !result.data) { toast.error(result.error || "Could not propose a correction"); return }
    setCorrections(current => ({ ...current, [take.id]: result.data as Correction }))
    toast.success("Correction prepared for review")
  }

  async function applyCorrection(takeId: string) {
    const proposal = corrections[takeId]
    if (!proposal) return
    const result = await applyTakeCorrection(proposal.revisionId)
    if (result.error) { toast.error(result.error); return }
    setCorrections(current => { const next = { ...current }; delete next[takeId]; return next })
    toast.success("Corrected prompt applied. Generate another take when ready.")
    await refresh()
  }

  async function inspectTake(takeId: string) {
    setInspectingTake(takeId)
    try {
      const video = document.getElementById(`take-video-${takeId}`) as HTMLVideoElement | null
      if (!video) throw new Error("Open this completed take before starting continuity review.")
      const shot = shots.find(item => item.shot_generations.some(take => take.id === takeId))
      const keyframes = await captureTakeKeyframes(video, shot?.aspect_ratio)
      const response = await fetch(`/api/takes/${takeId}/inspect`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(keyframes),
      })
      const result = await response.json().catch(() => ({}))
      if (!response.ok || !result.ok) { toast.error(result.error || "Keyframe inspection failed"); return }
      toast.success("Keyframe continuity review saved")
      await refresh()
    } catch (cause) { toast.error(cause instanceof Error ? cause.message : "Could not inspect the take. Please try again.") }
    finally { setInspectingTake(null) }
  }

  async function approveContinuityTake(shot: Shot, take: Take) {
    const manualOverride = take.review_status === "rejected"
    if (manualOverride && !window.confirm("The AI continuity review flagged this take. Approve it manually and continue to the next shot?")) return
    const result = await approveTake(shot.id, take.id)
    if (result.error) toast.error(result.error)
    else { toast.success(manualOverride ? "Take approved. The next shot is unlocked." : "Continuity take selected"); await refresh() }
  }

  const allApproved = shots.length > 0 && shots.every(shot => Boolean(shot.approved_take_id))
  const hasTakes = shots.some(shot => shot.shot_generations.length > 0)
  const hasApprovedContinuityFrame = (shot: Shot | undefined) => Boolean(shot?.approved_take_id && shot.shot_generations.some(take => take.id === shot.approved_take_id && take.last_frame_url))
  const continuityReadyShots = shots.filter((shot, index) => needsProductionTake(shot) && (index === 0 || hasApprovedContinuityFrame(shots[index - 1])))
  const continuityGate = findContinuityGate(shots)
  const generationInProgress = shots.some(shot => shot.generation_jobs.some(job => active.has(job.status)))
  // ── Visio: point at a shot and say what's wrong; the crew proposes the fix, applied after a yes ──
  const filmLive = useRef({ shots, focusedShot, focusedTakes, corrections })
  filmLive.current = { shots, focusedShot, focusedTakes, corrections }
  const takeFor = (n: number): { id: string; number: number } | null => {
    const shot = filmLive.current.shots[n - 1]
    if (!shot) return null
    const takes = [...shot.shot_generations].sort((a, b) => b.take_number - a.take_number)
    const take = takes.find((t) => t.id === filmLive.current.focusedTakes[shot.id]) ?? takes[0]
    return take?.status === "completed" ? { id: take.id, number: take.take_number } : null
  }
  const takeForRef = useRef(takeFor); takeForRef.current = takeFor
  const filmDriver = useRef<FilmDriver>({
    shots: () => filmLive.current.shots.length,
    picked: () => Math.max(1, filmLive.current.shots.findIndex((s) => s.id === (filmLive.current.focusedShot || filmLive.current.shots[0]?.id)) + 1),
    takeFor: (n) => takeForRef.current(n),
    focus: (n) => { const shot = filmLive.current.shots[n - 1]; if (shot) setFocusedShot(shot.id) },
    propose: async (n, note) => {
      const take = takeForRef.current(n)
      if (!take) return { error: `Shot ${n} has no finished take to correct yet.` }
      setReviewNotes((current) => ({ ...current, [take.id]: note }))
      setCorrecting(take.id)
      const result = await proposeTakeCorrection({ takeId: take.id, reviewerNote: note, referenceImageUrls: [], referenceClips: [] })
        .catch(() => ({ error: "Couldn't reach the crew. Try again." })).finally(() => setCorrecting(null))
      if (!("data" in result) || result.error || !result.data) return { error: result.error || "The crew couldn't propose a fix." }
      setCorrections((current) => ({ ...current, [take.id]: result.data as Correction }))
      return { changes: (result.data as Correction).changes }
    },
    apply: async (n) => {
      const take = takeForRef.current(n)
      const proposal = take && filmLive.current.corrections[take.id]
      if (!take || !proposal) return "That fix is no longer on screen. Ask again."
      const result = await applyTakeCorrection(proposal.revisionId).catch(() => ({ error: "Couldn't apply the fix. Try again." }))
      if (result.error) return result.error
      setCorrections((current) => { const next = { ...current }; delete next[take.id]; return next })
      await refresh()
      return null
    },
  })
  const registerFilmRoom = useCallback((node: HTMLElement | null) => { if (node) filmDrivers.set(node, filmDriver.current) }, [])

  const focusContinuityGate = () => {
    if (!continuityGate) return
    setFocusedShot(continuityGate.shotId)
    setFocusedTakes(current => ({ ...current, [continuityGate.shotId]: continuityGate.takeId }))
    window.requestAnimationFrame(() => document.getElementById(`shot-workspace-${continuityGate.shotId}`)?.scrollIntoView({ behavior: "smooth", block: "center" }))
  }

  return <section ref={registerFilmRoom} data-film-room className="mt-5 rounded-xl border border-line bg-black/20 p-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h4 className="text-lg font-medium text-white">The screening room</h4><p className="mt-1 text-xs text-white/60">Watch each shot. Choose your take. {shots.filter(shot => shot.approved_take_id).length} of {shots.length} shots selected.</p></div>
      <button {...voiceAction("film_generate", continuityReadyShots.length === 1 ? "Generate the next film take using one generation?" : `Generate ${continuityReadyShots.length} ready film takes using ${continuityReadyShots.length} generations?`,
        [productionId, shots, references], !continuityGate && !heldBatch && continuityReadyShots.length > 0)} disabled={busy || generationInProgress || (!continuityGate && !continuityReadyShots.length)} onClick={() => continuityGate ? focusContinuityGate() : void generate(continuityReadyShots)} className="rounded-full bg-gold-400 px-4 py-2 text-sm font-medium text-black transition-all duration-300 hover:-translate-y-px disabled:opacity-40">{busy ? "Submitting..." : continuityGate ? `${continuityGate.action === "inspect" ? "Review" : "Approve"} shot ${shots.findIndex(shot => shot.id === continuityGate.shotId) + 1}` : `${hasTakes ? "Generate next continuity take" : "Generate opening take"} (${continuityReadyShots.length} ${continuityReadyShots.length === 1 ? "generation" : "generations"})`}</button>
    </div>
    {error && <p role="alert" className="mt-3 text-sm text-amber-200">{error}</p>}
    {heldBatch && <div role="alert" className="mt-3 rounded-xl border border-amber-300/30 bg-amber-300/[0.06] p-4 text-sm text-amber-100">
      <p className="font-medium">Nothing was submitted. {heldBatch.blocked.length} shot{heldBatch.blocked.length === 1 ? "" : "s"} can&apos;t send all their locked images:</p>
      <ul className="mt-2 list-disc space-y-1.5 pl-5 text-xs text-amber-100/90">{heldBatch.blocked.map(item => <li key={item.shot.id}><strong>Shot {item.number} ({item.shot.name}):</strong> {item.issues.join(" ")}</li>)}</ul>
      <div className="mt-3 flex flex-wrap gap-2">
        {heldBatch.ready.length > 0 && <button disabled={busy} className="rounded-full border border-amber-200/50 px-4 py-2 text-xs text-amber-50 hover:bg-amber-200/10 disabled:opacity-40" onClick={() => { const held = heldBatch; setHeldBatch(null); void generate(held.ready, held.newTake, true) }}>Generate only the {heldBatch.ready.length} ready shot{heldBatch.ready.length === 1 ? "" : "s"} (excludes {heldBatch.blocked.map(item => item.number).join(", ")})</button>}
        <button className="rounded-full px-4 py-2 text-xs text-white/70 hover:bg-white/5" onClick={() => setHeldBatch(null)}>Cancel</button>
      </div>
    </div>}
    <div className={styles.shotStrip} aria-label="Choose shot">{shots.map((shot, index) => <button type="button" key={shot.id} data-film-shot={index + 1} aria-pressed={(focusedShot || shots[0]?.id) === shot.id} onClick={() => setFocusedShot(shot.id)}><span>SHOT 0{index + 1}</span><strong>{shot.name}</strong><small>{continuityGate?.shotId === shot.id ? (continuityGate.action === "inspect" ? "Review take" : continuityGate.nextShotName ? "Approve to unlock the next" : "Approve take") : shot.approved_take_id ? (index < shots.length - 1 && !hasApprovedContinuityFrame(shot) ? "Selected · inspect to continue" : "Take selected") : index > 0 && !hasApprovedContinuityFrame(shots[index - 1]) ? "Waiting for previous handoff" : shot.shot_generations.some(take => take.status === "completed") ? "Ready for review" : "Ready for footage"}</small></button>)}</div>
    <div className="mt-4">{shots.filter(shot => shot.id === (focusedShot || shots[0]?.id)).map(shot => {
      const jobs = [...shot.generation_jobs].sort((a, b) => (b.created_at || b.id).localeCompare(a.created_at || a.id)); const job = jobs[0]
      const takes = [...shot.shot_generations].sort((a, b) => b.take_number - a.take_number)
      const shotIndex = shots.findIndex(item => item.id === shot.id)
      const previousShot = shot.previous_shot_id ? shots.find(s => s.id === shot.previous_shot_id) : shots[shotIndex - 1]
      const continuityBlocked = shotIndex > 0 && !hasApprovedContinuityFrame(shots[shotIndex - 1])
      const isContinuityGate = continuityGate?.shotId === shot.id
      return <article id={`shot-workspace-${shot.id}`} key={shot.id} className="rounded-lg border border-line p-3">
        <p className="text-sm text-white">{shot.name}</p><p className="mt-1 text-xs text-white/45">{shot.model} / {shot.duration_target}s requested</p>
        {isContinuityGate && <div className="mt-3 rounded-lg border border-gold-300/30 bg-gold-300/10 p-3 text-xs text-gold-300"><strong>Continuity gate</strong><p className="mt-1">{continuityGate.action === "inspect" ? "Review this take first so its last frame can carry into the next shot." : continuityGate.nextShotName ? "Approve this shot to unlock the next." : "Approve this shot to finish the sequence."}</p></div>}
        {job && <div className="mt-3"><div className="h-1 overflow-hidden rounded bg-white/10"><i className="block h-full bg-gold-300" style={{ width: `${job.progress}%` }} /></div><p className="mt-2 text-xs text-white/55">{job.status}{job.error_message ? `: ${job.error_message}` : ""}</p></div>}
        {takes.length === 0 && <div className={styles.emptyScreen}><span>AWAITING FIRST TAKE</span><p>Your scene begins here.</p><small>Generate footage to open the screening room.</small></div>}
        {takes.length > 0 && <label className="mt-4 block text-xs text-white/65">Review take<select className="ml-3 rounded-lg border border-gold-400/20 bg-[#141c17] p-2 text-white" value={focusedTakes[shot.id] || takes[0].id} onChange={event => setFocusedTakes(current => ({ ...current, [shot.id]: event.target.value }))}>{takes.map(take => <option value={take.id} key={take.id}>Take {take.take_number} · {take.status}{shot.approved_take_id === take.id ? " · selected" : ""}</option>)}</select></label>}
        {takes.filter(take => take.id === (focusedTakes[shot.id] || takes[0]?.id)).map(take => <div key={take.id} className="mt-3 rounded-lg bg-white/5 p-3 sm:p-5">
          <p className="text-xs text-white/60">Take {take.take_number} / {take.status}{shot.approved_take_id === take.id ? " / approved" : ""}</p>
          {(() => {
            const frames = takeFrames(take, references)
            const locked = (take.parameters as { locked_inputs?: { required_image_count?: number; binding_count?: number; endpoint?: string; resolved_bindings?: { key?: string }[]; video_reference_count?: number; video_references?: { key?: string }[] } } | null)?.locked_inputs
            const current = lockChecks[shots.findIndex(item => item.id === shot.id) + 1]?.lockKeys
            const takeKeys = [...(locked?.resolved_bindings ?? []).map(b => b.key ?? ""), ...(locked?.video_references ?? []).map(v => `video:${v.key ?? ""}`)].sort()
            const outdated = current !== undefined && take.status === "completed" && (current.length !== takeKeys.length || current.some((key, i) => key !== takeKeys[i]))
            if (!frames.start && !frames.end && !locked && !outdated) return null
            return <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px]">
              {outdated && <span className="rounded-full border border-amber-300/40 bg-amber-300/10 px-2.5 py-1 text-amber-100" title="This take was made before the shot's locked images or video references last changed. It is kept; generate a new take to use the current locks.">Outdated: locks changed since this take</span>}
              {locked && <span className="rounded-full border border-[#8fd1b9]/30 bg-[#8fd1b9]/10 px-2.5 py-1 text-[#bfe9da]" title={`${locked.binding_count} bindings · ${locked.endpoint}`}>{[locked.required_image_count ? `${locked.required_image_count} required image${locked.required_image_count === 1 ? "" : "s"}` : "", locked.video_reference_count ? `${locked.video_reference_count} video reference${locked.video_reference_count === 1 ? "" : "s"}` : ""].filter(Boolean).join(" · ")} submitted</span>}
              {frames.start && <span className="rounded-full border border-gold-300/30 bg-gold-300/10 px-2.5 py-1 text-gold-200">Start: {frames.start}</span>}
              {frames.end && <span className="rounded-full border border-gold-300/30 bg-gold-300/10 px-2.5 py-1 text-gold-200">End: {frames.end}</span>}
              {frames.end && frames.match && <span className={frames.match.passed ? "text-gold-300" : "text-amber-200"}>{frames.match.passed ? "Continuity handoff: Passed ✓" : `End frame not reached (match ${Math.round((frames.match.ssim ?? 0) * 100)}%, needs ${Math.round(frames.match.threshold * 100)}%)`}</span>}
            </div>
          })()}
          {take.output_url && <video id={`take-video-${take.id}`} className="mx-auto mt-3 block rounded-xl bg-black object-contain" style={takeFrameStyle(shot.aspect_ratio)} src={`/api/media/proxy?url=${encodeURIComponent(take.output_url)}`} controls playsInline preload="metadata" onLoadedMetadata={event => {
            if (take.media_inspection) return
            const video = event.currentTarget
            const safariVideo = video as HTMLVideoElement & { webkitAudioDecodedByteCount?: number }
            const audioDetected = typeof safariVideo.webkitAudioDecodedByteCount === "number" && safariVideo.webkitAudioDecodedByteCount > 0 ? true : null
            void recordTakeInspection({ takeId: take.id, duration: video.duration, width: video.videoWidth, height: video.videoHeight, audioDetected }).then(refresh)
          }} />}
          {take.output_url && take.status === "completed" && <VisualReview url={take.output_url}
            previous={previousShot?.shot_generations.find(t => t.id === previousShot.approved_take_id)?.last_frame_url}
            onNote={(note) => {
              const old = reviewNotes[take.id] || ""
              if (old.includes(note)) return true
              const next = [old, note].filter(Boolean).join("\n")
              if (next.length > 4000) return false
              setReviewNotes(current => ({ ...current, [take.id]: next }))
              return true
            }} />}
          {take.review_status && take.review_status !== "pending" && <p className={`mt-2 text-xs ${take.review_status === "pass" ? "text-gold-300" : "text-amber-200"}`}>Metadata review: {take.review_status}{take.review_notes ? ` / ${take.review_notes}` : ""}</p>}
          {take.status === "completed" && <button disabled={inspectingTake === take.id} onClick={() => void inspectTake(take.id)} className="mt-3 rounded-full border border-gold-300/40 bg-gold-300/10 px-3 py-1.5 text-xs font-medium text-gold-300 disabled:opacity-40">{inspectingTake === take.id ? "Inspecting keyframes..." : "Inspect keyframes with crew"}</button>}
          {take.status === "completed" && shot.approved_take_id !== take.id && take.last_frame_url && <button className={`ml-2 mt-3 rounded-full px-3 py-1.5 text-xs font-medium ${take.review_status === "rejected" ? "border border-amber-200/40 bg-amber-200/10 text-amber-100" : "bg-gold-400 text-black"}`} onClick={() => void approveContinuityTake(shot, take)}>{take.review_status === "rejected" ? "Approve anyway" : "Approve continuity take"}</button>}
          {take.status === "completed" && take.review_status === "rejected" && take.last_frame_url && <p className="mt-2 text-xs text-amber-100/80">AI review is advisory. You can manually approve this inspected take if the result is acceptable.</p>}
          {take.status === "completed" && !take.last_frame_url && <p className="mt-2 text-xs text-white/45">Inspect this take before approval so the crew can lock its ending frame.</p>}
          {take.status === "completed" && <><CorrectionBox note={reviewNotes[take.id] || ""} onNote={value => setReviewNotes(current => ({ ...current, [take.id]: value }))} references={references} busy={correcting === take.id} onSubmit={attachments => void proposeCorrection(take, attachments)} />{corrections[take.id] && <div className="mt-3 rounded-lg bg-black/30 p-3"><p className="text-xs text-white/80">Proposed prompt</p><p className="mt-2 whitespace-pre-wrap text-xs text-white/55">{corrections[take.id].revisedPrompt}</p><p className="mt-2 text-xs text-white/40">Changes: {corrections[take.id].changes.join(" ")}</p><button onClick={() => void applyCorrection(take.id)} className="mt-3 rounded-full bg-gold-400 px-3 py-1.5 text-xs font-medium text-black">Apply to next take</button></div>}</>}
        </div>)}
        {job && active.has(job.status) && <button className="mt-3 text-xs text-white/50" onClick={() => void cancelGenerationJob(job.id).then(refresh)}>Cancel tracking</button>}
        {(!job || !active.has(job.status)) && <button disabled={busy || continuityBlocked} className="mt-4 rounded-full border border-gold-400/25 px-4 py-2 text-sm text-gold-300 disabled:opacity-40" onClick={() => { setFocusedTakes(current => ({ ...current, [shot.id]: "" })); void generate([shot], true) }}>{continuityBlocked ? "Complete previous shot handoff first" : `Generate ${takes.length ? "another" : "first"} take for this shot`}</button>}
      </article>
    })}</div>
    {allApproved && <form className="mt-5 rounded-xl border border-line bg-white/[0.03] p-4" onSubmit={event => { event.preventDefault(); void submitProductionEvaluation({ productionId, ...scores }).then(result => { if (result.error) toast.error(result.error); else { setEvaluationSaved(true); toast.success("Production scorecard saved") } }) }}><div className="flex flex-wrap items-start justify-between gap-3"><div><h5 className="text-sm text-white">Beta production scorecard</h5><p className="mt-1 text-xs text-white/45">Rate the approved cut evidence. This data guides crew improvements.</p></div><button disabled={evaluationSaved} className="rounded-full border border-gold-400/20 px-4 py-2 text-xs text-white disabled:opacity-40">{evaluationSaved ? "Scorecard saved" : "Save scorecard"}</button></div><div className="mt-4 grid gap-3 sm:grid-cols-4">{(["story", "continuity", "visual", "editability"] as const).map(key => <label key={key} className="text-xs capitalize text-white/50">{key}<select value={scores[key]} onChange={event => setScores(current => ({ ...current, [key]: Number(event.target.value) }))} className="mt-1 w-full rounded-lg border border-line bg-black/40 p-2 text-white">{[1,2,3,4,5].map(value => <option key={value} value={value}>{value} / 5</option>)}</select></label>)}</div><textarea value={scores.notes} onChange={event => setScores(current => ({ ...current, notes: event.target.value }))} maxLength={2000} placeholder="Optional production notes" className="mt-3 min-h-16 w-full rounded-lg border border-line bg-black/30 p-2 text-xs text-white placeholder:text-white/30" /></form>}
    <div className="mt-4 flex flex-wrap gap-3"><Link className="text-xs text-gold-300" href={`/dashboard/projects/${projectId}/scenes/${sceneId}`}>Review shots</Link>{sequenceId && <Link className="text-xs text-gold-300" href={`/dashboard/sequences/${sequenceId}`}>Edit first cut</Link>}</div>
  </section>
}
