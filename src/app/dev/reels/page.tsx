import { notFound } from 'next/navigation';
import { ReelStudio } from '@/interface/components/reels/ReelStudio';

export const metadata = { title: 'Reels preview' };

/**
 * Local-only preview of Reels; never served in production. A step can be seeded by writing sample
 * state to localStorage (visiowave.reels.current); nothing is generated without a signed-in session.
 */
export default function DevReelsPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <div className="workspace-page mx-auto max-w-6xl space-y-8 p-6"><ReelStudio /></div>;
}
