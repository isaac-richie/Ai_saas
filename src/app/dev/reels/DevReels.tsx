"use client"

import { useState } from "react"
import { ReelStudio } from "@/interface/components/reels/ReelStudio"
import type { ImageUploader } from "@/interface/components/reels/use-reel-images"
import { normalizeReferenceImage } from "@/interface/components/fast-video/normalize-image"

/** Writes sample state for one step before Reels mounts (?seed=plan|stills|reel|done). Local preview only. */
function seed(step: string) {
  const shots = [1, 2, 3, 4, 5, 6, 7, 8].map((i) => ({ idx: i, duration_s: 3.75, visual: `Close-up of a barista pouring coffee, frame ${i}, warm morning light, no text`, motion: "slow push in", on_screen: ["", "Mistake 1: boiling water", "It burns the beans", "Mistake 2: old beans", "Grind fresh, always", "Mistake 3: wrong ratio", "1 gram to 16 grams", "Follow for more"][i - 1], voiceover: "Here's why your coffee tastes bitter.", image: null, cast: i % 2 ? ["Ines"] : ["Ines", "Theo"], prop_text: "" }))
  const cast = [
    { name: "Ines", look: "Barista in her mid 20s, black hair in a high bun, silver nose ring, cream canvas apron over a black t-shirt" },
    { name: "Theo", look: "Regular customer, early 30s, short brown hair, light stubble, tan suede jacket over a white t-shirt" }]
  const plan = { title: "3 coffee mistakes", format: "top_n", total_s: 30, cast, hooks: [
    { text: "You're ruining your coffee", visual: "A shocked face over a bitter cup of coffee, no text" },
    { text: "Stop doing this to your beans", visual: "Coffee beans spilling in slow motion, no text" },
    { text: "Baristas hate mistake #2", visual: "A barista shaking their head behind the bar, no text" }], shots, voiceover_script: "Three coffee mistakes…", warnings: [] }
  const still = (i: number) => step === "stills" && i === 5 ? { status: "failed", error: "The image didn't come through." } : step === "stills" && i === 6 ? { status: "working", taskId: "sample", ticket: "sample" } : { status: "ready", url: `https://picsum.photos/seed/coffee${i}/540/960` }
  const clip = (i: number) => step === "done" ? { status: "ready", url: "https://example.com/c.mp4" } : i < 5 ? { status: "ready", url: "https://example.com/c.mp4" } : i === 6 ? { status: "failed", error: "The video model was busy.", attempts: 2 } : { status: "working", taskId: "sample", attempts: 1 }
  const runs = shots.map((_, i) => ({ approved: step !== "plan" && step !== "stills", still: step === "plan" ? { status: "idle" } : still(i), clip: step === "reel" || step === "done" ? clip(i) : { status: "idle" } }))
  const render = step === "done" ? { phase: "done", projectId: "p1", timelineId: "00000000-0000-0000-0000-000000000000", progress: 100, outputUrl: "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4" } : { phase: "idle" }
  localStorage.setItem("visiowave.reels.current", JSON.stringify({ brief: "3 mistakes everyone makes with their morning coffee, funny and fast", format: "top_n", lengthS: 30, vibe: "Funny", images: [], voice: null, planned: { plan, voice: null, imageUrls: [] }, plan, hookIndex: 0, runs, portraits: step === "plan" ? { ines: { status: "ready", url: "https://picsum.photos/seed/ines/600/800" }, theo: { status: "failed", error: "The image didn't come through." } } : { ines: { status: "ready", url: "https://picsum.photos/seed/ines/600/800" }, theo: { status: "ready", url: "https://picsum.photos/seed/theo/600/800" } }, captions: true, render }))
}

/** Stand-in uploads (?upload=1): pictures stay in this tab. A file with "fail" in its name fails once. */
const failedOnce = new Set<string>()
const stayHere: ImageUploader = async (picked, onProgress, signal) => {
  const file = await normalizeReferenceImage(picked)
  for (let i = 1; i <= 4; i++) { await new Promise((r) => setTimeout(r, 120)); signal?.throwIfAborted(); onProgress?.(i / 4) }
  if (picked.name.includes("fail") && !failedOnce.has(picked.name)) { failedOnce.add(picked.name); throw new Error("The upload did not finish. Check your connection and try again.") }
  return { path: `dev/${crypto.randomUUID()}`, url: URL.createObjectURL(file), name: picked.name }
}

export function DevReels({ step, upload }: { step: string | null; upload?: boolean }) {
  useState(() => { if (typeof window !== "undefined" && step) seed(step); return null })
  return <ReelStudio {...(upload ? { uploadImage: stayHere } : {})} />
}
