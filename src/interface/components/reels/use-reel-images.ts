"use client"

import { useEffect, useRef, useState } from "react"
import { MAX_IMAGE_BYTES, MAX_REEL_IMAGES } from "@/core/config/reels"

export type Upload = { path: string; url: string; name: string; /** A plan was made with it, so the file must stay. */ used?: boolean }
export type ImageUploader = (file: File, onProgress?: (fraction: number) => void, signal?: AbortSignal) => Promise<Upload>
export type PendingImage = { id: string; name: string; preview: string; progress: number; error: string | null }

const TOO_MANY = `You can add up to ${MAX_REEL_IMAGES} pictures.`

/**
 * Pictures on their way into a reel. They go up one at a time, so their numbers follow the order they
 * were picked in, and one bad file never stops the others: it keeps its own message and a retry.
 */
export function useReelImages({ count, add, upload }: { count: number; add: (image: Upload) => void; upload: ImageUploader }) {
  const [pending, setPending] = useState<PendingImage[]>([])
  const [note, setNote] = useState<string | null>(null)
  const files = useRef(new Map<string, { file: File; preview: string; stop: AbortController }>())
  const queue = useRef<Promise<void>>(Promise.resolve())
  const list = useRef(pending)
  const live = useRef({ count, add, upload })
  useEffect(() => { live.current = { count, add, upload } })

  function change(next: (now: PendingImage[]) => PendingImage[]) {
    list.current = next(list.current)
    setPending(list.current)
  }
  useEffect(() => {
    const held = files.current
    return () => { for (const f of held.values()) { f.stop.abort(); URL.revokeObjectURL(f.preview) } held.clear() }
  }, [])

  const room = () => MAX_REEL_IMAGES - live.current.count - list.current.filter((p) => !p.error).length

  function forget(id: string) {
    const held = files.current.get(id)
    if (held) { held.stop.abort(); URL.revokeObjectURL(held.preview); files.current.delete(id) }
    change((now) => now.filter((p) => p.id !== id))
  }

  function enqueue(id: string) {
    queue.current = queue.current.then(async () => {
      const held = files.current.get(id)
      if (!held) return
      try {
        if (held.file.size > MAX_IMAGE_BYTES) throw new Error(`This picture is over ${MAX_IMAGE_BYTES / 1024 / 1024} MB. Try a smaller one.`)
        const done = await live.current.upload(held.file, (progress) => change((now) => now.map((p) => (p.id === id ? { ...p, progress } : p))), held.stop.signal)
        if (!files.current.has(id)) return
        live.current.count++ // counted now; the page's own number follows on its next render
        live.current.add(done)
        forget(id)
      } catch (cause) {
        if (!files.current.has(id)) return
        change((now) => now.map((p) => (p.id === id ? { ...p, error: cause instanceof Error && cause.message ? cause.message : "The upload did not finish. Try again." } : p)))
      }
    })
  }

  function addFiles(picked: File[]) {
    if (!picked.length) return
    const fit = picked.slice(0, Math.max(0, room()))
    const left = picked.length - fit.length
    setNote(!left ? null : fit.length ? `${TOO_MANY} ${left} ${left === 1 ? "wasn't" : "weren't"} added.` : `${TOO_MANY} Remove one first.`)
    for (const file of fit) {
      const id = crypto.randomUUID()
      const preview = URL.createObjectURL(file)
      files.current.set(id, { file, preview, stop: new AbortController() })
      change((now) => [...now, { id, name: file.name, preview, progress: 0, error: null }])
      enqueue(id)
    }
  }

  function retry(id: string) {
    if (room() <= 0) { setNote(`${TOO_MANY} Remove one first.`); return }
    setNote(null)
    change((now) => now.map((p) => (p.id === id ? { ...p, error: null, progress: 0 } : p)))
    enqueue(id)
  }

  return { pending, note, setNote, addFiles, retry, drop: forget, busy: pending.some((p) => !p.error) }
}
