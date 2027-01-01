import { providerFailure, quotaOperation } from '@/core/services/provider-failure';
import { recordHealth } from '@/core/services/health/store';
import { visioGate } from '@/core/services/visio/gate';
import { readBoundedBody } from '@/core/utils/security/bounded-body';

// Exchange an audio-only WebRTC offer. No reusable credential goes to the browser.
export async function POST(request: Request) {
  const blocked = await visioGate('realtime', 10);
  if (blocked) return blocked;
  const key = process.env.OPENAI_API_KEY;
  if (!key) return new Response(null, { status: 503 });
  const sdp = await readBoundedBody(request, 32000).catch(() => '');
  if (!sdp.startsWith('v=0') || !/^m=audio /m.test(sdp) || /^m=video /m.test(sdp))
    return new Response(null, { status: 400 });
  const body = new FormData();
  body.set('sdp', sdp);
  body.set(
    'session',
    JSON.stringify({
      type: 'transcription',
      audio: { input: { transcription: { model: 'gpt-live-transcribe' }, turn_detection: null } },
    })
  );
  try {
    const result = await fetch('https://api.openai.com/v1/realtime/calls', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + key },
      body,
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(6500)]),
    });
    if (!result.ok) {
      if (result.status === 402 || result.status === 429) {
        const error = await result.json().catch(() => null);
        if (providerFailure(error) === 'quota')
          recordHealth({
            provider: 'OpenAI',
            operation: quotaOperation(error, 'Live captions quota'),
            duration_ms: 0,
            outcome: 'quota',
          });
      }
      console.warn('Visio live captions unavailable', result.status);
      return new Response(null, { status: 503 });
    }
    return new Response(await result.text(), {
      headers: { 'Content-Type': 'application/sdp', 'Cache-Control': 'no-store' },
    });
  } catch {
    return new Response(null, { status: 503 });
  }
}
