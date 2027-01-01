import { notFound } from 'next/navigation';
import { SIMPLE_STUDIO } from "@/core/config/studio-navigation"
import { StudioHome } from '@/interface/components/dashboard/StudioHome';
import { StartCards } from '@/interface/components/dashboard/StartCards';

/** Local-only look at Home's cards without signing in; never served in production. */
export default function DevHomePage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <div className="workspace-page mx-auto max-w-6xl p-6">{SIMPLE_STUDIO ? <StudioHome /> : <StartCards />}</div>;
}
