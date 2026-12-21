import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { loadTs } from './load-ts.mjs';
const { animeProject } = await loadTs('core/services/anime/projects.ts');
const { platformSeven, pilotPolicy, pilotDesigns } = await loadTs(
  'core/services/anime/platform-seven.ts'
);
const db = new PGlite();
const owner = randomUUID(),
  other = randomUUID();
const migration = readFileSync(
  new URL('../src/infrastructure/supabase/migrations/0067_anime_pilot.sql', import.meta.url),
  'utf8'
);
before(async () => {
  await db.exec(`create role anon; create role authenticated; create role service_role;
 create schema auth;
 create function auth.uid() returns uuid language sql stable as $$ select current_setting('test.uid')::uuid $$;
 create table projects(id uuid primary key,user_id uuid not null);
 grant usage on schema auth to authenticated;
 grant select on projects to authenticated;`);
  await db.exec(migration);
  await db.exec(migration);
});
after(() => db.close());
function transport(project, user = owner) {
  return async (command) =>
    (
      await db.query('select anime_pilot_command($1,$2,$3) as response', [
        user,
        project,
        JSON.stringify(command),
      ])
    ).rows[0].response;
}
async function setup(cap = 50) {
  const id = randomUUID();
  await db.query('insert into projects values ($1,$2)', [id, owner]);
  const call = transport(id),
    store = animeProject(call);
  await store.save(0, platformSeven(), { ...pilotPolicy, cap }, pilotDesigns);
  return { id, call, store };
}
function fake() {
  const tasks = new Map();
  return {
    calls: 0,
    async submit(id) {
      this.calls++;
      const task = randomUUID();
      tasks.set(id, task);
      return task;
    },
    async lookup(id) {
      return tasks.get(id);
    },
    async inspect(task) {
      return { outcome: 'ready', result: 'simulation:' + task };
    },
  };
}
test('owner can reload pinned character designs, strangers cannot read or mutate the project', async () => {
  const { id, store } = await setup();
  assert.deepEqual((await store.load()).snapshot.designs, pilotDesigns);
  await store.reserve(1, 'cup');
  const stranger = animeProject(transport(id, other));
  await assert.rejects(stranger.load(), /Project unavailable/);
  await assert.rejects(stranger.reserve(1, 'cup'), /Project unavailable/);
  await db.exec('set role authenticated');
  try {
    for (const [user, expected] of [
      [other, 0],
      [owner, 1],
    ]) {
      await db.query("select set_config('test.uid',$1,false)", [user]);
      for (const table of ['anime_revisions', 'anime_takes']) {
        assert.equal(
          (await db.query('select * from ' + table + ' where project_id=$1', [id])).rows.length,
          expected
        );
      }
    }
    await assert.rejects(transport(id)({ op: 'load' }), /permission denied/);
    await assert.rejects(
      db.query('delete from anime_takes where project_id=$1', [id]),
      /permission denied/
    );
  } finally {
    await db.exec('reset role');
  }
});
test('two tabs share one hold and only one provider submission, completion is idempotent', async () => {
  const { store } = await setup(),
    provider = fake();
  const [a, b] = await Promise.all([store.reserve(1, 'cup'), store.reserve(1, 'cup')]);
  assert.equal(a.id, b.id);
  const advance = () => store.advance(1, a.id, provider);
  await Promise.all([advance(), advance()]);
  assert.equal(provider.calls, 1);
  assert.deepEqual((await store.load()).balance, { held: 10, spent: 0, available: 40 });
  await Promise.all([advance(), advance()]);
  await advance();
  assert.deepEqual((await store.load()).balance, { held: 0, spent: 10, available: 40 });
  assert.equal((await store.load()).takes.length, 1);
});
test('interrupted submission survives a new worker and cannot trigger a second purchase', async () => {
  const { store, call } = await setup(),
    provider = fake();
  const t = await store.reserve(1, 'insert');
  const submit = provider.submit.bind(provider);
  provider.submit = async (id) => {
    await submit(id);
    throw Error('lost response');
  };
  await assert.rejects(store.advance(1, t.id, provider), /lost response/);
  const recovered = animeProject(call);
  assert.equal((await recovered.load()).takes[0].status, 'submitting');
  assert.equal((await recovered.advance(1, t.id, provider)).status, 'running');
  assert.equal((await recovered.advance(1, t.id, provider)).status, 'ready');
  assert.equal(provider.calls, 1);
});
test('unknown submission stays held, including after cancellation request', async () => {
  const { store, call } = await setup(),
    t = await store.reserve(1, 'insert');
  await call({ op: 'claim', revision: 1, id: t.id });
  const provider = fake();
  assert.equal((await store.advance(1, t.id, provider)).status, 'submitting');
  assert.equal((await store.cancel(1, t.id)).status, 'submitting');
  assert.equal(provider.calls, 0);
  assert.equal((await store.load()).balance.held, 10);
});
test('unsent cancellation releases the hold and late work cannot start', async () => {
  const { store } = await setup(),
    t = await store.reserve(1, 'reaction'),
    provider = fake();
  await store.cancel(1, t.id);
  assert.equal((await store.advance(1, t.id, provider)).status, 'cancelled');
  assert.equal(provider.calls, 0);
  assert.equal((await store.load()).balance.available, 50);
});
test('confirmed failure releases exactly once, rejects mismatched tasks and late results', async () => {
  const { store, call } = await setup(),
    provider = fake();
  const { id } = await store.reserve(1, 'run');
  const { task } = await store.advance(1, id, provider);
  const finish = { op: 'finish', revision: 1, id, task, outcome: 'failed' };
  await assert.rejects(call({ ...finish, task: 'wrong' }), /Wrong task/);
  await call(finish);
  await call(finish);
  await call({ ...finish, outcome: 'ready', result: 'late' });
  assert.equal((await store.load()).balance.available, 50);
  assert.equal((await store.load()).takes[0].status, 'failed');
  assert.notEqual((await store.reserve(1, 'run', 2)).id, id);
});
test('budget cannot be overspent by competing attempts or an unknown shot', async () => {
  const { store } = await setup();
  const outcomes = await Promise.allSettled(
    ['cup', 'insert', 'reaction', 'unfold', 'run'].map((shot) => store.reserve(1, shot))
  );
  assert.equal(outcomes.filter((o) => o.status === 'fulfilled').length, 5);
  const cup = outcomes[0].value;
  const provider = fake();
  await store.advance(1, cup.id, provider);
  await store.advance(1, cup.id, provider);
  await assert.rejects(store.reserve(1, 'cup', 2), /Budget exceeded/);
  await assert.rejects(store.reserve(1, 'extra'), /Unknown shot/);
  assert.equal((await store.load()).balance.available, 0);
});
test('revision edit cancels unsent work, keeps accepted results separate and rejects stale writes', async () => {
  const { store } = await setup(),
    provider = fake();
  const { id } = await store.reserve(1, 'cup');
  await store.advance(1, id, provider);
  await store.reserve(1, 'run');
  const plan = platformSeven();
  plan.shots[0].description = 'Lift the cup slowly';
  await store.save(1, plan, pilotPolicy, pilotDesigns);
  await assert.rejects(store.save(1, plan, pilotPolicy, pilotDesigns), /Revision changed/);
  await assert.rejects(store.reserve(1, 'cup'), /Revision changed/);
  assert.equal((await store.advance(1, id, provider)).status, 'ready');
  await assert.rejects(store.approve(1, id), /Revision changed/);
  assert.equal((await store.load(1)).takes[1].status, 'cancelled');
  assert.equal((await store.load()).takes.length, 0);
  assert.equal((await store.load(1)).snapshot.plan.shots[0].description, 'Lift the cup');
});
test('retakes preserve the selected version until another finished take is approved', async () => {
  const { store } = await setup(),
    provider = fake();
  for (const n of [1, 2]) {
    const { id } = await store.reserve(1, 'cup', n);
    await assert.rejects(store.approve(1, id), /Take not ready/);
    await store.advance(1, id, provider);
    await store.advance(1, id, provider);
    if (n === 2) assert.equal((await store.load()).takes[0].approved, true);
    await store.approve(1, id);
  }
  assert.deepEqual(
    (await store.load()).takes.map((t) => t.approved),
    [false, true]
  );
});
test('bad story plan or unknown design never writes a revision', async () => {
  const { store } = await setup(),
    plan = platformSeven();
  await assert.rejects(
    store.save(1, plan, pilotPolicy, [{ version: 'missing', description: 'wrong' }]),
    /approved designs/
  );
  delete plan.shots[2].overlay;
  await assert.rejects(store.save(1, plan, pilotPolicy, pilotDesigns), /48 frames/);
  assert.equal((await store.load()).revision, 1);
});

test('a new attempt cannot bypass an unresolved provider submission', async () => {
  const { store, call } = await setup();
  const { id } = await store.reserve(1, 'cup');
  await call({ op: 'claim', revision: 1, id });
  await assert.rejects(store.reserve(1, 'cup', 2), /already in progress/);
});
test('a design version is immutable even when editing later episodes', async () => {
  const { store } = await setup();
  const memory = structuredClone(pilotDesigns);
  memory[0].description = 'Long white hair';
  await assert.rejects(store.save(1, platformSeven(), pilotPolicy, memory), /new design version/);
  memory[0].version = 'maya-v2';
  const policy = structuredClone(pilotPolicy),
    plan = platformSeven();
  for (const binding of [
    ...policy.bible.assets,
    ...policy.bible.beats.flatMap((b) => b.required),
    ...plan.shots.flatMap((s) => s.references),
  ]) {
    if (binding.version === 'maya-v1') binding.version = 'maya-v2';
  }
  await store.save(1, plan, policy, memory);
  assert.equal((await store.load()).snapshot.designs[0].version, 'maya-v2');
  assert.equal((await store.load(1)).snapshot.designs[0].version, 'maya-v1');
});
test('restart the database with a running take and restore the same task without a new submit', async () => {
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = await mkdtemp(join(tmpdir(), 'anime-db-'));
  const id = randomUUID();
  let disk = new PGlite(dir);
  const connect = () =>
    animeProject(
      async (command) =>
        (
          await disk.query('select anime_pilot_command($1,$2,$3) as response', [
            owner,
            id,
            JSON.stringify(command),
          ])
        ).rows[0].response
    );
  try {
    await disk.exec(`create role anon;create role authenticated;create role service_role;
   create schema auth;create function auth.uid() returns uuid language sql as $$select null::uuid$$;
   create table projects(id uuid primary key,user_id uuid not null);`);
    await disk.exec(migration);
    await disk.query('insert into projects values ($1,$2)', [id, owner]);
    const first = connect(),
      provider = fake();
    await first.save(0, platformSeven(), pilotPolicy, pilotDesigns);
    const held = await first.reserve(1, 'cup');
    const running = await first.advance(1, held.id, provider);
    await disk.close();
    disk = new PGlite(dir);
    const second = connect();
    assert.equal((await second.load()).takes[0].task, running.task);
    assert.equal((await second.advance(1, held.id, provider)).status, 'ready');
    assert.equal(provider.calls, 1);
  } finally {
    await disk.close();
    await rm(dir, { recursive: true, force: true });
  }
});
test('a creator’s own story saves, reloads and accepts an edited character as a new design', async () => {
  const { compileStory } = await loadTs('core/services/anime/compile.ts');
  const { sampleStory } = await loadTs('core/services/anime/sample-story.ts');
  const { storySchema } = await loadTs('core/services/anime/story.ts');
  const id = randomUUID();
  await db.query('insert into projects values ($1,$2)', [id, owner]);
  const store = animeProject(transport(id));
  const save = (rev, story) => {
    const c = compileStory(story);
    return store.save(rev, c.plan, c.policy, c.designs, story);
  };
  const story = sampleStory();
  await save(0, story);
  const saved = (await store.load()).snapshot.story;
  assert.deepEqual(storySchema.parse(saved), story);
  assert.equal(compileStory(saved).designs[0].version, compileStory(story).designs[0].version);
  story.cast[0].look += ' Red scarf.';
  assert.deepEqual(await save(1, story), { revision: 2 });
  for (const s of story.shots) await store.reserve(2, s.id);
  assert.equal((await store.load()).balance.held, 50);
  assert.doesNotMatch((await store.load(1)).snapshot.story.cast[0].look, /scarf/);
});
