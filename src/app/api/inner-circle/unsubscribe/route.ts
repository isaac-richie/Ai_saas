import { NextResponse } from 'next/server';
import { createAdminClient, hasSupabaseAdminEnv } from '@/infrastructure/supabase/admin';
import { getClientIp } from '@/core/utils/security/rate-limit';
import { isWellFormedToken } from '@/core/services/story-builder';
import { findByToken, unsubscribe } from '@/core/services/story-builder-store';

export const runtime = 'nodejs';

/**
 * Unsubscribe from the mailing list. Mail apps POST here for one-click unsubscribe (RFC 8058),
 * and the unsubscribe page's button posts here too. Opening a link never unsubscribes anyone.
 */
export async function POST(request: Request) {
  const url = new URL(request.url);
  const token = url.searchParams.get('t');
  const fromPage = url.searchParams.get('from') === 'page';
  const done = (status: 'done' | 'invalid' | 'error') => fromPage
    ? NextResponse.redirect(new URL(`/inner-circle/unsubscribe?t=${encodeURIComponent(token ?? '')}&status=${status}`, request.url), 303)
    : NextResponse.json(status === 'done' ? { ok: true } : { error: status }, { status: status === 'done' ? 200 : status === 'invalid' ? 400 : 500 });

  if (!isWellFormedToken(token) || !hasSupabaseAdminEnv()) return done('invalid');
  try {
    const db = createAdminClient();
    const person = await findByToken(db, token, 'account');
    if (!person) return done('invalid');
    const ip = getClientIp(request);
    await unsubscribe(db, person, ip === 'unknown' ? null : ip);
    return done('done');
  } catch (error) {
    console.error('Unsubscribe failed:', error instanceof Error ? error.message : error);
    return done('error');
  }
}
