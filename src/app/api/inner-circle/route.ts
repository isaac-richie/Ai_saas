import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createAdminClient, hasSupabaseAdminEnv } from '@/infrastructure/supabase/admin';
import { checkRateLimit, getClientIp } from '@/core/utils/security/rate-limit';
import { getAppBaseUrl } from '@/core/utils/app-url';
import { hasEmailEnv, sendEmail } from '@/infrastructure/email/resend';
import { AI_TOOLS, CONSENT_WORDING_VERSION, INNER_CIRCLE_PATH, WELCOME_BACK_MESSAGE } from '@/core/config/story-builder';
import {
  canonicalEmail, consentRecords, innerCircleLinks, newReferralCode, normalizeReferralCode, signupEmail,
} from '@/core/services/story-builder';
import { issueToken, kitAvailable } from '@/core/services/story-builder-store';
import { hasBetaInterest, INNER_CIRCLE_SESSION_COOKIE, sessionCookie, sessionSignup } from '@/core/services/inner-circle-session';

export const runtime = 'nodejs';

/** The Story Builder sign-up form (developer brief, section 4). */
/** Only the fields people fill in explain themselves; anything else gets the generic message. */
const FIELDS_WITH_OWN_MESSAGE = new Set(['firstName', 'email', 'aiTool', 'acceptTerms', 'acceptLicence']);
const CHECK_THE_FORM = 'Something in the form was not sent correctly. Please check it and try again.';

const payloadSchema = z.object({
  firstName: z.string({ error: 'Enter your first name.' }).trim().min(1, 'Enter your first name.').max(80, 'Keep your first name under 80 characters.'),
  email: z.string({ error: 'Enter a valid email address.' }).trim().email('Enter a valid email address.').max(160, 'Keep your email address under 160 characters.'),
  aiTool: z.enum(AI_TOOLS.map((tool) => tool.id) as [string, ...string[]], { message: 'Choose an AI tool from the list.' }).nullable().optional(),
  acceptTerms: z.literal(true, { message: 'Please accept the Terms and Privacy Policy.' }),
  acceptLicence: z.literal(true, { message: 'Please accept the Story Builder licence.' }),
  newsletter: z.boolean().optional().default(false),
  // Interest only: asking never grants beta access.
  betaInterest: z.boolean().optional().default(false),
  referredByCode: z.string().max(64).nullable().optional(),
  // Honeypot: people never see this field, so anything in it is a bot.
  website: z.string().max(200).optional().default(''),
});

async function uniqueReferralCode(db: ReturnType<typeof createAdminClient>): Promise<string> {
  for (let tries = 0; tries < 6; tries += 1) {
    const candidate = newReferralCode();
    const { data } = await db.from('inner_circle_waitlist').select('id').eq('referral_code', candidate).maybeSingle();
    if (!data) return candidate;
  }
  throw new Error('Could not make a unique referral code.');
}

/** Optional real-time lead alert (Zapier, Make or a Google Apps Script URL). */
async function notifyWebhook(lead: Record<string, unknown>) {
  const url = process.env.INNER_CIRCLE_WEBHOOK_URL;
  if (!url) return;
  await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(lead),
    signal: AbortSignal.timeout(5000),
  });
}

/**
 * Records "consider me for beta access" (migration 0063). Kept apart from the sign-up itself so a
 * database without those columns still signs people up; a failure here is only logged.
 * The first time counts: a repeat tick never moves beta_interest_at.
 */
async function recordBetaInterest(db: ReturnType<typeof createAdminClient>, id: string) {
  const { error } = await db.from('inner_circle_waitlist')
    .update({ beta_interest: true, beta_interest_at: new Date().toISOString() })
    .eq('id', id)
    .eq('beta_interest', false);
  if (error) console.warn('Inner Circle beta interest not saved:', error.message);
}

/**
 * What an address that is already signed up sees. An email address alone is not proof of who is
 * asking, so the referral link is never shown here; the free kit is (change request, sections 03-04).
 */
const ALREADY_SIGNED_UP_MESSAGE = 'You can download the free starter kit below. Referral link recovery is currently unavailable.';
const alreadySignedUp = (downloadUrl: string | null) => ({ ok: true, isNew: false, message: ALREADY_SIGNED_UP_MESSAGE, downloadUrl });

export async function POST(request: Request) {
  try {
    const ip = getClientIp(request);
    const throttle = checkRateLimit(`inner-circle:${ip}`, { max: 5, windowMs: 60_000 });
    if (!throttle.allowed) {
      return NextResponse.json(
        { error: 'Too many requests. Please wait a moment and try again.' },
        { status: 429, headers: { 'X-RateLimit-Reset': String(throttle.resetAt) } },
      );
    }

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ error: CHECK_THE_FORM }, { status: 400 });
    }
    const parsed = payloadSchema.safeParse(body);
    if (!parsed.success) {
      // Never pass the validator's own wording ("Invalid input: expected…") to people.
      const issue = parsed.error.issues[0];
      const field = String(issue?.path[0] ?? '');
      return NextResponse.json({ error: FIELDS_WITH_OWN_MESSAGE.has(field) && issue?.message ? issue.message : CHECK_THE_FORM }, { status: 400 });
    }
    const input = parsed.data;
    // A bot filled the hidden field: answer as if it worked and store nothing.
    if (input.website.trim()) return NextResponse.json({ ok: true, isNew: true, referralCode: null, downloadUrl: null });

    if (!hasSupabaseAdminEnv()) {
      return NextResponse.json({ error: 'Inner Circle is not configured for this deployment yet.' }, { status: 503 });
    }

    const db = createAdminClient();
    const email = input.email.toLowerCase();
    const firstName = input.firstName.replace(/\s+/g, ' ');
    const ipAddress = ip === 'unknown' ? null : ip;
    const base = getAppBaseUrl();
    const hasKit = await kitAvailable(db);
    // The download link is always issued: if the ZIP is missing, the download route shows a clear
    // "not available" page instead of a dead button, and the link is not used up.
    const downloadLink = async (waitlistId: string) => innerCircleLinks(base, { referralCode: '', downloadToken: await issueToken(db, waitlistId, 'download') }).download;

    const { data: existing, error: existingError } = await db.from('inner_circle_waitlist')
      .select('id, newsletter_opt_in, referral_code')
      .eq('email', email)
      .maybeSingle();
    if (existingError) throw new Error(existingError.message);

    if (existing) {
      // Same address again: record only new opt-ins. The email address alone never unlocks the referral link.
      if (input.newsletter && !existing.newsletter_opt_in) {
        await db.from('inner_circle_waitlist').update({ newsletter_opt_in: true }).eq('id', existing.id);
        await db.from('inner_circle_consents').insert({
          waitlist_id: existing.id, kind: 'newsletter', granted: true,
          wording_version: CONSENT_WORDING_VERSION, source_page: INNER_CIRCLE_PATH, ip_address: ipAddress,
        });
      }
      if (input.betaInterest) await recordBetaInterest(db, existing.id);
      // The browser that signed up (its HttpOnly cookie) gets its referral link back; anyone else
      // who only knows the email address gets the free kit and nothing private.
      const session = await sessionSignup(db, (await cookies()).get(INNER_CIRCLE_SESSION_COOKIE)?.value);
      if (session?.id === existing.id) {
        return NextResponse.json({
          ok: true, isNew: false, authorised: true, message: WELCOME_BACK_MESSAGE,
          // Their own browser: say so if they asked for the beta before, not only on this visit.
          betaInterest: input.betaInterest || await hasBetaInterest(db, existing.id),
          referralUrl: innerCircleLinks(base, { referralCode: existing.referral_code }).referral,
          downloadUrl: await downloadLink(existing.id),
        });
      }
      return NextResponse.json(alreadySignedUp(await downloadLink(existing.id)));
    }

    const referralCode = await uniqueReferralCode(db);
    const referredByCode = normalizeReferralCode(input.referredByCode);
    const { data: created, error: insertError } = await db.from('inner_circle_waitlist').insert({
      full_name: firstName,
      first_name: firstName,
      email,
      canonical_email: canonicalEmail(email),
      ai_tool: input.aiTool ?? null,
      newsletter_opt_in: input.newsletter,
      source_page: INNER_CIRCLE_PATH,
      ip_address: ipAddress,
      cohort: 'Story Builder',
      status: 'pending',
      referral_code: referralCode,
      // Recorded now, counted only when this person confirms their email (brief, section 8).
      referred_by_code: referredByCode,
    }).select('id').single();
    if (insertError || !created) {
      // Two submits at once for a new address: the second hits the unique email.
      if (insertError?.code === '23505') {
        const { data: twin } = await db.from('inner_circle_waitlist').select('id').eq('email', email).maybeSingle();
        return NextResponse.json(alreadySignedUp(twin ? await downloadLink(twin.id) : null));
      }
      throw new Error(insertError?.message || 'Insert failed');
    }
    if (input.betaInterest) await recordBetaInterest(db, created.id);

    const consents = consentRecords({
      terms: input.acceptTerms, licence: input.acceptLicence, newsletter: input.newsletter,
      wordingVersion: CONSENT_WORDING_VERSION, sourcePage: INNER_CIRCLE_PATH,
    }).map((record) => ({ ...record, waitlist_id: created.id, ip_address: ipAddress }));
    const { error: consentError } = await db.from('inner_circle_consents').insert(consents);
    if (consentError) {
      // Without a consent record the sign-up can't stand: remove it so the person can try again.
      await db.from('inner_circle_waitlist').delete().eq('id', created.id);
      throw new Error(consentError.message);
    }

    const [downloadToken, confirmToken, accountToken] = await Promise.all([
      issueToken(db, created.id, 'download'),
      issueToken(db, created.id, 'confirm'),
      issueToken(db, created.id, 'account'),
    ]);
    const links = innerCircleLinks(base, { referralCode, downloadToken, confirmToken, accountToken });

    // The email and lead alert never block a sign-up; they finish before the response so the
    // serverless function isn't frozen mid-request.
    const followUps = await Promise.allSettled([
      hasEmailEnv()
        ? sendEmail({
          to: email,
          ...signupEmail({ firstName, links, newsletter: input.newsletter, kitAvailable: hasKit }),
          unsubscribeUrl: input.newsletter ? links.unsubscribeOneClick : null,
        })
        : Promise.resolve(),
      notifyWebhook({
        email, first_name: firstName, ai_tool: input.aiTool ?? null, newsletter: input.newsletter, beta_interest: input.betaInterest,
        referred_by_code: referredByCode, cohort: 'Story Builder', is_new: true, created_at: new Date().toISOString(),
      }),
    ]);
    for (const outcome of followUps) {
      if (outcome.status === 'rejected') console.warn('Inner Circle follow-up failed:', outcome.reason instanceof Error ? outcome.reason.message : outcome.reason);
    }

    const response = NextResponse.json({
      ok: true,
      isNew: true,
      referralCode,
      referralUrl: links.referral,
      downloadUrl: links.download,
      emailSent: hasEmailEnv() && followUps[0].status === 'fulfilled',
    });
    // Remembers this browser so a refresh or a later visit restores the referral link (section 05).
    response.cookies.set(sessionCookie(accountToken));
    return response;
  } catch (error) {
    console.error('Inner Circle sign-up failed:', error instanceof Error ? error.message : error);
    return NextResponse.json({ error: 'Could not sign you up right now. Please try again.' }, { status: 500 });
  }
}
