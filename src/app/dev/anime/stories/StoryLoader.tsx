'use client';
import dynamic from 'next/dynamic';

// The story lives in this browser, so there is nothing useful to draw on the server.
const StoryStudio = dynamic(() => import('./StoryStudio'), {
  ssr: false,
  loading: () => <p className="p-8 text-white/60">Opening your story…</p>,
});
export default function StoryLoader(props: { savedJobs: boolean; owner?: string }) {
  return <StoryStudio {...props} />;
}
