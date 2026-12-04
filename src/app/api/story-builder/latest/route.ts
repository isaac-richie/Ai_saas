import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { createAdminClient, hasSupabaseAdminEnv } from '@/infrastructure/supabase/admin';
import { checkRateLimit, getClientIp } from '@/core/utils/security/rate-limit';
import { INNER_CIRCLE_PATH } from '@/core/config/story-builder';
import { INNER_CIRCLE_SESSION_COOKIE, sessionSignup } from '@/core/services/inner-circle-session';
import { issueToken } from '@/core/services/story-builder-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const go = (request: Request, path: string) => {
  const response = NextResponse.redirect(new URL(path, request.url), 303);
  response.headers.set('Cache-Control', 'no-store');
  return response;
};

/**
 * "Get the latest version" (change request, section 02). A browser that signed up here gets a fresh
 * personal download link and goes straight to the ZIP; any other browser goes to the sign-up form,
 * which starts the download once the sign-up is saved.
 */
export async function GET(request: Request) {
  if (!checkRateLimit(`story-kit-latest:${getClientIp(request)}`, { max: 20, windowMs: 60_000 }).allowed) {
    // A link, not an API call: send people to a page they can read and retry from.
    return go(request, `${INNER_CIRCLE_PATH}/link-expired?r=unavailable`);
  }
  if (!hasSupabaseAdminEnv()) return go(request, `${INNER_CIRCLE_PATH}/link-expired?r=unavailable`);
  try {
    const db = createAdminClient();
    const person = await sessionSignup(db, (await cookies()).get(INNER_CIRCLE_SESSION_COOKIE)?.value);
    if (!person) return go(request, `${INNER_CIRCLE_PATH}?next=download#get-kit`);
    const token = await issueToken(db, person.id, 'download');
    return go(request, `/api/story-builder/download?t=${token}`);
  } catch (error) {
    console.error('Latest kit download failed:', error instanceof Error ? error.message : error);
    return go(request, `${INNER_CIRCLE_PATH}/link-expired?r=unavailable`);
  }
}
