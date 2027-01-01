import { openAIStatus } from '@/core/services/health/status';
import { readBalance } from '@/core/services/health/balances';
import { createAdminClient, hasSupabaseAdminEnv } from '@/infrastructure/supabase/admin';

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get('authorization') !== 'Bearer ' + secret)
    return new Response(null, { status: 401 });
  const [kie, eleven, status] = await Promise.all([
    readBalance('Kie'),
    readBalance('ElevenLabs'),
    openAIStatus(),
  ]);
  const checks = [kie, eleven];
  const alerts = checks
    .filter((c) => !c.result || c.result.low)
    .map((c) => c.provider + ' · ' + c.message);
  if (!process.env.OPENAI_API_KEY) alerts.push('OpenAI key missing');
  if (status.affected.length) alerts.push('OpenAI issues · ' + status.affected.join(', '));
  if (status.unknown.length) alerts.push('OpenAI status incomplete');
  if (alerts.length) console.warn('[AI health] daily alerts', alerts);
  if (hasSupabaseAdminEnv()) {
    const cutoff = new Date(Date.now() - 7 * 86400000).toISOString();
    const { error } = await createAdminClient()
      .from('ai_health_events')
      .delete()
      .eq('environment', process.env.VERCEL_ENV || 'local')
      .lt('observed_at', cutoff);
    if (error) console.warn('[AI health] retention unavailable');
  }
  return Response.json({ alerts }, { headers: { 'Cache-Control': 'no-store' } });
}
