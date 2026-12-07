"use client"

/* eslint-disable @next/next/no-img-element */
import { useCallback, useEffect, useRef, useState } from "react"
import { Download, Loader2, RotateCcw, Video, X } from "@/interface/components/ui/icons"
import { Button } from "@/interface/components/ui/button"
import { abandonQuickImage, pollQuickImage, startQuickImage } from "@/core/actions/quick-image"
import { QUICK_IMAGE_POLL_MS, QUICK_IMAGE_TIME_LIMIT_MS } from "@/core/config/quick-image"

export type QuickImageState =
  | { phase: "idle" }
  | { phase: "generating"; prompt: string }
  | { phase: "ready"; prompt: string; url: string }
  | { phase: "failed"; prompt: string; error: string }

export const QUICK_IMAGE_TIMEOUT_MESSAGE = "The image took too long, so we stopped waiting. It hasn't been counted. Try again."

/** One still at a time: start it, poll it, and stop after the time limit with a retry. */
export function useQuickImage() {
  const [state, setState] = useState<QuickImageState>({ phase: "idle" })
  const run = useRef(0)

  // Leaving the page stops the polling; nothing else is running in the background.
  useEffect(() => () => { run.current += 1 }, [])

  const start = useCallback(async (input: { prompt: string; aspectRatio?: string; provider?: "openai" | "runway" | "kie" }) => {
    const id = ++run.current
    const prompt = input.prompt.trim()
    setState({ phase: "generating", prompt })
    let started: Awaited<ReturnType<typeof startQuickImage>>
    try {
      started = await startQuickImage(input)
    } catch {
      started = { error: "We couldn't reach the image service. Check your connection and try again." }
    }
    if (id !== run.current) return
    if ("error" in started) { setState({ phase: "failed", prompt, error: started.error }); return }

    const job = started.data
    const deadline = Date.now() + QUICK_IMAGE_TIME_LIMIT_MS
    while (id === run.current) {
      await new Promise((resolve) => window.setTimeout(resolve, QUICK_IMAGE_POLL_MS))
      if (id !== run.current) return
      if (Date.now() > deadline) {
        void abandonQuickImage(job).catch(() => null)
        setState({ phase: "failed", prompt, error: QUICK_IMAGE_TIMEOUT_MESSAGE })
        return
      }
      let polled: Awaited<ReturnType<typeof pollQuickImage>> | null = null
      try { polled = await pollQuickImage(job) } catch { polled = null }
      if (id !== run.current) return
      // A missed check (network, sign-in refresh) just waits for the next one, within the time limit.
      if (!polled || "error" in polled) continue
      if (polled.data.status === "completed") { setState({ phase: "ready", prompt, url: polled.data.url }); return }
      if (polled.data.status === "failed") { setState({ phase: "failed", prompt, error: polled.data.error }); return }
    }
  }, [])

  const reset = useCallback(() => { run.current += 1; setState({ phase: "idle" }) }, [])

  return { state, start, reset }
}

/** The still in the canvas: shimmer while it's made, then Animate / Download / Try again. */
export function QuickImageCard({ state, animating, onAnimate, onRetry, onDismiss }: {
  state: QuickImageState
  animating: boolean
  onAnimate: (url: string) => void
  onRetry: () => void
  onDismiss: () => void
}) {
  if (state.phase === "idle") return null
  return (
    <section aria-label="Your image" aria-live="polite" className="workspace-preview-panel studio-card relative overflow-hidden rounded-2xl p-6 text-white">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-2xl font-light tracking-[-0.03em]">Your <span className="lux-serif text-gold-300">image</span></h2>
          <p className="mt-1.5 text-sm text-[#B0B8C4]">
            {state.phase === "generating" ? "Usually under a minute." : state.phase === "ready" ? "Animate it into a video, or download it." : "Nothing was made."}
          </p>
        </div>
        <button type="button" onClick={onDismiss} aria-label="Close the image" className="grid size-9 place-items-center rounded-full border border-white/10 text-white/60 transition hover:border-gold-400/40 hover:text-white">
          <X className="size-4" />
        </button>
      </div>

      <div className="mt-4 overflow-hidden rounded-2xl border border-white/[0.06] bg-black">
        {state.phase === "generating" ? <div className="aspect-video lux-shimmer" /> : null}
        {state.phase === "ready" ? <img src={state.url} alt="Generated image" className="aspect-video w-full object-contain" /> : null}
        {state.phase === "failed" ? (
          <div className="grid aspect-video place-items-center px-6 text-center">
            <p role="alert" className="max-w-md text-[14px] text-rose-200/90">{state.error}</p>
          </div>
        ) : null}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {state.phase === "generating" ? (
          <span className="inline-flex items-center gap-2 text-[13px] text-gold-200/90"><Loader2 className="size-4 animate-spin" />Generating your image…</span>
        ) : null}
        {state.phase === "ready" ? (
          <>
            <Button type="button" variant="studio" onClick={() => onAnimate(state.url)} disabled={animating} className="h-11 px-5 font-semibold">
              {animating ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Video className="mr-2 size-4" />}Animate this image
            </Button>
            <Button type="button" variant="studioSecondary" asChild className="h-11">
              <a href={`/api/media/proxy?url=${encodeURIComponent(state.url)}&filename=visiowave-image.jpg`} download="visiowave-image.jpg">
                <Download className="mr-2 size-4" />Download
              </a>
            </Button>
            <Button type="button" variant="studioGhost" onClick={onRetry} disabled={animating} className="h-11">
              <RotateCcw className="mr-2 size-4" />Generate again
            </Button>
          </>
        ) : null}
        {state.phase === "failed" ? (
          <Button type="button" variant="studio" onClick={onRetry} className="h-11 px-5 font-semibold">
            <RotateCcw className="mr-2 size-4" />Try again
          </Button>
        ) : null}
      </div>
    </section>
  )
}
