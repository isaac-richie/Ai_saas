import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { z as settingsZod } from 'zod'
// The pure one-shot re-plan helpers the crew runner imports (Keep Progress Step 4).
function loadReplan() {
  const loaded = { exports: {} }
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/core/services/production-replan.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, { module: loaded, exports: loaded.exports })
  return loaded.exports
}

// Pure config with no imports; the real model ranges, never a stub.
const kieModelsModule = { exports: {} }
vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/core/config/kie-video-models.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, { module: kieModelsModule, exports: kieModelsModule.exports, process: { env: {} } })
const kieModels = kieModelsModule.exports
const filmModule = { exports: {} }
const crewFailure = { exports: {} }
vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/core/utils/crew-failure.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, { module: crewFailure, exports: crewFailure.exports })
vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/core/config/film.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, { module: filmModule, exports: filmModule.exports })
const film = filmModule.exports
const lightingModule = { exports: {} }
vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/core/config/lighting-presets.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, { module: lightingModule, exports: lightingModule.exports })
const settingsModule = { exports: {} }
vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/core/validation/production-settings.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, { MAX_SHOT_PROMPT_CHARS: film.MAX_SHOT_PROMPT_CHARS, module: settingsModule, exports: settingsModule.exports, require: (name) => name === '@/core/config/kie-video-models' ? kieModels : name === '@/core/config/film' ? film : name === '@/core/config/lighting-presets' ? lightingModule.exports : { z: settingsZod } })
const { productionShotSettingsSchema, crewShotSettings } = settingsModule.exports

const source = readFileSync(new URL('../src/core/services/production-crew.ts', import.meta.url), 'utf8')
const tree = ts.createSourceFile('crew.ts', source, ts.ScriptTarget.Latest, true)
const names = new Set(['compileContinuityPrompt', 'normalizeCrewShots', 'compileCrewShotsForReview', 'compileProductionPlan', 'compileContinuityNegativePrompt', 'clip'])
const functions = tree.statements.filter(node => ts.isFunctionDeclaration(node) && names.has(node.name?.text)).map(node => node.getText(tree)).join('\n')
const module = { exports: {} }
vm.runInNewContext(ts.transpileModule(functions, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, { MAX_SHOT_PROMPT_CHARS: film.MAX_SHOT_PROMPT_CHARS, module, exports: module.exports, productionPlanSchema: { parse: value => value } })
const compile = editor => module.exports.compileCrewShotsForReview({}, editor)

const approvalSource = readFileSync(new URL('../src/core/validation/production-crew.ts', import.meta.url), 'utf8')
const approvalTree = ts.createSourceFile('production-crew-validation.ts', approvalSource, ts.ScriptTarget.Latest, true)
const approvalNames = new Set(['hasExecutableProviderPrompt', 'supportsRequestedTiming', 'canApproveProduction'])
const approvalFunctions = approvalTree.statements.filter(node => ts.isFunctionDeclaration(node) && approvalNames.has(node.name?.text)).map(node => node.getText(approvalTree)).join('\n')
const approvalModule = { exports: {} }
vm.runInNewContext(ts.transpileModule(approvalFunctions, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, { MAX_SHOT_PROMPT_CHARS: film.MAX_SHOT_PROMPT_CHARS, module: approvalModule, exports: approvalModule.exports, KIE_VIDEO_MODEL_FAMILIES: kieModels.KIE_VIDEO_MODEL_FAMILIES, productionPlanSchema: { safeParse: value => ({ success: true, data: value }) } })

const errorModule = { exports: {} }
const errorSource = readFileSync(new URL('../src/core/services/production-crew.ts', import.meta.url), 'utf8')
const errorTree = ts.createSourceFile('crew-error.ts', errorSource, ts.ScriptTarget.Latest, true)
const errorFn = errorTree.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'isRecoverableStructuredOutputError').getText(errorTree)
vm.runInNewContext(ts.transpileModule(errorFn, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, { MAX_SHOT_PROMPT_CHARS: film.MAX_SHOT_PROMPT_CHARS, module: errorModule, exports: errorModule.exports })
test('malformed structured output is classified as safe to retry once', () => {
  assert.equal(errorModule.exports.isRecoverableStructuredOutputError(new SyntaxError('Expected comma')), true)
  assert.equal(errorModule.exports.isRecoverableStructuredOutputError(new Error('rate limit')), false)
})

const safeErrorFn = errorTree.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'safeCrewError').getText(errorTree)
const redactErrorFn = errorTree.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'redactCrewError').getText(errorTree)
const safeErrorModule = { exports: {} }
vm.runInNewContext(ts.transpileModule(`${redactErrorFn}\n${safeErrorFn}`, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, { MAX_SHOT_PROMPT_CHARS: film.MAX_SHOT_PROMPT_CHARS, module: safeErrorModule, exports: safeErrorModule.exports, Error })
test('crew diagnostics preserve plain provider errors without leaking credentials', () => {
  assert.match(safeErrorModule.exports.safeCrewError({ code: 502, message: 'upstream failed' }), /502: upstream failed/)
  assert.match(safeErrorModule.exports.safeCrewError({ error: { message: 'Bearer secret failed' } }), /Bearer \[redacted\]/)
  assert.doesNotMatch(safeErrorModule.exports.safeCrewError({ message: 'sk-proj-secret failed' }), /sk-proj-secret/)
  const billing = safeErrorModule.exports.safeCrewError(new Error('429 You have no credits remaining. Add credits to continue using the API.'))
  assert.match(billing, /AI planning credits are exhausted/)
  assert.equal(safeErrorModule.exports.safeCrewError(new Error(`cinematographer:${billing}`)), billing)
})

const normalizationNames = new Set(['clip', 'clipComplete', 'trimToLastSentence', 'normalizeCrewStageOutput'])
const normalizationCode = errorTree.statements
  .filter(node => (ts.isFunctionDeclaration(node) && normalizationNames.has(node.name?.text)) || (ts.isVariableStatement(node) && node.declarationList.declarations.some(declaration => ts.isIdentifier(declaration.name) && ['CREW_FIELD_LIMITS', 'CREW_LIST_ITEM_LIMITS', 'CREW_LIST_CAPS'].includes(declaration.name.text))))
  .map(node => node.getText(errorTree)).join('\n')
const normalizationModule = { exports: {} }
vm.runInNewContext(ts.transpileModule(normalizationCode, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { MAX_SHOT_PROMPT_CHARS: film.MAX_SHOT_PROMPT_CHARS, module: normalizationModule, exports: normalizationModule.exports, Object, Array, Set, Math })
test('crew output normalizes verbose negative prompts before stage validation', () => {
  const output = normalizationModule.exports.normalizeCrewStageOutput({ shots: [{ prompt: `${'A precise cinematic shot. '.repeat(80)}`, negativePrompt: `${'no flicker, '.repeat(80)}` }] })
  assert.ok(output.shots[0].prompt.length <= film.MAX_SHOT_PROMPT_CHARS)
  assert.match(output.shots[0].prompt, /[.!?]$/)
  assert.ok(output.shots[0].negativePrompt.length <= 500)
})

test('long films: list entries and list lengths are brought inside studio limits, shot counts never cut', () => {
  const longDirection = 'Low warm key from the window, motivated by the late sun, falling across her left cheek. '.repeat(12)
  const output = normalizationModule.exports.normalizeCrewStageOutput({
    approach: 'A'.repeat(900),
    shotDirections: Array.from({ length: 24 }, () => longDirection),
    constraints: Array.from({ length: 9 }, (_, i) => `Constraint number ${i} keeps the light motivated.`),
    beats: Array.from({ length: 24 }, () => longDirection),
    continuityLedger: { palette: Array.from({ length: 11 }, () => 'deep amber with soft teal shadow '.repeat(4)), invariants: Array.from({ length: 15 }, () => 'Same face, same coat. '.repeat(12)) },
  })
  assert.equal(output.shotDirections.length, 24, 'per-shot lists keep every shot')
  assert.equal(output.beats.length, 24)
  assert.ok(output.shotDirections.every(entry => entry.length <= 600 && /[.!?]$/.test(entry)))
  assert.ok(output.beats.every(entry => entry.length <= 600))
  assert.ok(output.approach.length <= 600)
  assert.equal(output.constraints.length, 6)
  assert.equal(output.continuityLedger.palette.length, 8)
  assert.ok(output.continuityLedger.palette.every(entry => entry.length <= 80))
  assert.equal(output.continuityLedger.invariants.length, 12)
  assert.ok(output.continuityLedger.invariants.every(entry => entry.length <= 180))
})

test('review receives complete authored dialogue, camera and handoff without rewriting', () => {
  const prompt = 'Locked frontal medium. He says: "We were born to create, not destroy." End with the white megaphone at his lips.'
  const editor = { shots: [{ prompt, continuity: { startState: 'standing', endState: 'seated', carriedDetails: ['white prop'] } }, { prompt, continuity: { startState: 'different authored pose', endState: 'speaking', carriedDetails: ['white prop'] } }] }
  const before = JSON.stringify(editor)
  const shots = compile(editor)
  assert.equal(shots[0].prompt, prompt)
  assert.equal(shots[1].continuity.startState, 'different authored pose')
  assert.equal(JSON.stringify(editor), before)
})

test('oversized provider instructions are rejected instead of sliced', () => {
  assert.throws(() => compile({ shots: [{ prompt: 'x'.repeat(film.MAX_SHOT_PROMPT_CHARS + 1), continuity: null }] }), /exceeds/)
  assert.equal(compile({ shots: [{ prompt: 'x'.repeat(film.MAX_SHOT_PROMPT_CHARS), continuity: null }] })[0].prompt.length, film.MAX_SHOT_PROMPT_CHARS)
})

test('blocking crew notes cannot trap an executable plan before takes', () => {
  const plan = {
    deliverables: [
      { masterPrompt: 'Track the adult runner across the empty track, then hold on the finish line.', modelFamilyId: 'kling', durationSeconds: 10, continuityStartState: 'Runner waits at lane four.', continuityEndState: 'Runner crosses the finish line.' },
      { masterPrompt: 'Begin on the runner crossing the finish line, then settle into a calm close-up.', modelFamilyId: 'seedance', durationSeconds: 5, continuityStartState: 'Runner crosses the finish line.', continuityEndState: 'Runner takes a calm breath.' },
    ],
    crew: { version: 2, bible: { continuityLedger: { invariants: ['same runner'] } }, review: { findings: [{ severity: 'blocking', evidence: 'A department note is truncated.', correction: 'Rewrite the note.' }] } },
  }
  assert.equal(approvalModule.exports.canApproveProduction(plan), true)
  assert.equal(approvalModule.exports.canApproveProduction({ ...plan, deliverables: [{ ...plan.deliverables[0], masterPrompt: 'Track the runner across' }, plan.deliverables[1]] }), false)
})

const groupingModule = { exports: {} }
const groupingSource = readFileSync(new URL('../src/core/utils/production/latest-films.ts', import.meta.url), 'utf8')
vm.runInNewContext(ts.transpileModule(groupingSource, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, { MAX_SHOT_PROMPT_CHARS: film.MAX_SHOT_PROMPT_CHARS, module: groupingModule, exports: groupingModule.exports })
test('film picker keeps latest lineage revision without merging separate films or mutating history', () => {
  const rows = [{ id: 'v4', parent_job_id: 'root', revision_number: 4 }, { id: 'other', revision_number: 1 }, { id: 'root', revision_number: 1 }, { id: 'v5', parent_job_id: 'root', revision_number: 5 }]
  const before = JSON.stringify(rows)
  const result = groupingModule.exports.latestFilms(rows)
  assert.equal(result.length, 2)
  assert.equal(result[0].id, 'v5')
  assert.equal(result[1].id, 'other')
  assert.equal(JSON.stringify(rows), before)
})

const revisionModule = { exports: {} }
const revisionSource = readFileSync(new URL('../src/core/utils/production/revision-context.ts', import.meta.url), 'utf8')
vm.runInNewContext(ts.transpileModule(revisionSource, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, { MAX_SHOT_PROMPT_CHARS: film.MAX_SHOT_PROMPT_CHARS, module: revisionModule, exports: revisionModule.exports })
const { buildRevisionContext, compactRevisionContext, revisionSaveError } = revisionModule.exports

test('repair stores complete large findings separately and never carries stale checkpoints', () => {
  const findings = Array.from({ length: 8 }, (_, i) => ({ shotNumber: i % 3 + 1, severity: 'blocking', evidence: 'e'.repeat(600), correction: 'c'.repeat(600) }))
  const previous = { revision: { directions: ['Keep the chair brown.'], findings: [] }, story: { stale: true }, editor: { stale: true }, stages: [{ role: 'shot-editor' }] }
  const before = JSON.stringify(previous)
  const context = buildRevisionContext(previous, 'Repair the complete dialogue.', findings)
  assert.ok(JSON.stringify(context).length < 5000)
  assert.equal(context.revision.findings.length, 3)
  assert.equal(context.revision.directions.join('|'), 'Repair the complete dialogue.')
  assert.equal(context.story, undefined)
  assert.equal(context.editor, undefined)
  assert.equal(JSON.stringify(previous), before)
  const retry = buildRevisionContext(context, 'Repair the complete dialogue.', [])
  assert.equal(retry.revision.directions.length, 1)
  assert.equal(retry.revision.findings.length, 0)
  const compact = compactRevisionContext(context)
  assert.equal(compact.directions.length, 1)
  assert.ok(compact.findings.every(finding => finding.evidence.length <= 420 && finding.correction.length <= 420))
})

test('only unique violations are described as revision conflicts', () => {
  assert.match(revisionSaveError('23505'), /same time/)
  assert.match(revisionSaveError('23514'), /validation/)
  assert.match(revisionSaveError('42501'), /permission/)
  assert.match(revisionSaveError('PGRST204'), /0025/)
  assert.doesNotMatch(revisionSaveError('08006'), /same time|migration/)
})

test('revision action saves a 4000-character brief unchanged with large repair notes', async () => {
  const { z } = await import('zod')
  const actionSource = readFileSync(new URL('../src/core/actions/production.ts', import.meta.url), 'utf8')
  const actionTree = ts.createSourceFile('production.ts', actionSource, ts.ScriptTarget.Latest, true)
  const actionCode = actionTree.statements.filter(node =>
    (ts.isFunctionDeclaration(node) && node.name?.text === 'createProductionRevision') ||
    (ts.isVariableStatement(node) && node.declarationList.declarations.some(item => item.name.getText(actionTree) === 'productionRevisionSchema'))
  ).map(node => node.getText(actionTree)).join('\n')
  const sourceJob = { id: 'f8a78482-293d-4de1-aa95-0914f1140a24', brief: 'b'.repeat(4000), revision_number: 1, status: 'awaiting_approval', planning_context: { shotSettings: [{ model: 'seedance', durationSeconds: 5 }, { model: 'kling', durationSeconds: 10 }, { model: 'seedance', durationSeconds: 5 }] }, reference_assets: [] }
  const findings = Array.from({ length: 8 }, () => ({ shotNumber: 1, severity: 'blocking', evidence: 'e'.repeat(600), correction: 'c'.repeat(600) }))
  let inserted
  let reads = 0
  const db = {
    auth: { getUser: async () => ({ data: { user: { id: 'owner' } } }) },
    from: () => {
      const query = {
        select: () => query, eq: () => query, order: () => query, limit: () => query,
        maybeSingle: async () => ({ data: reads++ === 0 ? sourceJob : null }),
        insert: value => { inserted = value; return query },
        single: async () => ({ data: { ...inserted, id: 'saved' }, error: null }),
      }
      return query
    },
  }
  const actionModule = { exports: {} }
  vm.runInNewContext(ts.transpileModule(actionCode, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, {
    module: actionModule, exports: actionModule.exports, z, productionShotSettingsSchema, isJsonObject: value => value && typeof value === "object" && !Array.isArray(value), createClient: async () => db,
    productionPlanSchema: { safeParse: value => ({ success: true, data: value || { crew: { review: { findings } } } }) },
    productionBibleSchema: z.any(), departmentDirectionSchema: z.any(), crewShotsSchema: z.any(), productionAssetsSchema: z.array(z.any()),
    canApproveProduction: () => false, buildRevisionContext, revisionSaveError,
    blockingFindings: plan => (plan?.crew?.review?.findings || []).filter(finding => finding.severity === 'blocking'),
    findingsRepairUsed: context => context?.findingsRepairUsed === true,
  })
  const result = await actionModule.exports.createProductionRevision({ productionId: sourceJob.id, direction: 'Repair the blocked shot.', repair: true })
  assert.equal(result.data.id, 'saved')
  assert.equal(inserted.brief, sourceJob.brief)
  assert.equal(inserted.brief.length, 4000)
  assert.equal(JSON.stringify(inserted.planning_context.shotSettings), JSON.stringify(sourceJob.planning_context.shotSettings))
  assert.equal(inserted.parent_job_id, sourceJob.id)
  assert.equal(inserted.revision_number, 2)
  assert.equal(inserted.planning_context.revision.findings.length, 1)

  const originalSettings = sourceJob.planning_context.shotSettings
  const previousShots = Array.from({ length: 3 }, (_, index) => ({ prompt: `Complete previous shot ${index + 1}.` }))
  sourceJob.status = 'awaiting_approval'
  sourceJob.planning_stage = 'complete'
  sourceJob.updated_at = '2026-09-28T12:00:01Z'
  sourceJob.planning_updated_at = '2026-09-28T12:00:00Z'
  sourceJob.planning_context = {
    shotSettings: originalSettings, referenceSnapshot: '[]', story: {}, camera: {}, lighting: {}, productionDesign: {}, performance: {},
    editor: { shots: previousShots },
    stages: ['cinematographer', 'lighting-director', 'production-designer', 'performance-director', 'shot-editor', 'continuity-reviewer'].map(role => ({ role, responseId: role })),
  }
  sourceJob.plan = { crew: { version: 2, model: 'gpt-6-astra', review: { findings } }, deliverables: previousShots.map(shot => ({ masterPrompt: shot.prompt })) }
  reads = 0
  await actionModule.exports.createProductionRevision({ productionId: sourceJob.id, direction: 'Repair the blocked shot.', repair: true })
  assert.equal(inserted.planning_stage, 'departments')
  assert.equal(inserted.planning_context.stages.length, 4)
  assert.equal(inserted.planning_context.previousEditor.shots.length, 3)
  assert.equal(inserted.planning_context.referenceSnapshot, '[]')

  delete sourceJob.planning_context.referenceSnapshot
  reads = 0
  await actionModule.exports.createProductionRevision({ productionId: sourceJob.id, direction: 'Repair the blocked shot.', repair: true })
  assert.equal(inserted.planning_stage, 'departments', 'unchanged legacy plans can reuse their paid departments')
  sourceJob.updated_at = '2026-09-28T12:15:00Z'
  reads = 0
  await actionModule.exports.createProductionRevision({ productionId: sourceJob.id, direction: 'Repair the blocked shot.', repair: true })
  assert.equal(inserted.planning_stage, 'brief', 'edited legacy plans must replan')
  sourceJob.updated_at = '2026-09-28T12:00:01Z'
  sourceJob.planning_context.referenceSnapshot = '[]'

  sourceJob.reference_assets = [{ id: 'changed-reference' }]
  reads = 0
  await actionModule.exports.createProductionRevision({ productionId: sourceJob.id, direction: 'Repair the blocked shot.', repair: true })
  assert.equal(inserted.planning_stage, 'brief', 'changed references require a full replan')
  sourceJob.reference_assets = []

  reads = 0
  await actionModule.exports.createProductionRevision({ productionId: sourceJob.id, direction: 'Change the story setting.', repair: false })
  assert.equal(inserted.planning_stage, 'brief', 'creative revisions require a full replan')

  reads = 0
  await actionModule.exports.createProductionRevision({ productionId: sourceJob.id, direction: 'Repair the blocked shot.', repair: true, shotSettings: [{ model: 'kling', durationSeconds: 5 }, ...originalSettings.slice(1)] })
  assert.equal(inserted.planning_stage, 'brief', 'timing changes require a full replan')
})

for (const failedRole of [null, 'cinematographer', 'lighting-director', 'production-designer', 'performance-director', 'shot-editor', 'continuity-reviewer']) test(`crew pipeline resumes without repeating successful calls after ${failedRole || 'no failure'}`, async () => {
  const { z } = await import('zod')
  const runnerSource = readFileSync(new URL('../src/core/services/production-crew-runner.ts', import.meta.url), 'utf8')
  const revision = { directions: ['Preserve the exact dialogue.'], findings: [{ shotNumber: 2, severity: 'blocking', evidence: 'Dialogue cut short.', correction: 'Restore complete dialogue.' }] }
  const received = []
  let injected = false
  let job = { id: 'job', user_id: 'owner', brief: 'Make three connected shots.', status: 'brief', planning_stage: 'brief', planning_context: { revision, shotSettings: [{ model: 'seedance', durationSeconds: 5 }, { model: 'kling', durationSeconds: 10 }, { model: 'seedance', durationSeconds: 5 }] }, reference_assets: [] }
  const db = { from: () => {
    let update
    const filters = []
    const query = {
      update: value => { update = value; return query }, eq: (key, value) => { filters.push([key, value]); return query }, or: () => query, select: () => query,
      maybeSingle: async () => {
        if (filters.some(([key, value]) => job[key] !== value)) return { data: null, error: null }
        job = { ...job, ...update }
        return { data: job, error: null }
      },
      then: (resolve, reject) => query.maybeSingle().then(resolve, reject),
    }
    return query
  } }
  const mockRun = async (role, instruction, context) => {
    received.push({ role, context })
    if (role === failedRole && !injected) { injected = true; throw new Error('Simulated provider failure') }
    return { value: role === 'shot-editor' ? { shots: Array.from({ length: 3 }, () => ({ prompt: 'A complete shot.', continuity: {} })) } : {}, responseId: role }
  }
  const runnerModule = { exports: {} }
  vm.runInNewContext(ts.transpileModule(runnerSource, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, {
    module: runnerModule, exports: runnerModule.exports, process: { env: {} }, console,
    require: name => {
      if (name === 'zod') return { z }
      if (name.endsWith('/validation/production-settings')) return { productionShotSettingsSchema, crewShotSettings }
      if (name === '@/core/config/film') return film
      if (name === '@/core/utils/crew-failure') return crewFailure.exports
      if (name.endsWith('/services/production-crew')) return { createCrewRunner: () => mockRun, compileCrewShotsForReview: () => [], compileProductionPlan: () => ({ ready: true }), safeCrewError: cause => cause instanceof Error ? cause.message : 'unknown' }
      if (name.endsWith('/validation/production-crew')) return { continuityLedgerSchema: z.any(), productionBibleSchema: z.any(), departmentDirectionSchema: z.any(), crewShotsSchema: z.any(), crewReviewSchema: z.object({ findings: z.array(z.any()) }) }
      if (name.endsWith('/ai/prompt-compliance')) return { enforcePromptCompliance: () => ({ blocked: false, flags: [] }) }
      if (name.endsWith('/validation/production-assets')) return { productionAssetsSchema: z.array(z.any()), ownsAssetUrl: () => true }
      if (name.endsWith('/utils/production/revision-context')) return { compactRevisionContext: value => value.revision }
      if (name.endsWith('/config/production-model-routing')) return { resolveProductionModel: () => ({ model: 'mock-balanced', tier: 'balanced' }) }
      if (name.endsWith('/services/production-replan')) return loadReplan()
      throw new Error(`Unexpected import ${name}`)
    },
  })
  let completed = false
  for (let i = 0; i < 9; i++) {
    const result = await runnerModule.exports.advanceProductionCrew(db, 'owner', 'job')
    if (result.error) {
      assert.ok(failedRole && injected)
      continue
    }
    assert.equal(result.error, undefined)
    assert.equal(JSON.stringify(job.planning_context.revision), JSON.stringify(revision))
    if (result.data.complete) { completed = true; break }
  }
  assert.equal(completed, true)
  assert.equal(received.length, failedRole ? 8 : 7)
  assert.equal(received[0].role, 'continuity-extractor', 'continuity is extracted before any department')
  assert.equal(received.some(call => call.role === 'story-director'), false)
  for (const role of ['continuity-extractor', 'cinematographer', 'lighting-director', 'production-designer', 'performance-director', 'shot-editor', 'continuity-reviewer']) {
    assert.equal(received.filter(call => call.role === role).length, role === failedRole ? 2 : 1)
  }
  for (const call of received) {
    assert.equal(JSON.stringify(call.context.revision), JSON.stringify(revision), call.role)
    if (call.role !== 'continuity-reviewer') assert.ok(call.context.source.bible, `${call.role} receives continuity context`)
    if (call.role === 'continuity-reviewer') {
      assert.ok(call.context.source.continuityContract)
      assert.ok(Array.isArray(call.context.source.shots))
    } else {
      assert.equal(call.context.source.brief, job.brief)
      assert.equal(JSON.stringify(call.context.shotSettings), JSON.stringify(crewShotSettings(job.planning_context.shotSettings)))
    }
  }
})

test('repair checkpoint runs only shot editor and continuity reviewer', async () => {
  const { z } = await import('zod')
  const runnerSource = readFileSync(new URL('../src/core/services/production-crew-runner.ts', import.meta.url), 'utf8')
  const previousShots = Array.from({ length: 3 }, (_, index) => ({ prompt: `Original shot ${index + 1}.` }))
  const calls = []
  let job = {
    id: 'repair-job', user_id: 'owner', brief: 'Make three connected shots.', status: 'brief', planning_stage: 'departments',
    reference_assets: [], planning_context: {
      revision: { directions: ['Repair the blocked plan.'], findings: [] }, referenceSnapshot: '[]',
      shotSettings: [{ model: 'seedance', durationSeconds: 5 }, { model: 'kling', durationSeconds: 10 }, { model: 'seedance', durationSeconds: 5 }],
      story: {}, camera: {}, lighting: {}, productionDesign: {}, performance: {}, previousEditor: { shots: previousShots },
      stages: ['cinematographer', 'lighting-director', 'production-designer', 'performance-director'].map(role => ({ role, responseId: role })),
    },
  }
  const db = { from: () => {
    let update
    const filters = []
    const query = {
      update: value => { update = value; return query }, eq: (key, value) => { filters.push([key, value]); return query }, or: () => query, select: () => query,
      maybeSingle: async () => {
        if (filters.some(([key, value]) => job[key] !== value)) return { data: null, error: null }
        job = { ...job, ...update }
        return { data: job, error: null }
      },
      then: (resolve, reject) => query.maybeSingle().then(resolve, reject),
    }
    return query
  } }
  const mockRun = async (role, instruction, context) => {
    calls.push({ role, instruction, context })
    return { value: role === 'shot-editor' ? { shots: Array.from({ length: 3 }, () => ({ prompt: 'A complete shot.', continuity: {} })) } : {}, responseId: role }
  }
  const runnerModule = { exports: {} }
  vm.runInNewContext(ts.transpileModule(runnerSource, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, {
    module: runnerModule, exports: runnerModule.exports, process: { env: {} }, console,
    require: name => {
      if (name === 'zod') return { z }
      if (name.endsWith('/validation/production-settings')) return { productionShotSettingsSchema, crewShotSettings }
      if (name === '@/core/config/film') return film
      if (name === '@/core/utils/crew-failure') return crewFailure.exports
      if (name.endsWith('/services/production-crew')) return { createCrewRunner: () => mockRun, compileCrewShotsForReview: () => [], compileProductionPlan: () => ({ ready: true }), safeCrewError: cause => cause instanceof Error ? cause.message : 'unknown' }
      if (name.endsWith('/validation/production-crew')) return { continuityLedgerSchema: z.any(), productionBibleSchema: z.any(), departmentDirectionSchema: z.any(), crewShotsSchema: z.any(), crewReviewSchema: z.object({ findings: z.array(z.any()) }) }
      if (name.endsWith('/ai/prompt-compliance')) return { enforcePromptCompliance: () => ({ blocked: false, flags: [] }) }
      if (name.endsWith('/validation/production-assets')) return { productionAssetsSchema: z.array(z.any()), ownsAssetUrl: () => true }
      if (name.endsWith('/utils/production/revision-context')) return { compactRevisionContext: value => value.revision }
      if (name.endsWith('/config/production-model-routing')) return { resolveProductionModel: () => ({ model: 'mock-balanced', tier: 'balanced' }) }
      if (name.endsWith('/services/production-replan')) return loadReplan()
      throw new Error(`Unexpected import ${name}`)
    },
  })
  assert.equal((await runnerModule.exports.advanceProductionCrew(db, 'owner', 'repair-job')).data.stage, 'shots')
  assert.equal(job.planning_context.previousEditor, undefined)
  assert.equal((await runnerModule.exports.advanceProductionCrew(db, 'owner', 'repair-job')).data.complete, true)
  assert.equal(calls.map(call => call.role).join(','), 'shot-editor,continuity-reviewer')
  assert.equal(calls[0].context.source.previousShots.length, 3)
  assert.match(calls[0].instruction, /Preserve every unaffected shot/)
  assert.equal(job.planning_context.stages.length, 6)

  job.status = 'brief'
  job.planning_stage = 'shots'
  job.reference_assets = [{ id: 'replacement-reference' }]
  const changed = await runnerModule.exports.advanceProductionCrew(db, 'owner', 'repair-job')
  assert.equal(changed.data.stage, 'story')
  assert.equal(job.planning_stage, 'brief')
  assert.equal(job.planning_context.stages.length, 0)
  assert.equal(calls.length, 2, 'reference invalidation spends no additional model call')
})

test('complete editorial repair notes survive crew and saved-plan validation without enlarging provider prompts', async () => {
  const { z } = await import('zod')
  const loadSchema = (path, dependencies = {}) => {
    const result = { exports: {} }
    const source = readFileSync(new URL(path, import.meta.url), 'utf8')
    vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, {
      module: result, exports: result.exports,
      require: name => name === 'zod' ? { z } : name === '@/core/config/kie-video-models' ? kieModels : name === '@/core/config/film' ? film : dependencies[name],
    })
    return result.exports
  }
  const studio = loadSchema('../src/core/validation/studio-ad.ts', { './campaign-references': loadSchema('../src/core/validation/campaign-references.ts') })
  const crew = loadSchema('../src/core/validation/production-crew.ts', { './studio-ad': studio })
  const note = 'Cut at right toe-off into shot 2, matching the advancing left knee and preserving forward motion. Assumption: runner and styling are proposed specifications, not approved assets. If supported and available, use an approved identity reference and shot 1 selected end frame as reference controls; these do not guarantee continuity.'
  assert.ok(note.length > 220)
  const editSchema = crew.crewShotsSchema.shape.shots.element.shape.editNote
  const savedSchema = crew.productionPlanSchema.shape.deliverables.element.shape.productionNotes
  assert.equal(editSchema.parse(note), note)
  assert.equal(savedSchema.parse([note])[0], note)
  assert.equal(editSchema.safeParse('x'.repeat(1201)).success, false)
  assert.equal(savedSchema.safeParse(['x'.repeat(1201)]).success, false)
  assert.equal(savedSchema.parse(['Match the outgoing stride.'])[0], 'Match the outgoing stride.')
  assert.equal(studio.studioAdCampaignDeliverableSchema.shape.productionNotes.safeParse([note]).success, false)
  assert.throws(() => compile({ shots: [{ prompt: 'x'.repeat(film.MAX_SHOT_PROMPT_CHARS + 1), continuity: null }] }), /exceeds/)
})

test('per-shot settings reject unsupported choices and reach the review compiler', () => {
  const settings = [{ model: 'seedance', durationSeconds: 5 }, { model: 'kling', durationSeconds: 10 }, { model: 'seedance', durationSeconds: 10 }]
  assert.equal(productionShotSettingsSchema.safeParse(settings).success, true)
  assert.equal(productionShotSettingsSchema.safeParse([{ model: 'sora', durationSeconds: 5 }, ...settings.slice(1)]).success, false)
  assert.equal(productionShotSettingsSchema.safeParse([{ model: 'kling', durationSeconds: 7 }, ...settings.slice(1)]).success, true)
  assert.equal(productionShotSettingsSchema.safeParse([{ model: 'kling', durationSeconds: 16 }, ...settings.slice(1)]).success, false)
  assert.equal(productionShotSettingsSchema.safeParse(settings.slice(0, 1)).success, false)
  const shots = module.exports.compileCrewShotsForReview({}, { shots: settings.map(() => ({ prompt: 'Track the runner for the selected duration.', model: 'kling', continuity: null })) }, settings)
  assert.equal(shots[0].model, 'seedance')
  assert.equal(shots[0].durationSeconds, 5)
  assert.equal(shots[1].model, 'kling')
  assert.equal(shots[1].durationSeconds, 10)
})

test('saved production deliverables use the user model and duration rather than the editor default', () => {
  const settings = [{ model: 'seedance', durationSeconds: 5 }, { model: 'kling', durationSeconds: 10 }, { model: 'seedance', durationSeconds: 5 }]
  const plan = module.exports.compileProductionPlan({
    shotSettings: settings, model: 'test',
    story: { treatment: 'A running sequence.', audienceEmotion: 'Hope', continuityAnchors: [], continuityLedger: { invariants: [] } },
    editor: { shots: settings.map(() => ({ prompt: 'A complete prompt.', model: 'kling', negativePrompt: 'No drift.', continuity: null })) },
    review: { findings: [] }, stages: [],
  })
  assert.equal(plan.deliverables[0].durationSeconds, 5)
  assert.equal(plan.deliverables[0].modelFamilyId, 'seedance')
  assert.equal(plan.deliverables[1].durationSeconds, 10)
  assert.equal(plan.deliverables[2].modelFamilyId, 'seedance')
})

test('long film settings accept 24 shots, Seedance 4-30s and Kling 3-15s, and reject other durations', () => {
  for (const seconds of [4, 7, 12, 15, 22, 30]) {
    assert.equal(productionShotSettingsSchema.safeParse(Array.from({ length: 24 }, () => ({ model: 'seedance', durationSeconds: seconds }))).success, true)
  }
  assert.equal(productionShotSettingsSchema.safeParse(Array.from({ length: 25 }, () => ({ model: 'seedance', durationSeconds: 15 }))).success, false)
  for (const seconds of [3, 31]) assert.equal(productionShotSettingsSchema.safeParse(Array.from({ length: 3 }, () => ({ model: 'seedance', durationSeconds: seconds }))).success, false)
  for (const seconds of [3, 7, 15]) assert.equal(productionShotSettingsSchema.safeParse(Array.from({ length: 3 }, () => ({ model: 'kling', durationSeconds: seconds }))).success, true)
  for (const seconds of [2, 16, 30]) assert.equal(productionShotSettingsSchema.safeParse(Array.from({ length: 3 }, () => ({ model: 'kling', durationSeconds: seconds }))).success, false)
})

test('Seedance duration survives action normalization and numeric provider payload without rounding', () => {
  const action = readFileSync(new URL('../src/core/actions/fast-video.ts', import.meta.url), 'utf8')
  const parsed = ts.createSourceFile('fast-video.ts', action, ts.ScriptTarget.Latest, true)
  const parts = parsed.statements.filter(node => ts.isFunctionDeclaration(node) && ['nearestAllowedDuration', 'resolveModelAwareDuration'].includes(node.name?.text)).map(node => node.getText(parsed)).join('\n')
  const context = { ...kieModels }
  vm.runInNewContext(ts.transpileModule(parts, { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText, context)
  const providerSource = readFileSync(new URL('../src/infrastructure/ai/providers/kie.provider.ts', import.meta.url), 'utf8')
  const result = { exports: {} }
  vm.runInNewContext(ts.transpileModule(providerSource, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, {
    module: result, exports: result.exports,
    require: name => name.endsWith('base.provider') ? { BaseProvider: class {} } : name === '@/core/config/kie-video-models' ? kieModels : name === '@/core/config/film' ? film : {},
  })
  const provider = new result.exports.KieProvider()
  const reference = 'https://example.com/approved-last-frame.jpg'
  const seedance = provider.buildMarketInput({ prompt: 'Continue the shot.', output_type: 'video', image_prompt: reference, duration_seconds: 15 }, 'bytedance/seedance-2')
  assert.equal(seedance.first_frame_url, reference)
  assert.equal(seedance.image_url, undefined)
  const kling = provider.buildMarketInput({ prompt: 'Continue the shot.', output_type: 'video', image_prompt: reference, duration_seconds: 10 }, 'kling/v2-5-turbo-image-to-video-pro')
  assert.equal(kling.image_url, reference)
  assert.equal(kling.first_frame_url, undefined)
  const elements = [{ name: 'reference_set_1', description: 'character: tai.png; character: db.png', image_urls: [reference, 'https://example.com/db.png'] }]
  const klingThree = provider.buildMarketInput({ prompt: 'Tai turns toward DB.', output_type: 'video', image_prompt: reference, reference_elements: elements, duration_seconds: 10 }, 'kling-3.0/video')
  assert.equal(JSON.stringify(klingThree.image_urls), JSON.stringify([reference]))
  assert.equal(JSON.stringify(klingThree.kling_elements), JSON.stringify([{ name: 'reference_set_1', description: 'character: tai.png; character: db.png', element_input_urls: [reference, 'https://example.com/db.png'] }]))
  assert.equal(klingThree.prompt, 'Tai turns toward DB. @reference_set_1')
  for (const duration of [4, 5, 7, 10, 12, 15]) {
    const applied = context.resolveModelAwareDuration(duration, 'bytedance/seedance-2')
    assert.equal(applied, duration)
    assert.equal(provider.buildMarketInput({ prompt: 'A running scene.', output_type: 'video', duration_seconds: applied }, 'bytedance/seedance-2').duration, duration)
  }
  assert.equal(provider.buildMarketInput({ prompt: 'Scene', output_type: 'video', duration_seconds: 10 }, 'kling/v2-5-turbo-text-to-video-pro').duration, '10')
  // Current Fast Track models use Kie's full ranges: Seedance 2.5 4-30 s (number), Kling 3.0 3-15 s (string).
  for (const [requested, expected] of [[2, 4], [4, 4], [22, 22], [30, 30], [45, 30]]) {
    assert.equal(context.resolveModelAwareDuration(requested, 'bytedance/seedance-2-5'), expected)
    assert.equal(provider.buildMarketInput({ prompt: 'A running scene.', output_type: 'video', duration_seconds: requested }, 'bytedance/seedance-2-5').duration, expected)
  }
  for (const [requested, expected] of [[1, 3], [3, 3], [7, 7], [15, 15], [30, 15]]) {
    assert.equal(context.resolveModelAwareDuration(requested, 'kling-3.0/video'), expected)
    assert.equal(provider.buildMarketInput({ prompt: 'A running scene.', output_type: 'video', duration_seconds: requested }, 'kling-3.0/video').duration, String(expected))
  }
})

test('Kling reference preparation stages every element before a render task is created', async () => {
  const providerSource = readFileSync(new URL('../src/infrastructure/ai/providers/kie.provider.ts', import.meta.url), 'utf8')
  const result = { exports: {} }
  const { loadTs } = await import('./load-ts.mjs')
  const resize = await loadTs('core/services/reference-resize.ts')
  const uploads = []
  class BaseProvider {
    constructor(config) { this.config = config }
  }
  vm.runInNewContext(ts.transpileModule(providerSource, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, {
    module: result, exports: result.exports,
    AbortSignal,
    fetch: async (url, options) => {
      uploads.push({ url, options })
      return { ok: true, json: async () => ({ success: true, data: { downloadUrl: `https://files.redpandaai.co/visio/${uploads.length}.png` } }) }
    },
    require: name => name.endsWith('reference-resize') ? resize : name.endsWith('base.provider') ? { BaseProvider } : name.endsWith('kie.models') ? { currentKieModel: model => model } : {},
  })
  const provider = new result.exports.KieProvider({ apiKey: 'test-key' })
  const first = 'https://storage.example.com/reference-1.jpg'
  const second = 'https://storage.example.com/reference-2.png'
  const prepared = await provider.prepareRequest({
    prompt: 'Use the character references.', output_type: 'video', model: 'kling-3.0/video', image_prompt: first,
    reference_elements: [{ name: 'reference_set_1', description: 'Two views of the character.', image_urls: [first, second] }],
  })
  assert.equal(uploads.length, 2)
  assert.match(uploads[0].url, /file-url-upload$/)
  assert.match(uploads[0].options.headers.Authorization, /^Bearer /)
  assert.equal(prepared.image_prompt, 'https://files.redpandaai.co/visio/1.png')
  assert.deepEqual(prepared.reference_elements[0].image_urls, ['https://files.redpandaai.co/visio/1.png', 'https://files.redpandaai.co/visio/2.png'])
  await provider.prepareRequest(prepared)
  assert.equal(uploads.length, 2, 'provider-hosted URLs are not uploaded twice')
})

test('longer plans cannot silently lose shots during compilation', () => {
  const settings = Array.from({ length: 12 }, () => ({ model: 'seedance', durationSeconds: 15 }))
  const input = {
    shotSettings: settings, model: 'test',
    story: { treatment: 'A running sequence.', audienceEmotion: 'Hope', continuityAnchors: [], continuityLedger: { invariants: [] } },
    editor: { shots: settings.map(() => ({ prompt: 'A complete prompt.', model: 'seedance', negativePrompt: 'No drift.', continuity: null })) },
    review: { findings: [] }, stages: [],
  }
  const plan = module.exports.compileProductionPlan(input)
  assert.equal(plan.deliverables.length, 12)
  assert.equal(plan.deliverables.reduce((total, shot) => total + shot.durationSeconds, 0), 180)
  assert.throws(() => module.exports.compileProductionPlan({ ...input, editor: { shots: input.editor.shots.slice(0, 3) } }), /wrong shot count/)
  assert.throws(() => module.exports.compileCrewShotsForReview({}, { shots: input.editor.shots.slice(0, 3) }, settings), /wrong shot count/)
})

// Its own rows are covered in test-video-models; here it is found and its choice sent through.
const VideoModelPicker = () => null

test('shot settings frontend renders twelve editable shots with model-specific duration choices', async () => {
  const React = await import('react')
  const jsxRuntime = await import('react/jsx-runtime')
  const { renderToStaticMarkup } = await import('react-dom/server')
  const result = { exports: {} }
  const source = readFileSync(new URL('../src/interface/components/fast-video/ProductionShotSettings.tsx', import.meta.url), 'utf8')
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX } }).outputText, {
    module: result, exports: result.exports,
    require: name => name === 'react' ? React : name === 'react/jsx-runtime' ? jsxRuntime : name.endsWith('.module.css') ? { default: {} } : name.endsWith('/VideoModelPicker') ? { VideoModelPicker } : name === '@/core/config/kie-video-models' ? kieModels : name === '@/core/config/film' ? film
      // Lighting has its own tests; here the pickers render as nothing so the timing markup is checked alone.
      : name.endsWith('/StudioOptions') ? { StudioOptions: ({ children }) => children } : name === './lighting-visuals' ? { LightingPicker: () => null, LightingSwatch: () => null } : name === '@/core/config/lighting-presets' ? lightingModule.exports : settingsModule.exports,
  })
  const render = (model, count = 24) => renderToStaticMarkup(React.createElement(result.exports.ProductionShotSettings, { value: Array.from({ length: count }, () => ({ model, durationSeconds: model === 'seedance' ? 15 : 10 })), onChange() {}, disabled: false }))
  const seedance = render('seedance')
  assert.equal((seedance.match(/role="tab"/g) || []).length, 24)
  assert.equal((seedance.match(/type="range"/g) || []).length, 1)
  assert.match(seedance, /aria-valuetext="15 seconds" min="4" max="30"/)
  const kling = render('kling')
  assert.match(kling, /aria-valuetext="10 seconds" min="3" max="15"/)
  assert.match(kling, /aria-label="Add a shot" disabled=""/, 'twenty-four shots is the maximum')
  assert.doesNotMatch(render('kling', 12), /aria-label="Add a shot" disabled=""/, 'twelve shots can still grow')
  assert.match(seedance, />4 min</, 'the 4 minute preset is offered')
})

test('sequence editor preserves other shots and keeps model timing valid', async () => {
  const jsxRuntime = await import('react/jsx-runtime')
  let selection = 0
  const result = { exports: {} }
  const source = readFileSync(new URL('../src/interface/components/fast-video/ProductionShotSettings.tsx', import.meta.url), 'utf8')
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX } }).outputText, {
    module: result, exports: result.exports,
    require: name => name === 'react' ? { useId: () => 'sequence', useRef: () => ({ current: [] }), useState: () => [selection, next => { selection = next }] } : name === 'react/jsx-runtime' ? jsxRuntime : name.endsWith('.module.css') ? { default: {} } : name.endsWith('/VideoModelPicker') ? { VideoModelPicker } : name === '@/core/config/kie-video-models' ? kieModels : name === '@/core/config/film' ? film : name === '@/core/config/lighting-presets' ? lightingModule.exports : name === './lighting-visuals' ? { LightingPicker: () => null, LightingSwatch: () => null } : settingsModule.exports,
  })
  let value = [{ model: 'seedance', durationSeconds: 15 }, { model: 'kling', durationSeconds: 10 }, { model: 'kling', durationSeconds: 5 }]
  function render() {
    const tree = result.exports.ProductionShotSettings({ value, onChange: next => { value = next }, disabled: false })
    const nodes = []
    function walk(node) {
      if (Array.isArray(node)) return node.forEach(walk)
      if (!node || typeof node !== 'object') return
      nodes.push(node)
      walk(node.props?.children)
    }
    walk(tree)
    return nodes
  }
  const text = node => [].concat(node.props?.children ?? []).filter(child => typeof child === 'string' || typeof child === 'number').join('')
  const group = label => render().find(node => node.props?.['aria-label'] === label)
  const option = (label, name) => [].concat(group(label).props.children).find(node => text(node) === name)
  // Switching a 15 s Seedance shot to Kling keeps 15 s, which Kling 3.0 also accepts.
  const picker = () => render().find(node => node.type === VideoModelPicker)
  const length = () => render().find(node => node.props?.type === 'range').props
  picker().props.onChange('kling')
  assert.equal(value[0].model, 'kling')
  assert.equal(value[0].durationSeconds, 15)
  assert.equal(value[1].durationSeconds, 10, 'other shots are untouched')
  assert.equal(value[2].durationSeconds, 5)
  length().onChange({ target: { value: '5' } })
  assert.equal(value[0].durationSeconds, 5)
  render().filter(node => node.props?.role === 'tab')[1].props.onClick()
  assert.equal(selection, 1)
  length().onChange({ target: { value: '5' } })
  assert.equal(value[1].durationSeconds, 5)
  // One click sets every shot's model and keeps every duration valid.
  option('Model for all shots', 'Seedance 2.5').props.onClick()
  assert.ok(value.every(shot => shot.model === 'seedance'))
  assert.equal(productionShotSettingsSchema.safeParse(value).success, true)
  option('Model for all shots', 'Kling 3.0 Pro').props.onClick()
  assert.ok(value.every(shot => shot.model === 'kling' && [5, 10].includes(shot.durationSeconds)))
  // Add and remove shots within 2 to 12; a new shot copies the last one.
  render().find(node => node.props?.['aria-label'] === 'Add a shot').props.onClick()
  assert.equal(value.length, 4)
  assert.equal(JSON.stringify(value[3]), JSON.stringify(value[2]))
  render().find(node => node.props?.['aria-label'] === 'Remove a shot').props.onClick()
  render().find(node => node.props?.['aria-label'] === 'Remove a shot').props.onClick()
  assert.equal(value.length, 2)
  render().find(node => node.props?.['aria-label'] === 'Remove a shot').props.onClick()
  assert.equal(value.length, 2, 'never fewer than two shots')
  option('Film length presets', '2 min').props.onClick()
  assert.equal(value.length, 12)
  assert.equal(value.reduce((sum, shot) => sum + shot.durationSeconds, 0), 120)
  assert.equal(selection, 0)
  assert.equal(productionShotSettingsSchema.safeParse(value).success, true)
  render().filter(node => node.props?.role === 'tab')[0].props.onKeyDown({ key: 'End', preventDefault() {} })
  assert.equal(selection, 11)
  option('Film length presets', '30 sec').props.onClick()
  assert.equal(value.length, 3)
  assert.equal(selection, 0)
  // Auto keeps the length and finds a model for it, again each time the length changes.
  option('Model for all shots', 'Auto').props.onClick()
  assert.ok(value.every(shot => shot.auto && shot.model === 'kling' && shot.durationSeconds === 10))
  length().onChange({ target: { value: '45' } })
  assert.equal(JSON.stringify([value[0].model, value[0].durationSeconds, value[1].model]), '["happywan",45,"kling"]')
  assert.equal(productionShotSettingsSchema.safeParse(value).data[0].auto, true)
  picker().props.onChange('kling')
  assert.equal(JSON.stringify([value[0].model, value[0].durationSeconds, value[0].auto ?? null]), '["kling",15,null]')
})

test('batch retries only failed or missing footage, never completed or active shots', () => {
  const module = { exports: {} }
  const source = readFileSync(new URL('../src/core/utils/production/retry-eligibility.ts', import.meta.url), 'utf8')
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, { MAX_SHOT_PROMPT_CHARS: film.MAX_SHOT_PROMPT_CHARS, module, exports: module.exports })
  const eligible = module.exports.needsProductionTake
  const shot = (status, url = null) => ({ approved_take_id: null, shot_generations: [{ status, output_url: url }], generation_jobs: [] })
  const shots = [shot('completed', 'saved-one.mp4'), shot('completed', 'saved-two.mp4'), shot('failed')]
  assert.deepEqual(shots.map(eligible), [false, false, true])
  for (const status of module.exports.activeProductionStatuses) {
    assert.equal(eligible({ ...shot('failed'), generation_jobs: [{ status }] }), false)
  }
  assert.equal(eligible({ ...shot('failed'), approved_take_id: 'approved' }), false)
  assert.equal(eligible({ approved_take_id: null, shot_generations: [], generation_jobs: [] }), true)
  assert.equal(eligible({ ...shot('failed'), shot_generations: [...shots[0].shot_generations, ...shot('failed').shot_generations] }), false)
})

test('provider structured output contract requires exact shot count for 2 through 12 shots', async () => {
  const { z } = await import('zod')
  const { zodTextFormat } = await import('openai/helpers/zod')
  const load = (path, dependencies = {}) => {
    const module = { exports: {} }
    vm.runInNewContext(ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, { MAX_SHOT_PROMPT_CHARS: film.MAX_SHOT_PROMPT_CHARS, module, exports: module.exports, require: name => name === 'zod' ? { z } : name === '@/core/config/kie-video-models' ? kieModels : name === '@/core/config/film' ? film : dependencies[name] })
    return module.exports
  }
  const studio = load('../src/core/validation/studio-ad.ts', { './campaign-references': load('../src/core/validation/campaign-references.ts') })
  const schemas = load('../src/core/validation/production-crew.ts', { './studio-ad': studio })
  const fn = tree.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'createCrewRunner').getText(tree)
  let request
  const module = { exports: {} }
  vm.runInNewContext(ts.transpileModule(fn, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, {
    module, exports: module.exports, ...schemas, zodTextFormat, MAX_SHOT_PROMPT_CHARS: film.MAX_SHOT_PROMPT_CHARS,
    process: { env: { OPENAI_API_KEY: 'mock-no-network' } }, buildReferenceInput: () => [],
    resolveProductionModel: () => ({ model: 'mock', tier: 'balanced' }),
    OpenAI: class { responses = { parse: async input => { request = input; return { status: 'incomplete' } } } },
    responseFailureDetail: () => 'simulated stop before paid output', safeCrewError: error => error.message,
  })
  for (let count = 2; count <= film.MAX_FILM_SHOTS; count++) {
    for (const [schema, field] of [[schemas.productionBibleSchema, 'beats'], [schemas.departmentDirectionSchema, 'shotDirections'], [schemas.crewShotsSchema, 'shots']]) {
      await assert.rejects(module.exports.createCrewRunner('mock', [], count)('test-role', 'test', {}, schema), /simulated stop/)
      assert.equal(request.text.format.schema.properties[field].minItems, count)
      assert.equal(request.text.format.schema.properties[field].maxItems, count)
      // No SDK strict parser: our normaliser trims first, then our own schema check runs.
      assert.equal('$parseRaw' in request.text.format, false)
    }
  }
})

for (const scenario of ['completed', 'lookup-error', 'active', 'active-error', 'history-error']) test(`paid video submission is blocked safely for ${scenario}`, async () => {
  const z = settingsZod
  const source = readFileSync(new URL('../src/core/actions/production.ts', import.meta.url), 'utf8')
  const ast = ts.createSourceFile('production.ts', source, ts.ScriptTarget.Latest, true)
  const fn = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'queueProductionShot').getText(ast)
  let calls = 0
  const db = { auth: { getUser: async () => ({ data: { user: { id: 'owner' } } }) }, from: table => {
    let columns
    const q = { select: value => { columns = value; return q }, eq: () => q, not: () => q, in: () => q, limit: () => q, order: () => q,
      maybeSingle: async () => {
        if (table === 'generation_jobs') return { data: scenario === 'active' ? { id: 'existing', status: 'submitted' } : null, error: scenario === 'active-error' ? { code: 'offline' } : null }
        if (columns === 'take_number') return { data: null, error: { code: 'offline' } }
        return { data: scenario === 'completed' ? { id: 'saved-take' } : null, error: scenario === 'lookup-error' ? { code: 'offline' } : null }
      }, insert: () => { throw new Error('Unexpected paid-work record') } }
    return q
  } }
  const module = { exports: {} }
  vm.runInNewContext(ts.transpileModule(fn, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, {
    module, exports: module.exports,
    productionShotSchema: z.object({ productionId: z.string(), shotId: z.string(), newTake: z.boolean().default(false) }),
    createClient: async () => db,
    getOwnedProductionShot: async () => ({ shot: { id: 'shot', previous_shot_id: null }, production: { id: 'film', reference_assets: [] } }),
    productionAssetsSchema: z.array(z.any()), activeGenerationStatuses: ['submitted'],
    generateFastVideo: () => { calls++; throw new Error('Unexpected provider call') },
  })
  const result = await module.exports.queueProductionShot({ productionId: 'film', shotId: 'shot' })
  if (scenario === 'active') assert.equal(result.data.id, 'existing')
  else assert.ok(result.error)
  assert.equal(calls, 0)
})

// Real schemas, not pass-through mocks: the final plan parse is where the
// fallback-ledger limits failed after every paid crew call.
function loadCrewWithRealSchemas() {
  const load = (path, requireMap) => {
    const loaded = { exports: {} }
    vm.runInNewContext(ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, { MAX_SHOT_PROMPT_CHARS: film.MAX_SHOT_PROMPT_CHARS, module: loaded, exports: loaded.exports, require: name => name === '@/core/config/kie-video-models' ? kieModels : name === '@/core/config/film' ? film : requireMap[name] })
    return loaded.exports
  }
  const studioAd = load('../src/core/validation/studio-ad.ts', { zod: { z: settingsZod }, './campaign-references': load('../src/core/validation/campaign-references.ts', { zod: { z: settingsZod } }) })
  const schemas = load('../src/core/validation/production-crew.ts', { zod: { z: settingsZod }, './studio-ad': studioAd })
  const fnNames = new Set(['fallbackLedger', 'clip', 'compileContinuityPrompt', 'compileContinuityNegativePrompt', 'normalizeCrewShots', 'compileProductionPlan'])
  const body = tree.statements.filter(node => ts.isFunctionDeclaration(node) && fnNames.has(node.name?.text)).map(node => node.getText(tree)).join('\n')
  const crew = { exports: {} }
  vm.runInNewContext(ts.transpileModule(`${body}\nmodule.exports = { compileProductionPlan }`, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, { MAX_SHOT_PROMPT_CHARS: film.MAX_SHOT_PROMPT_CHARS, module: crew, exports: crew.exports, productionPlanSchema: schemas.productionPlanSchema, Set })
  return { schemas, compileProductionPlan: crew.exports.compileProductionPlan }
}

function seededPlanInput(referenceNames) {
  const anchors = [
    ...referenceNames.map(name => `Preserve character details shown in ${name}.`),
    'Preserve the subject, action, and visual details specified in the original brief.',
    'Keep locations, wardrobe, objects, palette, and screen direction consistent unless the brief changes them.',
    'Do not add story facts or visual elements that conflict with the brief or references.',
  ].slice(0, 8)
  const direction = { approach: 'Approach text here.', shotDirections: ['One.', 'Two.', 'Three.'], constraints: ['Keep it.'] }
  const shot = index => ({ title: `Shot ${index}`, intent: 'Reveal the hero.', action: 'The hero walks forward slowly.', prompt: 'A cinematic wide shot of the hero walking forward slowly at dusk in warm light.', negativePrompt: 'blurry, warped', model: 'kling', editNote: 'Cut on action.', continuity: { startState: 'Hero at door.', endState: 'Hero at table.', carriedDetails: ['red coat', 'brass lamp', 'wet street'], intentionalChanges: [] } })
  return {
    shotSettings: [1, 2, 3].map(() => ({ model: 'kling', durationSeconds: 10 })), model: 'test',
    story: { title: 'Courier', treatment: 'A courier crosses the city.', audienceEmotion: 'Hope.', world: 'Use only the setting described in the brief.', continuityAnchors: anchors, continuityLedger: null, beats: ['One.', 'Two.', 'Three.'], assumptions: [] },
    camera: direction, lighting: direction, productionDesign: direction, performance: direction,
    editor: { shots: [1, 2, 3].map(shot) }, review: { summary: 'All good here.', findings: [] },
    stages: Array.from({ length: 6 }, (_, index) => ({ role: `role-${index}`, responseId: `id-${index}` })),
  }
}

test('seeded bibles with long reference names still compile a valid plan', () => {
  const { compileProductionPlan } = loadCrewWithRealSchemas()
  for (const names of [['a'.repeat(160)], ['b'.repeat(130), 'c'.repeat(130), 'd'.repeat(130)]]) {
    const plan = compileProductionPlan(seededPlanInput(names))
    assert.equal(plan.deliverables.length, 3)
    assert.ok(plan.crew.bible.continuityLedger.invariants.every(item => item.length <= 180))
    assert.ok(plan.crew.bible.continuityLedger.heroObjects.every(item => item.length <= 160))
  }
})

test('deliverable continuity anchors are not duplicated by the fallback ledger', () => {
  const { compileProductionPlan } = loadCrewWithRealSchemas()
  const plan = compileProductionPlan(seededPlanInput(['hero.png']))
  for (const deliverable of plan.deliverables) {
    assert.equal(new Set(deliverable.continuityAnchors).size, deliverable.continuityAnchors.length)
  }
})

test('crew model calls stay inside the planning lease and route duration', () => {
  const read = (pattern, text) => Number(text.match(pattern)?.[1].replaceAll('_', ''))
  const route = readFileSync(new URL('../src/app/api/ad/production-crew/route.ts', import.meta.url), 'utf8')
  const runner = readFileSync(new URL('../src/core/services/production-crew-runner.ts', import.meta.url), 'utf8')
  const budget = read(/CREW_STAGE_BUDGET_MS = ([\d_]+)/, source)
  const minimumAttempt = read(/CREW_MIN_ATTEMPT_MS = ([\d_]+)/, source)
  const routeLimitMs = read(/maxDuration = (\d+)/, route) * 1000
  const leaseMs = read(/Date\.now\(\) \+ (\d+) \* 60_000/, runner) * 60_000
  assert.ok(budget < routeLimitMs && budget < leaseMs, 'stage budget must end before the route limit and lease')
  assert.ok(minimumAttempt > 0 && minimumAttempt < budget)
  assert.match(source, /responses\.parse\(\{[\s\S]*?\}, \{ timeout: Math\.min\(CREW_CALL_TIMEOUT_MS, remaining\) \}\)/)
})

test('crew failures become plain-language toasts', () => {
  const { describeCrewFailure } = crewFailure.exports
  assert.equal(describeCrewFailure('cinematographer:Error: 401 Your API key has expired. Create a new API key to continue.', 'cinematographer').reason, 'ai_key')
  assert.equal(describeCrewFailure('AI planning credits are exhausted. Add credits.').reason, 'ai_credits')
  assert.equal(describeCrewFailure('429 Rate limit reached').reason, 'ai_busy')
  assert.equal(describeCrewFailure('The crew stage ran out of time before the director replied.', 'shot prompts').title, 'Shot prompts took too long')
  assert.equal(describeCrewFailure('503 Service Unavailable').reason, 'ai_outage')
  assert.equal(describeCrewFailure('A compiled shot is blocked by safety policy: violence').reason, 'safety')
  const unknown = describeCrewFailure('Something odd', 'lighting-director')
  assert.equal(unknown.reason, 'unknown')
  assert.doesNotMatch(unknown.description + unknown.title, /Error:|sk-/)
})

test('a provider prompt cut at its budget is trimmed back to its last full sentence', () => {
  const trimFn = errorTree.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'trimToLastSentence').getText(errorTree)
  const trimModule = { exports: {} }
  vm.runInNewContext(ts.transpileModule(trimFn, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { MAX_SHOT_PROMPT_CHARS: film.MAX_SHOT_PROMPT_CHARS, module: trimModule, exports: trimModule.exports })
  const { trimToLastSentence } = trimModule.exports
  const scene = 'Sam wakes in the hospital bed and raises his hands in prayer. He looks upward, unmasked. '.repeat(4)
  assert.equal(trimToLastSentence(`${scene}Rain, lobby room tone, monitor, 4`), scene.trim())
  assert.equal(trimToLastSentence(`${scene}He says, “Thank you.”`), null, 'complete prompts are left alone')
  assert.equal(trimToLastSentence('One short line. Then a very long unfinished fragment that would lose most of the prompt if cut back'), null, 'never drops most of a prompt')
})
