import { notFound } from 'next/navigation';
import { VisionSample } from './VisionSample';

export default function VisionDemo() {
  if (process.env.NODE_ENV !== 'development') notFound();
  return <VisionSample />;
}
