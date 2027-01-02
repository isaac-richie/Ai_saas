import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './load-ts.mjs';
const { parseVoice, voiceSummary } = await loadTs('core/services/health/voice.ts');
const { voiceTimer } = await loadTs('interface/components/visio/voice-timing.ts');
const { apiStatus, openAIBilling } = await loadTs('core/services/health/status.ts');
const { quotaOperation } = await loadTs('core/services/provider-failure.ts');
const sample = {
  reason: 'Automatic',
  pause: 5010,
  submit: 300,
  audio: 1700,
  result: 'Completed',
  played: 4100,
};
test('target includes transcription after silence, excludes grace and missing playback', () => {
  const stats = voiceSummary([
    sample,
    { ...sample, submit: 301 },
    { result: 'Muted', reason: 'Tapped' },
    { result: 'Capture failed', issue: 'blocked' },
  ]);
  assert.deepEqual(stats, {
    automatic: 2,
    offTarget: 0,
    replies: 2,
    slow: 1,
    p95: 2001,
    failures: 1,
    interrupted: 0,
  });
});
test('unknown fields, content and invalid measurements rejected', () => {
  for (const fields of [
    { text: 'private' },
    { id: 'a' },
    { audio: -1 },
    { submit: undefined },
    { played: 1.2 },
    { issue: 'secret' },
    { pause: 700000 },
    { captions: 'private' },
  ])
    assert.equal(parseVoice(JSON.stringify({ ...sample, ...fields })), undefined);
  assert.equal(parseVoice('{'), undefined);
  assert.deepEqual(parseVoice(JSON.stringify(sample)), sample);
});
for (const result of [
  'Completed',
  'Interrupted',
  'Stopped',
  'No audio',
  'Muted',
  'Capture failed',
]) {
  test('one anonymous report for ' + result, () => {
    const rows = [];
    const t = voiceTimer('private', (s) => rows.push(JSON.stringify(s)));
    const now = performance.now();
    if (result === 'Capture failed') t.fail('device');
    else {
      t.begin({
        reason: 'Automatic',
        stopped: now,
        lastVoice: now - 5000,
        prepared: true,
        text: 'private',
      });
      t.mark('transcript');
      t.mark('sent');
      t.mark('response');
      if (result === 'Muted') t.muted();
      else if (result !== 'No audio') t.mark('playback');
      t.finish(result === 'No audio' ? 'Stopped' : result);
    }
    t.finish('Completed');
    assert.equal(rows.length, 1);
    assert.ok(!rows[0].includes('private'));
    assert.equal(parseVoice(rows[0]).result, result);
  });
}
test('provider feed distinguishes partial outage, unrelated components and feed failure', () => {
  const components = ['Audio', 'Realtime', 'Images', 'Chat Completions', 'Responses', 'Login'].map(
    (name) => ({ name, status: 'operational' })
  );
  components[5].status = 'major_outage';
  assert.deepEqual(apiStatus({ components }), { affected: [], unknown: [] });
  components[0].status = 'degraded_performance';
  assert.deepEqual(apiStatus({ components }).affected, ['Audio']);
  assert.equal(apiStatus(null).unknown.length, 5);
});
test('a 429 alone cannot imply prepaid credit exhaustion', () => {
  const row = { observed_at: '2027-01-01T08:05:00Z', provider: 'OpenAI', outcome: 'throttled' };
  assert.equal(openAIBilling([row]), 'No quota alert observed');
  assert.match(openAIBilling([{ ...row, outcome: 'quota' }]), /billing limit/);
  const operation = quotaOperation({ error: { code: 'credit_balance_exhausted' } }, 'quota');
  assert.match(
    openAIBilling([{ ...row, outcome: 'quota', operation }]),
    /Prepaid credits exhausted at 08:05:00/
  );
});

test('the intake endpoint enforces auth, bounded JSON and an allowlist before recording', async () => {
  const { readFileSync } = await import('node:fs');
  const ts = await import('typescript');
  const { runInNewContext } = await import('node:vm');
  const mod = { exports: {} };
  const events = [];
  let blocked = true;
  const modules = {
    '@/core/services/visio/gate': {
      visioGate: async () => (blocked ? new Response(null, { status: 401 }) : null),
    },
    '@/core/services/health/voice': { parseVoice },
    '@/core/utils/security/bounded-body': await loadTs('core/utils/security/bounded-body.ts'),
    '@/core/services/health/store': { recordHealth: (v) => events.push(v) },
  };
  const code = ts.transpileModule(readFileSync('src/app/api/visio/performance/route.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  runInNewContext(code, {
    exports: mod.exports,
    require: (n) => modules[n],
    Response,
    console: { info() {} },
  });
  const post = async (input, type = 'application/json') =>
    (
      await mod.exports.POST(
        new Request('https://example.test/api/visio/performance', {
          method: 'POST',
          headers: { 'content-type': type },
          body: JSON.stringify(input),
        })
      )
    ).status;
  assert.equal(await post(sample), 401);
  blocked = false;
  assert.equal(await post(sample, 'text/plain'), 415);
  assert.equal(await post({ ...sample, text: 'private' }), 400);
  assert.equal(await post('x'.repeat(1100)), 400);
  assert.equal(await post(sample), 204);
  assert.equal(events.length, 1);
  assert.equal(events[0].duration_ms, 2000);
  assert.deepEqual(JSON.parse(events[0].operation), sample);
});

test('missing playback from a stalled turn is counted as a failure, never a fast reply', () => {
  const stats = voiceSummary([{ reason: 'Tapped', result: 'Incomplete', submit: 5974, action: 3451 }]);
  assert.equal(stats.failures, 1);
  assert.equal(stats.replies, 0);
  assert.equal(stats.automatic, 0);
});

test('caption diagnostics allow only known connection states and elapsed times', () => {
  const data = { ...sample, rtc: 'Final', rtcIssue: 'Empty audio', rtcOpen: 200, rtcFirst: 800 };
  assert.deepEqual(parseVoice(JSON.stringify(data)), data);
  assert.equal(parseVoice(JSON.stringify({ ...data, rtc: 'private speech' })), undefined);
  assert.equal(parseVoice(JSON.stringify({ ...data, rtcFirst: -1 })), undefined);
  assert.equal(parseVoice(JSON.stringify({ ...data, rtcIssue: 'private recording' })), undefined);
  assert.equal(parseVoice(JSON.stringify({ ...data, sdp: 'private' })), undefined);
});

test('answering a question consumes its clock once, even before the audio arrives', () => {
  for (const speaker of [undefined, 'ElevenLabs', 'OpenAI']) {
    const rows = [];
    const t = voiceTimer('private', s => rows.push(s));
    t.begin({reason: 'Automatic', stopped: performance.now(), lastVoice: null, prepared: true});
    t.mark('sent');
    if (speaker) t.mark('playback', speaker);
    t.answered();
    t.finish('Stopped');
    t.mark('playback', 'OpenAI');
    t.finish('Completed');
    assert.equal(rows.length, 1);
    const row = parseVoice(JSON.stringify(rows[0]));
    assert.equal(row.result, 'Answered');
    assert.equal(row.speaker, speaker);
    assert.equal(row.audio != null, !!speaker);
    assert.equal(parseVoice(JSON.stringify({...row, speaker: 'arbitrary'})), undefined);
  }
});

test('hands-free does not start another recording after failed playback', async () => {
  const { Conversation } = await loadTs('interface/components/visio/conversation.ts');
  const session = new Conversation();
  session.setActive(true);
  await session.reply(async () => false, () => assert.fail('mic reopened'), () => session.setActive(false));
  assert.equal(session.active, false);
  session.setActive(true);
  let heard = 0;
  await session.reply(async () => true, () => heard++);
  assert.equal(heard, 1);
});
