import { notFound, redirect } from 'next/navigation';
import { animeStoriesOn } from '@/core/services/anime/access';
import { createClient } from '@/infrastructure/supabase/server';
import StoryLoader from '@/app/dev/anime/stories/StoryLoader';

export const metadata = { title: 'Anime Studio' };
export const maxDuration = 300;

export default async function AnimePage() {
  if (!animeStoriesOn()) notFound();
  const db = await createClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) redirect('/login?next=/dashboard/anime');
  return <StoryLoader key={user.id} owner={user.id} savedJobs={false} />;
}
