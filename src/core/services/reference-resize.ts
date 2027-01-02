import { randomUUID } from 'node:crypto'
import sharp from 'sharp'
import type { GenerationRequest } from '@/infrastructure/ai/types'
import { readReferenceImage } from './long-form-lock-store'
import { referenceFit, referenceLimits } from './long-form-locks'

// Never turn the provider's arbitrary URL inputs into server-side fetches.
function canRead(url: string) {
  try {
    const u = new URL(url)
    if (u.username || u.password) return false
    if (u.origin === 'https://tempfile.aiquickdraw.com') return true
    const base = process.env.NEXT_PUBLIC_SUPABASE_URL
    return (
      !!base && u.origin === new URL(base).origin && /^\/storage\/v1\/object\/(public|sign)\//.test(u.pathname)
    )
  } catch {
    return false
  }
}

type Source = Awaited<ReturnType<typeof readReferenceImage>>
const preparationError =
  'Couldn’t prepare a compatible reference copy. Your original is unchanged. No generation was submitted.'

/** Derive only from the verified bytes. Never crop, flatten alpha, or edit the library. */
export async function fitReferenceImage(source: Source, model: string) {
  const image = { ...source.probe, byteSize: source.byteSize }
  const fit = referenceFit(image, model)
  const convert = image.contentType === 'image/webp' && /kling/i.test(model)
  if (!fit && !convert) return null

  const { maxBytes, minSide, maxSide } = referenceLimits(model)
  const input = sharp(source.bytes, { limitInputPixels: 120_000_000, sequentialRead: true })
  const metadata = await input.metadata()
  if ((metadata.pages ?? 1) > 1)
    throw Error('Use a still reference. Animated images cannot be resized without losing frames.')
  const alpha = metadata.hasAlpha
  const format = alpha ? 'png' : 'jpeg'
  const target = fit ?? image
  const ratio = Math.max(target.width, target.height) / Math.min(target.width, target.height)
  let edge = Math.max(target.width, target.height)
  for (let attempt = 0; attempt < 6; attempt++) {
    const copy = input.clone().autoOrient().resize({ width: edge, height: edge, fit: 'inside' })
    const { data, info } = await (
      alpha ? copy.png() : copy.jpeg({ quality: 94, chromaSubsampling: '4:4:4' })
    ).toBuffer({ resolveWithObject: true })
    if (Math.min(info.width, info.height) < minSide || Math.max(info.width, info.height) > maxSide) break
    if (data.byteLength <= maxBytes) return { bytes: data, format, width: info.width, height: info.height }
    const next = Math.max(
      Math.ceil(minSide * ratio),
      Math.floor(edge * Math.sqrt(maxBytes / data.byteLength) * 0.9)
    )
    if (next >= edge) break
    edge = next
  }
  throw Error(preparationError)
}

type Copy = NonNullable<Awaited<ReturnType<typeof fitReferenceImage>>>

async function uploadCopy(copy: Copy, key: string) {
  const body = new FormData()
  const name = randomUUID() + (copy.format === 'png' ? '.png' : '.jpg')
  body.set('file', new Blob([new Uint8Array(copy.bytes)], { type: 'image/' + copy.format }), name)
  body.set('uploadPath', 'visio-reference-cache')
  body.set('fileName', name)
  const response = await fetch('https://kieai.redpandaai.co/api/file-stream-upload', {
    method: 'POST',
    body,
    headers: { Authorization: 'Bearer ' + key },
    signal: AbortSignal.timeout(35000),
    redirect: 'error',
  })
  const result = response.ok && (await response.json())
  const url = result?.data?.downloadUrl || result?.data?.fileUrl
  if (!result?.success || typeof url !== 'string' || new URL(url).protocol !== 'https:')
    throw Error(preparationError)
  return url
}

/** Prepare one copy per distinct source across frames, reference slots and elements.
 * Keep indices fixed, including the locked manifest checked against the final payload. */
export async function prepareReferenceImages(request: GenerationRequest, model: string, key: string) {
  const sources = new Set([
    request.image_prompt,
    request.end_image_prompt,
    ...(request.reference_image_urls ?? []),
    ...(request.reference_elements ?? []).flatMap((e) => e.image_urls),
  ])
  const copies = new Map<string, string>()
  // Decode one large source at a time to bound peak memory.
  for (const url of sources) {
    if (!url || !canRead(url)) continue
    const source = await readReferenceImage(url, 'Reference image')
    if (request.required_inputs?.some((pin) => pin.url === url && pin.sha256 && pin.sha256 !== source.sha256))
      throw Error('A locked image changed. Check the original before generating.')
    try {
      const copy = await fitReferenceImage(source, model)
      if (copy) copies.set(url, await uploadCopy(copy, key))
    } catch {
      throw Error(preparationError)
    }
  }
  if (!copies.size) return { request, hosted: new Set<string>() }
  const replace = (url: string) => copies.get(url) ?? url
  return {
    hosted: new Set(copies.values()),
    request: {
      ...request,
      image_prompt: request.image_prompt && replace(request.image_prompt),
      end_image_prompt: request.end_image_prompt && replace(request.end_image_prompt),
      reference_image_urls: request.reference_image_urls?.map(replace),
      reference_elements: request.reference_elements?.map((e) => ({
        ...e,
        image_urls: e.image_urls.map(replace),
      })),
      required_inputs: request.required_inputs?.map((pin) => ({ ...pin, url: replace(pin.url) })),
    },
  }
}
