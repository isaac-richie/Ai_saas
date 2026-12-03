import type { Metadata } from 'next';
import { createAdminClient, hasSupabaseAdminEnv } from '@/infrastructure/supabase/admin';
import { isWellFormedToken } from '@/core/services/story-builder';
import { findByToken } from '@/core/services/story-builder-store';
import { InnerCircleShell } from '@/interface/components/landing/InnerCircleShell';
import styles from '../inner-circle.module.css';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Unsubscribe · Visiowave', robots: { index: false, follow: false } };

export default async function UnsubscribePage({ searchParams }: { searchParams: Promise<{ t?: string; status?: string }> }) {
  const { t, status } = await searchParams;
  if (status === 'done') {
    return (
      <InnerCircleShell eyebrow="Mailing list" title="You're unsubscribed.">
        <p>We won&apos;t send you Visiowave news any more. Your Inner Circle sign-up and referrals are not affected.</p>
      </InnerCircleShell>
    );
  }
  const person = isWellFormedToken(t) && hasSupabaseAdminEnv()
    ? await findByToken(createAdminClient(), t, 'account').catch(() => null)
    : null;
  if (!person || status === 'invalid') {
    return (
      <InnerCircleShell eyebrow="Mailing list" title="This unsubscribe link is not valid.">
        <p>It may have been copied incompletely. Use the unsubscribe link in the most recent email we sent you.</p>
      </InnerCircleShell>
    );
  }
  if (!person.newsletter_opt_in) {
    return (
      <InnerCircleShell eyebrow="Mailing list" title="You're not on our mailing list.">
        <p>There is nothing to unsubscribe from. We only email you about your sign-up when you ask.</p>
      </InnerCircleShell>
    );
  }
  return (
    <InnerCircleShell eyebrow="Mailing list" title="Unsubscribe from Visiowave news?">
      {status === 'error' ? <p role="alert" className="text-red-200">Something went wrong. Please try again.</p> : null}
      <p>You&apos;ll stop getting news and new kit versions by email. Your sign-up and referrals stay as they are.</p>
      <form method="post" action={`/api/inner-circle/unsubscribe?t=${encodeURIComponent(t!)}&from=page`}>
        <button type="submit" className={`${styles.cta} inline-flex min-h-[50px] items-center px-6 text-[13px]`}>UNSUBSCRIBE</button>
      </form>
    </InnerCircleShell>
  );
}
