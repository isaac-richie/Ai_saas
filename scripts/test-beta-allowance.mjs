// Beta allowance: per-account balances, a daily cap, refunds on failed jobs and a pause switch
// (developer brief, section 4). The database rules are checked against the migration's text,
// since there is no Postgres in the test run.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadTs } from './load-ts.mjs';

const beta = await loadTs('core/services/beta-allowance.ts');
const {
  quotaDeniedMessage, parseDenialReason, unitsLeft, unitsGiven, parseBetaSettingsForm, parseTopUp,
  DAILY_LIMIT_MESSAGE, PAUSED_MESSAGE, DEFAULT_BETA_SETTINGS,
} = beta;
const src = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const migration = src('../src/infrastructure/supabase/migrations/0061_beta_allowance.sql');
const fastVideo = src('../src/core/actions/fast-video.ts');
const billing = src('../src/core/services/billing.ts');
const actions = src('../src/core/actions/inner-circle.ts');

const settings = { startingUnits: 8, dailyGenerationCap: 3, generationPaused: false };
const deny = (reason, extra = {}) => quotaDeniedMessage({ reason, featureName: 'Quick video', usedCount: 8, maxCount: 8, remaining: 0, units: 1, ...extra });

describe('balance arithmetic', () => {
  it('starts every tester at the starting balance', () => {
    assert.equal(unitsLeft(settings, { bonusUnits: 0, unitsUsed: 0 }), 8);
    assert.equal(unitsGiven(settings, { bonusUnits: 0 }), 8);
  });
  it('adds top-ups on top and subtracts what was used', () => {
    assert.equal(unitsLeft(settings, { bonusUnits: 10, unitsUsed: 5 }), 13);
    assert.equal(unitsGiven(settings, { bonusUnits: 10 }), 18);
  });
  it('never shows a negative balance, even after units are taken back', () => {
    assert.equal(unitsLeft(settings, { bonusUnits: -6, unitsUsed: 5 }), 0);
    assert.equal(unitsGiven(settings, { bonusUnits: -20 }), 0);
  });
  it('defaults to the plan agreed for the beta: 8 units, 3 a day, not paused', () => {
    assert.deepEqual(DEFAULT_BETA_SETTINGS, { startingUnits: 8, dailyGenerationCap: 3, generationPaused: false });
  });
});

describe('what testers are told', () => {
  it('uses the brief\'s exact daily-limit wording', () => {
    assert.equal(deny('daily_limit'), 'Daily beta generation limit reached. Resets at midnight UTC.');
    assert.equal(DAILY_LIMIT_MESSAGE, deny('daily_limit'));
  });
  it('says nothing was charged while generation is paused', () => {
    assert.equal(deny('paused'), PAUSED_MESSAGE);
    assert.match(PAUSED_MESSAGE, /Nothing was charged/);
  });
  it('offers a shorter clip when some balance is left but not enough', () => {
    assert.equal(deny('beta_balance', { remaining: 1, units: 2 }), 'This needs 2 beta generations and you have 1 left. Choose a shorter length.');
  });
  it('points to the team when the balance is used up', () => {
    assert.match(deny('beta_balance'), /used all your beta generations/);
  });
  it('keeps the old plan-limit wording when the database gives no reason (before 0061)', () => {
    assert.equal(deny(null), "You've used all your Quick video generations (8/8).");
    assert.equal(deny(null, { maxCount: null }), 'Unable to reserve your Quick video generations right now. Please try again.');
  });
  it('only accepts known reasons', () => {
    assert.equal(parseDenialReason('daily_limit'), 'daily_limit');
    assert.equal(parseDenialReason('drop table'), null);
    assert.equal(parseDenialReason(undefined), null);
  });
});

describe('admin forms', () => {
  it('reads the settings form, with an empty daily cap meaning no cap', () => {
    assert.deepEqual(parseBetaSettingsForm({ startingUnits: '12', dailyGenerationCap: '3' }), { startingUnits: 12, dailyGenerationCap: 3 });
    assert.deepEqual(parseBetaSettingsForm({ startingUnits: ' 8 ', dailyGenerationCap: '' }), { startingUnits: 8, dailyGenerationCap: null });
    assert.deepEqual(parseBetaSettingsForm({ startingUnits: '0', dailyGenerationCap: '0' }), { startingUnits: 0, dailyGenerationCap: 0 });
  });
  it('rejects settings that are not whole numbers from 0 to 1000', () => {
    for (const bad of ['', '-1', '1.5', 'ten', '1001', '99999']) {
      assert.equal(parseBetaSettingsForm({ startingUnits: bad, dailyGenerationCap: '3' }), null, `starting ${bad}`);
    }
    assert.equal(parseBetaSettingsForm({ startingUnits: '8', dailyGenerationCap: 'x' }), null);
    assert.equal(parseBetaSettingsForm({ startingUnits: '8', dailyGenerationCap: '2000' }), null);
  });
  it('reads top-ups, including taking units back, but not zero or huge numbers', () => {
    assert.equal(parseTopUp('10'), 10);
    assert.equal(parseTopUp('-3'), -3);
    for (const bad of ['0', '', '2.5', '1001', 'abc', null]) assert.equal(parseTopUp(bad), null, String(bad));
  });
});

describe('database rules (migration 0061)', () => {
  it('counts the daily cap per UTC day, ignoring released (failed) jobs', () => {
    assert.match(migration, /date_trunc\('day', now\(\) at time zone 'utc'\) at time zone 'utc'/);
    const dailyCount = migration.slice(migration.indexOf('select count(*) into v_today'), migration.indexOf("'daily_limit'::text"));
    assert.match(dailyCount, /r\.status <> 'released'/);
    assert.match(dailyCount, /r\.created_at >= public\.beta_day_start\(\)/);
  });
  it('checks pause before anything else is reserved', () => {
    const reserve = migration.slice(migration.indexOf('create or replace function public.reserve_usage_quota'), migration.indexOf('-- 5) Settle'));
    assert.ok(reserve.indexOf("'paused'") < reserve.indexOf('insert into public.usage_reservations'));
    assert.ok(reserve.indexOf("'daily_limit'") < reserve.indexOf('insert into public.usage_reservations'));
    assert.ok(reserve.indexOf("'beta_balance'") < reserve.indexOf('insert into public.usage_reservations'));
  });
  it('applies the balance and daily cap to video only, and skips unlimited accounts', () => {
    assert.match(migration, /if p_feature = 'fast_video' then\s+insert into public\.beta_balances/);
    assert.match(migration, /if not v_balance\.unlimited then/);
  });
  it('never reserves part of a clip', () => {
    assert.match(migration, /v_balance\.units_used \+ v_units > v_allowance/);
  });
  it('gives the beta units back when a reservation is released', () => {
    const settle = migration.slice(migration.indexOf('-- 5) Settle'), migration.indexOf('-- 6) Admin'));
    assert.match(settle, /set units_used = greatest\(units_used - v_reservation\.beta_units, 0\)/);
    assert.match(settle, /if v_reservation\.status <> 'reserved' then return true; end if;/, 'settling twice must not refund twice');
  });
  it('lets only the server (service role) see or change balances', () => {
    for (const fn of ['beta_allowance_overview', 'adjust_beta_allowance']) {
      const body = migration.slice(migration.indexOf(`function public.${fn}`));
      assert.match(body.slice(0, 600), /is distinct from 'service_role' then\s+raise exception 'Not authorized'/, fn);
      assert.match(migration, new RegExp(`revoke all on function public\\.${fn}\\([^)]*\\) from public, anon, authenticated`), fn);
    }
    assert.match(migration, /alter table public\.beta_settings enable row level security/);
    assert.doesNotMatch(migration, /create policy[^;]*on public\.beta_settings/);
  });
  it('keeps the drop of the old reserve function, so its new reason column is returned', () => {
    assert.match(migration, /drop function if exists public\.reserve_usage_quota\(uuid, text, uuid, integer\);/);
    assert.match(migration, /reservation_id uuid, reason text\)/);
  });
});

describe('refunds and admins in the app', () => {
  it('holds a Fast Track reservation until the task ends instead of charging on accept', () => {
    assert.match(fastVideo, /attachReservationToTask\(user\.id, quota\.reservationId, taskId\)/);
    assert.match(fastVideo, /held \? false : await settleUsageQuota\(user\.id, quota\.reservationId, true\)/);
  });
  it('refunds when the status check sees a failure, and charges when it completes', () => {
    assert.match(fastVideo, /status === "failed"\) \{[\s\S]{0,300}if \(!result\.transient\) await settleReservationForTask\(user\.id, taskId, false\)/);
    assert.match(fastVideo, /if \(result\.status === "completed"\) await settleReservationForTask\(user\.id, taskId, true\)/);
  });
  it('only links a reservation that is still open and belongs to that person', () => {
    const attach = billing.slice(billing.indexOf('export async function attachReservationToTask'));
    assert.match(attach.slice(0, 900), /\.eq\("user_id", userId\)\s+\.eq\("status", "reserved"\)/);
  });
  it('makes admins unlimited from the server, never from what the browser sends', () => {
    assert.match(billing, /if \(isAdminEmail\(viewer\?\.email\)\) await markUnlimited/);
  });
  it('checks the viewer is an admin in every balance action', () => {
    for (const name of ['topUpBetaUnits', 'setBetaUnlimited', 'saveBetaSettings', 'setGenerationPaused']) {
      const body = actions.slice(actions.indexOf(`export async function ${name}`));
      assert.match(body.slice(0, 250), /if \(!\(await requireAdmin\(\)\)\) return/, name);
    }
  });
});

describe('held generations nobody came back for', async () => {
  const sweep = await loadTs('core/services/stale-reservations.ts');
  const H = 60 * 60 * 1000;
  it('a finished task is charged, a failed one refunded', () => {
    assert.equal(sweep.sweepAction(sweep.providerOutcome('completed'), H), 'commit');
    assert.equal(sweep.sweepAction(sweep.providerOutcome('failed'), H), 'refund');
  });
  it('a network blip during the check is not a failed task', () => {
    assert.equal(sweep.providerOutcome('failed', true), 'unknown');
    assert.equal(sweep.sweepAction(sweep.providerOutcome('failed', true), H), 'wait');
  });
  it('still running waits, but after a day it is refunded', () => {
    assert.equal(sweep.sweepAction(sweep.providerOutcome('processing'), H), 'wait');
    assert.equal(sweep.sweepAction(sweep.providerOutcome('processing'), 25 * H), 'refund');
    assert.equal(sweep.sweepAction('unknown', 25 * H), 'refund');
  });
  it('the poll only refunds a real failure, and the sweep runs nightly behind the cron secret', () => {
    const fv = readFileSync(new URL('../src/core/actions/fast-video.ts', import.meta.url), 'utf8');
    assert.match(fv, /if \(!result\.transient\) await settleReservationForTask\(user\.id, taskId, false\)/);
    const route = readFileSync(new URL('../src/app/api/usage/sweep/route.ts', import.meta.url), 'utf8');
    assert.match(route, /authorization"\) === `Bearer \$\{secret\}`/);
    assert.ok(JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8')).crons.some((c) => c.path === '/api/usage/sweep'));
  });
});

describe('migration 0061, admin overview', () => {
  it('joins each account to its balance (ran in Postgres: it failed without this)', () => {
    const sql = readFileSync(new URL('../src/infrastructure/supabase/migrations/0061_beta_allowance.sql', import.meta.url), 'utf8');
    assert.match(sql, /from auth\.users u\s+left join public\.beta_balances b on b\.user_id = u\.id/);
  });
});
