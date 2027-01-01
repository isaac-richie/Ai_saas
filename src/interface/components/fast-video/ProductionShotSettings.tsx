"use client"

import { StudioOptions } from '@/interface/components/layout/StudioOptions';
import { useId, useRef, useState } from "react"
import { FILM_ASPECT_RATIOS, filmAspectRatio, productionShotSettingsSchema, type FilmAspectRatio, type ProductionShotSettings as Settings } from "@/core/validation/production-settings"
import { KIE_VIDEO_MODEL_FAMILIES, MIN_FAST_TRACK_SECONDS, enabledVideoModels, maxVideoSeconds, modelForChoice, type VideoModelChoice } from "@/core/config/kie-video-models"
import { MAX_FILM_SHOTS, MIN_FILM_SHOTS } from "@/core/config/film"
import styles from "./ProductionShotSettings.module.css"
import { LightingPicker, LightingSwatch } from "./lighting-visuals"
import { VideoModelPicker } from "../video-model/VideoModelPicker"
import { findLightingPreset } from "@/core/config/lighting-presets"

export type ShotSettingDraft = { model: string; auto?: boolean; durationSeconds: number; lighting?: string; aspectRatio?: FilmAspectRatio }
/** Film shots open on a picture or on the last frame before them, so Auto only picks models that can. */
const filmNeeds = (seconds: number) => ({ seconds, exactFrame: true })
const autoModel = (seconds: number) => modelForChoice("auto", filmNeeds(seconds)).id
// New films start ready to go: Auto at 5 s per shot; every shot can be changed.
export const emptyShotSettings = (): ShotSettingDraft[] => Array.from({ length: 3 }, () => ({ model: autoModel(5), auto: true, durationSeconds: 5 }))
const modelName = (model: string) => KIE_VIDEO_MODEL_FAMILIES.find((item) => item.id === model)?.label ?? "Pick a model"
const runtime = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
const MIN_SHOTS = MIN_FILM_SHOTS
const MAX_SHOTS = MAX_FILM_SHOTS
/** Every whole-second length the model accepts on Kie. */
export const durationsFor = (model: string) => {
  const family = KIE_VIDEO_MODEL_FAMILIES.find((item) => item.id === model)
  return family ? Array.from({ length: family.maxSeconds - family.minSeconds + 1 }, (_, i) => family.minSeconds + i) : []
}

/** Keeps a shot ready when its model changes: unsupported timing snaps to the nearest allowed length. */
export function retimeForModel(model: string, seconds: number) {
  const allowed = durationsFor(model)
  if (!allowed.length) return 0
  if (!seconds) return 10
  return allowed.reduce((best, candidate) => Math.abs(candidate - seconds) < Math.abs(best - seconds) ? candidate : best, allowed[0])
}

const FRAMES: Record<FilmAspectRatio, { label: string; hint: string; w: number; h: number }> = {
  "16:9": { label: "16:9", hint: "YouTube, trailers, ads", w: 16, h: 9 },
  "9:16": { label: "9:16", hint: "TikTok, Reels, Shorts", w: 9, h: 16 },
  "1:1": { label: "1:1", hint: "Feeds, square ads", w: 12, h: 12 },
}

/** A small outline of the frame's shape, drawn to scale inside a 16×16 box. */
function FrameIcon({ ratio }: { ratio: FilmAspectRatio }) {
  const { w, h } = FRAMES[ratio]
  return <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" style={{ flexShrink: 0 }}><rect x={(16 - w) / 2 + 0.75} y={(16 - h) / 2 + 0.75} width={w - 1.5} height={h - 1.5} rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.3" /></svg>
}

const LENGTH_PRESETS = [
  { seconds: 30, label: "30 sec" },
  { seconds: 60, label: "1 min" },
  { seconds: 120, label: "2 min" },
  { seconds: 240, label: "4 min" },
] as const

export function ProductionShotSettings({ value, onChange, disabled }: { value: ShotSettingDraft[]; onChange: (value: ShotSettingDraft[]) => void; disabled: boolean }) {
  const [selection, setSelection] = useState(0)
  const tabs = useRef<(HTMLButtonElement | null)[]>([])
  const id = useId()
  const selected = Math.min(selection, Math.max(0, value.length - 1))
  const shot = value[selected]
  const total = value.reduce((sum, item) => sum + item.durationSeconds, 0)
  const incomplete = value.filter(item => !item.model || !item.durationSeconds).length
  const durations = shot?.auto
    ? Array.from({ length: maxVideoSeconds() - MIN_FAST_TRACK_SECONDS + 1 }, (_, i) => MIN_FAST_TRACK_SECONDS + i)
    : durationsFor(shot?.model ?? "")
  const allAuto = value.every(item => item.auto)
  const sharedModel = allAuto ? "auto" : value.every(item => item.model && !item.auto && item.model === value[0].model) ? value[0].model : ""
  const frame = filmAspectRatio(value)
  const sharedLighting = value.every(item => (item.lighting || "") === (value[0].lighting || "")) ? value[0].lighting || "" : null
  function update(patch: Partial<ShotSettingDraft>) {
    if (!disabled) onChange(value.map((item, index) => index === selected ? { ...item, ...patch } : item))
  }
  /** One shot with this choice. Auto keeps the length and finds a model for it; a model keeps itself and moves the length into range. */
  function withModel(item: ShotSettingDraft, choice: VideoModelChoice): ShotSettingDraft {
    if (choice === "auto") return { ...item, model: autoModel(item.durationSeconds || 10), auto: true, durationSeconds: item.durationSeconds || 10 }
    return { ...item, model: choice, auto: undefined, durationSeconds: retimeForModel(choice, item.durationSeconds || 10) }
  }
  function setModel(choice: VideoModelChoice) {
    if (!disabled) onChange(value.map((item, index) => index === selected ? withModel(item, choice) : item))
  }
  function setModelForAll(choice: VideoModelChoice) {
    if (!disabled) onChange(value.map(item => withModel(item, choice)))
  }
  function setDuration(durationSeconds: number) {
    update({ durationSeconds, ...(shot.auto ? { model: autoModel(durationSeconds) } : {}) })
  }
  // The frame belongs to the whole film: every shot is made in the same shape.
  function setFrame(aspectRatio: FilmAspectRatio) {
    if (!disabled) onChange(value.map(item => ({ ...item, aspectRatio })))
  }
  // One lighting setup for every shot; each shot can still be changed on its own below.
  function setLightingForAll(lighting: string) {
    if (!disabled) onChange(value.map(item => ({ ...item, lighting: lighting || undefined })))
  }
  function resize(count: number) {
    if (disabled || count < MIN_SHOTS || count > MAX_SHOTS) return
    const last = value[value.length - 1] ?? { model: "", durationSeconds: 0 }
    onChange(count > value.length ? [...value, ...Array.from({ length: count - value.length }, () => ({ ...last }))] : value.slice(0, count))
    if (count <= selected) setSelection(count - 1)
  }
  function select(index: number) {
    setSelection(index)
    tabs.current[index]?.focus()
    tabs.current[index]?.scrollIntoView({ block: "nearest", inline: "nearest" })
  }
  if (!shot) return null

  return <fieldset disabled={disabled} className={styles.console}>
    <legend className={styles.srOnly}>Shot models, timing and lighting</legend>
    <div className={styles.topbar}>
      <div><h4 className={styles.heading}>Shape the pace</h4><span className={styles.eyebrow}>How long the film runs, and each shot&rsquo;s model and timing.</span></div>
      <div className={styles.runtime} aria-live="polite"><strong>{runtime(total)}</strong><span>{value.length} shots <i /> planned runtime</span></div>
    </div>

    <div className={styles.frame}>
      <span className={styles.label}>Aspect ratio</span>
      <div role="group" aria-label="Aspect ratio for every shot" className={styles.lengths}>{FILM_ASPECT_RATIOS.map(ratio => <button key={ratio} type="button" aria-pressed={frame === ratio} title={FRAMES[ratio].hint} onClick={() => setFrame(ratio)}><span className="inline-flex items-center justify-center gap-1.5"><FrameIcon ratio={ratio} />{FRAMES[ratio].label}<small className="hidden opacity-70 xl:inline">· {FRAMES[ratio].hint}</small></span></button>)}</div>
    </div>

    <div className={styles.setup}>
      <div>
        <span className={styles.label}>Film length</span>
        <div role="group" aria-label="Film length presets" className={styles.lengths}>{LENGTH_PRESETS.map(({ seconds, label }) => <button key={seconds} type="button" aria-pressed={total === seconds && value.length === seconds / 10 && value.every(item => item.durationSeconds === 10)} onClick={() => {
          setSelection(0)
          onChange(Array.from({ length: seconds / 10 }, (_, index) => ({ ...withModel({ ...(value[index] ?? value[0]), durationSeconds: 10 }, (value[index] ?? value[0])?.auto ? "auto" : ((value[index] ?? value[0])?.model || "auto") as VideoModelChoice), aspectRatio: frame, ...(value[index]?.lighting ?? value[0]?.lighting ? { lighting: value[index]?.lighting ?? value[0]?.lighting } : {}) })))
        }}>{label}</button>)}</div>
      </div>
      <div>
        <span className={styles.label}>Shots <small style={{ opacity: 0.7, fontWeight: 400 }}>· up to {MAX_SHOTS}</small></span>
        <div className={styles.counter} role="group" aria-label="Number of shots">
          <button type="button" aria-label="Remove a shot" disabled={disabled || value.length <= MIN_SHOTS} onClick={() => resize(value.length - 1)}>−</button>
          <output aria-live="polite">{value.length}</output>
          <button type="button" aria-label="Add a shot" disabled={disabled || value.length >= MAX_SHOTS} onClick={() => resize(value.length + 1)}>+</button>
        </div>
      </div>
      <div>
        <span className={styles.label}>Model for all shots</span>
        <div role="group" aria-label="Model for all shots" className={styles.lengths} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(96px, 1fr))" }}>{(["auto", ...enabledVideoModels().map((family) => family.id)] as VideoModelChoice[]).map(model => <button key={model} type="button" aria-pressed={sharedModel === model} onClick={() => setModelForAll(model)}>{model === "auto" ? "Auto" : modelName(model)}</button>)}</div>
      </div>
    </div>

    <StudioOptions title="Lighting & individual shots" summary={incomplete ? "Check settings" : `${value.length} shots`} attention={Boolean(incomplete)}>
    <div className="mx-4 mt-4 rounded-2xl border border-white/[0.06] bg-black/20 p-3 sm:mx-7">
      <LightingPicker
        label="Lighting for every shot"
        noneLabel={sharedLighting === null ? "Mixed: set per shot below" : "The crew lights each shot"}
        value={sharedLighting ?? ""}
        onChange={setLightingForAll}
        wide
        disabled={disabled}
      />
    </div>

    <div className={styles.timeline} role="tablist" aria-label="Select a shot to edit">{value.map((item, index) => <button type="button" key={index} ref={node => { tabs.current[index] = node }} role="tab" id={`${id}-shot-${index}`} aria-controls={`${id}-editor`} aria-selected={index === selected} tabIndex={index === selected ? 0 : -1} onClick={() => setSelection(index)} onKeyDown={event => {
      const next = event.key === "ArrowRight" ? (index + 1) % value.length : event.key === "ArrowLeft" ? (index - 1 + value.length) % value.length : event.key === "Home" ? 0 : event.key === "End" ? value.length - 1 : null
      if (next !== null) { event.preventDefault(); select(next) }
    }} className={styles.shot} data-model={item.model || "none"} style={{ flexGrow: Math.max(item.durationSeconds, 4) }}>
      <span className={styles.shotTop}><span>Shot {index + 1}</span><span className={styles.dot} data-ready={!!item.model && !!item.durationSeconds} /></span>
      <strong>{item.durationSeconds || "--"}<small>sec</small></strong>
      <span className={styles.shotModel}>{modelName(item.model)}</span>
      {item.lighting ? <span className="mt-1 flex items-center gap-1.5 truncate text-[11px] text-gold-200/90"><LightingSwatch id={item.lighting} className="size-3.5 shrink-0 rounded-full" />{findLightingPreset(item.lighting)?.name}</span> : null}
      <span className={styles.ruler} aria-hidden="true" />
    </button>)}</div>

    <div role="tabpanel" id={`${id}-editor`} aria-labelledby={`${id}-shot-${selected}`} className={styles.editor}>
      <div className={styles.editorTitle}><strong>Shot {selected + 1}</strong><span>Set the look and timing.</span></div>
      <div className="col-span-full"><VideoModelPicker value={shot.auto ? "auto" : shot.model as VideoModelChoice} onChange={setModel} needs={{ seconds: shot.durationSeconds }} disabled={disabled} />
        {shot.model === "muse" && <p className="mt-2 text-[12.5px] leading-snug text-quiet">Muse opens close to the last frame of the shot before, but small details can shift. For a seamless join, choose Auto.</p>}
      </div>
      <div className={styles.durationControl}><span className={styles.label} id={`${id}-duration`}>Duration</span>
        {durations.length
          ? <div className="flex min-h-11 items-center gap-4"><input type="range" aria-labelledby={`${id}-duration`} aria-valuetext={`${shot.durationSeconds} seconds`} min={durations[0]} max={durations[durations.length - 1]} step={1} value={shot.durationSeconds} onChange={event => setDuration(Number(event.target.value))} className="h-2 min-w-0 flex-1 cursor-pointer accent-gold-400" /><output className="w-12 text-right text-[13px] tabular-nums text-gold-100">{shot.durationSeconds} s</output></div>
          : <small>Select a model first</small>}
      </div>
      <div className="col-span-full border-t border-white/[0.06] pt-4">
        <LightingPicker
          label={`Shot ${selected + 1} lighting`}
          noneLabel="The crew decides"
          value={shot.lighting || ""}
          onChange={lighting => update({ lighting: lighting || undefined })}
          wide
          disabled={disabled}
        />
      </div>
    </div>
    </StudioOptions>
    <div className={styles.footnote} aria-live="polite"><span>{incomplete ? `${incomplete} ${incomplete === 1 ? "shot needs" : "shots need"} a model or duration. Tip: set a model for all shots above.` : "All shots configured."}</span><span>Longer films use more generations.</span></div>
  </fieldset>
}

export function ReviseProductionSettings({ initial, disabled, onSubmit }: { initial: ShotSettingDraft[]; disabled: boolean; onSubmit: (settings: Settings) => void }) {
  const [value, setValue] = useState(initial)
  const parsed = productionShotSettingsSchema.safeParse(value)
  const changed = JSON.stringify(value) !== JSON.stringify(initial)
  const frameChanged = filmAspectRatio(value) !== filmAspectRatio(initial)
  return <details className={styles.revision}><summary><span className={styles.summaryIcon} aria-hidden="true">＋</span><span>Sequence settings<small>Models, timing, lighting & film length</small></span><span className={styles.summaryAction}>Edit sequence</span></summary>
    <ProductionShotSettings value={value} onChange={setValue} disabled={disabled} />
    <div className={styles.savebar}><div><strong>{changed ? "Ready for a new direction?" : "Your current sequence"}</strong><p>Rebuilding asks the AI to retime the plan. Existing takes stay in their workspace.</p>{frameChanged && <p role="alert" className="mt-1 text-amber-200">You changed the aspect ratio to {filmAspectRatio(value)}. Takes already made are {filmAspectRatio(initial)} and won&rsquo;t match: regenerate them after rebuilding.</p>}</div><div className={styles.actions}>
      {changed && <button type="button" disabled={disabled} className={styles.reset} onClick={() => setValue(initial)}>Reset changes</button>}
      <button type="button" disabled={disabled || !parsed.success || !changed} onClick={() => { if (!disabled && parsed.success && changed) onSubmit(parsed.data) }} className={styles.rebuild}>{disabled ? "Working…" : "Rebuild production plan"}<span aria-hidden="true">↗</span></button>
    </div></div>
  </details>
}
