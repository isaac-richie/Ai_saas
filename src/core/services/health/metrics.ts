export type Provider = 'Visio' | 'OpenAI' | 'ElevenLabs' | 'Kie' | 'Backup Director';
export type Outcome = 'ok' | 'throttled' | 'quota' | 'access' | 'unavailable' | 'invalid';
export type EventRow = {
  provider: Provider;
  operation: string;
  outcome: Outcome;
  duration_ms: number;
  observed_at: string;
};
export function target(origin: string, path: string) {
  const provider: Provider | undefined =
    origin === 'https://api.openai.com'
      ? 'OpenAI'
      : origin === 'https://api.elevenlabs.io'
        ? 'ElevenLabs'
        : origin === 'https://api.kie.ai'
          ? 'Kie'
          : undefined;
  if (!provider) return;
  const endpoint = path.split('?')[0];
  if (/\/(credit|subscription)$/.test(endpoint)) return;
  const operation =
    endpoint === '/v1/realtime/calls'
      ? 'Live captions'
      : /transcriptions|speech-to-text/.test(endpoint)
        ? 'Listening'
        : /text-to-speech|audio\/speech/.test(endpoint)
          ? 'Speech'
          : /responses|completions/.test(endpoint)
            ? 'Direction & review'
            : /recordInfo|status|details/.test(endpoint)
              ? 'Status checks'
              : 'Generation';
  return { provider, operation };
}
export function classify(status: number): Outcome {
  if (status === 402) return 'quota';
  if (status === 429) return 'throttled';
  if (status === 401 || status === 403) return 'access';
  if (status >= 400 && status < 500) return 'invalid';
  return status >= 200 && status < 300 ? 'ok' : 'unavailable';
}
export function summarize(rows: EventRow[]) {
  const sorted = rows.map((r) => r.duration_ms).sort((a, b) => a - b);
  const failed = rows.filter((r) => r.outcome !== 'ok');
  return {
    count: rows.length,
    failed: failed.length,
    last: rows[0],
    p95: sorted[Math.ceil(sorted.length * 0.95) - 1],
    alert:
      rows[0]?.outcome && rows[0].outcome !== 'ok'
        ? rows[0].outcome
        : rows.length >= 5 && failed.length / rows.length >= 0.2
          ? 'frequent failures'
          : null,
  };
}
export function balance(
  provider: 'Kie' | 'ElevenLabs',
  data: Record<string, unknown>,
  threshold: number
) {
  let left: number | null = null;
  if (provider === 'Kie' && data.code === 200 && typeof data.data === 'number') left = data.data;
  if (
    provider === 'ElevenLabs' &&
    typeof data.character_limit === 'number' &&
    typeof data.character_count === 'number'
  )
    left = data.character_limit - data.character_count;
  if (left === null || !Number.isFinite(left)) return null;
  return { left: Math.max(0, left), low: left <= threshold };
}
