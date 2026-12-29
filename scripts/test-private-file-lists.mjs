// Who can list files in the public buckets: the owner, and nobody else (migration 0075).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const dir = new URL('../src/infrastructure/supabase/migrations/', import.meta.url);
const sql = (name) => readFileSync(new URL(name, dir), 'utf8');
const me = '11111111-2222-3333-4444-555555555555', other = '99999999-2222-3333-4444-555555555555';
// The check the owner runs in Supabase afterwards: true once no rule opens a whole bucket.
const CHECK = `select not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects'
  and cmd in ('SELECT', 'ALL') and coalesce(qual, '') not like '%auth.uid()%') as lists_private`;

async function storage() {
  const pg = new PGlite();
  await pg.exec(`create role anon; create role authenticated; create schema auth; create schema storage;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.user', true), '')::uuid $$;
    create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects(bucket_id text, name text, version int default 1, primary key(bucket_id, name)); alter table storage.objects enable row level security;
    create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
    grant usage on schema auth, storage to authenticated, anon; grant select, insert, update, delete on storage.objects to authenticated, anon;`);
  await pg.exec(sql('0011_storage_buckets.sql'));
  const as = async (who, q, p) => {
    await pg.exec(`reset role; select set_config('test.user', '${who ?? ''}', false); set role ${who ? 'authenticated' : 'anon'}`);
    try { return (await pg.query(q, p)).rows; } finally { await pg.exec('reset role'); }
  };
  for (const bucket of ['elements', 'renders']) for (const who of [me, other]) for (const name of ['a.mp4', 'timeline/p/t/render-1.mp4']) await pg.query('insert into storage.objects(bucket_id, name) values ($1, $2)', [bucket, `${who}/${name}`]);
  await pg.query(`insert into storage.objects(bucket_id, name) values ('elements', 'loose.jpg')`);
  const list = async (who, bucket) => (await as(who, 'select name from storage.objects where bucket_id = $1 order by name', [bucket])).map((r) => r.name);
  return { pg, as, list, checked: async () => (await pg.query(CHECK)).rows[0].lists_private };
}

test('strangers and other people list nothing; owners still see their own files', async () => {
  const s = await storage();
  assert.equal((await s.list(null, 'elements')).length, 5, 'the old rule really did show everything');
  assert.equal(await s.checked(), false);
  await s.pg.exec(sql('0075_private_file_lists.sql'));
  await s.pg.exec(sql('0075_private_file_lists.sql'));
  assert.equal(await s.checked(), true);
  for (const bucket of ['elements', 'renders']) {
    assert.deepEqual(await s.list(null, bucket), []);
    assert.deepEqual(await s.list('00000000-0000-4000-8000-000000000000', bucket), []);
    for (const who of [me, other]) assert.deepEqual(await s.list(who, bucket), [`${who}/a.mp4`, `${who}/timeline/p/t/render-1.mp4`]);
  }
  const { rows } = await s.pg.query('select id, public from storage.buckets order by id');
  assert.deepEqual(rows, [{ id: 'elements', public: true }, { id: 'renders', public: true }], 'links still open');
});

test('uploading, replacing and deleting your own files still work; someone else’s are untouched', async () => {
  const s = await storage();
  await s.pg.exec(sql('0075_private_file_lists.sql'));
  for (const bucket of ['elements', 'renders']) {
    // Storage overwrites with an upsert and deletes with a returning clause, so both need the read rule.
    const save = (who, owner, name) => s.as(who, 'insert into storage.objects(bucket_id, name) values ($1, $2) on conflict (bucket_id, name) do update set version = storage.objects.version + 1 returning version', [bucket, `${owner}/${name}`]);
    assert.equal((await save(me, me, 'new.mp4'))[0].version, 1);
    assert.equal((await save(me, me, 'new.mp4'))[0].version, 2);
    await assert.rejects(save(me, other, 'a.mp4'), /row-level security/);
    await assert.rejects(save(null, me, 'x.mp4'), /row-level security/);
    const remove = (who, owner) => s.as(who, 'delete from storage.objects where bucket_id = $1 and name = $2 returning name', [bucket, `${owner}/a.mp4`]);
    assert.equal((await remove(me, other)).length, 0);
    assert.equal((await remove(null, me)).length, 0);
    assert.equal((await remove(me, me)).length, 1);
    assert.equal((await s.list(other, bucket)).length, 2);
  }
});

test('no later migration opens a whole bucket again', () => {
  for (const name of readdirSync(dir).filter((f) => f.endsWith('.sql') && f !== '0011_storage_buckets.sql'))
    for (const [rule] of sql(name).matchAll(/create policy[^;]*?on\s+storage\.objects[^;]*;/gi))
      assert.match(rule, /auth\.uid\(\)/, `${name}: ${rule.slice(0, 80)}`);
});
