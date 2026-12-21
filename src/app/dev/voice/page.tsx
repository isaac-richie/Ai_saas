import { notFound } from 'next/navigation';
import { VoiceStudio } from '@/interface/components/voice/VoiceStudio';
export default function Page() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <VoiceStudio />;
}
