import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createAdminClient } from '@/infrastructure/supabase/admin';
import { createClient } from '@/infrastructure/supabase/server';
import { getAppBaseUrl } from '@/core/utils/app-url';
import { isAdminEmail } from '@/core/services/beta-access';
import type { WaitlistRow } from '@/core/utils/inner-circle/insights';
import { InnerCircleAdminView } from '@/interface/components/admin/InnerCircleAdminView';
import type { AllowanceData } from '@/interface/components/admin/BetaAllowanceAdmin';
import type { BetaBalance } from '@/core/services/beta-allowance';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Inner Circle' };

const BASE_COLUMNS = 'id, full_name, instagram_handle, social_handle, feedback_text, status, email, referral_code, referred_by_code, referral_count, created_at';

/** Every member, newest first. Falls back to the older columns until migration 0063 adds beta_interest. */
async function loadWaitlist(): Promise<WaitlistRow[]> {
  const admin = createAdminClient();
  const query = (columns: string) => admin.from('inner_circle_waitlist').select(columns).order('created_at', { ascending: false }).limit(5000);
  let { data, error } = await query(`${BASE_COLUMNS}, beta_interest`);
  if (error?.code === '42703') ({ data, error } = await query(BASE_COLUMNS));
  if (error) throw new Error(error.message);
  return (data || []) as unknown as WaitlistRow[];
}

type OverviewRow = { email: string; bonus_units: number; units_used: number; unlimited: boolean; today_count: number };

/** Beta settings and every account's balance, keyed by email. Null until migration 0061 is applied. */
async function loadAllowance(): Promise<AllowanceData> {
  const admin = createAdminClient();
  const [settings, overview] = await Promise.all([
    admin.from('beta_settings').select('starting_units, daily_generation_cap, generation_paused').maybeSingle(),
    admin.rpc('beta_allowance_overview'),
  ]);
  if (settings.error || overview.error || !settings.data) return null;
  const balances: Record<string, BetaBalance> = {};
  for (const row of (overview.data || []) as OverviewRow[]) {
    balances[row.email] = {
      bonusUnits: Number(row.bonus_units),
      unitsUsed: Number(row.units_used),
      unlimited: Boolean(row.unlimited),
      todayCount: Number(row.today_count),
    };
  }
  return {
    settings: {
      startingUnits: Number(settings.data.starting_units),
      dailyGenerationCap: settings.data.daily_generation_cap == null ? null : Number(settings.data.daily_generation_cap),
      generationPaused: Boolean(settings.data.generation_paused),
    },
    balances,
  };
}

/** Server component: rendered once per request, so reading the clock here is safe. */
function requestTime() {
  return Date.now();
}

export default async function InnerCircleDashboardPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!isAdminEmail(user?.email)) redirect('/dashboard');

  const [rows, allowance] = await Promise.all([loadWaitlist(), loadAllowance()]);

  return <><Link className="inline-flex px-6 py-3 text-sm text-gold-200 underline" href="/dashboard/ai-health">AI Health Monitor</Link><InnerCircleAdminView rows={rows} now={requestTime()} siteBaseUrl={getAppBaseUrl()} allowance={allowance} /></>;
}
