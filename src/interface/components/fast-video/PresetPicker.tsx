"use client"

import { useState } from "react"
import type * as React from "react"
import { Search, X } from "@/interface/components/ui/icons"
import { PresetCard } from "./PresetCard"
import { NoneTile } from "./preset-visuals"

export type PresetOption = {
  id: string
  name: string
  description?: string
  detail?: string
  visual?: React.ReactNode
  /** Looping MP4 example; cards with one carry a play badge. */
  previewVideo?: string
}

type PresetPickerProps = {
  label: string
  noneLabel: string
  noneDescription: string
  options: PresetOption[]
  selectedId: string
  onSelect: (id: string) => void
  search: string
  onSearch: (value: string) => void
  pinnedIds: string[]
  recentIds: string[]
  onTogglePin: (id: string) => void
  expanded: boolean
  onToggleExpanded: () => void
  totalCount: number
  /** The label stays for screen readers only, when a surrounding row already names the picker. */
  hideLabel?: boolean
}

/**
 * Visual preset chooser shared by every Fast Track preset family: big pictures
 * in a grid. Collapsed it shows the first few plus the current pick; expanded it
 * shows them all. "None" is always first, so presets are never mandatory.
 */
export function PresetPicker({
  label, noneLabel, noneDescription, options, selectedId, onSelect, search, onSearch,
  pinnedIds, recentIds, onTogglePin, expanded, onToggleExpanded, totalCount, hideLabel,
}: PresetPickerProps) {
  const [searchOpen, setSearchOpen] = useState(false)
  const selected = options.find((option) => option.id === selectedId)
  const showSearch = searchOpen || Boolean(search)
  return (
    <section className="space-y-3" aria-label={label}>
      <header className="flex items-center gap-2">
        <p className="min-w-0 flex-1 truncate text-[13px]">
          <span className={hideLabel ? "sr-only" : "font-medium text-ink-1"}>{label}</span>
          <span className={selected ? "text-gold-200" : "text-quiet"}>{hideLabel ? "" : " · "}{selected ? selected.name : noneLabel}</span>
        </p>
        {selectedId ? (
          <button type="button" onClick={() => onSelect("")} aria-label={`Clear ${label.toLowerCase()}`} title="Clear" className="grid size-8 place-items-center rounded-full border border-line text-quiet transition hover:border-line-strong hover:text-white">
            <X className="h-3 w-3" />
          </button>
        ) : null}
        <button type="button" onClick={() => setSearchOpen((open) => !open)} aria-pressed={showSearch} aria-label={`Search ${label.toLowerCase()}`} className={`grid size-8 place-items-center rounded-full border transition ${showSearch ? "border-gold-400/45 bg-gold-400/10 text-gold-100" : "border-line text-quiet hover:border-line-strong hover:text-white"}`}>
          <Search className="h-3 w-3" />
        </button>
        <button type="button" onClick={onToggleExpanded} aria-expanded={expanded} className="h-8 shrink-0 rounded-full border border-line px-3 text-[12px] text-ink-2 transition hover:border-line-strong hover:text-white">
          {expanded ? "Show less" : `See all ${totalCount}`}
        </button>
      </header>

      {showSearch && (
        <label className="lux-rise relative block">
          <Search className="pointer-events-none absolute left-3 top-1/2 z-10 h-3.5 w-3.5 -translate-y-1/2 text-gold-400/60" aria-hidden />
          <input
            autoFocus
            value={search}
            onChange={(event) => onSearch(event.target.value)}
            onKeyDown={(event) => { if (event.key === "Escape") { onSearch(""); setSearchOpen(false) } }}
            placeholder={`Search ${label.toLowerCase()}…`}
            aria-label={`Search ${label.toLowerCase()}`}
            className="h-9 w-full rounded-xl border pl-8 pr-8 text-[12px]"
          />
          {search && (
            <button type="button" aria-label="Clear search" onClick={() => onSearch("")} className="absolute right-2 top-1/2 grid size-5 -translate-y-1/2 place-items-center rounded-full text-faint hover:text-gold-100">
              <X className="h-3 w-3" />
            </button>
          )}
        </label>
      )}

      <div
        role="radiogroup"
        aria-label={label}
        className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-x-3 gap-y-4"
      >
        <PresetCard
          name={noneLabel}
          description={noneDescription}
          visual={<NoneTile />}
          active={!selectedId}
          onSelect={() => onSelect("")}
        />
        {options.map((option) => (
          <PresetCard
            key={option.id}
            name={option.name}
            description={option.description}
            detail={option.detail}
            visual={option.visual}
            previewVideo={option.previewVideo}
            active={selectedId === option.id}
            onSelect={() => onSelect(option.id)}
            pinned={pinnedIds.includes(option.id)}
            recent={recentIds.includes(option.id)}
            onTogglePin={() => onTogglePin(option.id)}
          />
        ))}
      </div>
      {options.length === 0 && (
        <p className="rounded-xl border border-dashed border-line px-3 py-4 text-center text-[11px] text-faint">
          No {label.toLowerCase()} match “{search}”.
        </p>
      )}
    </section>
  )
}

/** Compact segmented choice used for aspect ratio and intensity presets. */
export function SegmentedPreset<T extends string>({ label, options, value, onChange, render }: {
  label: string
  options: readonly T[]
  value: T
  onChange: (value: T) => void
  render?: (option: T, active: boolean) => React.ReactNode
}) {
  return (
    <div className="space-y-1.5">
      <p className="text-[13px] font-medium text-ink-1">{label}</p>
      <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1.5 rounded-xl border border-line bg-black/20 p-1">
        {options.map((option) => {
          const active = option === value
          return (
            <button
              key={option}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => onChange(option)}
              className={`flex min-w-[56px] flex-1 items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-[11px] capitalize transition-all duration-300 ${
                active
                  ? "bg-gold-400 font-semibold text-on-gold"
                  : "text-quiet hover:bg-gold-400/[0.08] hover:text-gold-100"
              }`}
            >
              {render ? render(option, active) : option}
            </button>
          )
        })}
      </div>
    </div>
  )
}

/** Tiny frame glyph that previews an aspect ratio's shape. */
export function AspectGlyph({ ratio, active }: { ratio: string; active: boolean }) {
  const [w, h] = ratio.split(":").map(Number)
  const scale = 14 / Math.max(w, h)
  return (
    <span
      aria-hidden
      className={`inline-block rounded-[2px] border ${active ? "border-on-gold/70" : "border-current opacity-70"}`}
      style={{ width: Math.max(5, w * scale), height: Math.max(5, h * scale) }}
    />
  )
}
