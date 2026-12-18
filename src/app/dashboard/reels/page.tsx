import { ReelStudio } from '@/interface/components/reels/ReelStudio';

export const dynamic = 'force-dynamic';
// Planning transcribes the voice note and calls the Director inside this page's server actions.
export const maxDuration = 300;
export const metadata = { title: 'Reels' };

/** Reels: describe it, drop images or record your voice, and get a finished vertical reel. */
export default function ReelsPage() {
  return (
    <div className="workspace-page">
      <h1 className="sr-only">Reels</h1>
      <ReelStudio />
    </div>
  );
}
