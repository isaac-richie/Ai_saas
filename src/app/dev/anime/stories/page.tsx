import { notFound } from 'next/navigation';
import { animePreviewOn } from '@/core/services/anime/access';
import StoryLoader from './StoryLoader';
import DevStories from './DevStories';

export const metadata = { title: 'Anime Studio · Your story', robots: { index: false } };
export const dynamic = 'force-dynamic';
/** Planning may ask the Director twice. */
export const maxDuration = 300;

export default async function Page({ searchParams }: { searchParams: Promise<{ fake?: string }> }) {
  if (!animePreviewOn()) notFound();
  if (process.env.NODE_ENV !== 'production' && (await searchParams).fake) return <DevStories />;
  return <StoryLoader savedJobs={process.env.NODE_ENV !== 'production'} />;
}
