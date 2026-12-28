import { notFound } from 'next/navigation';
import { DevReels } from './DevReels';

export const metadata = { title: 'Reels preview' };

/**
 * Local-only preview of Reels; never served in production. ?seed=plan|stills|reel|done fills that
 * step with sample data in this browser; nothing is generated without a signed-in session.
 */
export default async function DevReelsPage({ searchParams }: { searchParams: Promise<{ seed?: string; upload?: string }> }) {
  if (process.env.NODE_ENV === 'production') notFound();
  const { seed, upload } = await searchParams;
  return <div className="workspace-page mx-auto max-w-6xl p-6"><DevReels step={seed ?? null} upload={Boolean(upload)} /></div>;
}
