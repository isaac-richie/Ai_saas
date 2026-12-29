/**
 * Pictures a creator uploads that only they can open. A studio keeps the address below, which never
 * expires and works in an <img>; the server swaps it for a short-lived link when a model needs the file.
 */
import { z } from "zod"
import { REFERENCE_BUCKET } from "@/core/validation/media-reference"

const PREFIX = "/api/media/mine/"
const PATH = /^[a-f0-9-]{36}\/reels\/[a-f0-9-]{36}\.(jpg|png)$/

export const privatePictureUrl = (path: string) => PREFIX + path

/** The storage path inside a private picture's address, or null for any other link. */
export function privatePicturePath(url: string): string | null {
  const path = url.startsWith(PREFIX) ? url.slice(PREFIX.length) : ""
  return PATH.test(path) ? path : null
}

/** A web link, or the address of one of the creator's own private pictures. */
export const pictureLink = z.string().max(2000).refine((v) => Boolean(privatePicturePath(v)) || (v.startsWith("https://") && URL.canParse(v)), "That picture can't be used.")

type Signer = { storage: { from: (bucket: string) => { createSignedUrl: (path: string, seconds: number) => PromiseLike<{ data: { signedUrl: string } | null; error: unknown }> } } }

/** A link a model can open. Any other link is returned as it is; null when the picture is gone or isn't this creator's. */
export async function openPicture(db: Signer, userId: string, url: string, seconds = 3600): Promise<string | null> {
  if (!url.startsWith(PREFIX)) return url
  const path = privatePicturePath(url)
  if (!path?.startsWith(`${userId}/`)) return null
  const { data, error } = await db.storage.from(REFERENCE_BUCKET).createSignedUrl(path, seconds)
  return error || !data ? null : data.signedUrl
}

export const PICTURE_GONE = "One of your pictures couldn't be opened. Upload it again. Nothing was charged."
