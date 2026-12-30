"use client"

import { useState } from "react"
import type * as React from "react"
import { Check, Play, Star } from "@/interface/components/ui/icons"

/** One preset: a big picture with its name underneath. */
export function PresetCard({ name, description, detail, visual, previewVideo, active, onSelect, pinned, recent, onTogglePin }: {
  name: string
  description?: string
  detail?: string
  visual?: React.ReactNode
  previewVideo?: string
  active: boolean
  onSelect: () => void
  pinned?: boolean
  recent?: boolean
  onTogglePin?: () => void
}) {
  const [playing, setPlaying] = useState(false)
  return (
    <div data-active={active} className="preset-card group relative min-w-0">
      <button
        type="button"
        role="radio"
        aria-checked={active}
        title={description}
        onClick={onSelect}
        className="block w-full rounded-lg text-left"
      >
        <span className={`relative block aspect-[4/3] overflow-hidden rounded-lg bg-ground-2 outline-2 outline-offset-2 transition-[outline-color] duration-200 ${active ? "outline-gold-400" : "outline-transparent"}`}>
          {playing && previewVideo
            ? <video src={previewVideo} autoPlay loop muted playsInline className="absolute inset-0 h-full w-full object-cover" />
            : visual}
        </span>
        <span className={`mt-2.5 block text-[13.5px] leading-snug ${active ? "font-semibold text-ink-1" : "text-ink-2"}`}>
          {name}
          {recent && !active ? <span className="ml-1.5 inline-block size-1 rounded-full bg-gold-400 align-middle" title="Recently used" aria-label="Recently used" /> : null}
        </span>
        {detail ? <span className="mt-0.5 line-clamp-2 block text-[12.5px] leading-snug text-quiet">{detail}</span> : null}
      </button>
      {previewVideo ? (
        <button
          type="button"
          onClick={() => setPlaying((value) => !value)}
          aria-pressed={playing}
          aria-label={playing ? `Stop ${name} preview` : `Play ${name} preview`}
          title={playing ? "Stop preview" : "Play preview"}
          className="absolute left-1.5 top-1.5 grid size-8 place-items-center rounded-full bg-black/55 text-white/90 transition-colors hover:bg-black/75"
        >
          {playing ? <span className="size-2 rounded-[1px] bg-current" /> : <Play className="ml-px h-3 w-3" fill="currentColor" />}
        </button>
      ) : null}
      {active ? (
        <span className="pointer-events-none absolute right-1.5 top-1.5 grid size-6 place-items-center rounded-full bg-gold-400 text-on-gold">
          <Check className="h-3 w-3" strokeWidth={3} />
        </span>
      ) : onTogglePin ? (
        <button
          type="button"
          onClick={onTogglePin}
          aria-pressed={pinned}
          aria-label={pinned ? `Unpin ${name}` : `Pin ${name}`}
          title={pinned ? "Unpin" : "Pin to front"}
          className={`absolute right-1.5 top-1.5 grid size-8 place-items-center rounded-full bg-black/55 transition ${
            pinned ? "text-gold-300" : "text-white/80 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:text-gold-200"
          }`}
        >
          <Star className="h-3 w-3" fill={pinned ? "currentColor" : "none"} />
        </button>
      ) : null}
    </div>
  )
}
