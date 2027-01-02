"use client"

import { useCallback, useEffect, useMemo, useRef } from "react"
import { usePathname, useRouter } from "next/navigation"
import { toast } from "sonner"
import { onVideoSubmitted, type VideoSubmitted } from "@/interface/lib/video-events"
import { VisioAgent, VisioProblem, type VisioHandle } from "./VisioAgent"
import { studioShow } from "./studio-show"
import { createVideoShow } from "./create-video-show"

type BackgroundVideo = { id: string; taskId: string; title: string; status: string; url: string | null; error: string | null }
const SEEN = "visiowave.videos.announced"
const CHECK_EVERY_MS = 15_000

function readSeen(): string[] {
  try { const raw = JSON.parse(localStorage.getItem(SEEN) || "[]"); return Array.isArray(raw) ? raw.filter((id) => typeof id === "string") : [] } catch { return [] }
}
function markSeen(ids: string[]) {
  try { localStorage.setItem(SEEN, JSON.stringify([...new Set([...ids, ...readSeen()])].slice(0, 80))) } catch { /* a repeat notice is harmless */ }
}

/** Presses the page's own Create button and waits to hear whether the studio took the video. */
function pressCreate(button: HTMLElement): Promise<VideoSubmitted> {
  return new Promise((resolve, reject) => {
    const done = (act: () => void) => { off(); clearTimeout(blocked); clearTimeout(silent); act() }
    const off = onVideoSubmitted((detail) => done(() => resolve(detail)))
    // A page that refuses (a missing reference, another video running) never starts sending.
    const blocked = setTimeout(() => {
      if (button.isConnected && !(button as HTMLButtonElement).disabled) done(() => reject(new VisioProblem("Create needs something from you first. Check the message on the page. Nothing was spent.")))
    }, 1800)
    const silent = setTimeout(() => done(() => reject(new VisioProblem("I lost track of that one. Check My videos before trying again, so you don't pay twice."))), 150_000)
    button.click()
  })
}

/** Visio on every studio page, plus the "your video is ready" notice for videos finished on the server. */
export function VisioDock({ userId }: { userId: string }) {
  const pathname = usePathname()
  const router = useRouter()
  const agent = useRef<VisioHandle>(null)
  const path = useRef(pathname)
  const mine = useRef(new Set<string>())
  const checkSoon = useRef<() => void>(() => {})

  useEffect(() => { path.current = pathname }, [pathname])

  const announce = useCallback((video: BackgroundVideo) => {
    const ready = video.status === "completed"
    if (path.current.startsWith("/dashboard/gallery")) router.refresh()
    const askedVisio = mine.current.has(video.taskId)
    if (askedVisio && agent.current?.tell(ready ? "Your video is ready." : `That video didn't work. ${video.error ?? ""}`.trim(), ready && video.url ? { video: video.url, note: video.title } : undefined)) return
    // Create shows its own result, so a second notice there would only repeat it.
    if (path.current.startsWith("/dashboard/fast-video")) return
    if (ready) toast.success("Your video is ready", { id: `video-${video.id}`, description: video.title, duration: 12_000, action: { label: "Watch", onClick: () => router.push("/dashboard/gallery") } })
    else toast.error("A video didn't finish", { id: `video-${video.id}`, description: video.error ?? video.title, duration: 12_000 })
  }, [router])

  useEffect(() => {
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let busy = false
    const check = async () => {
      if (stopped || busy) return
      busy = true
      clearTimeout(timer)
      let waiting = false
      try {
        const response = await fetch("/api/videos/background", { method: "POST" })
        if (stopped) return
        if (response.ok) {
          const { videos } = (await response.json()) as { videos: BackgroundVideo[] }
          if (stopped) return
          waiting = videos.some((video) => video.status === "processing")
          const seen = new Set(readSeen())
          const news = videos.filter((video) => (video.status === "completed" || video.status === "failed") && !seen.has(video.id))
          markSeen(news.map((video) => video.id))
          news.slice(0, 3).forEach(announce)
        } else {
          // Signed out or no access: nothing to watch. Anything else is worth another try.
          waiting = response.status !== 401 && response.status !== 403
        }
      } catch {
        waiting = true
      } finally {
        busy = false
        if (waiting && !stopped) timer = setTimeout(() => void check(), CHECK_EVERY_MS)
      }
    }
    checkSoon.current = () => { clearTimeout(timer); timer = setTimeout(() => void check(), CHECK_EVERY_MS) }
    const off = onVideoSubmitted((detail) => { if (detail.ok) checkSoon.current() })
    void check()
    return () => { stopped = true; clearTimeout(timer); off() }
  }, [announce])

  const show = useMemo(() => createVideoShow({
    openCreate: (link) => link.click(),
    submit: async (button) => {
      const sent = await pressCreate(button)
      if (!sent.ok) throw new VisioProblem(sent.error === "Unauthorized" ? "You've been signed out. Sign in again and I'll make it." : sent.error)
      mine.current.add(sent.taskId)
      return { line: "It's being made now, usually 2 to 5 minutes. You can leave this page or close the tab. It will be in My videos." }
    },
  }), [])

  // Warm the actual Ads route from Home without mounting or modifying a draft.
  useEffect(() => {
    if (pathname === "/dashboard" && typeof router.prefetch === "function")
      router.prefetch("/dashboard/fast-video?mode=ads")
  }, [pathname, router])

  const studio = useMemo(() => studioShow(
    () => router.push("/dashboard/reels"),
    ads => router.push(ads ? "/dashboard/fast-video?mode=ads" : "/dashboard/fast-video"),
    () => router.push("/dashboard/mimic"),
    (path) => router.push(path),
    (line) => { agent.current?.tell(line) },
  ), [router])
  // DashboardLayout already checked user and beta access. Background jobs may take minutes.
  const idea = pathname.startsWith("/dashboard/editor") ? "edit this video, fade in the first clip"
    : pathname.startsWith("/dashboard/music") ? "make a late night music video about leaving the city"
    : pathname.startsWith("/dashboard/mimic") ? "mimic this performance with a sunset backdrop"
    : pathname.startsWith("/dashboard/fast-video") ? "make a UGC ad for a handmade coffee mug"
    : "make a 15 second cartoon reel about a lost puppy"
  return <VisioAgent warmCreate={() => router.prefetch("/dashboard/fast-video?mode=ads")} userId={userId} ref={agent} show={show} studio={studio} idea={idea} />
}
