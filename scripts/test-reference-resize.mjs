import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import sharp from 'sharp'
import { loadTs } from './load-ts.mjs'

const { fitReferenceImage, prepareReferenceImages } = await loadTs('core/services/reference-resize.ts')
const { referenceFit } = await loadTs('core/services/long-form-locks.ts')
const { probeImage } = await loadTs('core/utils/image-probe.ts')
const { KieProvider } = await loadTs('infrastructure/ai/providers/kie.provider.ts')
const { normalizeReferenceImage } = await loadTs('interface/components/fast-video/normalize-image.ts')
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const source = (bytes) => ({ bytes, probe: probeImage(bytes), byteSize: bytes.length, sha256: hash(bytes) })
const make = (width, height, alpha = false) =>
  sharp({ create: { width, height, channels: alpha ? 4 : 3, background: alpha ? '#12345680' : '#abcdef' } })
const muse = 'muse/video-2-0'

test('the reported locked JPEG is resized proportionally for each model without changing original bytes', async () => {
  const file = source(await make(10920, 6146).jpeg().toBuffer())
  for (const model of [
    muse,
    'magi-2/video',
    'bytedance/seedance-2-5',
    'happywan/video',
    'kling-3.0/video',
    'wan/2-2',
  ]) {
    const edge = model === 'happywan/video' ? 8000 : 6000
    const expected = { width: edge, height: Math.round((6146 * edge) / 10920) }
    assert.deepEqual(referenceFit({ ...file.probe, byteSize: file.byteSize }, model), expected)
    if (model === muse || edge === 8000) {
      const copy = await fitReferenceImage(file, model)
      const meta = await sharp(copy.bytes).metadata()
      assert.equal(meta.width, expected.width)
      assert.equal(meta.height, expected.height)
    }
  }
  assert.equal(hash(file.bytes), file.sha256)
})
test('keep compliant inputs untouched, respect rotation and preserve transparency', async () => {
  assert.equal(await fitReferenceImage(source(await make(510, 500).png().toBuffer()), muse), null)
  const portrait = source(await make(240, 180).jpeg().withMetadata({ orientation: 6 }).toBuffer())
  const rotated = await fitReferenceImage(portrait, muse)
  assert.deepEqual([rotated.width, rotated.height], [300, 400])
  const original = source(await make(180, 240, true).png().toBuffer())
  const fitted = await fitReferenceImage(original, muse)
  assert.equal((await sharp(fitted.bytes).metadata()).hasAlpha, true)
  assert.deepEqual([fitted.width, fitted.height], [300, 400])
})
test('film library keeps original WebP and 11 MB JPEG bytes', async () => {
  for (const [type, buf] of [
    ['webp', await make(400, 500).webp().toBuffer()],
    ['jpeg', Buffer.concat([await make(512, 512).jpeg().toBuffer(), Buffer.alloc(11 * 1024 * 1024)])],
  ]) {
    const file = new File([buf], 'pic.' + type, { type: 'image/' + type })
    assert.equal(await normalizeReferenceImage(file, true), file)
    const converted = await fitReferenceImage(source(buf), 'kling-3.0/video')
    assert.equal(converted.format, 'jpeg')
    assert.ok(converted.bytes.length <= 10 * 1024 * 1024)
  }
})
test('provider keeps locked indices, stages once, and fails closed on bad pins or failed transfers', async (t) => {
  const prior = process.env.NEXT_PUBLIC_SUPABASE_URL
  const base = 'https://storage.test'
  process.env.NEXT_PUBLIC_SUPABASE_URL = base
  t.after(() => {
    if (prior === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL
    else process.env.NEXT_PUBLIC_SUPABASE_URL = prior
  })
  const url = base + '/storage/v1/object/public/elements/test/a.jpg'
  const other = base + '/storage/v1/object/sign/media-references/b.jpg?token=test'
  const hosted = 'https://cdn.test/temp.jpg'
  const bytes = await make(200, 220).jpeg().toBuffer()
  const good = await make(600, 700).jpeg().toBuffer()
  let uploads = 0,
    fail = false
  t.mock.method(globalThis, 'fetch', async (target, opts) => {
    if (target === url || target === other) return new Response(target === url ? bytes : good)
    assert.equal(target, 'https://kieai.redpandaai.co/api/file-stream-upload')
    uploads++
    const copy = await sharp(Buffer.from(await opts.body.get('file').arrayBuffer())).metadata()
    assert.deepEqual([copy.width, copy.height], [300, 330])
    return fail
      ? new Response(null, { status: 503 })
      : Response.json({ success: true, data: { downloadUrl: hosted } })
  })
  const provider = new KieProvider({ apiKey: 'test' })
  const pin = { field: 'reference_images[1]', url, sha256: hash(bytes) }
  const request = {
    prompt: 'shot',
    model: muse,
    output_type: 'video',
    reference_image_urls: [other, url],
    required_inputs: [pin],
  }
  const prepared = await provider.prepareRequest(request)
  assert.deepEqual(prepared.reference_image_urls, [other, hosted])
  assert.equal(prepared.required_inputs[0].url, hosted)
  assert.equal(await provider.prepareRequest(prepared), prepared)
  assert.equal(uploads, 1)
  assert.equal(request.reference_image_urls[1], url)
  assert.equal(pin.url, url)
  await assert.rejects(
    provider.prepareRequest({ ...request, required_inputs: [{ ...pin, sha256: '0'.repeat(64) }] }),
    /changed/
  )
  assert.equal(uploads, 1)
  const mixed = await prepareReferenceImages(
    {
      image_prompt: url,
      end_image_prompt: url,
      reference_elements: [{ image_urls: [url, 'https://outside.test/a.jpg'] }],
    },
    muse,
    'test'
  )
  assert.equal(mixed.request.image_prompt, hosted)
  assert.equal(mixed.request.end_image_prompt, hosted)
  assert.deepEqual(mixed.request.reference_elements[0].image_urls, [hosted, 'https://outside.test/a.jpg'])
  assert.equal(uploads, 2)
  fail = true
  await assert.rejects(provider.prepareRequest(request), /unchanged/)
  assert.equal(uploads, 3)
})

test('each locked video endpoint gets the prepared copy in its own input fields', async (t) => {
  const prior = process.env.NEXT_PUBLIC_SUPABASE_URL
  const base = 'https://storage.test'
  process.env.NEXT_PUBLIC_SUPABASE_URL = base
  t.after(() => {
    if (prior === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL
    else process.env.NEXT_PUBLIC_SUPABASE_URL = prior
  })
  const first = base + '/storage/v1/object/sign/media-references/front.webp?token=test'
  const second = base + '/storage/v1/object/sign/media-references/side.webp?token=test'
  const bytes = await make(160, 180).webp().toBuffer()
  const provider = new KieProvider({ apiKey: 'test' })
  let uploads = 0
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url === first || url === second) return new Response(bytes)
    assert.ok(url.endsWith('/file-stream-upload'))
    assert.equal(options.body.get('file').type, 'image/jpeg')
    return Response.json({ success: true, data: { fileUrl: 'https://cdn.test/' + ++uploads + '.jpg' } })
  })
  for (const model of ['bytedance/seedance-2-5', 'happywan/video', 'magi-2/video']) {
    const fitted = await provider.prepareRequest({
      prompt: 'test',
      model,
      output_type: 'video',
      reference_image_urls: [first],
      required_inputs: [{ field: 'reference_image_urls[0]', url: first, sha256: hash(bytes) }],
    })
    assert.equal(fitted.reference_image_urls[0], 'https://cdn.test/' + uploads + '.jpg')
    assert.equal(fitted.required_inputs[0].url, fitted.reference_image_urls[0])
  }
  const fitted = await provider.prepareRequest({
    prompt: 'test',
    model: 'kling-3.0/video',
    output_type: 'video',
    image_prompt: first,
    reference_elements: [{ name: 'subject', description: 'Two views', image_urls: [first, second] }],
    required_inputs: [
      { field: 'image_urls[0]', url: first },
      { field: 'kling_elements[0].element_input_urls[0]', url: first },
      { field: 'kling_elements[0].element_input_urls[1]', url: second },
    ],
  })
  assert.equal(uploads, 5)
  assert.equal(fitted.image_prompt, 'https://cdn.test/4.jpg')
  assert.deepEqual(fitted.reference_elements[0].image_urls, [fitted.image_prompt, 'https://cdn.test/5.jpg'])
})
