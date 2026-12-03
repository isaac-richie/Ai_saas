import { createClient } from "@/infrastructure/supabase/client"

const EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif",
  "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov",
}
const UPLOAD_TIMEOUT_MS = 120_000

/** Fraction sent so far, 0 to 1. */
export type UploadProgress = (fraction: number) => void

/**
 * Sends a reference straight from the browser to the creator's own folder in storage. Going through
 * our server capped files at Vercel's ~4.5 MB request limit, so larger photos failed or hung.
 */
export async function uploadReferenceFile(file: File, onProgress?: UploadProgress): Promise<string> {
  const ext = EXTENSIONS[file.type]
  if (!ext) throw new Error("Use a JPG, PNG, WebP, MP4, WebM or MOV file.")
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error("Please sign in again.")
  const path = `${user.id}/${crypto.randomUUID()}_${Date.now()}.${ext}`
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("The upload took too long. Check your connection and try again.")), UPLOAD_TIMEOUT_MS)
  })
  try {
    if (onProgress) {
      // Same storage upload, sent with XMLHttpRequest so the bytes sent can be shown.
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) throw new Error("Please sign in again.")
      await Promise.race([sendWithProgress(path, file, session.access_token, onProgress), timeout])
    } else {
      const { error } = await Promise.race([supabase.storage.from("elements").upload(path, file, { contentType: file.type, upsert: false }), timeout])
      if (error) throw new Error(tooLarge(error.message) ? "This file is too large to upload." : "The upload did not finish. Try again.")
    }
  } finally {
    clearTimeout(timer)
  }
  return supabase.storage.from("elements").getPublicUrl(path).data.publicUrl
}

const tooLarge = (message: string) => /exceeded|too large|payload|413/i.test(message)

function sendWithProgress(path: string, file: File, accessToken: string, onProgress: UploadProgress): Promise<void> {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL!.replace(/\/+$/, "")
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open("POST", `${base}/storage/v1/object/elements/${path}`)
    xhr.setRequestHeader("Authorization", `Bearer ${accessToken}`)
    xhr.setRequestHeader("apikey", process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!)
    xhr.setRequestHeader("Content-Type", file.type)
    xhr.setRequestHeader("x-upsert", "false")
    xhr.setRequestHeader("cache-control", "max-age=3600")
    xhr.upload.onprogress = (event) => { if (event.lengthComputable && event.total) onProgress(event.loaded / event.total) }
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) { onProgress(1); resolve(); return }
      reject(new Error(xhr.status === 413 || tooLarge(xhr.responseText) ? "This file is too large to upload." : "The upload did not finish. Try again."))
    }
    xhr.onerror = () => reject(new Error("The upload did not finish. Check your connection and try again."))
    xhr.send(file)
  })
}
