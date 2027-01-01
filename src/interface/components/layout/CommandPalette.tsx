"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/interface/components/ui/dialog"
import { Search, X } from "@/interface/components/ui/icons"
import { CreateProjectDialog } from "../dashboard/CreateProjectDialog"
import { STUDIO_LINKS } from "./nav-items"
import { moveSelection, searchStudio } from "./studio-search"

const aliases: Record<string, string> = {
  "/dashboard/reels": "make reel tiktok shorts instagram viral",
  "/dashboard/anime": "animation story cast characters",
  "/dashboard/voice": "speak voiceover speech narration mp3",
  "/dashboard/music": "song sing lyrics singer lip sync",
  "/dashboard/studio": "scenes shots",
  "/dashboard/mimic": "replace face swap actor performance",
  "/dashboard/fast-video?mode=ads": "commercial advertising brand",
  "/dashboard/fast-video?mode=quick": "fast generate new clip",
  "/dashboard/fast-video?mode=film": "plan storyboard multi shots",
}

const pages = [
  ["/dashboard", "Home", "dashboard overview"],
  ["/dashboard/edit", "Edit", "editor import timeline captions trim cut"],
  ["/dashboard/gallery", "Library", "my videos gallery assets images"],
  ["/dashboard/projects", "Projects", "list scenes"],
  ["/dashboard/exports", "Downloads", "export exports queue files"],
  ["/dashboard/settings", "Settings", "preferences account plan billing credits memory colour keys"],
] as const

export function CommandPalette() {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [project, setProject] = useState(false)
  const [query, setQuery] = useState("")
  const [index, setIndex] = useState(0)
  const trigger = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)

  function changeOpen(next: boolean) {
    setOpen(next)
    setQuery("")
    setIndex(0)
  }

  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (event.isComposing || event.repeat || event.defaultPrevented || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "k") return
      if (!open && document.querySelector('[role="dialog"][data-state="open"]')) return
      event.preventDefault()
      changeOpen(!open)
    }
    window.addEventListener("keydown", shortcut)
    return () => window.removeEventListener("keydown", shortcut)
  }, [open])

  const results = useMemo(() => searchStudio([
    ...STUDIO_LINKS.map(({ href, name, hint }) => ({
      label: name, hint, keywords: "create " + (aliases[href] ?? ""), run: () => router.push(href),
    })),
    ...pages.map(([href, label, keywords]) => ({
      label, hint: "Page", keywords, run: () => router.push(href),
    })),
    { label: "New project", hint: "Action", keywords: "create project", run: () => setProject(true) },
    { label: "Take the quick tour", hint: "Help", keywords: "guide onboarding", run: () => window.dispatchEvent(new CustomEvent("aisas:start-tour")) },
  ], query), [query, router])

  useEffect(() => {
    list.current?.children[index]?.scrollIntoView({ block: "nearest" })
  }, [index, query])

  function choose(position: number) {
    const result = results[position]
    if (!result) return
    changeOpen(false)
    result.run()
  }

  return (
    <>
      <Dialog open={open} onOpenChange={changeOpen}>
        <DialogTrigger asChild>
          <button type="button" ref={trigger} aria-label="Search the studio"
            aria-keyshortcuts="Meta+k Control+k" aria-haspopup="dialog" aria-expanded={open}
            className="flex size-11 items-center justify-center gap-2 rounded-xl text-quiet hover:bg-ground-2 hover:text-ink-1 lg:h-10 lg:w-52 lg:justify-start lg:border lg:border-line lg:px-3">
            <Search className="size-5 lg:size-4" aria-hidden />
            <span className="hidden text-sm lg:inline">Search studio</span>
            <span aria-hidden className="ml-auto hidden lg:block"><kbd className="lux-kbd">⌘K</kbd></span>
          </button>
        </DialogTrigger>
        <DialogContent onCloseAutoFocus={event => { if (project) event.preventDefault() }} showCloseButton={false} className="flex max-h-[85dvh] max-w-xl flex-col gap-0 overflow-hidden bg-ground-1 p-0 text-ink-1">
          <DialogTitle className="sr-only">Search the studio</DialogTitle>
          <DialogDescription className="sr-only">Use arrow keys to select a result and Enter to open it.</DialogDescription>
          <div className="flex shrink-0 items-center gap-3 border-b border-line pl-4 pr-2">
            <Search className="size-5 text-gold-300" aria-hidden />
            <input role="combobox" aria-label="Find a studio, page or action" aria-expanded="true"
              aria-controls="studio-results" aria-autocomplete="list"
              aria-activedescendant={results[index] ? 'studio-result-' + index : undefined}
              value={query} onChange={event => { setQuery(event.target.value); setIndex(0) }}
              onKeyDown={event => {
                if (event.nativeEvent.isComposing) return
                if (event.key === "Enter") {
                  event.preventDefault()
                  choose(index)
                } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                  event.preventDefault()
                  setIndex(moveSelection(index, results.length, event.key === "ArrowDown" ? 1 : -1))
                }
              }}
              placeholder="Find a studio, page or action" className="h-14 min-w-0 flex-1 bg-transparent text-base outline-none" />
            <DialogClose aria-label="Close search" className="grid size-11 place-items-center rounded-lg hover:bg-ground-2">
              <X className="size-4" />
            </DialogClose>
          </div>
          <div ref={list} id="studio-results" role="listbox" aria-label="Results" className="min-h-0 max-h-96 overflow-y-auto overscroll-contain p-2">
            {results.map((item, position) => (
              <div key={item.label} id={'studio-result-' + position} role="option" aria-selected={position === index}
                onClick={() => choose(position)}
                className="flex min-h-12 cursor-pointer items-center justify-between gap-3 rounded-xl px-3 py-2 text-sm hover:bg-white/5 aria-selected:bg-ground-2 aria-selected:text-gold-200">
                <span>{item.label}</span>
                <span className="max-w-[50%] text-right text-xs text-quiet">{item.hint}</span>
              </div>
            ))}
          </div>
          {!results.length && <p role="status" className="px-4 pb-6 text-center text-sm text-quiet">No matches. Try “voice” or “projects”.</p>}
        </DialogContent>
      </Dialog>
      {project && <CreateProjectDialog fromSearch returnFocus={trigger} onDismiss={() => setProject(false)} />}
    </>
  )
}
