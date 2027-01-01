"use client"

import { chooseFrames, transitions, probeTimes, type Cut } from "@/core/services/visio/cuts"
import { CLIP_FRAME_EDGE } from "@/core/config/correction-clips"

const UNREADABLE = "This browser can't play that video. Export it as an MP4 (H.264) and try again."

function waitFor(video: HTMLVideoElement, event: "loadeddata" | "seeked", ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal?.throwIfAborted()
    const timer = window.setTimeout(() => done(new Error(UNREADABLE)), ms)
    const done = (error?: Error) => {
      signal?.removeEventListener("abort", bad)
      window.clearTimeout(timer)
      video.removeEventListener(event, ok)
      video.removeEventListener("error", bad)
      if (error) reject(error); else resolve()
    }
    const ok = () => done()
    const bad = () => done(new Error(UNREADABLE))
    signal?.addEventListener("abort", bad, {once:true})
    video.addEventListener(event, ok, { once: true })
    video.addEventListener("error", bad, { once: true })
  })
}

async function openClip(url: string, signal?:AbortSignal) {
  const video = document.createElement("video")
  video.muted = true
  video.playsInline = true
  video.preload = "auto"
  video.crossOrigin = "anonymous"
  const loaded = waitFor(video, "loadeddata", 20_000, signal)
  video.src = url
  video.load()
  try { await loaded } catch(error) { video.removeAttribute("src");video.load();throw error }
  // Some formats load but decode no picture (e.g. HEVC in a browser without it).
  if (!video.videoWidth || !video.videoHeight || !Number.isFinite(video.duration) || video.duration <= 0) throw new Error(UNREADABLE)
  return video
}

async function frameAt(video: HTMLVideoElement, canvas: HTMLCanvasElement, at: number, type: "image/jpeg", quality: number) {
  if (Math.abs(video.currentTime - at) > 0.02) {
    const seeked = waitFor(video, "seeked", 15_000)
    video.currentTime = at
    await seeked
  }
  canvas.getContext("2d")!.drawImage(video, 0, 0, canvas.width, canvas.height)
  return new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error(UNREADABLE))), type, quality))
}

function canvasFor(video: HTMLVideoElement, edge: number) {
  const scale = Math.min(1, edge / Math.max(video.videoWidth, video.videoHeight))
  const canvas = document.createElement("canvas")
  canvas.width = Math.max(1, Math.round(video.videoWidth * scale))
  canvas.height = Math.max(1, Math.round(video.videoHeight * scale))
  return canvas
}

/** Length and a small thumbnail, read straight from the picked file. */
export async function readClip(url: string): Promise<{ durationSec: number; thumbnail: string }> {
  const video = await openClip(url)
  try {
    const blob = await frameAt(video, canvasFor(video, 160), Math.min(0.1, video.duration / 2), "image/jpeg", 0.7)
    return { durationSec: video.duration, thumbnail: URL.createObjectURL(blob) }
  } finally {
    video.removeAttribute("src"); video.load()
  }
}

/** JPEG frames at the given times, in order. */
export async function clipFrames(url: string, times: number[]): Promise<Blob[]> {
  const video = await openClip(url)
  try {
    const canvas = canvasFor(video, CLIP_FRAME_EDGE)
    const frames: Blob[] = []
    for (const at of times) frames.push(await frameAt(video, canvas, Math.min(at, Math.max(0, video.duration - 0.05)), "image/jpeg", 0.8))
    return frames
  } finally {
    video.removeAttribute("src"); video.load()
  }
}

function jpeg(canvas: HTMLCanvasElement, limit=260000) {
  for (const quality of [0.82,0.65,0.45]) {
    const image = canvas.toDataURL("image/jpeg",quality)
    if (image.startsWith("data:image/jpeg;") && image.length <= limit) return image
  }
  throw new Error(UNREADABLE)
}

export async function sampleVideo(url: string, times: (duration:number) => number[], signal: AbortSignal, onScan?:(cuts:Cut[])=>void) {
  signal.throwIfAborted()
  const video = await openClip(url,signal)
  try {
    const base=times(video.duration)
    const canvas = canvasFor(video, base.length>10 ? 600 : 768)
    const frames = []
    let chosen=base
    if(onScan){
      const probe=document.createElement("canvas")
      probe.width=32
      probe.height=18
      const ctx=probe.getContext("2d",{willReadFrequently:true})!
      const probes=probeTimes(base)
      const images:Uint8ClampedArray[]=[]
      const start=performance.now()
      for(const ms of probes){
        signal.throwIfAborted()
        if(performance.now()-start>15000){images.length=0;break}
        const seek=waitFor(video,"seeked",10000,signal)
        video.currentTime=ms/1000
        await seek
        ctx.drawImage(video,0,0,32,18)
        const thumb=ctx.getImageData(0,0,32,18)
        images.push(thumb.data)
      }
      const picked=chooseFrames(base,transitions(probes,images))
      chosen=picked.times
      onScan(picked.cuts)
    }
    for (const ms of chosen) {
      signal.throwIfAborted()
      const seek = waitFor(video,"seeked",10000,signal)
      video.currentTime = ms / 1000
      await seek
      canvas.getContext("2d")!.drawImage(video,0,0,canvas.width,canvas.height)
      frames.push({ms,image:jpeg(canvas,base.length>10?130000:260000)})
    }
    return frames
  } finally {
    video.removeAttribute("src")
    video.load()
  }
}

export async function sampleReference(url: string, signal: AbortSignal) {
  const response = await fetch(url,{signal})
  if (!response.ok) throw new Error(UNREADABLE)
  const bitmap = await createImageBitmap(await response.blob())
  try {
    const canvas = document.createElement("canvas")
    const scale = Math.min(1,768/Math.max(bitmap.width,bitmap.height))
    canvas.width = Math.max(1,Math.round(bitmap.width*scale))
    canvas.height = Math.max(1,Math.round(bitmap.height*scale))
    canvas.getContext("2d")!.drawImage(bitmap,0,0,canvas.width,canvas.height)
    return jpeg(canvas)
  } finally { bitmap.close() }
}
