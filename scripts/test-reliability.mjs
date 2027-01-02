import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './load-ts.mjs';
const { readVersions, checkpoint, resilientDirector } = await loadTs(
  'core/services/anime/reliability.ts'
);
const { sampleStory } = await loadTs('core/services/anime/sample-story.ts');
const { finish, takeSchema, productionShots } = await loadTs('app/dev/anime/stories/production.ts');
const { target, classify, balance, summarize } = await loadTs('core/services/health/metrics.ts');
const { pcmDecoder, playStream } = await loadTs('interface/components/visio/stream.ts');

test('director sends a repair pass to the same alternate, with no further retries', async () => {
  let calls = 0,
    switches = 0;
  const model = resilientDirector(
    async () => {
      calls++;
      throw { status: 429 };
    },
    async (_, input) => input,
    false,
    () => switches++
  );
  assert.equal(await model('', 'draft', []), 'draft');
  assert.equal(await model('', 'repair', []), 'repair');
  assert.equal(calls, 1);
  assert.equal(switches, 1);
});
for (const [error, separate, expected] of [
  [{ status: 429, code: 'insufficient_quota' }, false, false],
  [{ status: 429, code: 'insufficient_quota' }, true, true],
  [{ status: 401 }, true, false],
  [{ status: 400 }, true, false],
  [{ status: 502 }, false, true],
  [{ name: 'TimeoutError' }, false, true],
  [{ name: 'AbortError' }, true, false],
])
  test('backup director ' + JSON.stringify(error) + ' separate=' + separate, async () => {
    let switched = false;
    const model = resilientDirector(
      async () => {
        throw error;
      },
      async () => true,
      separate,
      () => {
        switched = true;
      }
    );
    if (expected) assert.equal(await model('', '', []), true);
    else await assert.rejects(model('', '', []));
    assert.equal(switched, expected);
  });
test('history ignores corrupt entries, deduplicates and keeps ten recent plans', () => {
  assert.deepEqual(readVersions('!'), []);
  assert.deepEqual(readVersions('[null,{}]'), []);
  let list = [];
  for (let i = 0; i < 13; i++)
    list = checkpoint(list, { ...sampleStory(), title: 'Story ' + i }, i);
  list = checkpoint(list, list[3].story, 14);
  const saved = readVersions(JSON.stringify(list));
  assert.equal(saved.length, 10);
  assert.equal(saved[0].story.title, 'Story 9');
  assert.equal(saved.at(-1).story.title, 'Story 3');
});
test('only the requested shot changes its take key', () => {
  const story = sampleStory(),
    before = productionShots(story, []);
  story.shots[1].action = 'A different movement.';
  const after = productionShots(story, []);
  assert.deepEqual(
    after.flatMap((s, i) => (s.key !== before[i].key ? [i] : [])),
    [1]
  );
});
test('selective redraw retains the opposite pose, removes stale approval and discards obsolete motion', () => {
  const t = takeSchema.parse({
    still: 'https://a.test/start',
    end: 'https://a.test/end',
    clip: 'https://a.test/motion',
    approved: true,
    stillApproved: true,
    endApproved: true,
    job: { kind: 'still', taskId: 'test', ticket: 'test', keepEnd: true },
  });
  const fixed = finish(t, 'still', 'https://a.test/new');
  assert.equal(fixed.end, t.end);
  assert.equal(fixed.endApproved, false);
  assert.ok(!fixed.approved && !fixed.clip && !fixed.stillApproved);
  assert.equal(finish(t, 'end', 'https://a.test/new').still, t.still);
  assert.equal(finish({ ...t, job: undefined }, 'still', 'https://a.test/new').end, undefined);
});
test('monitor filters unrelated hosts and never retains voice ids or query strings', () => {
  assert.equal(target('https://api.openai.com.bad.example', '/v1/responses'), undefined);
  assert.equal(target('https://api.kie.ai', '/api/v1/chat/credit'), undefined);
  assert.deepEqual(
    target('https://api.elevenlabs.io', '/v1/text-to-speech/private/stream?key=secret'),
    { provider: 'ElevenLabs', operation: 'Speech' }
  );
  assert.deepEqual([0, 200, 401, 402, 429, 500].map(classify), [
    'unavailable',
    'ok',
    'access',
    'quota',
    'throttled',
    'unavailable',
  ]);
});
test('zero, low and unknown balances stay distinct', () => {
  assert.deepEqual(balance('Kie', { code: 200, data: 0 }, 250), { left: 0, low: true });
  assert.equal(balance('Kie', { code: 401, data: 1 }, 250), null);
  assert.equal(balance('ElevenLabs', {}, 100), null);
  assert.equal(balance('ElevenLabs', { character_count: 5, character_limit: 106 }, 100).low, false);
});
test('health summary shows tail latency and failure alerts', () => {
  const summary = summarize(
    Array.from({ length: 20 }, (_, i) => ({
      duration_ms: i + 1,
      outcome: i < 16 ? 'ok' : 'access',
    }))
  );
  assert.equal(summary.failed, 4);
  assert.equal(summary.p95, 19);
  assert.equal(summary.alert, 'frequent failures');
});
test('split PCM bytes reconstruct negative and positive samples and reject truncation', () => {
  const decode = pcmDecoder();
  assert.equal(decode(Uint8Array.of(0)).length, 0);
  assert.deepEqual([...decode(Uint8Array.of(128, 255, 127))], [-1, 32767 / 32768]);
  assert.throws(() => decode(Uint8Array.of(1), true));
});
test('real stream reader starts before EOF, abort stops all scheduled buffers', async () => {
  const old = global.fetch;
  let controller,
    count = 0,
    stopped = 0;
  const stream = new ReadableStream({
    start(c) {
      controller = c;
    },
  });
  const abort = new AbortController();
  global.fetch = async (_, opts) => {
    opts.signal.addEventListener('abort', () => controller.close());
    return new Response(stream, { headers: { 'content-type': 'audio/pcm' } });
  };
  const ctx = {
    currentTime: 0,
    state: 'running',
    createBuffer: (_, length) => ({
      getChannelData: () => new Float32Array(length),
      duration: length / 24000,
    }),
    createBufferSource: () => ({
      connect() {},
      disconnect() {},
      start() {
        count++;
      },
      stop() {
        stopped++;
      },
    }),
  };
  try {
    const reply = playStream(ctx, {}, 'hello', 'test', abort.signal, () => {});
    controller.enqueue(Uint8Array.of(1, 2));
    controller.enqueue(Uint8Array.of(3, 4));
    await new Promise((r) => setImmediate(r));
    assert.equal(count, 2);
    abort.abort();
    assert.equal(await reply, false);
    assert.equal(stopped, 2);
  } finally {
    global.fetch = old;
  }
});

test('provider telemetry receives transport events once and excludes private content', async () => {
  const { channel } = await import('node:diagnostics_channel');
  const { observeProviders } = await loadTs('core/services/health/observe.ts');
  const { healthHistory } = await loadTs('core/services/health/store.ts');
  if (process.env.SUPABASE_SERVICE_ROLE_KEY) return;
  observeProviders();
  observeProviders();
  const request = { origin: 'https://api.openai.com', path: '/v1/audio/transcriptions?secret=test' };
  channel('undici:request:create').publish({ request });
  channel('undici:request:headers').publish({ request, response: { statusCode: 200 } });
  channel('undici:request:error').publish({ request });
  const history = await healthHistory();
  assert.equal(history.rows.length, 1);
  assert.equal(history.rows[0].operation,'Listening');
  assert.doesNotMatch(JSON.stringify(history),/secret/);
});

test('confirmation PCM starts fetching during navigation but stays silent until verified', async () => {
  const { prepareAudio } = await loadTs('interface/components/visio/stream.ts');
  const old = global.fetch;
  const requests = [];
  global.fetch = async (_, opts) => {
    requests.push(opts);
    return new Response(Uint8Array.of(1, 2), { headers: { 'content-type': 'audio/pcm', 'X-Visio-Voice': 'ElevenLabs' } });
  };
  let plays = 0;
  const ctx = {
    currentTime: 0, state: 'running',
    createBuffer: () => ({ getChannelData: () => new Float32Array(1), duration: 1 / 24000 }),
    createBufferSource: () => ({
      connect() {}, disconnect() {}, stop() {},
      start() { queueMicrotask(() => this.onended()); },
    }),
  };
  try {
    const signal = new AbortController().signal;
    const ticket = prepareAudio('Plan one?', 'a');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(requests.length, 1);
    assert.equal(plays, 0);
    assert.ok(await playStream(ctx, {}, 'Plan one?', 'a', signal, provider => {
      assert.equal(provider, 'ElevenLabs');
      plays++;
    }, ticket));
    assert.equal(plays, 1);
    assert.equal(requests.length, 1);
    assert.equal(ticket.take('Plan one?', 'a', signal), null);
    for (const [text, voice] of [['With references?', 'a'], ['Plan one?', 'b']]) {
      const next = prepareAudio('Plan one?', 'a');
      const stale = requests.at(-1);
      assert.ok(await playStream(ctx, {}, text, voice, signal, () => plays++, next));
      assert.ok(stale.signal.aborted);
      assert.deepEqual(JSON.parse(requests.at(-1).body), { text, voice });
    }
    const cancelled = prepareAudio('Plan one?', 'a');
    cancelled.cancel();
    assert.ok(requests.at(-1).signal.aborted);
    assert.equal(cancelled.take('Plan one?', 'a', signal), null);
  } finally { global.fetch = old; }
});

test('form readiness and speech latency remain separate from the silence timer', async () => {
  const { timingRows } = await loadTs('interface/components/visio/voice-timing.ts');
  const rows = Object.fromEntries(timingRows({
    reason: 'Automatic', prepared: true, lastVoice: 100, stopped: 5100, sent: 5102,
    response: 5116, preparedForm: 5940, playback: 6502,
  }));
  assert.equal(rows['Detected pause'], '5000 ms');
  assert.equal(rows['Submission to confirmation ready'], '838 ms');
  assert.equal(rows['Confirmation ready to reply audio'], '562 ms');
  assert.equal(rows['Submission to reply audio'], '1400 ms');
});
