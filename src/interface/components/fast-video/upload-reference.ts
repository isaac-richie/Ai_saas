import { createClient } from "@/infrastructure/supabase/client"
import { privatePicturePath, privatePictureUrl } from "@/core/services/private-pictures"
import { REFERENCE_BUCKET } from "@/core/validation/media-reference"

const EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif",
  "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov",
}
/** Two minutes, plus room for big files on a slow phone line (about 1 Mbit/s). */
const uploadTimeout = (bytes: number) => 120_000 + bytes / 125

/** Fraction sent so far, 0 to 1. */
export type UploadProgress = (fraction: number) => void

const UNFINISHED = "The upload did not finish. Check your connection and try again."

/**
 * Sends a file straight from the browser to the creator's own folder in storage. Going through our
 * server capped files at Vercel's ~4.5 MB request limit, so larger photos failed or hung. Every
 * upload ends: it finishes, is cancelled, or gives up with a message.
 */
export async function uploadToLibrary(
  file: File,
  { name, ext, type = file.type, onProgress, signal, isPrivate = false }: { /** A picture only the creator can open. */ isPrivate?: boolean; /** Path inside the creator's folder, without the extension. */ name: string; ext: string; type?: string; onProgress?: UploadProgress; signal?: AbortSignal },
): Promise<{ path: string; url: string }> {
  const supabase = createClient()
  const { data: { session }, error } = await supabase.auth.getSession()
  signal?.throwIfAborted()
  if (!session) throw new Error(error?.name === "AuthRetryableFetchError" ? UNFINISHED : "Please sign in again to upload.")
  const path = `${session.user.id}/${name}.${ext}`
  await send(isPrivate ? REFERENCE_BUCKET : "elements", path, file, type || "application/octet-stream", session.access_token, onProgress, signal)
  return { path, url: isPrivate ? privatePictureUrl(path) : supabase.storage.from("elements").getPublicUrl(path).data.publicUrl }
}

/** A photo or video used as a reference. Returns its link. */
export async function uploadReferenceFile(file: File, onProgress?: UploadProgress): Promise<string> {
  const ext = EXTENSIONS[file.type]
  if (!ext) throw new Error("Use a JPG, PNG, WebP, MP4, WebM or MOV file.")
  return (await uploadToLibrary(file, { name: `${crypto.randomUUID()}_${Date.now()}`, ext, onProgress })).url
}

/** Takes back a file nothing uses any more. A leftover is harmless, so a failure is ignored. */
export async function removeFromLibrary({ path, url }: { path: string; url: string }) {
  await createClient().storage.from(privatePicturePath(url) ? REFERENCE_BUCKET : "elements").remove([path]).catch(() => {})
}

const tooLarge = (message: string) => /exceeded|too large|payload|413/i.test(message)

function send(bucket: string, path: string, file: File, type: string, accessToken: string, onProgress?: UploadProgress, signal?: AbortSignal): Promise<void> {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL!.replace(/\/+$/, "")
  return new Promise((resolve, reject) => {
    // XMLHttpRequest, because fetch can't report the bytes sent.
    const xhr = new XMLHttpRequest()
    xhr.open("POST", `${base}/storage/v1/object/${bucket}/${path}`)
    xhr.timeout = uploadTimeout(file.size)
    xhr.setRequestHeader("Authorization", `Bearer ${accessToken}`)
    xhr.setRequestHeader("apikey", process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!)
    xhr.setRequestHeader("Content-Type", type)
    xhr.setRequestHeader("x-upsert", "false")
    xhr.setRequestHeader("cache-control", "max-age=3600")
    if (onProgress) xhr.upload.onprogress = (event) => { if (event.lengthComputable && event.total) onProgress(event.loaded / event.total) }
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) { onProgress?.(1); resolve(); return }
      const text = xhr.responseText
      reject(new Error(
        xhr.status === 413 || tooLarge(text) ? "This file is too large to upload."
          : xhr.status === 401 || /jwt|expired/i.test(text) ? "Please sign in again to upload."
            : "The upload did not finish. Try again."))
    }
    xhr.onerror = () => reject(new Error(UNFINISHED))
    xhr.ontimeout = () => reject(new Error("The upload took too long. Check your connection and try again."))
    xhr.onabort = () => reject(new DOMException("Cancelled", "AbortError"))
    signal?.addEventListener("abort", () => xhr.abort(), { once: true })
    xhr.send(file)
  })
}
