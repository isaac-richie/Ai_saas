"use client"

import { useSearchParams } from "next/navigation"
import type * as React from "react"
import { createContext, useState } from "react"
import { SIMPLE_STUDIO, requestedCreateTab } from "@/core/config/studio-navigation"
import { OnScreen } from "@/interface/components/layout/step-back"
import { Clapperboard, Sparkles } from "@/interface/components/ui/icons"

export type CreateMode = "quick" | "film"

type QuickTab = "builder" | "ads" | "storyboard"

export const CreateTabs = createContext<{
  savedTab: QuickTab
  setActiveTab: (tab: QuickTab) => void
  setCount: (count: number) => void
} | null>(null)

const MODES: { id: CreateMode; label: string; hint: string; icon: typeof Sparkles }[] = [
  { id: "quick", label: "Quick video", hint: "One idea, one clip", icon: Sparkles },
  { id: "film", label: "Longer film", hint: "Multi-shot story", icon: Clapperboard },
]

/**
 * Create starts on the simple path (one prompt, one video). The multi-shot film
 * planner sits one tap away. Both stay mounted so switching never loses work.
 */
export function CreateModeSwitch({ initialMode, quick, film }: { initialMode: CreateMode; quick: React.ReactNode; film: React.ReactNode }) {
  const params = useSearchParams()
  const mode = params ? (params.get("mode") === "film" ? "film" : "quick") : initialMode
  const [savedTab, setActiveTab] = useState<QuickTab>("builder")
  const [count, setCount] = useState(0)
  const quickView = requestedCreateTab(params?.get("mode") ?? null) ?? savedTab
  const current = mode === "film" ? "film" : quickView
  const tabs = [
    { id: "builder", label: "Quick video", short: "Quick" },
    { id: "film", label: "Longer film", short: "Film" },
    { id: "ads", label: "Ads & UGC", short: "Ads & UGC" },
    ...(count || quickView === "storyboard" ? [{ id: "storyboard", label: `Storyboard (${count})`, short: "Board" }] : []),
  ]

  function select(id: string) {
    const url = new URL(window.location.href)
    if (id === "storyboard") {
      setActiveTab("storyboard")
      url.searchParams.delete("mode")
    } else {
      url.searchParams.set("mode", id === "builder" ? "quick" : id)
    }
    window.history.replaceState(null, "", url)
  }

  return (
    <div className="space-y-5">
      {SIMPLE_STUDIO ? (
        <div role="tablist" aria-label="Create view"
          className="flex w-full rounded-2xl border border-line bg-ground-1 p-1 sm:w-fit">
          {tabs.map(({ id, label, short }, index) => (
            <button type="button" role="tab" key={id} id={`create-tab-${id}`}
              aria-label={label} aria-selected={id === current} tabIndex={id === current ? 0 : -1}
              aria-controls={id === "film" ? "create-panel-film" : "create-panel-quick"}
              onClick={() => select(id)}
              onKeyDown={event => {
                const last = tabs.length - 1
                const next = { ArrowLeft: index ? index - 1 : last, ArrowRight: index === last ? 0 : index + 1, Home: 0, End: last }[event.key]
                if (typeof next !== "number") return
                event.preventDefault()
                const target = tabs[next].id
                document.getElementById(`create-tab-${target}`)?.focus()
                select(target)
              }}
              className="min-h-11 flex-1 whitespace-nowrap rounded-xl px-1 text-[13px] font-medium text-quiet transition-colors hover:text-ink-1 aria-selected:bg-ground-2 aria-selected:text-gold-200 sm:px-5 sm:text-sm">
              {short === label ? label : <>
                <span className="sm:hidden">{short}</span>
                <span className="hidden sm:inline">{label}</span>
              </>}
            </button>
          ))}
        </div>
      ) : (
        <div role="tablist" aria-label="What are you making?" className="grid grid-cols-2 gap-1.5 rounded-2xl border border-line bg-black/30 p-1.5 sm:inline-grid sm:min-w-[440px]">
          {MODES.map(({ id, label, hint, icon: Icon }) => {
            const active = mode === id
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                aria-controls={`create-panel-${id}`}
                onClick={() => {
                  const url = new URL(window.location.href)
                  if (id === "film") url.searchParams.set("mode", "film")
                  else url.searchParams.set("mode", "quick")
                  window.history.replaceState(null, "", url)
                }}
                className={`flex min-h-[56px] items-center gap-2.5 rounded-xl px-3 py-2 text-left sm:gap-3 sm:px-3.5 transition-all duration-300 ${
                  active
                    ? "bg-[linear-gradient(135deg,color-mix(in_srgb,var(--gold-200)_16%,transparent),color-mix(in_srgb,var(--gold-400)_8%,transparent))] text-gold-50"
                    : "text-ink-2 hover:bg-white/[0.04]"
                }`}
              >
                <span className={`grid size-8 shrink-0 place-items-center rounded-lg ${active ? "bg-gold-400 text-on-gold" : "bg-white/[0.06] text-gold-300/80"}`}>
                  <Icon className="size-4" strokeWidth={1.8} />
                </span>
                <span className="min-w-0">
                  <span className="block text-[14px] font-semibold leading-tight">{label}</span>
                  <span className="block text-[11.5px] leading-snug text-quiet">{hint}</span>
                </span>
              </button>
            )
          })}
        </div>
      )}
      <div id="create-panel-quick" role="tabpanel" aria-labelledby={SIMPLE_STUDIO ? `create-tab-${quickView}` : undefined} hidden={mode !== "quick"}>
        <OnScreen.Provider value={mode === "quick"}>
          <CreateTabs.Provider value={SIMPLE_STUDIO ? { savedTab, setActiveTab, setCount } : null}>{quick}</CreateTabs.Provider>
        </OnScreen.Provider>
      </div>
      <div id="create-panel-film" role="tabpanel" aria-labelledby={SIMPLE_STUDIO ? "create-tab-film" : undefined} hidden={mode !== "film"}><OnScreen.Provider value={mode === "film"}>{film}</OnScreen.Provider></div>
    </div>
  )
}
