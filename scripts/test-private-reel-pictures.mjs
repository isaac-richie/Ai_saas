// Pictures uploaded in Reels open only for the person who added them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadTs } from './load-ts.mjs';
const P = await loadTs('core/services/private-pictures.ts');
const { fastVideoRequestSchema } = await loadTs('core/validation/fast-video.ts');
const { sanitizeRuns } = await loadTs('interface/components/reels/reel-flow.ts');
const read = (p) => readFileSync(new URL('../src/' + p, import.meta.url), 'utf8');
const me = '11111111-2222-3333-4444-555555555555', other = '99999999-2222-3333-4444-555555555555';
const path = `${me}/reels/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.jpg`;
const db = (error = null) => {
  const asked = [];
  return { asked, storage: { from: (bucket) => ({ createSignedUrl: async (p, s) => (asked.push([bucket, p, s]), { data: error ? null : { signedUrl: 'https://x.supabase.co/sign/' + p }, error }) }) } };
};

test('only the owner gets a link, and it runs out', async () => {
  const mine = P.privatePictureUrl(path);
  const d = db();
  assert.equal(await P.openPicture(d, me, mine), 'https://x.supabase.co/sign/' + path);
  assert.deepEqual(d.asked, [['media-references', path, 3600]]);
  const thief = db();
  assert.equal(await P.openPicture(thief, other, mine), null);
  assert.deepEqual(thief.asked, [], 'never even asked for');
  assert.equal(await P.openPicture(db('gone'), me, mine), null);
  assert.equal(await P.openPicture(db(), me, 'https://pics.example/a.jpg'), 'https://pics.example/a.jpg');
});
test('odd addresses are refused', async () => {
  for (const bad of [`${me}/reels/../x.jpg`, `${me}/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.jpg`, `${me}/voice/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.mp3`, path + '?a', path + '/', '', `${me}%2Freels%2Fa.jpg`]) {
    assert.equal(P.privatePicturePath(P.privatePictureUrl(bad)), null, bad);
    assert.equal(P.pictureLink.safeParse(P.privatePictureUrl(bad)).success, false, bad);
    assert.equal(await P.openPicture(db(), me, P.privatePictureUrl(bad)), null, bad);
  }
  for (const bad of ['http://a.b/c.jpg', 'javascript:alert(1)', 'https://', '/api/usage', 'file:///etc/passwd']) assert.equal(P.pictureLink.safeParse(bad).success, false, bad);
  assert.ok(P.pictureLink.safeParse(P.privatePictureUrl(path)).success && P.pictureLink.safeParse('https://a.b/c.jpg').success);
});
test('a clip accepts a private picture and saved reels keep it', () => {
  const ask = (reference_image) => fastVideoRequestSchema.safeParse({ request_type: 'fast_video', prompt_inputs: { text_subject: 'A calm street', aspect_ratio: '9:16', reference_image, variation_setting: 'balanced' }, settings: { duration_seconds: 5 } }).success;
  assert.ok(ask(P.privatePictureUrl(path)) && ask('https://a.b/c.jpg') && ask(null));
  assert.equal(ask('/api/usage'), false);
  assert.equal(sanitizeRuns([{ still: { status: 'ready', url: P.privatePictureUrl(path), own: true } }])[0].still.url, P.privatePictureUrl(path));
});
test('every place that hands a picture on opens it first', () => {
  const studio = read('interface/components/reels/ReelStudio.tsx');
  assert.match(studio, /signal, isPrivate: true \}\)/);
  const video = read('core/actions/fast-video.ts');
  assert.ok(video.indexOf('openPicture(supabase, user.id, payload') < video.indexOf('// Long Form locks: owned'));
  assert.match(read('core/actions/creative-memory.ts'), /openPicture\(db, user\.id, parsed\.data\.portraitUrl\)/);
  assert.match(read('core/actions/visio-look.ts'), /openPicture\(db, user\.id, parsed\.data\.stillUrl\)/);
  assert.match(read('core/actions/reels.ts'), /directReel\(openAiDirectorModel\(\), brief, pictures\.map\(\(p\) => p\.open\)\)/);
  const route = read('app/api/media/mine/[...path]/route.ts');
  assert.ok(route.indexOf('auth.getUser()') < route.indexOf('openPicture(db'));
});
