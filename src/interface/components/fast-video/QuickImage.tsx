"use client"

/* eslint-disable @next/next/no-img-element */
import { useCallback, useEffect, useRef, useState } from "react"
import { Check, Download, Loader2, RotateCcw, Video, X } from "@/interface/components/ui/icons"
import { Button } from "@/interface/components/ui/button"
import { abandonQuickImage, pollQuickImage, startQuickImage } from "@/core/actions/quick-image"
import { QUICK_IMAGE_POLL_MS, QUICK_IMAGE_TIME_LIMIT_MS } from "@/core/config/quick-image"
import { QUICK_FLOW_STEPS, type QuickFlowStep } from "@/core/config/quick-flow"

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
export function QuickImageCard({ state, animating, animated = false, onAnimate, onRetry, onDismiss }: {
  state: QuickImageState
  animating: boolean
  /** A video has already been started from this still. */
  animated?: boolean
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
            {state.phase === "generating" ? "Usually under a minute." : state.phase === "ready" ? (animated ? "Approved. It's the first frame of your video." : "Happy with it? Approve it and it becomes your video's first frame.") : "Nothing was made."}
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
              {animating ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Video className="mr-2 size-4" />}{animated ? "Animate again" : "Approve & animate"}
            </Button>
            <Button type="button" variant="studioSecondary" asChild className="h-11">
              <a href={`/api/media/proxy?url=${encodeURIComponent(state.url)}&filename=visiowave-image.jpg`} download="visiowave-image.jpg">
                <Download className="mr-2 size-4" />Download
              </a>
            </Button>
            <Button type="button" variant="studioGhost" onClick={onRetry} disabled={animating} className="h-11">
              <RotateCcw className="mr-2 size-4" />Make another still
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

/** Prompt · Still · Approve · Animate, with the current step lit and earlier ones ticked. */
export function QuickFlowSteps({ step, done }: { step: QuickFlowStep; done: boolean }) {
  return (
    <ol aria-label="Steps" className="flex items-center gap-1.5 text-[11.5px]">
      {QUICK_FLOW_STEPS.map((label, index) => {
        const number = index + 1
        const complete = number < step || (number === step && done)
        const current = number === step && !done
        return (
          <li key={label} aria-current={current ? "step" : undefined} className="flex min-w-0 items-center gap-1.5">
            {index ? <span aria-hidden className={`h-px w-3 sm:w-5 ${number <= step ? "bg-gold-400/50" : "bg-white/10"}`} /> : null}
            <span className={`grid size-5 shrink-0 place-items-center rounded-full border text-[10.5px] ${complete ? "border-gold-400/60 bg-gold-400/20 text-gold-100" : current ? "border-gold-300 text-gold-100" : "border-white/15 text-white/40"}`}>
              {complete ? <Check className="size-3" /> : number}
            </span>
            <span className={`truncate ${current ? "text-gold-100" : complete ? "text-[#c9c2b0]" : "text-white/40"}`}>{label}</span>
          </li>
        )
      })}
    </ol>
  )
}
