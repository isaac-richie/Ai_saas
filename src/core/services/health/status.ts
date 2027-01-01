import { z } from 'zod';
import type { EventRow } from './metrics';
const components = ['Responses', 'Chat Completions', 'Audio', 'Realtime', 'Images'];
const feed = z.object({ components: z.array(z.object({ name: z.string(), status: z.string() })) });
export function apiStatus(input: unknown) {
  const data = feed.safeParse(input).data;
  const affected: string[] = [];
  const unknown: string[] = [];
  for (const name of components) {
    const status = data?.components.find((c) => c.name === name)?.status;
    if (!status || status === 'unknown') unknown.push(name);
    else if (status !== 'operational') affected.push(name);
  }
  return { affected, unknown };
}
export async function openAIStatus() {
  try {
    const response = await fetch('https://status.openai.com/api/v2/summary.json', {
      signal: AbortSignal.timeout(3500),
      redirect: 'error',
      next: { revalidate: 60 },
    });
    if (response.ok) return apiStatus(await response.json());
  } catch {}
  return apiStatus(null);
}
export function openAIBilling(rows: EventRow[]) {
  const latest = rows.find(
    (r) =>
      r.provider === 'OpenAI' &&
      (r.outcome === 'quota' || r.operation === 'Prepaid balance exhausted')
  );
  return latest
    ? (latest.operation === 'Prepaid balance exhausted'
        ? 'Prepaid credits exhausted'
        : 'Quota or billing limit hit') +
        ' at ' +
        latest.observed_at.slice(11, 19) +
        ' UTC'
    : 'No quota alert observed';
}
