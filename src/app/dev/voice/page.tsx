import { notFound } from 'next/navigation';
import { DevVoice } from './DevVoice';
export default function Page() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <DevVoice />;
}
