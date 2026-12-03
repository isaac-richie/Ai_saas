import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createAdminClient, hasSupabaseAdminEnv } from '@/infrastructure/supabase/admin';
import { checkRateLimit, getClientIp } from '@/core/utils/security/rate-limit';
import { getAppBaseUrl } from '@/core/utils/app-url';
import { emailExistingLinks, SIGNUP_COLUMNS, type Signup } from '@/core/services/story-builder-store';

export const runtime = 'nodejs';

const schema = z.object({ email: z.string().trim().email('Enter a valid email address.').max(160) });

/** Same answer whether or not the address is signed up, so nobody can test who is on the list. */
const GENERIC = { ok: true, message: "If that email is signed up, we've sent its referral link and a fresh download link." };

/** "Find my referral link": the link only ever goes to the inbox, never to the screen. */
export async function POST(request: Request) {
  const ip = getClientIp(request);
  const throttle = checkRateLimit(`inner-circle-resend:${ip}`, { max: 3, windowMs: 10 * 60_000 });
  if (!throttle.allowed) {
    return NextResponse.json({ error: 'Too many requests. Please wait a few minutes and try again.' }, { status: 429 });
  }
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Enter a valid email address.' }, { status: 400 });
  if (!hasSupabaseAdminEnv()) return NextResponse.json({ error: 'Inner Circle is not configured for this deployment yet.' }, { status: 503 });

  const email = parsed.data.email.toLowerCase();
  // One email per address per 10 minutes, whoever asks.
  if (!checkRateLimit(`inner-circle-resend-to:${email}`, { max: 1, windowMs: 10 * 60_000 }).allowed) return NextResponse.json(GENERIC);
  try {
    const db = createAdminClient();
    const { data } = await db.from('inner_circle_waitlist').select(SIGNUP_COLUMNS).eq('email', email).maybeSingle();
    if (data) await emailExistingLinks(db, data as Signup, getAppBaseUrl());
  } catch (error) {
    console.warn('Find my link failed:', error instanceof Error ? error.message : error);
  }
  return NextResponse.json(GENERIC);
}
