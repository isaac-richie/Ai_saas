import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './load-ts.mjs';
import { zodTextFormat } from 'openai/helpers/zod';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const D = await loadTs('core/services/visio/director.ts');
const plan = {
  reply: 'Try dusk or dawn?',
  brief: 'Make a film at dusk',
  decisions: 'No narration',
  avoid: 'Daylight',
  open: 'Location',
};
test('project recall preserves decisions and rejections beyond eight turns without mixing new projects', () => {
  let p = null;
  for (let i = 0; i < 12; i++) p = D.appendTurn(p, 'Turn ' + i, plan, 'model');
  const restored = D.discussion.parse(JSON.parse(JSON.stringify(p)));
  const context = JSON.parse(D.creativeInput(restored, 'Paris'));
  assert.equal(context.recent.length, 8);
  assert.equal(context.recent[0].said, 'Turn 4');
  assert.equal(context.project.avoid, 'Daylight');
  assert.equal(context.project.decisions, 'No narration');
  assert.equal(restored.turns.length, 12);
  assert.equal(JSON.parse(D.creativeInput(null, 'Paris')).project, null);
});
test('creative replies fit voice and handoff limits and exclude executable actions', () => {
  assert.ok(zodTextFormat(D.direction, 'director').strict);
  for (const extra of [
    { reply: 'b'.repeat(401) },
    { brief: 'b'.repeat(501) },
    { command: 'export' },
  ])
    assert.equal(D.direction.safeParse({ ...plan, ...extra }).success, false);
});
const source = readFileSync('src/core/actions/visio-director.ts', 'utf8');
function fixture() {
  let uid = 'alice',
    row = null;
  const calls = [];
  class Client {
    models = { retrieve: async (name) => calls.push(name) };
    responses = {
      parse: async (options) => {
        calls.push(options);
        return { output_parsed: plan };
      },
    };
  }
  const db = {
    auth: { getUser: async () => ({ data: { user: uid ? { id: uid } : null } }) },
    from: () => {
      let changes,
        del = false,
        filters = [];
      const q = {
        select: () => q,
        eq: (k, v) => {
          filters.push([k, v]);
          return q;
        },
        limit: async () => ({}),
        insert: (v) => {
          row = { id: '1a2b3c4d-1234-4123-a123-123456789abc', revision: 1, ...v };
          return q;
        },
        update: (v) => {
          changes = v;
          return q;
        },
        delete: () => {
          del = true;
          return q;
        },
        maybeSingle: async () => {
          if (!row || !filters.every(([k, v]) => row[k] === v)) return { data: null };
          row = { ...row, ...changes };
          const data = row;
          if (del) row = null;
          return { data };
        },
      };
      return q;
    },
  };
  const mocks = {
    openai: { default: Client },
    '@/infrastructure/supabase/server': { createClient: async () => db },
    '@/core/services/beta-access': { hasBetaAccess: async () => true },
    '@/core/utils/security/rate-limit': { checkRateLimit: () => ({ allowed: true }) },
    '@/core/config/production-model-routing': {
      resolveProductionModel: () => ({ model: 'standard' }),
    },
    '@/core/services/visio/director': D,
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
  return {
    call: exp.directVisio,
    calls,
    user: (id) => {
      uid = id;
    },
  };
}
test('access check uses the exact Astra id without inference', async () => {
  const f = fixture();
  await f.call({ op: 'check' });
  assert.deepEqual(f.calls, ['gpt-6.3-astra']);
});
test('resume, opt-in premium, cross-user isolation, stale write and deletion', async () => {
  const f = fixture();
  const first = { op: 'talk', said: 'Paris', premium: false, id: null, revision: 0 };
  const { project } = await f.call(first);
  assert.equal(f.calls[0].model, 'standard');
  assert.equal(f.calls[0].store, false);
  const id = project.id;
  const next = { ...first, id, revision: 1, premium: true, said: 'Dusk' };
  f.user('bob');
  for (const request of [next, { op: 'read', id }, { op: 'delete', id, revision: 1 }])
    assert.ok((await f.call(request)).error);
  f.user('alice');
  assert.equal((await f.call(next)).project.revision, 2);
  assert.equal(f.calls[1].model, D.ASTRA);
  assert.ok((await f.call(next)).error);
  assert.equal((await f.call({ op: 'read', id })).project.data.turns.length, 2);
  assert.ok((await f.call({ op: 'delete', id, revision: 2 })).message);
  assert.ok((await f.call({ op: 'read', id })).error);
  f.user(null);
  assert.ok((await f.call(first)).error);
  assert.equal(f.calls.length, 2);
});
