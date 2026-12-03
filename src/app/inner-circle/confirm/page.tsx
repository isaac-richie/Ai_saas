import type { Metadata } from 'next';
import Link from 'next/link';
import { createAdminClient, hasSupabaseAdminEnv } from '@/infrastructure/supabase/admin';
import { isWellFormedToken } from '@/core/services/story-builder';
import { confirmSignup, findByToken } from '@/core/services/story-builder-store';
import { InnerCircleShell } from '@/interface/components/landing/InnerCircleShell';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Confirm your email · Visiowave', robots: { index: false, follow: false } };

type Outcome = 'confirmed' | 'already' | 'invalid' | 'unavailable';

async function confirm(token: string | undefined): Promise<Outcome> {
  if (!isWellFormedToken(token)) return 'invalid';
  if (!hasSupabaseAdminEnv()) return 'unavailable';
  try {
    const db = createAdminClient();
    const person = await findByToken(db, token, 'confirm');
    if (!person) return 'invalid';
    if (person.email_confirmed_at) return 'already';
    const { confirmedNow } = await confirmSignup(db, person);
    return confirmedNow ? 'confirmed' : 'already';
  } catch (error) {
    console.error('Inner Circle confirm failed:', error instanceof Error ? error.message : error);
    return 'unavailable';
  }
}

export default async function ConfirmPage({ searchParams }: { searchParams: Promise<{ t?: string }> }) {
  const { t } = await searchParams;
  const outcome = await confirm(t);

  if (outcome === 'confirmed' || outcome === 'already') {
    return (
      <InnerCircleShell eyebrow="Email confirmed" title={outcome === 'confirmed' ? 'Thank you, your email is confirmed.' : 'Your email is already confirmed.'}>
        <p>Your sign-up is complete. If someone invited you, their referral now counts.</p>
        <p>Your referral link and the Story Builder download link are in the email we sent you.</p>
        <p><Link href="/inner-circle/story-builder" className="text-[var(--ic-gold-soft)] underline underline-offset-4">Read the install guide</Link></p>
      </InnerCircleShell>
    );
  }
  return (
    <InnerCircleShell eyebrow="Confirm your email" title={outcome === 'unavailable' ? 'We could not confirm your email just now.' : 'This confirmation link is not valid.'}>
      <p>
        {outcome === 'unavailable'
          ? 'Please try the link again in a few minutes.'
          : 'It may have expired or been copied incompletely. Ask for a new one and we will email it to you.'}
      </p>
      <p><Link href="/inner-circle#find-my-link" className="text-[var(--ic-gold-soft)] underline underline-offset-4">Email me a new link</Link></p>
    </InnerCircleShell>
  );
}
