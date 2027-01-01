import { createClient } from '@/infrastructure/supabase/server';
import { ReelStudio } from '@/interface/components/reels/ReelStudio';

export const dynamic = 'force-dynamic';
// Planning transcribes the voice note and calls the Director inside this page's server actions.
export const maxDuration = 300;
export const metadata = { title: 'Reels' };

/** Reels: describe it, drop images or record your voice, and get a finished vertical reel. */
export default async function ReelsPage() {
  const {data:{user}} = await (await createClient()).auth.getUser();
  return (
    <div className="workspace-page">
      <ReelStudio userId={user?.id} />
    </div>
  );
}
