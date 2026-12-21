import { notFound } from 'next/navigation';
import PilotReview from '../PilotReview';

export default function AnimePilotPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <PilotReview />;
}
