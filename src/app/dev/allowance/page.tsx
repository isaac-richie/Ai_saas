import { notFound } from 'next/navigation';
import { InnerCircleAdminView } from '@/interface/components/admin/InnerCircleAdminView';
import { BillingPlanCard } from '@/interface/components/settings/BillingPlanCard';
import type { WaitlistRow } from '@/core/utils/inner-circle/insights';
import type { AllowanceData } from '@/interface/components/admin/BetaAllowanceAdmin';

export const metadata = { title: 'Beta allowance preview' };

const NOW = Date.parse('2026-12-03T12:00:00Z');
const row = (n: number, name: string, status: string, extra: Partial<WaitlistRow> = {}): WaitlistRow => ({
  id: `00000000-0000-4000-8000-00000000000${n}`, full_name: name, instagram_handle: null, social_handle: null,
  feedback_text: null, status, email: `${name.toLowerCase()}@example.com`, referral_code: `code${n}`,
  referred_by_code: null, referral_count: 0, created_at: new Date(NOW - n * 86_400_000).toISOString(), ...extra,
});

const ROWS: WaitlistRow[] = [
  row(1, 'Ada', 'active', { feedback_text: 'Keeping a character the same across shots.' }),
  row(2, 'Bisi', 'active'),
  row(3, 'Chen', 'active'),
  row(4, 'Dara', 'pending'),
];

const ALLOWANCE: AllowanceData = {
  settings: { startingUnits: 8, dailyGenerationCap: 3, generationPaused: false },
  balances: {
    'ada@example.com': { bonusUnits: 10, unitsUsed: 5, unlimited: false, todayCount: 1 },
    'bisi@example.com': { bonusUnits: 0, unitsUsed: 8, unlimited: false, todayCount: 3 },
    'chen@example.com': { bonusUnits: 0, unitsUsed: 2, unlimited: true, todayCount: 0 },
  },
};

/**
 * The Inner Circle admin's beta-generation controls and a tester's balance card, with sample data:
 * no database. Buttons call the real actions, which refuse here because nobody is signed in.
 */
export default async function DevAllowancePage({ searchParams }: { searchParams: Promise<{ state?: string }> }) {
  const production = process.env.VERCEL_ENV ? process.env.VERCEL_ENV === 'production' : process.env.NODE_ENV === 'production';
  if (production) notFound();
  const { state } = await searchParams;
  const allowance = state === 'missing' ? null : state === 'paused' ? { ...ALLOWANCE!, settings: { ...ALLOWANCE!.settings, generationPaused: true } } : ALLOWANCE;
  return (
    <main className="min-h-screen bg-[#0b0c0a] p-4 sm:p-8">
      <div className="mx-auto mb-8 max-w-3xl">
        <BillingPlanCard
          billing={{
            planCode: 'creator_free', planName: 'Creator Free', status: 'active', maxProjects: null,
            maxStudioGenerations: null, maxFastVideoGenerations: null, studioGenerationsUsed: 4, fastVideoGenerationsUsed: 5,
            beta: { unlimited: false, unitsLeft: 13, unitsGiven: 18, todayCount: 1, dailyCap: 3, paused: state === 'paused' },
          }}
        />
      </div>
      <InnerCircleAdminView rows={ROWS} now={NOW} siteBaseUrl="https://example.com" allowance={allowance} />
    </main>
  );
}
