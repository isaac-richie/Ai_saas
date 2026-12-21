import { notFound, redirect } from 'next/navigation';
import { animeStoriesOn } from '@/core/services/anime/access';
import { createClient } from '@/infrastructure/supabase/server';
import MyCast from '@/app/dev/anime/cast/MyCast';

export const metadata = { title: 'My cast · Anime Studio' };
export const maxDuration = 60;

export default async function CastPage() {
  if (!animeStoriesOn()) notFound();
  const db = await createClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) redirect('/login?next=/dashboard/anime/cast');
  return <MyCast key={user.id} owner={user.id} />;
}
