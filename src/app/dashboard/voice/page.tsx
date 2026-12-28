import { createClient } from '@/infrastructure/supabase/server';
import { VoiceStudio } from '@/interface/components/voice/VoiceStudio';

export const metadata = { title: 'Voice Studio' };
export const maxDuration = 60;

export default async function Page({ searchParams }: { searchParams: Promise<{ scenes?: string }> }) {
  const { scenes } = await searchParams;
  const db = await createClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  return <VoiceStudio key={user?.id} owner={user?.id} start={scenes ? 'scenes' : 'choose'} />;
}
