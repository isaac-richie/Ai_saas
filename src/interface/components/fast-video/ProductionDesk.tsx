"use client"

import { StudioOptions } from '@/interface/components/layout/StudioOptions';
import { filmSession, saveFilmDraft } from "./film-draft"
import { FILM_HANDOFF_KEY, joinBrief, takeIdea } from "@/core/config/handoff"
import { useStepBack } from "@/interface/components/layout/step-back"
import { voiceAction } from "../visio/continuation"
import { productionForm, takeFilmApproval } from "./production-form"

import { toast } from "sonner"
import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { applyMechanicalPlanRepair, createProductionRevision, materializeProduction, replaceProductionReferences, restoreProductionVersion, updateProduction } from "@/core/actions/production"
import { AdjustDirection } from "./AdjustDirection"
import { blockingFindings, canApproveProduction, findingsRepairUsed, type ProductionPlan } from "@/core/validation/production-crew"
import { ProductionRunPanel } from "./ProductionRunPanel"
import { ArrowUpRight, Clapperboard, RefreshCw, Wand2 } from "@/interface/components/ui/icons"
import styles from "./ProductionDesk.module.css"
import { ProductionReferences } from "./ProductionReferences"
import { labelProductionAssets, productionAssetsSchema, type ProductionAsset } from "@/core/validation/production-assets"
import { isStaleServerActionError, recoverFromStaleServerAction } from "@/interface/lib/server-action-recovery"

import { filmAspectRatio, productionShotSettingsSchema } from "@/core/validation/production-settings"
import { getKieVideoModelFamily } from "@/core/config/kie-video-models"
import { ProductionShotSettings, ReviseProductionSettings, emptyShotSettings, type ShotSettingDraft } from "./ProductionShotSettings"

import { latestFilms } from "@/core/utils/production/latest-films"
import { fitFilmSettings } from "./ad-form"
import { ProductionPicker } from "./ProductionPicker"
import { FilmAudioDialog, LockedMediaEditor, LockedMediaRow, shotAudioSummary, useFilmLocks } from "./LockedMedia"
import { keepShotLocks } from "@/core/actions/long-form-locks"
import { MentionTextarea, type MentionReference } from "./MentionTextarea"
import { MAX_FILM_SHOTS, MIN_FILM_SHOTS } from "@/core/config/film"

/** Film references as @-mentionable items (tag, thumbnail, role) for the brief and corrections. */
export function productionMentions(assets: ProductionAsset[]): MentionReference[] {
  return labelProductionAssets(assets).map((asset) => ({
    id: asset.id, assetPath: "", name: asset.name, mediaType: asset.mediaType, role: asset.role, roles: [asset.role], label: asset.label,
    previewUrl: asset.mediaType === "image" ? asset.url : undefined, applied: true, priority: "primary", influence: "high", scope: "shot",
    projectId: null, sceneId: null, locked: false, target: "director", trimStart: 0, volume: 1,
  }) as MentionReference)
}

type Production = { planning_context?: { shotSettings?: ShotSettingDraft[]; findingsRepairUsed?: boolean; revisionScope?: { shots: number[] } }; parent_job_id?: string | null; id: string; brief: string; status: "brief" | "awaiting_approval" | "approved"; plan: ProductionPlan | null; reference_assets?: unknown; project_id?: string | null; scene_id?: string | null; sequence_id?: string | null; planning_stage?: "brief" | "story" | "departments" | "shots" | "complete"; planning_error?: string | null; revision_number?: number; created_at?: string | null }
type ProductionView = "brief" | "direction" | "takes"

/** A plain request, so the films load beside the page's server actions instead of after them. */
async function savedFilms(): Promise<{ data?: unknown; error?: string }> {
  return (await fetch("/api/production/list", { cache: "no-store" })).json()
}

export function ProductionDesk({ owner = "demo" }: { owner?: string }) {
  const [draftReady, setDraftReady] = useState(false)
  const [jobs, setJobs] = useState<Production[]>([])
  const [shotSettings, setShotSettings] = useState<ShotSettingDraft[]>(emptyShotSettings)
  const [brief, setBrief] = useState("")
  const [assets, setAssets] = useState<ProductionAsset[]>([])
  const [uploading, setUploading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [ready, setReady] = useState(false)
  const [crewStatus, setCrewStatus] = useState("")
  // The shot the creator is looking at in Takes & review, and a shot card's "Re-plan this shot".
  const [focusShot, setFocusShot] = useState<number | null>(null)
  const [adjustAt, setAdjustAt] = useState<{ shot: number; nonce: number } | null>(null)
  const [confirmingApproval, setConfirmingApproval] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [view, setView] = useState<ProductionView>("brief")
  const [sessionRestored, setSessionRestored] = useState(false)
  const [lockEditor, setLockEditor] = useState<number | null>(null)
  const [lockScope, setLockScope] = useState<"shot" | "scene">("shot")
  const [audioLibrary, setAudioLibrary] = useState<null | "library" | "upload" | "ai">(null)
  const films = latestFilms(jobs)
  /** An earlier version of this film already has shots: approving a new plan updates them in place. */
  const hasShotWorkspace = (job: Production) => jobs.some(other => (other.parent_job_id || other.id) === (job.parent_job_id || job.id) && Boolean(other.project_id))
  /**
   * The version whose shots, Takes and sequence the film is using now: the newest one with a shot
   * workspace. While a new plan is being made, the film's Takes stay here and stay visible.
   */
  const workspaceOf = (job: Production | undefined | null) => job ? jobs
    .filter(other => (other.parent_job_id || other.id) === (job.parent_job_id || job.id) && other.project_id && other.scene_id)
    .sort((a, b) => (b.revision_number || 1) - (a.revision_number || 1))[0] : undefined
  /** Every saved version of this film with a finished plan, newest first, except the one shown. */
  const earlierVersions = (job: Production) => jobs
    .filter(other => other.id !== job.id && (other.parent_job_id || other.id) === (job.parent_job_id || job.id) && other.plan && other.status !== "brief")
    .sort((a, b) => (b.revision_number || 1) - (a.revision_number || 1))
  const selectedRevision = jobs.find(job => job.id === selectedId)
  const selected = films.find(job => (job.parent_job_id || job.id) === (selectedRevision?.parent_job_id || selectedRevision?.id))
  // Long Form image locks for the open film (plan cards and editor).
  const filmLocks = useFilmLocks(selected?.plan ? selected.id : null, view === "direction")

  async function refresh() {
    const result = await savedFilms()
    if (result.error) throw new Error(result.error)
    setJobs(result.data as Production[])
    setReady(true)
  }

  // The brief is ready to type in at once; the saved films can take several seconds. An idea typed on Home
  // goes after anything already being written, and nothing typed meanwhile is replaced.
  const showBrief = useRef(false)
  useEffect(() => {
    const draft = filmSession(owner)
    const saved = typeof draft?.brief === "string" ? draft.brief : ""
    const idea = takeIdea(FILM_HANDOFF_KEY)
    if (idea || saved.trim()) showBrief.current = true
    setBrief(current => joinBrief(current || saved, idea))
    setDraftReady(true)
  }, [owner])

  useEffect(() => {
    let active = true
    savedFilms().then(result => {
      if (!active) return
      if (result.error) setError("Saved productions are temporarily unavailable.")
      else {
        const productions = result.data as Production[]
        let savedId: string | null = null
        let savedView: ProductionView = "brief"
        let hasSavedSession = false
        try {
          const saved = filmSession(owner, productions)
          if (typeof saved?.brief === "string" && saved.brief && !filmSession(owner)) {
            const legacyBrief = saved.brief
            setBrief(current => current || legacyBrief)
            showBrief.current = true
          }
          const restoredSettings = productionShotSettingsSchema.safeParse(saved?.shotSettings)
          if (restoredSettings.success) setShotSettings(restoredSettings.data)
          const restoredAssets = productionAssetsSchema.safeParse(saved?.assets)
          if (restoredAssets.success) setAssets(restoredAssets.data)
          hasSavedSession = Boolean(saved)
          if (typeof saved?.selectedId === "string") savedId = saved.selectedId
          if (saved?.view === "brief" || saved?.view === "direction" || saved?.view === "takes") savedView = saved.view
        } catch {
          // A malformed browser cache must never hide server-saved productions.
        }

        const restored = productions.find(job => job.id === savedId) || productions[0] || null
        setJobs(productions)
        setSelectedId(restored?.id || null)
        const restoredHasShots = restored ? productions.some(other => (other.parent_job_id || other.id) === (restored.parent_job_id || restored.id) && other.project_id) : false
        setView(restored && !showBrief.current ? (!hasSavedSession ? "direction" : savedView === "takes" && !restoredHasShots ? "direction" : savedView) : "brief")
        setReady(true)
        setSessionRestored(true)
      }
    }).catch(() => {
      if (active) setError("Could not load productions. Please reload.")
    })
    return () => { active = false }
  }, [owner])

  useEffect(() => {
    if (!draftReady || (!sessionRestored && !brief && !filmSession(owner))) return
    const metadata = sessionRestored ? { selectedId, view, assets, shotSettings } : undefined
    if (!saveFilmDraft(owner, brief, metadata)) {
      toast.error("Your film brief couldn't be saved in this browser. Copy it before leaving.", { id: "film-draft" })
    }
  }, [owner, draftReady, brief, selectedId, sessionRestored, view, assets, shotSettings])

  useStepBack(view === "brief" ? null : view === "takes" && selected ? { to: "the direction", off: busy, go: () => setView("direction") } : { to: "the brief", off: busy, go: () => setView("brief") })

  function keep(job: Production) {
    setJobs(current => [job, ...current.filter(item => item.id !== job.id)])
    setSelectedId(job.id)
    setView(job.project_id ? "takes" : "direction")
  }

  async function run(work: () => Promise<void>) {
    setBusy(true); setError("")
    try { await work() } catch (cause) {
      if (recoverFromStaleServerAction(cause)) return
      setError(isStaleServerActionError(cause) ? "The studio was updated. Reload once to continue your saved production." : cause instanceof Error ? cause.message : "Please try again.")
    }
    finally { setBusy(false); setCrewStatus("") }
  }

  async function developWithCrew(jobId: string) {
    // Older checkpoints can need an extra department repair pass before shots are compiled.
    for (let step = 0; step < 10; step += 1) {
      const response = await fetch("/api/ad/production-crew", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jobId }) })
      const result = await response.json().catch(() => ({ ok: false, error: response.status >= 500 ? "The crew request timed out. Its completed checkpoint is safe; resume to continue." : "The crew returned an unreadable response." }))
      if (!response.ok || !result.ok) {
        // The toast names what went wrong (expired key, busy AI, timeout...); the banner keeps it on screen.
        if (result.failure?.title) {
          toast.error(result.failure.title, { description: result.failure.description, duration: 12_000 })
          throw new Error(`${result.failure.title}. ${result.failure.description}`)
        }
        throw new Error(result.error || "The director could not continue the plan.")
      }
      setCrewStatus(result.message || "Finalizing production plan")
      await refresh()
      if (result.complete) {
        const refreshed = await savedFilms()
        if (refreshed.error) throw new Error(refreshed.error)
        setJobs(refreshed.data as Production[])
        setCrewStatus("")
        return
      }
    }
    throw new Error("The crew paused after its latest checkpoint. Select Resume crew to continue.")
  }

  return (
    <section className={styles.desk} aria-label="Production Desk" data-film-desk data-film-id={selectedRevision?.id ?? ""} data-film-status={selectedRevision?.status ?? ""} data-film-paused={selectedRevision?.planning_error && selectedRevision.status === "brief" ? "true" : undefined}>
      <header className={styles.header}>
        <div><h2><Clapperboard size={22} strokeWidth={1.5} aria-hidden /> Your vision. <em>A crew to bring it to life.</em></h2><p className={styles.intro}>Describe the film. A crew of seven AI specialists (continuity, camera, light, design, performance, edit and review) plans connected shots for you to approve.</p></div>
      </header>
      <div className={styles.toolbar}>
        <ProductionPicker
          films={films.map(job => ({ id: job.id, title: job.plan?.crew?.bible.title || job.brief.replace(/\s+/g, " ").slice(0, 80), status: job.status, createdAt: job.created_at, aspectRatio: filmAspectRatio(job.planning_context?.shotSettings ?? job.plan?.deliverables) }))}
          selectedId={selected?.id ?? null}
          disabled={busy}
          onSelect={id => { const job = jobs.find(item => item.id === id); setSelectedId(job?.id || null); setFocusShot(null); setView(job ? (workspaceOf(job) ? "takes" : "direction") : "brief") }}
          onDeleted={ids => { setJobs(current => current.filter(job => !ids.includes(job.id))); if (selected && ids.includes(selected.id)) { setSelectedId(null); setView("brief") } }}
        />
        <button type="button" disabled={busy} onClick={() => void run(refresh)} aria-label="Refresh productions"><RefreshCw size={16} /></button>
      </div>
      <nav className={styles.steps} aria-label="Production stages">
        {(["brief", "direction", "takes"] as const).map((stage, index) => <button key={stage} type="button" data-film-brief={ready && stage === "brief" ? "true" : undefined} aria-current={view === stage ? "step" : undefined} disabled={busy || (stage === "direction" && !selected) || (stage === "takes" && !workspaceOf(selected))} onClick={() => setView(stage)}><span>0{index + 1}</span>{stage === "brief" ? "The brief" : stage === "direction" ? "Creative direction" : "Takes & review"}</button>)}
        {workspaceOf(selected)?.sequence_id ? <Link href={`/dashboard/sequences/${workspaceOf(selected)!.sequence_id}`}><span>04</span>Edit & deliver <ArrowUpRight size={14} /></Link> : <span className={styles.locked}><span>04</span>Edit & deliver</span>}
        {workspaceOf(selected)?.project_id && <Link href={`/dashboard/editor?project=${workspaceOf(selected)!.project_id}`} title="Open your finished takes in the AI editor"><Wand2 size={14} aria-hidden /> Edit with AI</Link>}
      </nav>
      <div className={styles.body}>
      {view === "brief" && <div className={styles.briefGrid}><div><h3>Every film starts with a feeling.</h3><p>Tell us who we follow, where we are, and what changes. Your crew will develop connected shots with your chosen models and timing.</p><span className={styles.format}>{MIN_FILM_SHOTS}–{MAX_FILM_SHOTS} shots · your model and timing · {filmAspectRatio(shotSettings)}</span></div>
      <form onSubmit={event => {
        event.preventDefault()
        const plan = takeFilmApproval((event.nativeEvent as SubmitEvent).submitter)
        void run(async () => {
        if (uploading) return
        const settings = productionShotSettingsSchema.safeParse(shotSettings)
        if (!settings.success) throw new Error("Choose a model and duration for each shot.")
        const result = await updateProduction({ action: "create", brief, assets, shotSettings: settings.data })
        if (result.error) throw new Error(result.error)
        if (result.notice) toast.message("Brief condensed to save", { description: result.notice })
        const created = result.data as Production
        keep(created)
        setBrief(current => current === brief ? "" : current)
        setAssets(current => current === assets ? [] : current)
        if (plan && created.id && created.status === "brief" && !created.parent_job_id && !created.plan && created.brief === brief) {
          await developWithCrew(created.id)
        }
      }) }}>
        <label htmlFor="production-brief" className="text-sm text-white/80">What should the audience feel?</label>
        <MentionTextarea
          id="production-brief"
          required
          minLength={8}
          maxLength={50000}
          value={brief}
          onChange={value => { showBrief.current = true; setBrief(value) }}
          references={productionMentions(assets)}
          emptyHint="No references yet. Add images or videos below, then type @ to use them."
          placeholder="A quiet fashion film at dawn. One protagonist, an ivory coat, and a city coming to life… Type @ to use a reference."
          className="mt-2 min-h-28 w-full rounded-xl border border-gold-400/20 bg-black/30 p-4 text-[15px] text-white placeholder:text-white/35 md:text-sm"
        />
        <ProductionShotSettings value={shotSettings} onChange={setShotSettings} disabled={busy} />
        <StudioOptions title="Reference images & videos" summary={assets.length ? String(assets.length) : "Optional"} attention={uploading || assets.length > 0}>
          <ProductionReferences assets={assets} onChange={setAssets} disabled={busy} onBusy={setUploading} />
        </StudioOptions>
        <button data-plan="film" ref={productionForm({
          brief, write: setBrief, available: ready && !busy && !uploading && !assets.length,
          context: [selectedId, assets],
          settings: shotSettings, setSettings: (value) => setShotSettings(value as ShotSettingDraft[]),
          fit: (wanted) => fitFilmSettings(shotSettings, wanted),
          action: `Save a new film brief and ask the crew to plan ${shotSettings.length} shots, ${shotSettings.reduce((sum, shot) => sum + shot.durationSeconds, 0)} seconds in all, ${filmAspectRatio(shotSettings)}`,
        })} disabled={busy || !ready || uploading} className="mt-3 h-12 w-full rounded-full bg-gold-400 px-6 text-sm sm:h-11 sm:w-auto font-medium text-black transition-all duration-300 hover:-translate-y-px disabled:opacity-40">{busy ? "Working..." : "Save film brief"}</button>
      </form></div>}
      {error && <p role="alert" className="mt-4 text-sm text-amber-200">{error}</p>}
      {busy && <div role="status" className={styles.progress}><span />{crewStatus || "Working on your production..."}<small>Completed stages are saved.</small></div>}
      {!ready && !error && <p role="status" className="mt-4 text-sm text-white/60">Loading your productions...</p>}
      <div aria-busy={busy}>
        {/* Sibling keys below must differ: React can't remove a keyed child whose key a sibling repeats,
            so a shared key left a stale screening room behind on every update (stacked panels). */}
        {films.filter(job => job.id === selected?.id && view !== "brief").map(job => <article key={job.id} className={styles.production}>
          <p className="text-[13px] text-white/40 first-letter:uppercase">{job.status.replaceAll("_", " ")}</p>
          <h3 className={styles.productionTitle}>{job.plan?.crew?.bible.title || "Your film, in development."}</h3>
          <ReviseProductionSettings key={`settings-${job.id}`} disabled={busy} initial={job.planning_context?.shotSettings || job.plan?.deliverables.map(shot => ({ model: shot.modelFamilyId, durationSeconds: shot.durationSeconds, ...(shot.aspectRatio === "9:16" || shot.aspectRatio === "1:1" ? { aspectRatio: shot.aspectRatio as "9:16" | "1:1" } : {}) })) || emptyShotSettings()} onSubmit={settings => void run(async () => {
            const result = await createProductionRevision({ productionId: job.id, direction: "Use the selected shot models, durations and lighting. Retime all action, dialogue and transitions to fit, relight shots to their chosen setups; preserve the concept.", shotSettings: settings })
            if (result.error || !result.data) throw new Error(result.error || "Could not save settings.")
            keep(result.data as Production)
            await developWithCrew(result.data.id)
          })} />
          <ProductionReferences
            assets={productionAssetsSchema.safeParse(job.reference_assets).data || []}
            onChange={async (nextAssets) => {
              const result = await replaceProductionReferences({ id: job.id, assets: nextAssets }).catch(() => ({ error: "Could not save the change. Try again.", data: null }))
              if (result.error || !result.data) return result.error || "Could not update the references."
              keep(result.data as Production)
              return null
            }}
            disabled={busy}
            audio={filmLocks.view?.audio.enabled && job.plan ? { count: filmLocks.view.audio.assets.length, aiEnabled: filmLocks.view.audio.aiEnabled, onOpen: tab => setAudioLibrary(tab) } : undefined}
          />
          {filmLocks.view && audioLibrary && <FilmAudioDialog productionId={job.id} view={filmLocks.view} initialTab={audioLibrary} onChanged={filmLocks.reload} onClose={() => setAudioLibrary(null)} />}
          <details className="mt-3 text-sm text-white/60"><summary className="cursor-pointer">Read original brief</summary><p className="mt-3 whitespace-pre-wrap">{job.brief}</p></details>
          {view === "direction" && job.planning_stage && job.status === "brief" && <p className={styles.checkpoint}>Saved progress: {job.planning_stage === "brief" ? "Brief ready for the crew" : job.planning_stage === "story" ? "Visual direction underway" : job.planning_stage === "departments" ? "Department direction ready" : "Shot prompts ready for review"}</p>}
          {view === "direction" && job.planning_error && job.status === "brief" && <p role="status" className="mt-3 text-sm text-amber-200">{/no credits remaining|credit_balance_exhausted|insufficient_quota|ai planning credits are exhausted/i.test(job.planning_error) ? "AI planning is paused because the studio's OpenAI API credits are exhausted. The studio owner needs to add credits, then select Resume crew. Your saved work is safe." : "The crew paused at its saved checkpoint. Resume to continue; no completed planning work was lost."}</p>}
          {view === "direction" && job.plan && <div className="mt-4">
            <p className="text-sm text-white/70">{job.plan.creativeStrategy}</p>
            {job.plan.crew && <details className="mt-4 rounded-xl border border-line p-4">
              <summary className="cursor-pointer text-sm text-gold-300">Production bible and crew review</summary>
              <h4 className="mt-4 text-lg text-white">{job.plan.crew.bible.title}</h4>
              <p className="mt-2 text-sm text-white/70">{job.plan.crew.bible.audienceEmotion}</p>
              <p className="mt-2 text-sm text-white/70">{job.plan.crew.bible.world}</p>
              <ul className="mt-3 list-inside list-disc text-sm text-white/60">{job.plan.crew.bible.continuityAnchors.map((anchor, i) => <li key={i}>{anchor}</li>)}</ul>
              {job.plan.crew.bible.continuityLedger && <div className="mt-4 rounded-xl border border-gold-300/15 bg-gold-300/[0.04] p-4">
                <p className="text-[13px] text-gold-300">Locked continuity contract</p>
                <div className="mt-3 grid gap-2 text-xs text-white/65 sm:grid-cols-2">
                  <p><strong className="text-white/85">Identity</strong><br />{job.plan.crew.bible.continuityLedger.subjectIdentity}</p>
                  <p><strong className="text-white/85">Wardrobe</strong><br />{job.plan.crew.bible.continuityLedger.wardrobe}</p>
                  <p><strong className="text-white/85">Objects</strong><br />{job.plan.crew.bible.continuityLedger.heroObjects.join(", ") || "No hero object"}</p>
                  <p><strong className="text-white/85">World</strong><br />{job.plan.crew.bible.continuityLedger.location} · {job.plan.crew.bible.continuityLedger.environment}</p>
                  <p><strong className="text-white/85">Color and light</strong><br />{job.plan.crew.bible.continuityLedger.palette.join(", ")} · {job.plan.crew.bible.continuityLedger.lighting}</p>
                  <p><strong className="text-white/85">Screen geography</strong><br />{job.plan.crew.bible.continuityLedger.screenDirection}</p>
                </div>
              </div>}
              <div className={styles.departments}>{[
                { name: "Camera", direction: job.plan.crew.camera },
                { name: "Lighting", direction: job.plan.crew.lighting },
                { name: "Production design", direction: job.plan.crew.productionDesign },
                { name: "Performance", direction: job.plan.crew.performance },
              ].filter(department => department.direction).map(department => <details key={department.name}><summary>{department.name}</summary><p>{department.direction?.approach}</p>{department.direction?.shotDirections.map((direction, index) => <p key={index}><strong>Shot {index + 1}</strong> {direction}</p>)}</details>)}</div>
              {job.plan.crew.bible.assumptions.length > 0 && <p className="mt-3 text-sm text-white/60">Creative assumptions: {job.plan.crew.bible.assumptions.join(" ")}</p>}
              <p className="mt-4 text-sm text-white/80">Crew review: {job.plan.crew.review.summary}</p>
              {job.plan.crew.review.findings.map((finding, i) => <p key={i} className="mt-2 text-sm text-amber-200">Shot {finding.shotNumber} / {finding.severity === "blocking" ? "flagged" : finding.severity}: {finding.evidence} {finding.correction}</p>)}
              <p className="mt-3 text-xs text-white/50">The release gate validates executable prompts and handoffs. Flagged crew notes are advisory: you can repair once with the crew or approve anyway.</p>
            </details>}
            <div className="mt-4 grid gap-3 lg:grid-cols-3">{job.plan.deliverables.map((shot, index) => <section key={`${shot.id}-${index}`} className="min-w-0 rounded-lg bg-white/5 p-4">
              <h4 className="text-sm font-medium text-white">{index + 1}. {shot.title}</h4>
              <p className="mt-2 text-xs text-white/50">{getKieVideoModelFamily(shot.modelFamilyId).label} / {shot.durationSeconds}s requested / {shot.aspectRatio}</p>
              <p className="mt-3 text-sm text-white/70">{shot.creatorDirection}</p>
              {shot.continuityStartState && <div className="mt-3 rounded-lg border border-line bg-black/20 p-3 text-xs text-white/55"><p><strong className="text-white/80">Starts</strong> {shot.continuityStartState}</p><p className="mt-1"><strong className="text-white/80">Ends</strong> {shot.continuityEndState}</p><p className="mt-1"><strong className="text-white/80">Allowed changes</strong> {shot.intentionalChanges?.join(", ") || "None"}</p></div>}
              <details className="mt-3 text-xs text-white/60"><summary className="cursor-pointer">Shot prompt</summary><p className="mt-2 whitespace-pre-wrap">{shot.masterPrompt}</p></details>
              {job.status !== "brief" && job.plan && job.plan.deliverables.length >= 2 && <button type="button" disabled={busy} onClick={() => setAdjustAt({ shot: index + 1, nonce: Date.now() })} className="mt-3 rounded-full border border-white/15 px-3 py-1 text-[11px] text-white/70 hover:border-gold-300/50 hover:text-gold-50 disabled:opacity-40">Re-plan this shot</button>}
              {job.planning_context?.revisionScope && job.status !== "approved" && !job.planning_context.revisionScope.shots.includes(index + 1) && <p className="mt-2 text-[11px] text-white/45">Unchanged in this re-plan.</p>}
              {!!shot.productionNotes?.length && <details className="mt-3 text-xs text-white/60"><summary className="cursor-pointer">Editing notes</summary>{shot.productionNotes.map((note, noteIndex) => <p key={noteIndex} className="mt-2 whitespace-pre-wrap">{note}</p>)}</details>}
              {filmLocks.view?.enabled && <LockedMediaRow scene={filmLocks.view.scene} shot={filmLocks.view.shots[index + 1] ?? []} videos={filmLocks.view.video.enabled ? { scene: filmLocks.view.video.scene, shot: filmLocks.view.video.shots[index + 1] ?? [] } : undefined} status={filmLocks.statuses[index + 1]} audio={shotAudioSummary(filmLocks.view, index + 1)} disabled={busy || !filmLocks.view.available} onEdit={() => { setLockScope("shot"); setLockEditor(index + 1) }} onKeep={async () => { const kept = await keepShotLocks({ productionId: job.id, shotNumber: index + 1 }); if (kept.error) toast.error(kept.error); else await filmLocks.reload() }} />}
            </section>)}</div>
            {filmLocks.view && !filmLocks.view.available && <p className="mt-3 text-xs text-white/45">Locked references need a database update before they can be saved.</p>}
            {filmLocks.view && lockEditor !== null && <LockedMediaEditor
              key={`${job.id}-${lockEditor}-${filmLocks.view.revision}`}
              productionId={job.id}
              shotNumber={lockEditor}
              shotCount={job.plan.deliverables.length}
              shotTitle={job.plan.deliverables[lockEditor - 1]?.title ?? ""}
              view={filmLocks.view}
              status={filmLocks.statuses[lockEditor]}
              onClose={() => setLockEditor(null)}
              onSaved={filmLocks.reload}
              onLibraryChanged={async () => { await Promise.all([refresh().catch(() => undefined), filmLocks.reload()]) }}
              initialScope={lockScope}
              onScopeChange={setLockScope}
            />}
          </div>}
          {job.status === "brief" && <button disabled={busy} className="mt-4 rounded-full border border-gold-400/25 px-4 py-2 text-sm text-white transition-all duration-300 hover:border-gold-300/60 hover:bg-gold-400/10 hover:text-gold-50 disabled:pointer-events-none disabled:opacity-40" onClick={() => void run(async () => {
            await developWithCrew(job.id)
          })}>{job.planning_stage && job.planning_stage !== "brief" ? "Resume crew" : job.parent_job_id ? "Update plan" : "Develop with crew"}</button>}
          {job.status === "awaiting_approval" && blockingFindings(job.plan).length === 0 && <button {...voiceAction("film_approve", "Approve the direction for this film?", [job.id, job.plan])} disabled={busy || !canApproveProduction(job.plan)} className="mt-4 rounded-full border border-gold-400/25 px-4 py-2 text-sm text-white transition-all duration-300 hover:border-gold-300/60 hover:bg-gold-400/10 hover:text-gold-50 disabled:pointer-events-none disabled:opacity-40" onClick={() => void run(async () => {
            const result = await updateProduction({ action: "approve", id: job.id })
            if (result.error) throw new Error(result.error)
            keep(result.data as Production)
          })}>Approve direction</button>}
          {job.status === "awaiting_approval" && canApproveProduction(job.plan) && blockingFindings(job.plan).length > 0 && <div className="mt-4 rounded-xl border border-gold-300/25 bg-gold-300/[0.04] p-4 text-sm" role="status" aria-label="Crew notes">
            <p className="text-gold-200">The crew flagged {blockingFindings(job.plan).length === 1 ? "1 continuity note" : `${blockingFindings(job.plan).length} continuity notes`}. They are advisory — your call.</p>
            <ul className="mt-2 list-disc space-y-2 pl-5 text-white/75">{blockingFindings(job.plan).map((finding, index) => <li key={index}><strong>Shot {finding.shotNumber}:</strong> {finding.evidence}<p className="mt-1 text-white/55">Suggested fix: {finding.correction}</p></li>)}</ul>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              {!findingsRepairUsed(job.planning_context) && <button disabled={busy} className="rounded-full bg-gold-400 px-4 py-2 text-sm font-medium text-black transition-all duration-300 hover:-translate-y-px disabled:opacity-40" onClick={() => void run(async () => {
                const result = await createProductionRevision({ productionId: job.id, direction: "Repair the plan using the crew's flagged continuity notes.", repair: true })
                if (result.error || !result.data) throw new Error(result.error || "Could not create a repair revision.")
                const repaired = result.data as Production
                keep(repaired)
                await developWithCrew(repaired.id)
              })}>Repair with crew</button>}
              {confirmingApproval === job.id
                ? <>
                  <button disabled={busy} className="rounded-full border border-gold-300/60 px-4 py-2 text-sm text-gold-100 disabled:opacity-40" onClick={() => void run(async () => {
                    const result = await updateProduction({ action: "approve", id: job.id, acknowledgeFindings: true })
                    if (result.error) throw new Error(result.error)
                    setConfirmingApproval(null)
                    keep(result.data as Production)
                  })}>Confirm approval with open notes</button>
                  <button disabled={busy} className="text-xs text-white/55 underline-offset-4 hover:underline" onClick={() => setConfirmingApproval(null)}>Cancel</button>
                </>
                : <button disabled={busy} className="rounded-full border border-gold-400/25 px-4 py-2 text-sm text-white transition-all duration-300 hover:border-gold-300/60 hover:bg-gold-400/10 hover:text-gold-50 disabled:pointer-events-none disabled:opacity-40" onClick={() => setConfirmingApproval(job.id)}>Approve anyway</button>}
            </div>
            {findingsRepairUsed(job.planning_context) && <p className="mt-3 text-xs text-white/50">The crew has already repaired this film once. Approve anyway, or use Adjust production direction for a new pass.</p>}
          </div>}
          {job.status === "awaiting_approval" && !canApproveProduction(job.plan) && <div className="mt-3 rounded-lg border border-amber-200/20 p-4 text-sm text-amber-200" role="status">
            <p>Plan needs revision before approval. Your saved work is safe.</p>
            <ul className="mt-2 list-disc space-y-2 pl-5">{job.plan?.crew?.review.findings.filter(finding => finding.severity === "blocking").map((finding, index) => <li key={index}><strong>Shot {finding.shotNumber}:</strong> {finding.evidence}<p className="mt-1 text-white/70">Required fix: {finding.correction}</p></li>)}</ul>
            <p className="mt-3 text-white/60">Try automatic repair first for a mechanically truncated prompt. It does not call the AI planner. Crew repair reuses saved specialist direction when the brief, references and timing are unchanged; it then reruns shot editing and review.</p>
          </div>}
          {job.status === "awaiting_approval" && !canApproveProduction(job.plan) && <button disabled={busy} className="mt-3 rounded-full border border-gold-300/50 px-4 py-2 text-sm text-gold-300 disabled:opacity-40" onClick={() => void run(async () => {
            const result = await applyMechanicalPlanRepair(job.id)
            if (result.error || !result.data) throw new Error(result.error || "Could not apply the automatic repair.")
            keep(result.data as Production)
          })}>Apply automatic prompt repair</button>}
          {job.status === "awaiting_approval" && !canApproveProduction(job.plan) && <button disabled={busy} className="mt-3 rounded-full bg-gold-400 px-4 py-2 text-sm font-medium text-black transition-all duration-300 hover:-translate-y-px disabled:opacity-40" onClick={() => void run(async () => {
            const result = await createProductionRevision({ productionId: job.id, direction: "Repair the blocked plan using all saved reviewer findings.", repair: true })
            if (result.error || !result.data) throw new Error(result.error || "Could not create a repair revision.")
            const repaired = result.data as Production
            keep(repaired)
            await developWithCrew(repaired.id)
          })}>Repair plan with crew</button>}
          {view === "direction" && job.status === "approved" && <p className="mt-4 text-sm text-gold-300">Direction approved. {job.project_id ? "Continue to Takes & review to direct your production." : hasShotWorkspace(job) ? "Apply it to your shots: each shot gets its new direction, and its Takes, approved take and locked images stay." : "Create the workspace to begin generating your shots."}</p>}
          {view === "direction" && job.project_id && <button {...voiceAction("film_takes", "Open the takes for this film?", [job.id, job.project_id])} className="mt-4 rounded-full bg-gold-400 px-5 py-2.5 text-sm font-medium text-black transition-all duration-300 hover:-translate-y-px" onClick={() => setView("takes")}>Continue to takes</button>}
          {job.status === "approved" && !job.project_id && <button {...voiceAction("film_workspace", "Create a new shot workspace for the approved film?", [job.id, job.plan], !hasShotWorkspace(job))} disabled={busy} className="mt-4 rounded-full bg-gold-400 px-4 py-2 text-sm font-medium text-black transition-all duration-300 hover:-translate-y-px disabled:opacity-40" onClick={() => void run(async () => {
            const result = await materializeProduction(job.id)
            if (result.error || !result.data) throw new Error(result.error || "Could not create workspace.")
            keep({ ...job, project_id: result.data.projectId, scene_id: result.data.sceneId, sequence_id: result.data.sequenceId })
          })}>{hasShotWorkspace(job) ? "Apply to my shots" : "Create production workspace"}</button>}
          {job.project_id && job.scene_id && <div className="mt-4 flex flex-wrap gap-3">
            <Link className="rounded-full bg-gold-400 px-4 py-2 text-sm font-medium text-black transition-all duration-300 hover:-translate-y-px" href={`/dashboard/projects/${job.project_id}/scenes/${job.scene_id}`}>Open shot workspace</Link>
            {job.sequence_id && <Link className="rounded-full border border-gold-400/25 px-4 py-2 text-sm text-white" href={`/dashboard/sequences/${job.sequence_id}`}>Open first cut</Link>}
          </div>}
          {view === "takes" && workspaceOf(job) && workspaceOf(job)!.id !== job.id && job.status !== "approved" && <p role="status" className="mt-4 rounded-lg border border-gold-300/20 bg-gold-300/[0.04] p-3 text-xs text-white/70">A new plan is in progress in Creative direction. These are your current shots and Takes; they stay as they are until you apply the new plan.</p>}
          {view === "takes" && workspaceOf(job) && <ProductionRunPanel key={`takes-${workspaceOf(job)!.id}`} productionId={workspaceOf(job)!.id} projectId={workspaceOf(job)!.project_id!} sceneId={workspaceOf(job)!.scene_id!} sequenceId={workspaceOf(job)!.sequence_id} references={productionMentions(productionAssetsSchema.safeParse(workspaceOf(job)!.reference_assets).data ?? [])} onFocusShot={setFocusShot} />}
          {job.status !== "brief" && job.plan && <AdjustDirection
            key={`adjust-${job.id}`}
            shots={job.plan.deliverables.map(shot => shot.title)}
            focusShot={focusShot}
            openAt={adjustAt}
            hasWork={hasShotWorkspace(job)}
            disabled={busy}
            onSubmit={request => run(async () => {
              const result = await createProductionRevision({ productionId: job.id, ...request })
              if (result.error || !result.data) throw new Error(result.error || "Could not start the re-plan.")
              keep(result.data as Production)
              setView("direction")
              // Run the crew straight away: a one-shot re-plan writes only that shot, then the review.
              await developWithCrew(result.data.id)
            })}
          />}
          {earlierVersions(job).length > 0 && <details className="mt-3 rounded-xl border border-line p-3 text-xs text-white/60" data-testid="earlier-versions">
            <summary className="cursor-pointer text-white/55">Earlier versions ({earlierVersions(job).length})</summary>
            <p className="mt-2 text-white/45">Every re-plan is saved. Restoring a version makes it the plan to approve; applying it keeps your shots and Takes.</p>
            <ul className="mt-2 space-y-1.5">{earlierVersions(job).map(version => <li key={version.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white/[0.03] px-3 py-2">
              <span className="min-w-0">Version {version.revision_number || 1}{version.planning_context?.revisionScope ? ` · re-planned shot ${version.planning_context.revisionScope.shots.join(", ")}` : ""}{version.created_at ? ` · ${new Date(version.created_at).toLocaleDateString(undefined, { day: "numeric", month: "short" })}` : ""}</span>
              <button type="button" disabled={busy} onClick={() => void run(async () => {
                const result = await restoreProductionVersion({ productionId: job.id, versionId: version.id })
                if (result.error || !result.data) throw new Error(result.error || "Could not restore that version.")
                keep(result.data as Production)
                setView("direction")
                toast.success(`Version ${version.revision_number || 1} restored`, { description: "Approve it, then apply it to your shots." })
              })} className="rounded-full border border-gold-400/25 px-3 py-1 text-[11px] text-white hover:border-gold-300/60 disabled:opacity-40">Restore</button>
            </li>)}</ul>
          </details>}
        </article>)}
      </div>
      </div>
    </section>
  )
}
