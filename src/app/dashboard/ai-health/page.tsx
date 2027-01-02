import { VoicePanel } from './VoicePanel';
import { openAIStatus, openAIBilling } from '@/core/services/health/status';
import { redirect } from 'next/navigation';
import { isAdminEmail } from '@/core/services/beta-access';
import { createClient } from '@/infrastructure/supabase/server';
import { healthHistory } from '@/core/services/health/store';
import { summarize } from '@/core/services/health/metrics';
import { readBalance } from '@/core/services/health/balances';
import { Refresh } from './Refresh';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'AI Health Monitor' };

export default async function Health() {
  const db = await createClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user || !isAdminEmail(user.email)) redirect('/dashboard');
  const [{ rows: events, durable }, kie, eleven, status] = await Promise.all([
    healthHistory(),
    readBalance('Kie'),
    readBalance('ElevenLabs'),
    openAIStatus(),
  ]);
  const rows = events.filter((r) => r.provider !== 'Visio');
  const billing = openAIBilling(rows);
  const groups = [...new Set(rows.map((r) => r.provider + ' · ' + r.operation))].map((name) => ({
    name,
    ...summarize(rows.filter((r) => r.provider + ' · ' + r.operation === name)),
  }));
  function recent(provider: string) {
    const last = rows.find((r) => r.provider === provider);
    return (
      <p className="mt-2 text-xs text-white/70">
        {last
          ? 'Latest request · ' + last.outcome + ' · ' + last.observed_at.slice(11, 19) + ' UTC'
          : 'No recent requests'}
      </p>
    );
  }
  const alerts = [
    ...(status.affected.length ? ['OpenAI service issues · ' + status.affected.join(', ')] : []),
    ...[kie, eleven]
      .filter((c) => !c.result || c.result.low)
      .map((c) => c.provider + ' · ' + c.message),
    ...groups.filter((g) => g.alert).map((g) =>
      g.last.provider === 'ElevenLabs' && g.last.operation === 'Speech' && g.alert === 'access'
        ? 'ElevenLabs denied speech access. Check this deployment’s API key and Text to Speech permission.'
        : g.name + ' · ' + g.alert
    ),
    ...(!process.env.ANIME_BACKUP_OPENAI_API_KEY ||
    process.env.ANIME_BACKUP_OPENAI_API_KEY === process.env.OPENAI_API_KEY
      ? ['Anime Director uses one API key. A credit outage can stop both models.']
      : []),
    ...(!process.env.OPENAI_API_KEY ? ['OpenAI key missing'] : []),
    ...(!process.env.CRON_SECRET ? ['Daily check unavailable. Configure CRON_SECRET.'] : []),
    ...(!durable
      ? [
          'Only this server’s recent requests are visible. Check migration 0077 and database access.',
        ]
      : []),
  ];
  return (
    <main className="workspace-page mx-auto max-w-5xl space-y-7 px-5 py-8 text-white">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-gold-200 text-sm">Admin · {process.env.VERCEL_ENV || 'Local'}</p>
          <h1 className="text-3xl font-semibold">AI Health Monitor</h1>
          <p className="mt-2 text-sm text-white/65">
            Last hour · Up to 500 events · Updates every minute
          </p>
        </div>
        <Refresh />
      </div>
      {alerts.length > 0 && (
        <section
          role="alert"
          className="rounded-2xl border border-amber-300/30 bg-amber-300/5 p-5 text-amber-100"
        >
          <h2 className="font-semibold">Needs attention</h2>
          {alerts.map((a) => (
            <p className="mt-1 text-sm" key={a}>
              {a}
            </p>
          ))}
        </section>
      )}
      <div className="grid gap-3 sm:grid-cols-3">
        {[kie, eleven].map((c) => (
          <article key={c.provider} className="rounded-2xl border border-white/15 p-5">
            <h2>{c.provider}</h2>
            {recent(c.provider)}
            <p className="my-2 text-xl">
              {c.result
                ? c.result.left.toLocaleString() +
                  ' ' +
                  (c.provider === 'Kie' ? 'credits' : 'characters')
                : c.message}
            </p>
            <p className="text-sm text-white/65">
              Alert at {c.threshold.toLocaleString()} remaining
            </p>
          </article>
        ))}
        <article className="rounded-2xl border border-white/15 p-5">
          <h2>OpenAI</h2>
          {recent('OpenAI')}
          <p className="my-2 text-lg">
            {status.affected.length
              ? 'Service issues'
              : status.unknown.length
                ? 'Status incomplete'
                : 'APIs operational'}
          </p>
          <p className="text-sm">{process.env.OPENAI_API_KEY ? billing : 'Key missing'}</p>
          <p className="my-2 text-xs text-white/65">
            Exact credit balance is in Billing. Public service status does not verify account
            access.
          </p>
          <a className="mr-3 text-sm underline" href="https://status.openai.com/">
            Status
          </a>
          <a
            href="https://platform.openai.com/settings/organization/billing/overview"
            className="text-gold-200 text-sm underline"
          >
            Check billing
          </a>
        </article>
      </div>
      <VoicePanel rows={events.filter((r) => r.provider === 'Visio')} />
      <section>
        <h2 className="text-xl">Provider requests</h2>
        <p className="my-2 text-sm text-white/65">
          HTTP results and time to response headers. A successful request can still lead to a failed
          render. Quota incidents are also listed separately.
        </p>
        {!groups.length && <p className="py-6">No recent activity observed.</p>}
        {groups.map((g) => (
          <div
            key={g.name}
            className="flex flex-wrap justify-between gap-3 border-b border-white/10 py-4 text-sm"
          >
            <strong>{g.name}</strong>
            <span>
              {g.failed} failed of {g.count}
            </span>
            <span>p95 {g.p95} ms</span>
            <span>
              {g.last.outcome} · {g.last.observed_at.slice(11, 19)} UTC
            </span>
          </div>
        ))}
      </section>
    </main>
  );
}
