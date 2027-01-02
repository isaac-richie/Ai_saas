import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './load-ts.mjs';
const core = (name) => loadTs('core/services/visio/' + name + '.ts');
const { directorChange, mergeDirector } = await core('sync');
const { changeMemory } = await core('memory-store');
const { ratings } = await core('outcomes');
const { repairPlan, repairCost } = await core('repair');
const { routeShot } = await core('production');
const { sampleTimes, inspection, validateReport } = await core('vision');
const { chooseFrames, probeTimes } = await core('cuts');
const { coachTip } = await loadTs('interface/components/visio/coach.ts');
const { liveCaptions } = await loadTs('interface/components/visio/realtime.ts');
const id = (i) => 'aa000000-1234-4123-8123-' + String(i).padStart(12, '0');
test('live captions transmit audio only, never accept command or approval events and stop on cancellation', async () => {
  const old = globalThis.RTCPeerConnection,
    fetch = globalThis.fetch;
  const events = {},
    heard = [];
  let closed = false,
    signal;
  globalThis.RTCPeerConnection = class {
    addTransceiver(t, opt) {
      assert.equal(t, 1);
      assert.equal(opt.direction, 'sendonly');
    }
    createDataChannel() {
      return events;
    }
    async createOffer() {
      return { sdp: 'offer' };
    }
    async setLocalDescription() {}
    async setRemoteDescription(answer) {
      assert.equal(answer.sdp, 'answer');
    }
    close() {
      closed = true;
    }
  };
  globalThis.fetch = async (url, options) => {
    assert.equal(url, '/api/visio/realtime');
    signal = options.signal;
    return new Response('answer');
  };
  try {
    const live = liveCaptions({ getAudioTracks: () => [1] }, (s) => heard.push(s));
    await new Promise((r) => setImmediate(r));
    const delta = (word, type = 'conversation.item.input_audio_transcription.delta') =>
      events.onmessage({ data: JSON.stringify({ type, delta: word }) });
    delta('go', 'response.output_text.delta');
    delta('Hello');
    delta(' there');
    assert.deepEqual(heard, ['Hello', 'Hello there']);
    assert.equal(events.binaryType, 'arraybuffer');
    events.onmessage({ data: 'invalid' });
    assert.equal(live.diagnostics().rtcIssue, 'Unreadable event');
    assert.equal(closed, false);
    assert.ok(live.showing());
    const sent = [];
    events.readyState = 'open';
    events.send = raw => sent.push(JSON.parse(raw).type);
    live.commit();
    live.commit();
    assert.deepEqual(sent, ['input_audio_buffer.commit']);
    const completed = (item_id, transcript) => events.onmessage({data: JSON.stringify({
      type: 'conversation.item.input_audio_transcription.completed', item_id, transcript,
    })});
    const emit = event => events.onmessage({data: new TextEncoder().encode(JSON.stringify(event)).buffer});
    emit({type:'error', error: {code:'input_audio_buffer_commit_empty', message:'private text'}});
    assert.equal(live.diagnostics().rtcIssue, 'Empty audio');
    assert.equal(closed, false);
    live.activity();
    await new Promise(resolve => setTimeout(resolve, 380));
    assert.equal(sent.length, 1, 'resuming speech cancels an empty-buffer retry');
    live.commit();
    assert.equal(sent.length, 2);
    emit({type:'error', error: {code:'invalid_event'}});
    assert.equal(closed, false);
    emit({type:'conversation.item.input_audio_transcription.completed', item_id:'current', transcript:'Hello there.'});
    assert.equal(heard.at(-1), 'Hello there.');
    assert.equal(live.diagnostics().rtc, 'Final');
    assert.equal(live.diagnostics().rtcIssue, 'Invalid event');
    assert.doesNotMatch(JSON.stringify(live.diagnostics()), /private/);
    completed('second', 'Make a Coca-Cola ad.');
    assert.equal(heard.at(-1), 'Hello there. Make a Coca-Cola ad.');
    emit({ type: 'error', error: {code:'insufficient_quota'} });
    assert.equal(live.diagnostics().rtcIssue, 'Quota');
    assert.equal(closed, true);
    live.close();
    delta(' stale');
    assert.ok(signal.aborted && closed && !live.showing());
    assert.equal(heard.length, 4);
  } finally {
    globalThis.fetch = fetch;
    if (old) globalThis.RTCPeerConnection = old;
    else delete globalThis.RTCPeerConnection;
  }
});
test('missing RTC support falls back without taking ownership of the stream', async () => {
  const live = liveCaptions({ getAudioTracks: () => [{}] }, () => assert.fail());
  await new Promise((r) => setImmediate(r));
  assert.equal(live.showing(), false);
  live.close();
});
test('sync rejects identity overrides, links, unexpected steps and invalid fields', () => {
  for (const bad of [
    { id: 'other' },
    { premium: 'yes' },
    { premium: true, user_id: id(1) },
    { lessons: [{ text: 'https://bad', kind: 'keep' }] },
    { progress: { id: id(1), brief: 'brief', done: ['pay'] } },
  ])
    assert.ok(!directorChange.safeParse(bad).success);
});
test('sync keeps six recent projects, replaces old progress and keeps unrelated choices', () => {
  let value = { premium: true, lessons: [{ kind: 'keep', text: 'amber' }] };
  for (let i = 0; i < 9; i++)
    value = mergeDirector(value, { progress: { id: id(i), brief: 'a'.repeat(64), done: ['ugc'] } });
  assert.equal(value.progress.length, 6);
  value = mergeDirector(value, { progress: { id: id(7), brief: 'b'.repeat(64), done: [] } });
  assert.equal(value.progress.filter((p) => p.id === id(7)).length, 1);
  assert.equal(value.progress[0].brief, 'b'.repeat(64));
  assert.equal(value.premium, true);
  assert.equal(mergeDirector(value, { lessons: [] }).lessons.length, 0);
});
test('concurrent memory write retries against the new owner row', async () => {
  let attempts = 0,
    saved;
  const db = {
    from() {
      let update;
      return {
        select() {
          return this;
        },
        eq(k, v) {
          if (k === 'user_id') assert.equal(v, id(1));
          return this;
        },
        update(next) {
          update = next;
          return this;
        },
        maybeSingle() {
          if (!update)
            return { data: { data: { cast: [attempts] }, updated_at: new Date().toISOString() } };
          attempts++;
          if (attempts === 1) return { data: null };
          saved = update.data;
          return { data: { user_id: id(1) } };
        },
      };
    },
  };
  assert.equal(
    await changeMemory(db, id(1), (row) => ({ ...row, director: { premium: true } })),
    true
  );
  assert.deepEqual(saved, { cast: [1], director: { premium: true } });
});
test('coach only speaks up for applicable evidence', () => {
  assert.equal(coachTip(''), '');
  assert.match(coachTip('Make a UGC ad for my new coffee beans'), /result/);
  assert.match(coachTip('', undefined, { observed: true, dark: true }), /dark/);
  assert.equal(coachTip('', undefined, { observed: false, dark: true }), '');
  assert.match(coachTip('', { area: 'editor', shots: 3, captions: 0 }), /mute/);
});
test('detailed scan respects ordering, cut coverage and the request byte ceiling', () => {
  for (let n = 1; n <= 120; n++) {
    const base = sampleTimes(n, true),
      probes = probeTimes(base);
    const { times, cuts } = chooseFrames(
      base,
      probes.slice(1).map((after, i) => ({ before: probes[i], after, score: 70 + (i % 12) }))
    );
    assert.ok(
      times.length <= 20 &&
        times.length === base.length &&
        times.every((t, i) => !i || t > times[i - 1])
    );
    assert.ok(
      cuts.length <= 6 && cuts.every((c) => times.includes(c.before) && times.includes(c.after))
    );
  }
  const image = (n) => 'data:image/jpeg;base64,/9j/' + 'A'.repeat(n - 30);
  const data = {
    previous: image(260000),
    portraits: [image(260000), image(260000)],
    frames: sampleTimes(8, true).map((ms) => ({ ms, image: image(130000) })),
  };
  assert.equal(data.frames.length, 20);
  assert.ok(inspection.safeParse(data).success && JSON.stringify(data).length < 3500000);
  const finding = {
    category: 'Wardrobe',
    first: 2,
    second: 20,
    evidence: 'coat changed',
    confidence: 'Likely',
    correction: 'keep red coat',
  };
  assert.ok(validateReport({ limitations: '', findings: [finding] }, data).success);
  assert.ok(
    !validateReport({ limitations: '', findings: [{ ...finding, second: 21 }] }, data).success
  );
});
const runs = [0, 1, 2].map((i) => ({
  still: { url: 'still' + i },
  clip: { url: 'clip' + i, status: 'ready' },
}));
const reports = runs.map((r, index) => ({
  index,
  url: r.clip.url,
  still: r.still.url,
  report: {
    findings: [
      {
        confidence: index === 2 ? 'Possible' : 'Likely',
        evidence: 'coat',
        correction: 'keep coat',
      },
    ],
  },
}));
test('repairs exclude ambiguous or stale clips, stills and adjacent evidence', () => {
  assert.equal(repairPlan(reports, runs).length, 2);
  for (const patch of [{ still: 'new' }, { url: 'new' }, { previous: { url: 'other' } }])
    assert.deepEqual(repairPlan([{ ...reports[1], ...patch }], runs), []);
});
test('repair guard blocks duplicates, overspend, empty instructions and invalid limits', () => {
  const items = repairPlan(reports, runs);
  assert.equal(repairCost(items, 2, 5), 4);
  for (const cap of [3, 0, 2.5, 21, NaN, Infinity]) assert.equal(repairCost(items, 2, cap), null);
  assert.equal(repairCost([items[0], items[0]], 1, 10), null);
  assert.equal(repairCost([{ ...items[0], note: ' ' }], 1, 10), null);
});
const shot = { visual: 'portrait', motion: 'smiles', cast: [] };
const models = ['kling', 'seedance', 'other'].map((id) => ({
  id,
  exactFrame: id !== 'other',
  minSeconds: 3,
  maxSeconds: 6,
}));
const votes = Array.from({ length: 5 }, (_, i) => ({
  model: 'seedance',
  take: id(i),
  units: 1,
  kept: true,
  profile: 'realistic',
}));
test('auto learns only from comparable takes and preserves manual models', () => {
  const route = (v, c = 'auto') => routeShot(shot, c, models, ratings(v)).model.id;
  assert.equal(route(votes), 'seedance');
  assert.equal(route(votes.slice(0, 2)), 'kling');
  assert.equal(route(votes, 'kling'), 'kling');
  for (const patch of [{ units: 3 }, { profile: 'action' }, { model: 'other' }, { kept: false }])
    assert.equal(route(votes.map((v) => ({ ...v, ...patch }))), 'kling');
});
test('ratings are bounded, unique and cannot count unusable samples', () => {
  assert.equal(ratings([...votes, ...votes, { take: 'x' }, null]).length, 5);
  assert.equal(ratings(votes.map((v) => ({ ...v, units: -1 }))).length, 0);
  assert.equal(
    ratings(Array.from({ length: 200 }, (_, i) => ({ ...votes[0], take: id(i) }))).length,
    100
  );
});

test('short speech before WebRTC opens queues one caption commit, never a command', async (t) => {
  const prior = globalThis.RTCPeerConnection;
  const originalFetch = globalThis.fetch;
  t.after(() => {
    if (prior) globalThis.RTCPeerConnection = prior;
    else delete globalThis.RTCPeerConnection;
    globalThis.fetch = originalFetch;
  });
  const channels = [];
  globalThis.RTCPeerConnection = class {
    addTransceiver() {}
    createDataChannel() {
      const ch = { readyState: 'connecting', sent: [], send(s) { this.sent.push(JSON.parse(s).type); } };
      channels.push(ch);
      return ch;
    }
    async createOffer() { return { sdp: 'offer' }; }
    async setLocalDescription() { this.localDescription = { sdp: 'local' }; }
    async setRemoteDescription() {}
    close() {}
  };
  globalThis.fetch = async (_, options) => {
    assert.equal(options.body, 'local');
    return new Response('answer');
  };
  const heard = [];
  const start = () => liveCaptions({ getAudioTracks: () => [{}] }, text => heard.push(text));
  const active = start(), resumed = start(), cancelled = start();
  await new Promise(resolve => setImmediate(resolve));
  for (const [i, turn] of [active, resumed, cancelled].entries()) {
    turn.activity();
    turn.commit();
    assert.deepEqual(channels[i].sent, []);
    channels[i].readyState = 'open';
    channels[i].onopen();
  }
  resumed.activity();
  cancelled.close();
  await new Promise(resolve => setTimeout(resolve, 390));
  assert.deepEqual(channels.map(c => c.sent), [['input_audio_buffer.commit'], [], []]);
  assert.equal(active.diagnostics().rtc, 'Committed');
  assert.equal(active.diagnostics().rtcFirst, undefined);
  const send = e => channels[0].onmessage({data: JSON.stringify(e)});
  for (const item_id of ['a', 'b']) send({ type: 'input_audio_buffer.committed', item_id });
  const type = 'conversation.item.input_audio_transcription.completed';
  send({type, item_id:'b', transcript:'for Coca-Cola.'});
  send({type, item_id:'a', transcript:'Make a 20-second UGC ad'});
  assert.equal(heard.at(-1), 'Make a 20-second UGC ad for Coca-Cola.');
  assert.ok(active.diagnostics().rtcFirst >= active.diagnostics().rtcOpen);
  assert.equal(active.diagnostics().rtc, 'Final');
  resumed.commit();
  assert.equal(channels[1].sent.length, 1);
  channels[1].onerror();
  assert.equal(resumed.diagnostics().rtc, 'Channel failed');
  active.close();
  resumed.close();
});

test('caption commits wait for outbound audio and never retry an empty pause without new speech',async t=>{
  const events = {readyState:'open',send:()=>{sent++}}
  let sent=0, packets=0
  const before = globalThis.RTCPeerConnection
  t.after(()=>{globalThis.RTCPeerConnection=before})
  globalThis.RTCPeerConnection = class {
    addTransceiver(){return {sender:{getStats:async()=>[{type:'outbound-rtp',kind:'audio',packetsSent:packets}]}}}
    createDataChannel(){return events}
    async createOffer(){return {sdp:'offer'}}
    async setLocalDescription(){}
    async setRemoteDescription(){}
    close(){}
  }
  t.mock.method(globalThis,'fetch',async()=>new Response('answer'))
  const live=liveCaptions({getAudioTracks:()=>[{}]},()=>{})
  t.after(()=>live.close())
  await new Promise(r=>setImmediate(r))
  live.activity()
  live.commit()
  await new Promise(r=>setImmediate(r))
  assert.equal(sent,0)
  packets=50
  await new Promise(r=>setTimeout(r,260))
  assert.equal(sent,1)
  events.onmessage({data:JSON.stringify({type:'error',error:{code:'input_audio_buffer_commit_empty'}})})
  packets=90
  await new Promise(r=>setTimeout(r,410))
  assert.equal(sent,1)
  live.activity()
  live.commit()
  await new Promise(r=>setImmediate(r))
  assert.equal(sent,2)
})
