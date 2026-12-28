// Longer films: an aspect ratio for the whole film (feature request, 6 Dec 2026).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { loadTs } from './load-ts.mjs'

const settings = await loadTs('core/validation/production-settings.ts')
const { productionShotSettingsSchema, crewShotSettings, filmAspectRatio, isFilmAspectRatio, FILM_ASPECT_RATIOS, DEFAULT_FILM_ASPECT_RATIO } = settings
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
const shots = (aspectRatio, n = 3) => Array.from({ length: n }, () => ({ model: 'kling', durationSeconds: 5, ...(aspectRatio ? { aspectRatio } : {}) }))

test('offers only frames both models render and the editor exports, 16:9 first and default', () => {
  assert.deepEqual([...FILM_ASPECT_RATIOS], ['16:9', '9:16', '1:1'])
  assert.equal(DEFAULT_FILM_ASPECT_RATIO, '16:9')
  const kie = read('../src/infrastructure/ai/providers/kie.provider.ts')
  assert.match(kie, /KLING_3_ASPECTS = \["16:9", "9:16", "1:1"\]/)
  const formats = read('../src/core/services/video-format.ts')
  for (const ratio of FILM_ASPECT_RATIOS) assert.match(formats, new RegExp(`ratio: '${ratio}'`), ratio)
})

test('a film keeps its ratio; films saved before the choice are 16:9', () => {
  assert.equal(filmAspectRatio(shots('9:16')), '9:16')
  assert.equal(filmAspectRatio(shots()), '16:9')
  assert.equal(filmAspectRatio(null), '16:9')
  assert.equal(filmAspectRatio([{ aspectRatio: '21:9' }]), '16:9')
  assert.ok(productionShotSettingsSchema.safeParse(shots()).success, 'old settings still valid')
  assert.ok(productionShotSettingsSchema.safeParse(shots('9:16')).success)
})

test('rejects unsupported ratios and mixed ratios in one film', () => {
  assert.equal(productionShotSettingsSchema.safeParse(shots('21:9')).success, false)
  assert.equal(productionShotSettingsSchema.safeParse(shots('4:5')).success, false)
  const mixed = [...shots('9:16', 2), { model: 'kling', durationSeconds: 5 }]
  assert.equal(productionShotSettingsSchema.safeParse(mixed).success, false)
  assert.equal(isFilmAspectRatio('9:16'), true)
  assert.equal(isFilmAspectRatio('2:1'), false)
})

test('the planning crew is told the ratio for every shot', () => {
  assert.deepEqual(crewShotSettings(shots('9:16', 3)).map(s => s.aspectRatio), ['9:16', '9:16', '9:16'])
  assert.deepEqual(crewShotSettings(shots(undefined, 3)).map(s => s.aspectRatio), ['16:9', '16:9', '16:9'])
  const crew = read('../src/core/services/production-crew.ts')
  assert.doesNotMatch(crew, /connected shots in 16:9/)
  assert.match(crew, /for 9:16 vertical, compose for a tall frame with subjects centred/)
  assert.match(crew, /aspectRatio: input\.shotSettings\?\.\[index\]\.aspectRatio \?\? "16:9"/)
})

test('the project takes the film\'s frame, so Edit & deliver exports in it', () => {
  const production = read('../src/core/actions/production.ts')
  assert.match(production, /if \(isFilmAspectRatio\(frame\)\) await db\.from\("projects"\)\.update\(\{ aspect_ratio: frame \}\)\.eq\("id", workspace\.projectId\)\.eq\("user_id", user\.id\)/)
  const timeline = read('../src/core/actions/timeline.ts')
  assert.match(timeline, /VIDEO_FORMATS\.find\(\(f\) => f\.ratio === project\?\.aspect_ratio\)/)
})

test('the brief has the control, length presets keep it, and changing it later warns', () => {
  const ui = read('../src/interface/components/fast-video/ProductionShotSettings.tsx')
  assert.match(ui, /aria-label="Aspect ratio for every shot"/)
  assert.match(ui, /durationSeconds: 10 \}, [^\n]*aspectRatio: frame,/)
  assert.match(ui, /onChange\(value\.map\(item => \(\{ \.\.\.item, aspectRatio \}\)\)\)/)
  assert.match(ui, /frameChanged && <p role="alert"/)
})

test('takes play in the shot\'s own shape, not a 16:9 box', async () => {
  const panel = read('../src/interface/components/fast-video/ProductionRunPanel.tsx')
  assert.doesNotMatch(panel, /className="mt-3 aspect-video max-h-\[560px\]/)
  assert.match(panel, /style=\{takeFrameStyle\(shot\.aspect_ratio\)\}/)
})
