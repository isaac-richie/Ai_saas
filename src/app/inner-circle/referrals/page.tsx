import type { Metadata } from 'next';
import Link from 'next/link';
import { createAdminClient, hasSupabaseAdminEnv } from '@/infrastructure/supabase/admin';
import { innerCircleLinks, isWellFormedToken, maskName, rankLeaderboard } from '@/core/services/story-builder';
import { getAppBaseUrl } from '@/core/utils/app-url';
import { findByToken, referralStanding } from '@/core/services/story-builder-store';
import { InnerCircleShell } from '@/interface/components/landing/InnerCircleShell';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'My referrals · Visiowave Inner Circle', robots: { index: false, follow: false } };

async function load(token: string | undefined) {
  if (!isWellFormedToken(token) || !hasSupabaseAdminEnv()) return null;
  const db = createAdminClient();
  const person = await findByToken(db, token, 'account');
  if (!person) return null;
  const [standing, { data: top }] = await Promise.all([
    referralStanding(db, person),
    db.from('inner_circle_waitlist')
      .select('id, first_name, full_name, referral_count, last_referral_at')
      .gt('referral_count', 0)
      .order('referral_count', { ascending: false })
      .order('last_referral_at', { ascending: true, nullsFirst: false })
      .limit(10),
  ]);
  const board = rankLeaderboard((top ?? []).map((row) => ({
    id: row.id, name: row.first_name || row.full_name, referrals: row.referral_count, lastReferralAt: row.last_referral_at,
  })));
  return { person, standing, board };
}

export default async function ReferralsPage({ searchParams }: { searchParams: Promise<{ t?: string }> }) {
  const { t } = await searchParams;
  const data = await load(t).catch(() => null);
  if (!data) {
    return (
      <InnerCircleShell eyebrow="My referrals" title="This link is not valid.">
        <p>It may have been copied incompletely. Referral link recovery is not currently available.</p>
        <p><Link href="/inner-circle" className="text-[var(--ic-gold-soft)] underline underline-offset-4">Back to the Inner Circle</Link></p>
      </InnerCircleShell>
    );
  }
  const { person, standing, board } = data;
  return (
    <InnerCircleShell eyebrow="My referrals" title={`Hi ${person.first_name || 'there'}.`} wide>
      {!person.email_confirmed_at ? (
        <p className="rounded-xl border border-[var(--ic-line)] bg-[color-mix(in_srgb,var(--gold-400)_6%,transparent)] px-4 py-3">
          Please confirm your email from the message we sent you. Until then your sign-up isn&apos;t complete.
        </p>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <Stat label="Confirmed referrals" value={String(standing.referrals)} />
        <Stat label="Your rank" value={standing.rank ? `#${standing.rank}` : '–'} />
      </div>
      <div className="rounded-2xl border border-[var(--ic-line)] bg-black/30 p-4">
        <p className="text-[13px] text-[var(--ic-paper)]">Your referral link</p>
        <code className="mt-2 block select-all break-all text-[14px] text-[var(--ic-gold-soft)]">{innerCircleLinks(getAppBaseUrl(), { referralCode: person.referral_code }).referral}</code>
      </div>
      <p>Only people who sign up through your link and confirm their email count. <Link href="/inner-circle/rules" className="text-[var(--ic-gold-soft)] underline underline-offset-4">Rules</Link></p>

      <h2 className="pt-4 text-[18px] font-medium text-[var(--ic-paper)]">Top 10</h2>
      {board.length ? (
        <ol className="divide-y divide-white/[0.07]">
          {board.map((entry) => (
            <li key={entry.id} className={`flex items-center justify-between py-3 ${entry.id === person.id ? 'text-[var(--ic-gold-soft)]' : ''}`}>
              <span>#{entry.rank} · {entry.id === person.id ? 'You' : maskName(entry.name)}</span>
              <span>{entry.referrals}</span>
            </li>
          ))}
        </ol>
      ) : (
        <p>No confirmed referrals yet. Share your link to be first.</p>
      )}
    </InnerCircleShell>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl border border-white/10 bg-black/30 p-4">
      <p className="text-[12px] uppercase tracking-[0.18em] text-white/50">{label}</p>
      <p className="mt-2 text-[30px] font-medium text-[var(--ic-paper)]">{value}</p>
    </div>
  );
}
