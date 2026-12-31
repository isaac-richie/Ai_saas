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

const C = await loadTs('core/services/visio/cuts.ts');
test('flash, static scenes and a uniform lighting change do not displace baseline frames', () => {
  const base = V.sampleTimes(45),
    times = C.probeTimes(base);
  const picture = (invert = false, offset = 0) =>
    new Uint8ClampedArray(
      [30, 30, 30, 255, 200, 200, 200, 255].map((v, i) =>
        i % 4 === 3 ? v : (invert ? 230 - v : v) + offset
      )
    );
  for (const images of [
    times.map(() => picture()),
    times.map((_, i) => picture(i === 51)),
    times.map((_, i) => picture(false, i > 40 ? 40 : 0)),
  ]) {
    assert.deepEqual(C.chooseFrames(base, C.transitions(times, images)), { times: base, cuts: [] });
  }
  const jump = times.map((_, i) => picture(i >= 60));
  const picked = C.chooseFrames(base, C.transitions(times, jump));
  assert.equal(picked.cuts.length, 1);
  for (const j of [59, 60]) assert.ok(picked.times.includes(times[j]));
});
test('dense cuts preserve ends, ordered unique evidence and the image budget across short and long films', () => {
  for (let i = 1; i <= 500; i++) {
    const base = V.sampleTimes(0.25 + (i * i) / 600),
      probes = C.probeTimes(base);
    assert.ok(probes.length <= 181);
    const candidates = probes
      .slice(1)
      .map((after, j) => ({ before: probes[j], after, score: (j * 53 + i) % 101 }));
    const { times, cuts } = C.chooseFrames(base, candidates);
    assert.equal(times.length, base.length);
    assert.equal(times[0], base[0]);
    assert.equal(times.at(-1), base.at(-1));
    assert.ok(times.every((t, k) => !k || t > times[k - 1]));
    assert.ok(cuts.length <= 3);
    assert.ok(cuts.every((c) => times.includes(c.before) && times.includes(c.after)));
  }
});
test('a character comparison can cite only a selected design and a real video frame', () => {
  const picked = { ...samples, portraits: [image, image] };
  const valid = (first, second, data) =>
    V.validateReport({ ...report, findings: [{ ...finding, first, second }] }, data).success;
  assert.ok(valid(-2, 1, picked));
  assert.ok(valid(-1, 4, picked));
  assert.ok(!valid(-2, 1, { ...samples, portraits: [image] }));
  assert.ok(!valid(-1, 1, samples));
  assert.ok(!valid(0, 1, picked));
  assert.ok(!valid(-1, 0, picked));
  assert.ok(!valid(-3, 1, picked));
  assert.ok(!V.inspection.safeParse({ ...samples, portraits: [image, image, image] }).success);
  assert.ok(
    !V.inspection.safeParse({ ...samples, portraits: ['https://example.org/private'] }).success
  );
  const input = V.visualInput(picked);
  assert.match(input[0].text, /Frame -1:/);
  assert.match(input[2].text, /Frame -2:/);
  assert.match(input[4].text, /Frame 1:/);
  assert.equal(input.length, 2 * (samples.frames.length + 2));
});

test('cancellation during a seek releases video resources and never proceeds to evidence capture', async () => {
  const { sampleVideo } = await loadTs('interface/components/fast-video/clip-frames.ts');
  const controller = new AbortController();
  const previousWindow = globalThis.window,
    previousDocument = globalThis.document;
  let released = false;
  class FakeVideo extends EventTarget {
    videoWidth = 320;
    videoHeight = 240;
    duration = 12;
    load() {
      if (!released) queueMicrotask(() => this.dispatchEvent(new Event('loadeddata')));
    }
    removeAttribute(key) {
      if (key === 'src') released = true;
    }
    set currentTime(value) {
      controller.abort();
    }
  }
  try {
    globalThis.window = { setTimeout, clearTimeout };
    globalThis.document = {
      createElement: (tag) => (tag === 'video' ? new FakeVideo() : { getContext: () => ({}) }),
    };
    await assert.rejects(
      sampleVideo('blob:test', V.sampleTimes, controller.signal, () =>
        assert.fail('scan completed')
      ),
      /play that video/
    );
    assert.equal(released, true);
    await assert.rejects(sampleVideo('blob:test', V.sampleTimes, controller.signal), {
      name: 'AbortError',
    });
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  }
});
