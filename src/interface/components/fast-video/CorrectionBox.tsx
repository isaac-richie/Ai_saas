"use client"

/* eslint-disable @next/next/no-img-element */
import { useEffect, useMemo, useRef, useState } from "react"
import { Film, ImagePlus, Loader2, Sparkles, X } from "@/interface/components/ui/icons"
import { toast } from "sonner"
import { MentionTextarea, type MentionReference } from "./MentionTextarea"
import { normalizeReferenceImage } from "./normalize-image"
import { clipFrames, readClip } from "./clip-frames"
import {
  MAX_CORRECTION_ATTACHMENTS, clipFrameTimes, clipMomentsFromNote, clipProblem, formatClock, isClipFile,
} from "@/core/config/correction-clips"

/** What a clip sends: a few frames, each with its time. The video itself never leaves the browser. */
export type CorrectionClip = { name: string; durationSec: number; frames: { url: string; atSec: number }[] }

type Attachment =
  | { kind: "image"; id: string; name: string; url: string }
  | { kind: "video"; id: string; name: string; localUrl: string; thumbnail: string; durationSec: number }

async function uploadImage(file: File | Blob, name: string) {
  const body = new FormData(); body.set("file", file, name)
  const response = await fetch("/api/upload", { method: "POST", body })
  const result = await response.json().catch(() => null)
  if (!response.ok || !result?.url) throw new Error(result?.error || `${name} didn't upload. Try again.`)
  return result.url as string
}

/**
 * "Request a corrected take": what is visibly wrong, in words (with @-tags for the film's references
 * and any attached clip), plus up to five images or videos showing it. The correction supervisor sees
 * the images, and for each video a run of frames with their times.
 */
export function CorrectionBox({ note, onNote, references, busy, onSubmit }: {
  note: string
  onNote: (value: string) => void
  references: MentionReference[]
  busy?: boolean
  onSubmit: (attachments: { imageUrls: string[]; clips: CorrectionClip[] }) => void
}) {
  const [items, setItems] = useState<Attachment[]>([])
  const [adding, setAdding] = useState(false)
  const [preparing, setPreparing] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const clipsRef = useRef<Attachment[]>([])
  useEffect(() => { clipsRef.current = items }, [items])

  // Local video and thumbnail URLs are released when the box goes away.
  useEffect(() => () => {
    for (const item of clipsRef.current) if (item.kind === "video") { URL.revokeObjectURL(item.localUrl); URL.revokeObjectURL(item.thumbnail) }
  }, [])

  const clips = items.filter((item): item is Extract<Attachment, { kind: "video" }> => item.kind === "video")
  const mentionables = useMemo<MentionReference[]>(() => [
    ...references,
    ...clips.map((clip, index) => ({
      id: clip.id, assetPath: "", name: clip.name, mediaType: "video" as const, role: "subject movement",
      label: `@clip${index + 1}`, previewUrl: clip.thumbnail, priority: "primary" as const, influence: "high" as const,
      scope: "shot" as const, projectId: null, sceneId: null, locked: false, target: "director" as const, applied: false,
      trimStart: 0, volume: 1, duration: clip.durationSec,
      title: `Clip ${index + 1}`, detail: `${clip.name} · ${formatClock(clip.durationSec)} · add a time, e.g. @clip${index + 1} 0:04`,
    })),
  ], [references, clips])

  async function add(files: File[]) {
    const room = MAX_CORRECTION_ATTACHMENTS - items.length
    if (room <= 0) { toast.error(`Up to ${MAX_CORRECTION_ATTACHMENTS} images or videos per correction.`); return }
    setAdding(true)
    try {
      for (const picked of files.slice(0, room)) {
        if (isClipFile(picked)) {
          const problem = clipProblem(picked)
          if (problem) { toast.error(problem); continue }
          const localUrl = URL.createObjectURL(picked)
          try {
            const { durationSec, thumbnail } = await readClip(localUrl)
            const tooLong = clipProblem(picked, durationSec)
            if (tooLong) { URL.revokeObjectURL(localUrl); URL.revokeObjectURL(thumbnail); toast.error(tooLong); continue }
            setItems((current) => [...current, { kind: "video", id: crypto.randomUUID(), name: picked.name, localUrl, thumbnail, durationSec }])
          } catch (cause) {
            URL.revokeObjectURL(localUrl)
            toast.error(cause instanceof Error ? cause.message : `${picked.name} couldn't be read.`)
          }
          continue
        }
        if (!picked.type.startsWith("image/") && !/\.(heic|heif)$/i.test(picked.name)) { toast.error(`${picked.name} isn't an image or a video.`); continue }
        const file = await normalizeReferenceImage(picked)
        const url = await uploadImage(file, file.name || picked.name)
        setItems((current) => [...current, { kind: "image", id: crypto.randomUUID(), name: picked.name, url }])
      }
      if (files.length > room) toast.message(`Only ${room} more fit.`)
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Couldn't add that file.")
    } finally {
      setAdding(false)
      if (picker.current) picker.current.value = ""
    }
  }

  function remove(item: Attachment) {
    if (item.kind === "video") { URL.revokeObjectURL(item.localUrl); URL.revokeObjectURL(item.thumbnail) }
    setItems((current) => current.filter((entry) => entry.id !== item.id))
  }

  async function submit() {
    const imageUrls = items.flatMap((item) => (item.kind === "image" ? [item.url] : []))
    if (!clips.length) { onSubmit({ imageUrls, clips: [] }); return }
    setPreparing(true)
    try {
      const moments = clipMomentsFromNote(note)
      const prepared: CorrectionClip[] = []
      for (const [index, clip] of clips.entries()) {
        const times = clipFrameTimes(clip.durationSec, moments.get(index + 1))
        const blobs = await clipFrames(clip.localUrl, times)
        const urls = await Promise.all(blobs.map((blob, n) => uploadImage(blob, `clip${index + 1}-frame${n + 1}.jpg`)))
        prepared.push({ name: clip.name, durationSec: Math.round(clip.durationSec * 10) / 10, frames: urls.map((url, n) => ({ url, atSec: times[n] })) })
      }
      onSubmit({ imageUrls, clips: prepared })
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Couldn't prepare the video. Try again.")
    } finally {
      setPreparing(false)
    }
  }

  const working = busy || preparing
  return (
    <div className="mt-3 space-y-3 rounded-2xl border border-gold-400/[0.16] bg-[linear-gradient(180deg,rgba(255,255,255,0.03),rgba(255,255,255,0.01))] p-3.5">
      <p className="text-[13px] font-medium text-[#ece6d6]">Request a corrected take</p>
      <MentionTextarea
        value={note}
        onChange={onNote}
        references={mentionables}
        emptyHint="Nothing to tag yet. Attach an image or video below to show the problem."
        maxLength={4000}
        placeholder="Describe only what is visibly wrong: motion, continuity, framing, lighting… Type @ to point at a reference or a clip (e.g. @clip1 0:04)."
        className="min-h-24 w-full rounded-xl border border-white/[0.08] bg-black/35 p-3 text-[14px] leading-relaxed text-white placeholder:text-white/35 focus:border-gold-400/45 md:text-[13px]"
      />
      {items.length ? (
        <div className="flex flex-wrap gap-2">
          {items.map((item, index) => {
            const clipNumber = item.kind === "video" ? clips.indexOf(item) + 1 : 0
            return (
              <figure key={item.id} className="group relative overflow-hidden rounded-xl border border-gold-400/25">
                {item.kind === "image" ? (
                  <img src={item.url} alt={`Fix reference ${index + 1}`} className="size-16 object-cover" />
                ) : (
                  <div className="flex h-16 items-center gap-2 bg-black/40 pr-3">
                    <img src={item.thumbnail} alt={`Clip ${clipNumber}`} className="h-16 w-20 object-cover" />
                    <figcaption className="min-w-0 max-w-[9rem]">
                      <span className="block truncate text-[11.5px] text-gold-100">@clip{clipNumber}</span>
                      <span className="block truncate text-[10.5px] text-white/55" title={item.name}>{item.name}</span>
                      <span className="flex items-center gap-1 text-[10.5px] text-white/45"><Film className="size-3" />{formatClock(item.durationSec)}</span>
                    </figcaption>
                  </div>
                )}
                {item.kind === "image" ? <span className="absolute bottom-0.5 left-0.5 rounded-md bg-black/70 px-1 text-[9.5px] text-gold-100">Fix {index + 1}</span> : null}
                <button type="button" aria-label={`Remove ${item.name}`} disabled={working} onClick={() => remove(item)} className="absolute right-0.5 top-0.5 grid size-5 place-items-center rounded-full bg-black/70 text-white/90 hover:text-rose-200">
                  <X className="size-3" />
                </button>
              </figure>
            )
          })}
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <input ref={picker} type="file" accept="image/*,.heic,.heif,video/mp4,video/quicktime,video/webm,.mp4,.mov,.m4v,.webm" multiple hidden onChange={(event) => void add(Array.from(event.target.files || []))} />
        <button
          type="button"
          disabled={adding || working || items.length >= MAX_CORRECTION_ATTACHMENTS}
          onClick={() => picker.current?.click()}
          className="flex h-10 items-center gap-2 rounded-xl border border-gold-400/25 bg-white/[0.03] px-3.5 text-[13px] text-gold-100 transition hover:border-gold-400/50 hover:bg-gold-400/[0.08] disabled:opacity-40"
        >
          {adding ? <Loader2 className="size-4 animate-spin" /> : <ImagePlus className="size-4" />}
          {adding ? "Adding…" : `Add image or video${items.length ? ` (${items.length}/${MAX_CORRECTION_ATTACHMENTS})` : ""}`}
        </button>
        <button
          type="button"
          disabled={working || adding || note.trim().length < 3}
          onClick={() => void submit()}
          className="ml-auto flex h-10 items-center gap-2 rounded-xl bg-[linear-gradient(135deg,#f3e5c0,#d9c08a)] px-4 text-[13px] font-semibold text-[#1a160e] shadow-[0_10px_26px_-14px_rgba(217,192,138,0.9)] transition hover:brightness-105 disabled:opacity-40"
        >
          {working ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
          {preparing ? "Preparing video…" : "Ask correction supervisor"}
        </button>
      </div>
      {clips.length ? <p className="text-[11.5px] text-white/45">Videos: MP4, MOV or WebM, up to 60 seconds. The supervisor sees frames from each clip, around any time you name (e.g. @clip1 0:04).</p> : null}
    </div>
  )
}
