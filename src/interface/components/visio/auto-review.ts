import {
  inspection,
  sampleTimes,
  validateReport,
  type VisualReport,
} from '@/core/services/visio/vision';
import { sampleVideo, sampleReference } from '../fast-video/clip-frames';
export type Check = {
  index: number;
  url: string;
  seconds: number;
  still: string;
  previous?: { url: string; seconds: number };
};
export type Finding = Check & { report: VisualReport; anchor: boolean };
const media = (url: string) =>
  url.startsWith('/') || url.startsWith('blob:')
    ? url
    : '/api/media/proxy?url=' + encodeURIComponent(url);

export async function reviewTake(c: Check, stop: AbortSignal): Promise<Finding> {
  const signal = AbortSignal.any([stop, AbortSignal.timeout(95000)]);
  const frames = await sampleVideo(
    media(c.url),
    (s) => sampleTimes(Math.min(s, c.seconds)),
    signal,
    () => {}
  );
  const previous = c.previous;
  const last = previous
    ? await sampleVideo(
        media(previous.url),
        (s) => [sampleTimes(Math.min(s, previous.seconds)).at(-1)!],
        signal
      )
    : null;
  const design = await sampleReference(media(c.still), signal);
  signal.throwIfAborted();
  const samples = inspection.parse({
    frames,
    previous: last?.[0].image ?? null,
    portraits: [design],
  });
  const response = await fetch('/api/visio/inspect', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(samples),
    signal,
  });
  if (!response.ok) throw new Error('Inspection unavailable');
  const result = validateReport((await response.json()).report, samples);
  signal.throwIfAborted();
  if (!result.success) throw new Error('Invalid result');
  return { ...c, report: result.data, anchor: !!last };
}
export async function reviewBatch(
  checks: Check[],
  signal: AbortSignal,
  show: (result: Finding) => void,
  inspect = reviewTake
) {
  const seen = new Set<number>();
  for (const check of checks) {
    signal.throwIfAborted();
    if (seen.size >= 3 || seen.has(check.index)) continue;
    seen.add(check.index);
    const result = await inspect(check, signal);
    signal.throwIfAborted();
    show(result);
  }
}
