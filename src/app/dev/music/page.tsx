import { notFound } from 'next/navigation';
import { DevMusic } from './DevMusic';

export const metadata = { title: 'Music Video preview' };

/** Local-only preview with a pretend server; never served in production. Nothing is sent or charged. */
export default async function DevMusicPage({ searchParams }: { searchParams: Promise<{ fail?: string }> }) {
  if (process.env.NODE_ENV === 'production') notFound();
  return <div className="workspace-page mx-auto max-w-6xl p-6"><DevMusic fail={(await searchParams).fail ?? null} /></div>;
}
