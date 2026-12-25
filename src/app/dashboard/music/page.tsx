import { notFound } from 'next/navigation';
import { musicVideoOn } from '@/core/config/music';
import { MusicStudio } from '@/interface/components/music/MusicStudio';

export const dynamic = 'force-dynamic';
// Listening, planning and sending the shots all run inside this page's server actions.
export const maxDuration = 300;
export const metadata = { title: 'Music Video' };

/** Music Video: a song and a few pictures become a finished vertical video. */
export default function MusicPage() {
  if (!musicVideoOn()) notFound();
  return (
    <div className="workspace-page">
      <h1 className="sr-only">Music Video</h1>
      <MusicStudio />
    </div>
  );
}
