import type { Metadata } from 'next';
import Link from 'next/link';
import { DOWNLOAD_LINK_DAYS, DOWNLOAD_LINK_MAX_USES } from '@/core/config/story-builder';
import { InnerCircleShell } from '@/interface/components/landing/InnerCircleShell';

export const metadata: Metadata = { title: 'Download link · Visiowave', robots: { index: false, follow: false } };

const COPY: Record<string, { title: string; body: string }> = {
  expired: { title: 'This download link has expired.', body: `Download links work for ${DOWNLOAD_LINK_DAYS} days.` },
  used_up: { title: 'This download link has been used up.', body: `Each download link works for ${DOWNLOAD_LINK_MAX_USES} downloads.` },
  invalid: { title: 'This download link is not valid.', body: 'It may have been copied incompletely.' },
  unavailable: { title: 'The download is not available right now.', body: 'Please try again in a few minutes. Your link has not been used up.' },
};

export default async function LinkExpiredPage({ searchParams }: { searchParams: Promise<{ r?: string }> }) {
  const { r } = await searchParams;
  const copy = COPY[r ?? ''] ?? COPY.invalid;
  return (
    <InnerCircleShell eyebrow="Story Builder download" title={copy.title}>
      <p>{copy.body}</p>
      <p>To get a new download link, submit the sign-up form again with the same email address.</p>
      <p><Link href="/inner-circle" className="text-[var(--ic-gold-soft)] underline underline-offset-4">Get a new download link</Link></p>
    </InnerCircleShell>
  );
}
