import { NextResponse } from 'next/server';
import { createAdminClient, hasSupabaseAdminEnv } from '@/infrastructure/supabase/admin';
import { checkRateLimit, getClientIp } from '@/core/utils/security/rate-limit';
import { DOWNLOAD_THANKS_PATH, STORY_BUILDER_KIT } from '@/core/config/story-builder';
import { hashToken, isWellFormedToken } from '@/core/services/story-builder';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function expired(request: Request, reason: string) {
  return NextResponse.redirect(new URL(`/inner-circle/link-expired?r=${reason}`, request.url), 303);
}

/**
 * The kit download (brief, section 7). The link is personal and works for 7 days or 3 downloads.
 * The ZIP lives in private storage; each valid use gets a one-minute signed link to it, which the
 * thank-you page opens. Failures go to the link-expired page, which offers a retry.
 */
export async function GET(request: Request) {
  const token = new URL(request.url).searchParams.get('t');
  if (!isWellFormedToken(token)) return expired(request, 'invalid');
  if (!checkRateLimit(`story-kit:${getClientIp(request)}`, { max: 20, windowMs: 60_000 }).allowed) {
    return NextResponse.json({ error: 'Too many requests. Please wait a moment and try again.' }, { status: 429 });
  }
  if (!hasSupabaseAdminEnv()) return expired(request, 'unavailable');

  try {
    const db = createAdminClient();
    // Make the file link first, so a missing kit never uses up one of the person's downloads.
    const { data: signed, error: signError } = await db.storage
      .from(STORY_BUILDER_KIT.storageBucket)
      .createSignedUrl(STORY_BUILDER_KIT.storagePath, 60, { download: STORY_BUILDER_KIT.fileName });
    if (signError || !signed?.signedUrl) return expired(request, 'unavailable');

    const { data, error } = await db.rpc('use_story_kit_download', { p_token_hash: hashToken(token) });
    const use = (Array.isArray(data) ? data[0] : data) as { ok: boolean; reason: string | null; waitlist_id: string | null; token_id: string | null; kit_version: string | null } | null;
    if (error || !use) throw new Error(error?.message || 'No answer from use_story_kit_download');
    if (!use.ok) return expired(request, use.reason === 'used_up' ? 'used_up' : use.reason === 'expired' ? 'expired' : 'invalid');

    const { data: person } = await db.from('inner_circle_waitlist').select('email').eq('id', use.waitlist_id!).maybeSingle();
    const { error: logError } = await db.from('story_kit_downloads').insert({
      waitlist_id: use.waitlist_id,
      email: person?.email ?? '',
      token_id: use.token_id,
      kit_version: use.kit_version || STORY_BUILDER_KIT.version,
    });
    if (logError) console.warn('Story kit download log failed:', logError.message);

    // The thank-you page starts the file. The signed link rides in the fragment, which browsers
    // never send to a server, so it stays out of request logs.
    const response = NextResponse.redirect(new URL(`${DOWNLOAD_THANKS_PATH}#${encodeURIComponent(signed.signedUrl)}`, request.url), 303);
    response.headers.set('Cache-Control', 'no-store');
    response.headers.set('Referrer-Policy', 'no-referrer');
    return response;
  } catch (error) {
    console.error('Story kit download failed:', error instanceof Error ? error.message : error);
    return expired(request, 'unavailable');
  }
}
