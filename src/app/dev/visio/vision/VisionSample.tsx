'use client';

import { useEffect, useState } from 'react';
import { sampleTimes, inspection, type Samples } from '@/core/services/visio/vision';
import { sampleVideo } from '@/interface/components/fast-video/clip-frames';
import { LocalVideoReview, ReviewDetails } from '@/interface/components/visio/VisualReview';

export function VisionSample() {
  const [samples, setSamples] = useState<Samples | null>(null);
  const [error, setError] = useState(false);
  const [copied, setCopied] = useState('');
  const [note, setNote] = useState('');
  useEffect(() => {
    const run = new AbortController();
    sampleVideo('/reels/motion/short_film.mp4', sampleTimes, run.signal, () => {})
      .then((frames) => {
        if (!run.signal.aborted) setSamples(inspection.parse({ frames, previous: null }));
      })
      .catch(() => {
        if (!run.signal.aborted) setError(true);
      });
    return () => run.abort();
  }, []);
  return (
    <main className="mx-auto max-w-sm bg-black p-4 text-white">
      <h1>Local frames · simulated finding</h1>
      {samples ? (
        <ReviewDetails
          result={{
            samples,
            report: {
              limitations: 'Demo only.',
              findings: [
                {
                  category: 'Lighting',
                  first: 1,
                  second: samples.frames.length,
                  confidence: 'Possible',
                  evidence: 'Example lighting difference.',
                  correction: 'Check exposure at the cut.',
                },
              ],
            },
          }}
          busy=""
          error=""
          inspect={() => {}}
          cancel={() => {}}
          copied={copied}
          setCopied={setCopied}
          onNote={(text) => {
            setNote(text);
            return true;
          }}
        />
      ) : error ? (
        'Capture failed'
      ) : (
        'Sampling…'
      )}
      <p>{note}</p>
      <LocalVideoReview />
    </main>
  );
}
