import type { Metadata } from 'next';
import { DownloadStarted } from '@/interface/components/landing/DownloadStarted';

export const metadata: Metadata = { title: 'Story Builder download · Visiowave', robots: { index: false, follow: false } };

/** Where a successful kit download lands (change request 02). The file itself starts from here. */
export default function DownloadedPage() {
  return <DownloadStarted />;
}
