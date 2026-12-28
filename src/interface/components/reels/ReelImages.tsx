"use client"

import { useRef, useState } from "react"
import { MAX_REEL_IMAGES } from "@/core/config/reels"
import { ImagePlus, Loader2, RefreshCw, X } from "@/interface/components/ui/icons"
import type { PendingImage, Upload } from "./use-reel-images"
import styles from "./reels.module.css"

/** `image/*` lets phones offer the camera and photo library; HEIC is named because desktop browsers don't count it as an image. */
export const IMAGE_ACCEPT = "image/*,.heic,.heif"

export function ReelImages({ images, pending, note, busy, rights, onRights, onFiles, onRemove, onRetry, onDrop, onTag }: {
  images: Upload[]
  pending: PendingImage[]
  note: string | null
  busy: boolean
  rights: boolean
  onRights: (on: boolean) => void
  onFiles: (files: File[]) => void
  onRemove: (index: number) => void
  onRetry: (id: string) => void
  onDrop: (id: string) => void
  /** Puts this picture's tag in the brief. */
  onTag: (index: number) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const [broken, setBroken] = useState<string[]>([])
  const failed = pending.filter((p) => p.error)
  const total = images.length + pending.length - failed.length
  return (
    <div data-testid="reel-images">
      <ul className="flex flex-wrap items-start gap-3">
        {images.map((img, i) => (
          <li key={img.path} className="relative w-[64px]">
            <button type="button" onClick={() => onTag(i)} title={`Use Image ${i + 1} in your brief`} aria-label={`Put Image ${i + 1} in your brief`} className={styles.imageTile}>
              {broken.includes(img.path)
                ? <span className="px-1 text-center text-[11px] leading-tight text-white/50">Can’t show this</span>
                // eslint-disable-next-line @next/next/no-img-element
                : <img src={img.url} alt={`Image ${i + 1}`} onError={() => setBroken((b) => [...b, img.path])} className="size-full object-cover" />}
            </button>
            <span className="mt-1 block text-center text-[11px] text-white/55">Image {i + 1}</span>
            <button type="button" onClick={() => onRemove(i)} aria-label={`Remove image ${i + 1}`} className={styles.imageRemove}><X className="size-3" aria-hidden /></button>
          </li>
        ))}
        {pending.filter((p) => !p.error).map((p) => (
          <li key={p.id} className="relative w-[64px]">
            <span className={styles.imageTile}>
              <Loader2 className="size-4 animate-spin text-white/60" aria-hidden />
              <span className={styles.imageProgress} style={{ transform: `scaleX(${p.progress})` }} aria-hidden />
            </span>
            <span role="status" className="mt-1 block text-center text-[11px] tabular-nums text-white/55">{Math.round(p.progress * 100)}%</span>
            <button type="button" onClick={() => onDrop(p.id)} aria-label={`Cancel ${p.name}`} className={styles.imageRemove}><X className="size-3" aria-hidden /></button>
          </li>
        ))}
        {total < MAX_REEL_IMAGES && (
          <li>
            <button type="button" onClick={() => input.current?.click()} className={styles.dropTile}>
              <ImagePlus className="size-4" aria-hidden />
              <span>{images.length || busy ? "Add" : "Add or drop images"}</span>
            </button>
          </li>
        )}
      </ul>
      <p className="mt-2 text-[12px] text-white/35">JPG, PNG, WebP or iPhone photos · up to {MAX_REEL_IMAGES}{images.length > 0 && " · tap a picture to name it in your brief"}</p>

      {failed.map((p) => (
        <div key={p.id} role="alert" className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 border-l-2 border-red-400/70 pl-3 text-[13px] text-red-100">
          <span className="min-w-0 flex-1 basis-56 break-words">{!p.error?.startsWith(p.name) && <b className="font-medium">{p.name}: </b>}{p.error}</span>
          <button type="button" onClick={() => onRetry(p.id)} className={`${styles.link} inline-flex min-h-9 items-center gap-1.5`}><RefreshCw className="size-3.5" aria-hidden />Try again</button>
          <button type="button" onClick={() => onDrop(p.id)} className={`${styles.link} min-h-9`}>Dismiss</button>
        </div>
      ))}
      {note && <p role="alert" className="mt-3 text-[13px] text-amber-100">{note}</p>}

      {images.length > 0 && (
        <label className="mt-3 flex min-h-11 max-w-[60ch] cursor-pointer items-center gap-3 text-[13px] text-white/65">
          <input type="checkbox" data-reel-rights checked={rights} onChange={(e) => onRights(e.target.checked)} className="size-5 shrink-0 accent-[#d9c08a]" />
          I have permission to use these pictures, including anyone shown in them.
        </label>
      )}
      <input ref={input} type="file" accept={IMAGE_ACCEPT} multiple hidden data-testid="reel-image-input" onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ""; onFiles(files) }} />
    </div>
  )
}
