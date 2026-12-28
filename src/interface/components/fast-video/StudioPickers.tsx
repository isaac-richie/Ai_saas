"use client"

import { Check, Clapperboard } from "@/interface/components/ui/icons"
import type * as React from "react"
import type { PromptTemplate } from "@/core/config/fast-video-templates"
import { MOTION_PRESETS, STYLE_PRESETS } from "@/core/config/fast-video-presets"
import { StyleSwatch } from "./preset-visuals"

/** Template cards: each fills the prompt and suggests a matching look. */
export function TemplateGallery({ templates, activeId, onApply }: {
  templates: PromptTemplate[]
  activeId: string | null
  onApply: (template: PromptTemplate) => void
}) {
  return (
    <section aria-label="Prompt templates" className="space-y-2">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-[13px] font-medium text-[#ece6d6]">Need an idea?</p>
        <p className="text-[12px] text-[#9aa1ab]">Tap one to start. Edit anything.</p>
      </div>
      <div className="preset-rail -mx-1 flex snap-x snap-mandatory gap-2 overflow-x-auto px-1 pb-1">
        {templates.map((template) => {
          const active = template.id === activeId
          const style = STYLE_PRESETS.find((preset) => preset.id === template.stylePresetId)
          const motion = MOTION_PRESETS.find((preset) => preset.id === template.motionPresetId)
          return (
            <button
              key={template.id}
              type="button"
              data-active={active}
              aria-pressed={active}
              title={template.prompt}
              onClick={() => onApply(template)}
              className={`preset-card group relative w-[176px] shrink-0 snap-start overflow-hidden rounded-xl border text-left transition-all duration-300 ${
                active
                  ? "border-gold-300/70 bg-gold-400/[0.07] shadow-[0_16px_32px_-20px_rgba(217,192,138,0.8)]"
                  : "border-line bg-white/[0.02] hover:-translate-y-0.5 hover:border-gold-400/40"
              }`}
            >
              <span className="relative block h-[84px] overflow-hidden bg-obsidian-900">
                {style ? <StyleSwatch id={style.id} name={style.name} /> : <span className="grid h-full place-items-center"><Clapperboard className="h-5 w-5 text-gold-400/40" /></span>}
                <span className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent" />
                <span className="absolute left-2 top-2 rounded-full bg-black/55 px-2 py-0.5 text-[11px] uppercase tracking-[0.16em] text-gold-100 backdrop-blur">{template.category}</span>
                {active ? (
                  <span className="absolute right-2 top-2 grid size-4 place-items-center rounded-full bg-gold-300 text-[#1a160e]"><Check className="h-2.5 w-2.5" strokeWidth={3} /></span>
                ) : null}
                <span className="absolute bottom-1.5 left-2 right-2 truncate text-[12px] font-medium text-white">{template.label}</span>
              </span>
              <span className="block px-2.5 pb-2.5 pt-2">
                <span className="line-clamp-2 block text-[11px] leading-snug text-[#a3a59a]">{template.prompt}</span>
                <span className="mt-1.5 block truncate text-[11px] uppercase tracking-[0.12em] text-gold-300/60">{style?.name ?? "Any style"} · {motion?.name ?? "Any motion"}</span>
              </span>
            </button>
          )
        })}
      </div>
    </section>
  )
}
