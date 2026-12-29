// Saved voice takes: whose they are, how many, and finding a scene's sound again.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { loadTs } from './load-ts.mjs';
const T = await loadTs('core/services/speech/takes.ts');
const S = await loadTs('core/services/speech/scenes.ts');
const me = '11111111-2222-3333-4444-555555555555', other = '99999999-2222-3333-4444-555555555555';
const file = (who = me, n = 'a') => `${who}/voice/${n.repeat(8)}-bbbb-cccc-dddd-eeeeeeeeeeee.mp3`;
const good = { label: 'Scene 1', excerpt: 'Hello', recipe: 'a'.repeat(64), path: file(), seconds: 2 };

test('the database keeps takes private, twice over', async () => {
  const pg = new PGlite();
  await pg.exec(`create role anon; create role authenticated; create role service_role; create schema auth; create schema storage;
    create table auth.users(id uuid primary key); insert into auth.users values ('${me}'),('${other}');
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.user', true), '')::uuid $$;
    create table storage.objects(bucket_id text, name text); alter table storage.objects enable row level security;
    create function storage.foldername(name text) returns text[] language sql as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
    create policy r on storage.objects for select using (true);
    grant usage on schema auth, storage, public to authenticated, anon; grant select, delete on storage.objects to authenticated;`);
  const sql = readFileSync(new URL('../src/infrastructure/supabase/migrations/0074_voice_takes.sql', import.meta.url), 'utf8');
  await pg.exec(sql);
  await pg.exec(sql);
  const as = async (who, q, p) => {
    await pg.exec(`reset role; select set_config('test.user', '${who}', false); set role authenticated`);
    try { return (await pg.query(q, p)).rows; } finally { await pg.exec('reset role'); }
  };
  const add = (who, t, user = who) => as(who, 'insert into public.voice_takes(user_id,label,excerpt,recipe,path,seconds) values ($1,$2,$3,$4,$5,$6) returning id', [user, t.label, t.excerpt, t.recipe, t.path, t.seconds]);
  const [{ id }] = await add(me, good);
  assert.equal((await as(me, 'select * from public.voice_takes')).length, 1);
  assert.equal((await as(other, 'select * from public.voice_takes')).length, 0);
  assert.equal((await as(other, 'delete from public.voice_takes where id = $1 returning id', [id])).length, 0);
  await assert.rejects(add(other, { ...good, path: file(other, 'b') }, me), /row-level security/);
  await assert.rejects(add(other, { ...good, path: file(me, 'c') }), /row-level security/, 'someone else’s file');
  await assert.rejects(add(me, { ...good, path: `${me}/reels/x.mp3` }), /row-level security/);
  await assert.rejects(add(me, good), /unique/);
  await assert.rejects(as(me, `update public.voice_takes set label = 'x'`), /permission denied/);
  await pg.exec('set role anon');
  await assert.rejects(pg.query('select * from public.voice_takes'), /permission denied/);
  await pg.exec('reset role');
  assert.equal((await as(me, 'delete from public.voice_takes where id = $1 returning path', [id]))[0].path, good.path);
  // Files: own reels and voice can go, everything else stays.
  await pg.query('insert into storage.objects values ($1,$2),($1,$3),($1,$4),($1,$5),($6,$2)', ['media-references', file(), `${me}/reels/a.jpg`, `${me}/shared.jpg`, file(other), 'other-bucket']);
  assert.equal((await as(me, 'delete from storage.objects returning name')).length, 2);
});
test('only the creator’s own voice files are accepted', () => {
  assert.ok(T.isOwnVoiceFile(file(), me));
  for (const bad of [file(other), `${me}/voice/../x.mp3`, `${me}/voice/x.mp3`, file() + '?', null, 4]) assert.equal(T.isOwnVoiceFile(bad, me), false, String(bad));
  assert.ok(T.takeToKeep.safeParse(good).success);
  for (const bad of [{ seconds: 0 }, { seconds: NaN }, { recipe: 'x' }, { label: ' ' }, { excerpt: '' }, { path: `${me}/x.mp3` }, { user_id: other }]) assert.equal(T.takeToKeep.safeParse({ ...good, ...bad }).success, false, JSON.stringify(bad));
});
test('the same words, voice and direction are found again; anything else is not', async () => {
  const key = (s) => T.takeRecipe(S.sceneKey(S.newScene(s)));
  const a = { text: 'Run.', voice: 'kevin' };
  assert.match(await key(a), /^[0-9a-f]{64}$/);
  assert.equal(await key(a), await key({ ...a, text: ' Run. ' }));
  assert.notEqual(await key(a), await key({ ...a, direction: 'sad' }));
  // A take from "One voice" is the same recipe as a plain scene.
  assert.equal(await key(a), await T.takeRecipe(JSON.stringify(['kevin', 1, '', 'Run.'])));
  assert.equal(T.excerptOf('a\n b'), 'a b');
  const long = T.excerptOf('😀'.repeat(300));
  assert.ok(long.isWellFormed() && T.takeToKeep.safeParse({ ...good, excerpt: T.excerptOf('x'.repeat(9000)) }).success);
  assert.deepEqual([0.4, 59.6, 61, 600].map(T.clock), ['0:00', '1:00', '1:01', '10:00']);
});
test('the server checks who, whose file and how many before keeping one', () => {
  const src = readFileSync(new URL('../src/core/actions/voice-takes.ts', import.meta.url), 'utf8');
  const keep = src.slice(src.indexOf('function keepTake'));
  assert.ok(keep.indexOf('signedIn()') < keep.indexOf('isOwnVoiceFile(') && keep.indexOf('>= MAX_TAKES') < keep.indexOf('.insert('));
  assert.doesNotMatch(src, /^export const/m);
});
