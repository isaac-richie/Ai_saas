import type { Metadata } from 'next';
import { REFERRAL_RULES } from '@/core/config/story-builder';
import { InnerCircleShell } from '@/interface/components/landing/InnerCircleShell';

export const metadata: Metadata = { title: 'Referral rules · Visiowave Inner Circle', robots: { index: false, follow: false } };

const TBC = 'To be confirmed. We will publish this here before the competition ends.';

function formatDate(iso: string) {
  return new Date(`${iso}T23:59:59Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

export default function RulesPage() {
  const rows: [string, string][] = [
    ['Prize', 'The person with the most valid referrals will be given beta access to Visiowave Studios.'],
    ['What counts', 'A referral counts when a new person signs up through your link and confirms their email address. Each person counts once.'],
    ["What doesn't count", 'Signing up yourself again (including with email aliases), throwaway email addresses, or anyone who does not confirm their email.'],
    ['End date', REFERRAL_RULES.endDate ? `The competition ends at 23:59 UTC on ${formatDate(REFERRAL_RULES.endDate)}.` : TBC],
    ['Ties', REFERRAL_RULES.tieBreak || TBC],
    ['How the winner is told', REFERRAL_RULES.howWinnerIsTold || TBC],
    ['Fraud', REFERRAL_RULES.fraud],
    ['Free kit', 'The Story Builder starter kit is free whether or not you refer anyone. It is not beta access.'],
  ];
  return (
    <InnerCircleShell eyebrow="Referral leaderboard" title="Referral rules" wide>
      <dl className="divide-y divide-white/[0.07]">
        {rows.map(([term, detail]) => (
          <div key={term} className="grid gap-1 py-4 sm:grid-cols-[180px_1fr] sm:gap-6">
            <dt className="font-medium text-[var(--ic-paper)]">{term}</dt>
            <dd>{detail}</dd>
          </div>
        ))}
      </dl>
    </InnerCircleShell>
  );
}
