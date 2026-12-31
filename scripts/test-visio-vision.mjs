import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './load-ts.mjs';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { createRequire } from 'node:module';
import { zodTextFormat } from 'openai/helpers/zod';
const require = createRequire(import.meta.url);
const V = await loadTs('core/services/visio/vision.ts');
const image = 'data:image/jpeg;base64,/9j/4AAQ';
const samples = { previous: null, frames: V.sampleTimes(5).map((ms) => ({ ms, image })) };
const finding = {
  category: 'Wardrobe',
  confidence: 'Likely',
  first: 1,
  second: 3,
  evidence: 'Sleeves change from red to green.',
  correction: 'Keep red sleeves in shot 3.',
};
const report = { limitations: '', findings: [finding] };
test('samples cover both ends with a bounded cost', () => {
  for (const duration of [0.25, 1, 5, 15, 60, 300]) {
    const times = V.sampleTimes(duration);
    assert.ok(times.length >= 4 && times.length <= 10);
    assert.ok(times[0] <= 80 && times.at(-1) >= duration * 1000 - 81);
    assert.ok(times.every((t, i) => t > 0 && t < duration * 1000 && (!i || t > times[i - 1])));
  }
  for (const d of [NaN, Infinity, 0, -1]) assert.throws(() => V.sampleTimes(d));
});
test('only bounded inline JPEGs in chronological order, no remote URLs', () => {
  assert.ok(V.inspection.safeParse(samples).success);
  for (const previous of [
    'https://example.org/file',
    'data:image/png;base64,AAAA',
    image + 'B'.repeat(260000),
  ])
    assert.ok(!V.inspection.safeParse({ ...samples, previous }).success);
  assert.ok(!V.inspection.safeParse({ ...samples, frames: samples.frames.toReversed() }).success);
  const content = V.visualInput({ ...samples, previous: image });
  assert.match(content[0].text, /previous shot/);
  assert.match(content[2].text, /Frame 1: 80 ms/);
});
test('rejects missing or fabricated evidence and executable fields', () => {
  assert.ok(zodTextFormat(V.visualReport, 'review').strict);
  for (const bad of [
    { first: 0 },
    { first: 3 },
    { second: 10 },
    { command: 'generate' },
    { correction: '' },
  ]) {
    assert.ok(
      !V.validateReport({ ...report, findings: [{ ...finding, ...bad }] }, samples).success
    );
  }
  assert.ok(V.validateReport({ limitations: 'Dark', findings: [] }, samples).success);
  assert.ok(
    V.validateReport(
      { ...report, findings: [{ ...finding, first: 0 }] },
      { ...samples, previous: image }
    ).success
  );
});
test('inspection requires access, sends frames once without storage and rejects incomplete replies', async () => {
  const source = readFileSync('src/app/api/visio/inspect/route.ts', 'utf8');
  let blocked = true,
    called = 0,
    status = 'completed';
  class Client {
    responses = {
      parse: async (opts) => {
        called++;
        assert.equal(opts.store, false);
        assert.equal(opts.input[0].content.length, 2 * samples.frames.length);
        return { status, output_parsed: report };
      },
    };
  }
  const mocks = {
    openai: { default: Client },
    '@/core/services/visio/gate': {
      visioGate: async () => (blocked ? new Response('', { status: 403 }) : null),
    },
    '@/core/services/visio/vision': V,
    '@/core/config/production-model-routing': {
      resolveProductionModel: (role) => ({ model: role }),
    },
    '@/core/utils/security/bounded-body': await loadTs('core/utils/security/bounded-body.ts'),
  };
  const exp = {};
  new Function(
    'exports',
    'require',
    'process',
    ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText
  )(exp, (k) => mocks[k] ?? require(k), { env: { OPENAI_API_KEY: 'mock' } });
  const send = (data = samples) =>
    exp.POST(new Request('https://local.test', { method: 'POST', body: JSON.stringify(data) }));
  assert.equal((await send()).status, 403);
  blocked = false;
  assert.equal((await send({})).status, 400);
  assert.equal(called, 0);
  assert.deepEqual(await (await send()).json(), { report });
  assert.equal(called, 1);
  status = 'incomplete';
  assert.equal((await send()).status, 502);
});
