import { WorkspaceHeading } from '@/interface/components/layout/WorkspaceHeading';
import { ReelStudio } from '@/interface/components/reels/ReelStudio';

export const dynamic = 'force-dynamic';
// Planning transcribes the voice note and calls the Director inside this page's server actions.
export const maxDuration = 300;
export const metadata = { title: 'Reels' };

/** Reels: describe it, drop images or record your voice, and get a finished vertical reel. */
export default function ReelsPage() {
  return (
    <div className="workspace-page space-y-8">
      <WorkspaceHeading
        label="REELS"
        title="One idea in. A finished reel out."
        description="Describe it, drop images or record your voice. The Director writes three hooks and a shot plan, you approve the stills, and Visiowave builds the reel for TikTok, Shorts and Reels."
      />
      <ReelStudio />
    </div>
  );
}
