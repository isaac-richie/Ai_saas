import { notFound } from 'next/navigation';
import { animeStoriesOn } from '@/core/services/anime/access';
import MyCast from './MyCast';

export const metadata = { title: 'Anime Studio · My cast', robots: { index: false } };
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export default function Page() {
  if (!animeStoriesOn()) notFound();
  return <MyCast />;
}
