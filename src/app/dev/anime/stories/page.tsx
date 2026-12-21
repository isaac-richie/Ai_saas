import { notFound } from 'next/navigation';
import { animeStoriesOn } from '@/core/services/anime/access';
import StoryLoader from './StoryLoader';

export const metadata = { title: 'Anime Studio · Your story', robots: { index: false } };
export const dynamic = 'force-dynamic';
/** Planning may ask the Director twice. */
export const maxDuration = 300;

export default function Page() {
  if (!animeStoriesOn()) notFound();
  return <StoryLoader savedJobs={process.env.NODE_ENV !== 'production'} />;
}
