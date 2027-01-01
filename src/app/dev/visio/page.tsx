import { notFound } from 'next/navigation';
import { DevVisio } from './DevVisio';

export const metadata = { title: 'Visio demo' };

/** Local-only Visio demo: it works the real Create page, but the paid step is acted out. Never served in production. */
export default async function DevVisioPage({ searchParams }: { searchParams: Promise<{ sample?: string }> }) {
  if (process.env.NODE_ENV === 'production') notFound();
  const { sample } = await searchParams;
  return <DevVisio demo={sample === '1' || sample === 'quota'} quota={sample === 'quota'} />;
}
