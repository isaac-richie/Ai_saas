import { createAdminClient, hasSupabaseAdminEnv } from '@/infrastructure/supabase/admin';
import { after } from 'next/server';
import type { EventRow } from './metrics';
const environment = process.env.VERCEL_ENV || 'local';
const shared = globalThis as typeof globalThis & { recentHealth?: EventRow[] };
const recent = (shared.recentHealth ??= []);
export function recordHealth(event: Omit<EventRow, 'observed_at'>) {
  const row = { ...event, observed_at: new Date().toISOString() };
  recent.unshift(row);
  recent.length = Math.min(500, recent.length);
  if (row.outcome !== 'ok') console.warn('[AI health]', row);
  if (!hasSupabaseAdminEnv()) return;
  const persist = async () => {
    try {
      const {error} = await createAdminClient()
        .from('ai_health_events')
        .insert({ ...row, environment })
        .abortSignal(AbortSignal.timeout(2500));
      if(error) console.warn('[AI health] event persistence failed',error.code)
    } catch {
      /* Monitoring must never block generation. */
    }
  };
  try {
    after(persist);
  } catch {
    void persist();
  }
}
export async function healthHistory() {
  const since = new Date(Date.now() - 3600000).toISOString();
  if (hasSupabaseAdminEnv())
    try {
      const { data, error } = await createAdminClient()
        .from('ai_health_events')
        .select('observed_at,provider,operation,outcome,duration_ms')
        .eq('environment', environment)
        .gte('observed_at', since)
        .order('observed_at', { ascending: false })
        .limit(500)
        .abortSignal(AbortSignal.timeout(4000));
      if (!error && data) return { durable: true, rows: data as EventRow[] };
    } catch {}
  return { durable: false, rows: recent.filter((r) => r.observed_at >= since) };
}
