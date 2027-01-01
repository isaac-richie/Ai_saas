import { visioGate } from '@/core/services/visio/gate';
import { readBoundedBody } from '@/core/utils/security/bounded-body';
import { parseVoice } from '@/core/services/health/voice';
import { recordHealth } from '@/core/services/health/store';

export async function POST(request: Request) {
  if (!request.headers.get('content-type')?.startsWith('application/json'))
    return new Response(null, { status: 415 });
  const blocked = await visioGate('performance', 30);
  if (blocked) return blocked;
  const sample = parseVoice(await readBoundedBody(request, 1024).catch(() => ''));
  if (!sample) return new Response(null, { status: 400 });
  // One bounded, anonymous record per turn in the existing operational event table.
  recordHealth({
    provider: 'Visio',
    operation: JSON.stringify(sample),
    outcome: sample.issue || sample.result === 'No audio' ? 'unavailable' : 'ok',
    duration_ms: (sample.submit ?? 0) + (sample.audio ?? 0),
  });
  console.info('[Visio performance]', sample);
  return new Response(null, { status: 204 });
}
