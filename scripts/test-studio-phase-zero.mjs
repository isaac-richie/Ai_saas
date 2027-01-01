import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadTs } from './load-ts.mjs';

const { filmKey, filmSession, saveFilmDraft } = await loadTs('interface/components/fast-video/film-draft.ts');
const { sendIdea, takeIdea, FAST_TRACK_HANDOFF_KEY: quick, FILM_HANDOFF_KEY: film } = await loadTs('core/config/handoff.ts');
const { readVoiceDraft } = await loadTs('interface/components/voice/voice-draft.ts');
const { studioAdCampaignRequestSchema: campaign } = await loadTs('core/validation/studio-ad.ts');

function storage(t, blocked = false) {
  const data = new Map();
  const store = {
    getItem: key => data.get(key) ?? null,
    setItem: (key, text) => data.set(key, text),
    removeItem: key => data.delete(key),
  };
  globalThis.window = blocked ? {
    get localStorage() { throw new Error('blocked'); },
    get sessionStorage() { throw new Error('blocked'); },
  } : { localStorage: store, sessionStorage: store };
  t.after(() => { delete globalThis.window; });
  return store;
}

test('saved projects unavailable: typing saves only the brief, including deliberate clearing', t => {
  storage(t);
  const meta = { assets: [{ id: 'photo' }], selectedId: 'active', view: 'takes', shotSettings: [{ seconds: 5 }] };
  assert.ok(saveFilmDraft('first', 'old', meta));
  for (const brief of ['new\n🎥', '']) {
    assert.ok(saveFilmDraft('first', brief));
    assert.deepEqual(filmSession('first'), { brief, ...meta });
    assert.equal(filmSession('second'), null);
  }
});

test('the first film draft survives a list failure and a later list response', t => {
  storage(t);
  saveFilmDraft('first', 'typed before load');
  const restored = filmSession('first', [{ id: 'a' }]);
  assert.equal(restored.brief, 'typed before load');
  saveFilmDraft('first', restored.brief, { selectedId: 'a' });
  assert.equal(filmSession('first').brief, 'typed before load');
});

test('legacy session requires a matching owned project and cannot overwrite a recent brief', t => {
  const store = storage(t);
  store.setItem('aisas.production-desk.v1', JSON.stringify({ selectedId: 'a', brief: 'old film' }));
  assert.equal(filmSession('new', [{ id: 'b' }]), null);
  assert.equal(filmSession('first', [{ id: 'a' }]).brief, 'old film');
  saveFilmDraft('first', 'updated');
  assert.deepEqual(filmSession('first', [{ id: 'a' }]), { selectedId: 'a', brief: 'updated' });
  store.setItem(filmKey('first'), '{');
  assert.equal(filmSession('first'), null);
});

test('blocked storage reports failed persistence and still hands off each Home idea once', t => {
  storage(t, true);
  assert.equal(saveFilmDraft('a', 'unsaved'), false);
  sendIdea(quick, ' fox ');
  sendIdea(film, 'kite');
  assert.equal(takeIdea(film), 'kite');
  assert.equal(takeIdea(quick), 'fox');
  assert.equal(takeIdea(film), '');
  assert.equal(takeIdea(quick), '');
});

test('Home and Scene Builder transfers are consumed once without leaving private text in storage', t => {
  const store = storage(t);
  sendIdea(quick, 'original');
  sendIdea(quick, 'replacement');
  assert.equal(takeIdea(quick), 'replacement');
  assert.equal(store.getItem(quick), null);
  store.setItem(quick, 'from scene');
  assert.equal(takeIdea(quick), 'from scene');
  assert.equal(takeIdea(quick), '');
});

test('one-voice draft preserves pace, custom voices, empty and maximum-size scripts', () => {
  for (const text of ['', 'Line 1\nLine 2', 'x'.repeat(1500)]) {
    for (const voice of ['kevin','9b709adc-0657-4931-993d-fc93c48c9b64']) {
      const draft = { text, voice, speed: 0.85 };
      assert.deepEqual(readVoiceDraft(JSON.stringify(draft)), draft);
    }
  }
});

test('invalid stored settings cannot corrupt a valid script', () => {
  assert.equal(readVoiceDraft('{'), null);
  assert.equal(readVoiceDraft('null'), null);
  assert.equal(readVoiceDraft(JSON.stringify({ text: 'a'.repeat(1501) })), null);
  assert.deepEqual(readVoiceDraft('{"text":"keep","speed":9,"voice":false}'), { text: 'keep', voice: 'stefanie', speed: 1 });
});

test('one ad is the default in the UI and request schema, explicit counts remain exact', () => {
  const input = { userIntent: 'A handmade kite' };
  assert.equal(campaign.parse(input).assetCount, 1);
  for (let assetCount = 1; assetCount <= 5; assetCount++)
    assert.equal(campaign.parse({ ...input, assetCount }).assetCount, assetCount);
  for (const assetCount of [0, 1.2, 6]) assert.equal(campaign.safeParse({ ...input, assetCount }).success, false);
  const ui = readFileSync('src/interface/components/fast-video/FastVideoStudio.tsx', 'utf8');
  assert.match(ui, /\[campaignAssetCount, setCampaignAssetCount\] = useState\(1\)/);
  assert.match(ui, /setCampaignAssetCount\(before.campaignAssetCount\)/);
  assert.match(ui, /setCampaignAssetCount\(parsed.campaignAssetCount\)/);
  assert.match(ui, /setCampaignAssetCount\(campaign.asset_count\)/);
  assert.match(ui, /setCampaignId\(null\); setCampaignAssetCount\(1\)/);
});
