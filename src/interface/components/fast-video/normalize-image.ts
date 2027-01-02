/** Longest side we keep: sharp for 4K video references, well under every provider's image limits. */
const MAX_SIDE = 3072
const MAX_BYTES = 10 * 1024 * 1024

export class ImageNormalizeError extends Error {}

/** What a picture really is, from its first bytes. Names and types from phones and Windows are often missing or wrong. */
export function imageSignature(head: Uint8Array): "image/jpeg" | "image/png" | null {
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "image/jpeg"
  if ([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((byte, i) => head[i] === byte)) return "image/png"
  return null
}

/**
 * The film library keeps original JPG, PNG and WebP files up to its 30 MB limit.
 * For other inputs, makes any photo usable as a reference: JPG/PNG under 10 MB pass through untouched, whatever they are named; WebP, AVIF,
 * GIF, HEIC (where the browser can read it) and oversized images are redrawn as a high-quality JPEG,
 * resized to at most 3072 px on the long side.
 */
export async function normalizeReferenceImage(file: File, preserveLibraryOriginal = false): Promise<File> {
  const real = imageSignature(new Uint8Array(await file.slice(0, 8).arrayBuffer()))
  if (preserveLibraryOriginal && file.size <= 30 * 1024 * 1024 && !real) {
    const head = new Uint8Array(await file.slice(0, 12).arrayBuffer())
    if (String.fromCharCode(...head.slice(0, 4)) === "RIFF" && String.fromCharCode(...head.slice(8, 12)) === "WEBP")
      return file.type === "image/webp" ? file : new File([file], file.name, { type: "image/webp", lastModified: file.lastModified })
  }
  if (real && file.size <= (preserveLibraryOriginal ? 30 * 1024 * 1024 : MAX_BYTES)) {
    return file.type === real ? file : new File([file], file.name, { type: real, lastModified: file.lastModified })
  }
  const heic = /heic|heif/i.test(file.type) || /\.(heic|heif)$/i.test(file.name)
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    throw new ImageNormalizeError(heic
      ? "This browser can't read iPhone HEIC photos. On iPhone, share the photo as JPG (or set Camera → Formats → Most Compatible), then add it again."
      : `${file.name} isn't an image this browser can read. Try saving it as JPG or PNG.`)
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement("canvas")
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  const context = canvas.getContext("2d")
  if (!context) throw new ImageNormalizeError("Couldn't prepare this image. Try a JPG or PNG.")
  // JPEG has no transparency: put PNG/WebP cut-outs on white instead of black.
  context.fillStyle = "#ffffff"
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  for (const quality of [0.92, 0.85, 0.75]) {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality))
    if (blob && blob.size <= MAX_BYTES) return new File([blob], `${file.name.replace(/\.[a-z0-9]+$/i, "")}.jpg`, { type: "image/jpeg" })
  }
  throw new ImageNormalizeError("This image is too large even after resizing. Try a smaller export.")
}
