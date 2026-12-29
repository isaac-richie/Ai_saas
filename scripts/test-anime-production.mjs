import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './load-ts.mjs';
const { sampleStory } = await loadTs('core/services/anime/sample-story.ts');
const { productionShots, exportProps, finish, takeSchema } = await loadTs(
  'app/dev/anime/stories/production.ts'
);
test('shot edits preserve unrelated media and changing the title is free', () => {
  const story = sampleStory();
  const keys = () => productionShots(story, []).map((s) => s.key);
  const before = keys();
  story.title += ' revised';
  assert.deepEqual(keys(), before);
  story.shots[0].camera += ' closer';
  assert.notEqual(keys()[0], before[0]);
  assert.deepEqual(keys().slice(1), before.slice(1));
});
test('pinned references must match and signed URL rotation preserves reuse', () => {
  const story = sampleStory(),
    c = story.cast[0];
  c.pin = { character: 'c', version: 'v', number: 1 };
  const shot = (mine) =>
    productionShots(story, mine)[story.shots.findIndex((s) => s.cast.includes(c.id))];
  const v = {
    id: 'v',
    style: story.look,
    approved: true,
    face: 'https://example.org/f',
    body: 'https://example.org/b',
  };
  const mine = [{ id: 'c', versions: [v] }];
  assert.ok(shot([]).blocked);
  assert.deepEqual(shot(mine).refs, [v.face, v.body]);
  const key = shot(mine).key;
  v.face += '?new';
  assert.equal(shot(mine).key, key);
  c.pin.version = 'new';
  assert.notEqual(shot(mine).key, key);
});
test('pending tickets resume, replacements clear downstream approvals and export requires every clip', () => {
  const story = sampleStory();
  const takes = story.shots.map((_, i) => ({
    still: 'https://example.org/still',
    stillApproved: true,
    clip: 'https://example.org/' + i,
    approved: true,
  }));
  const out = exportProps(story, takes);
  assert.equal(
    out.durationsMs.reduce((a, b) => a + b),
    15000
  );
  assert.deepEqual(
    out.urls,
    takes.map((t) => t.clip)
  );
  takes[0].job = { kind: 'still', taskId: 'abcdef', ticket: 'ticket' };
  assert.deepEqual(takeSchema.parse(JSON.parse(JSON.stringify(takes[0]))), takes[0]);
  assert.equal(exportProps(story, takes), null);
  takes[0] = finish(takes[0], 'still', 'https://example.org/new');
  assert.deepEqual(takes[0], { still: 'https://example.org/new' });
  takes[0] = finish({ ...takes[0], stillApproved: true }, 'clip', 'https://example.org/movie');
  assert.equal(exportProps(story, takes), null);
});
test('recurring characters reuse approved reference frames and never take a pending replacement', async () => {
  const { shotAnchors } = await loadTs('app/dev/anime/stories/production.ts');
  const story = sampleStory();
  const id = story.cast[0].id;
  const indexes = story.shots
    .map((shot, i) => (shot.cast.includes(id) ? i : -1))
    .filter((i) => i >= 0);
  const [first, next] = indexes;
  assert.ok(next > first);
  const takes = story.shots.map(() => ({}));
  assert.ok(shotAnchors(story, takes, next).blocked);
  takes[first] = { still: 'https://example.org/a', stillApproved: true };
  assert.deepEqual(shotAnchors(story, takes, next).urls, [takes[first].still]);
  takes[first].job = { kind: 'still' };
  assert.ok(shotAnchors(story, takes, next).blocked);
});

test('all eight previews drive still and motion direction, with format passed through to export', async () => {
  const { LOOKS, lookOf } = await loadTs('core/services/anime/looks.ts');
  const { statSync } = await import('node:fs');
  const story = sampleStory();
  for (const preset of LOOKS) {
    const shot = productionShots({ ...story, look: preset.text, aspectRatio: '16:9' }, [])[0];
    assert.ok(
      shot.prompt.includes('16:9') &&
        shot.prompt.includes(preset.line) &&
        shot.prompt.includes(preset.background)
    );
    assert.ok(shot.motion.includes(preset.motion));
    assert.ok(
      statSync(new URL('../public/anime/' + preset.id + '.webp', import.meta.url)).size > 10000
    );
  }
  assert.equal(
    lookOf('Ink & Rain: brushed black ink lines, deep blue shadows, wet streets, one warm lamp.')
      .id,
    'ink-rain'
  );
  const takes = story.shots.map(() => ({
    still: 'a',
    clip: 'b',
    approved: true,
    stillApproved: true,
  }));
  assert.equal(exportProps({ ...story, aspectRatio: '16:9' }, takes).aspectRatio, '16:9');
  assert.equal(exportProps(story, takes).aspectRatio, '9:16');
});
test('approved reference changes survive reload and force a fresh comparison', async () => {
  const { referenceChanged } = await loadTs('app/dev/anime/stories/production.ts');
  const anchors = ['https://example.org/first'];
  const still = finish(
    { job: { kind: 'still', taskId: 'abcd', ticket: 'ticket', anchors } },
    'still',
    'https://example.org/second'
  );
  const clip = takeSchema.parse(finish(still, 'clip', 'https://example.org/clip'));
  assert.equal(referenceChanged(clip, anchors), false);
  assert.equal(referenceChanged(clip, ['https://example.org/new']), true);
});
test('five characters fit in one drawing: every face first, nothing sent twice', () => {
  const story = sampleStory();
  story.cast = [1, 2, 3, 4, 5].map((n) => ({ id: 'c_' + n, name: 'P' + n, look: 'A person in a coat.', pin: { character: 'c' + n, version: 'v' + n, number: 1 } }));
  story.shots.forEach((s) => { s.cast = story.cast.map((c) => c.id); s.line = null; });
  const url = (v, n) => `https://example.org/${v}${n}`;
  const mine = (extra, one) => [1, 2, 3, 4, 5].map((n) => ({ id: 'c' + n, versions: [{ id: 'v' + n, style: story.look, approved: true, face: url('f', n), body: one ? url('f', n) : url('b', n), extra: extra ? url('x', n) : null }] }));
  let shot = productionShots(story, mine(true))[0];
  assert.equal(shot.refs.length, 7, 'one place is kept for the opening image');
  for (let n = 1; n <= 5; n++) assert.ok(shot.refs.includes(url('f', n)));
  assert.match(shot.prompt, /in order: P1 \(face, full body\), P2 \(face, full body\), P3 \(face\)/);
  shot = productionShots(story, mine(false, true))[0];
  assert.deepEqual(shot.refs, [1, 2, 3, 4, 5].map((n) => url('f', n)));
  assert.match(shot.prompt, /P1 \(face and outfit\)/);
  story.shots.forEach((s) => (s.cast = ['c_1', 'c_2']));
  shot = productionShots(story, mine(true))[0];
  assert.deepEqual(shot.refs, [url('f', 1), url('b', 1), url('x', 1), url('f', 2), url('b', 2), url('x', 2)]);
  assert.match(shot.prompt, /P1 \(face, full body, another view\)/);
  // Characters without saved pictures are matched to earlier drawings, which need places too.
  story.cast.slice(2).forEach((c) => delete c.pin);
  story.shots.forEach((s) => (s.cast = story.cast.map((c) => c.id)));
  shot = productionShots(story, mine(true))[0];
  assert.equal(shot.refs.length + 3 + 1, 8);
});

test('every model can film an anime shot, with its own price, and Auto stays on Kling 4.5 Preview', async () => {
  const P = await loadTs('app/dev/anime/stories/production.ts');
  const { KIE_VIDEO_MODEL_FAMILIES } = await loadTs('core/config/kie-video-models.ts');
  const { fastVideoRequestSchema } = await loadTs('core/validation/fast-video.ts');
  for (const choice of ['auto', 'gone', undefined]) {
    assert.equal(P.clipPlan(choice, 'Economy', false).model, 'kling-4.5-preview/image-to-video');
    assert.deepEqual([P.clipPlan(choice, 'Economy', false).cost, P.clipPlan(choice, 'Balanced', true).cost], [59, 221]);
  }
  const story = sampleStory();
  const none = story.shots.map(() => ({}));
  for (const family of KIE_VIDEO_MODEL_FAMILIES) {
    const plan = P.clipPlan(family.id, 'Cinematic', true);
    assert.equal(plan.model, family.i2vModel);
    assert.equal(plan.quality, undefined, 'the quality choice belongs to Kling 4.5 Preview only');
    assert.ok(plan.cost > 0);
    assert.equal(P.estimateTakes(none, 'Economy', [], family.id), none.length * (P.imageCost + plan.cost));
    const request = { request_type: 'fast_video', prompt_inputs: { text_subject: 'Draws a sword', reference_image: 'https://example.org/a.png', end_reference_image: 'https://example.org/b.png', aspect_ratio: '9:16', variation_setting: 'balanced' }, settings: { model: plan.model, duration_seconds: 5 } };
    assert.ok(fastVideoRequestSchema.safeParse(request).success, family.id);
    const job = { kind: 'clip', taskId: 't', resolution: plan.resolution };
    const take = P.takeSchema.parse({ still: 'https://example.org/a.png', stillApproved: true, job });
    const done = P.takeSchema.parse(P.finish(take, 'clip', 'https://example.org/c.mp4'));
    assert.equal(done.resolution, plan.resolution, 'a finished clip survives a reload');
    assert.ok(done.clip);
  }
  assert.equal(P.clipPlan('seedance', 'Economy', false).priced, false);
});
