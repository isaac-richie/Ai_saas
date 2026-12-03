import { createAdminClient } from "@/infrastructure/supabase/admin"
import { CONSENT_WORDING_VERSION, INNER_CIRCLE_PATH, STORY_BUILDER_KIT } from "@/core/config/story-builder"
import { hasEmailEnv, sendEmail } from "@/infrastructure/email/resend"
import {
  canonicalEmail, decideReferral, findMyLinkEmail, hashToken, innerCircleLinks, newToken, tokenExpiry, type TokenPurpose,
} from "@/core/services/story-builder"

/** Server-only reads and writes for the Story Builder sign-up. Every call uses the service role. */

type Admin = ReturnType<typeof createAdminClient>

export type Signup = {
  id: string
  email: string
  first_name: string | null
  full_name: string
  referral_code: string
  referred_by_code: string | null
  canonical_email: string | null
  email_confirmed_at: string | null
  newsletter_opt_in: boolean
  ip_address: string | null
  referral_count: number
}

export const SIGNUP_COLUMNS = "id, email, first_name, full_name, referral_code, referred_by_code, canonical_email, email_confirmed_at, newsletter_opt_in, ip_address, referral_count"

/** Makes a link token and stores only its hash. Returns the token to put in the link. */
export async function issueToken(db: Admin, waitlistId: string, purpose: TokenPurpose): Promise<string> {
  const token = newToken()
  const { expiresAt, maxUses } = tokenExpiry(purpose)
  const { error } = await db.from("inner_circle_tokens").insert({
    waitlist_id: waitlistId,
    purpose,
    token_hash: hashToken(token),
    expires_at: expiresAt,
    max_uses: maxUses,
    kit_version: purpose === "download" ? STORY_BUILDER_KIT.version : null,
  })
  if (error) throw new Error(`Could not save a ${purpose} link: ${error.message}`)
  return token
}

/** The sign-up a non-expired token belongs to, for confirm and account links. */
export async function findByToken(db: Admin, token: string, purpose: TokenPurpose): Promise<Signup | null> {
  const { data: row } = await db.from("inner_circle_tokens")
    .select("waitlist_id, expires_at")
    .eq("token_hash", hashToken(token))
    .eq("purpose", purpose)
    .maybeSingle()
  if (!row || Date.parse(row.expires_at) <= Date.now()) return null
  const { data } = await db.from("inner_circle_waitlist").select(SIGNUP_COLUMNS).eq("id", row.waitlist_id).maybeSingle()
  return (data as Signup | null) ?? null
}

/** The kit is downloadable only once the ZIP is in private storage. */
export async function kitAvailable(db: Admin): Promise<boolean> {
  try {
    const { data, error } = await db.storage.from(STORY_BUILDER_KIT.storageBucket).list("", { search: STORY_BUILDER_KIT.storagePath })
    return !error && Boolean(data?.some((file) => file.name === STORY_BUILDER_KIT.storagePath))
  } catch {
    return false
  }
}

/**
 * Confirms a sign-up's email, then decides (once) whether it counts as a referral and records why.
 * Returns whether this call was the one that confirmed it.
 */
export async function confirmSignup(db: Admin, person: Signup): Promise<{ confirmedNow: boolean; counted: boolean }> {
  const { data: updated } = await db.from("inner_circle_waitlist")
    .update({ email_confirmed_at: new Date().toISOString() })
    .eq("id", person.id)
    .is("email_confirmed_at", null)
    .select("id")
  const confirmedNow = (updated?.length ?? 0) > 0
  if (!confirmedNow || !person.referred_by_code) return { confirmedNow, counted: false }

  const canonical = person.canonical_email || canonicalEmail(person.email)
  const [{ data: referrer }, { count: sameMailbox }, { count: counted }] = await Promise.all([
    db.from("inner_circle_waitlist").select("id, email, canonical_email, ip_address").eq("referral_code", person.referred_by_code).maybeSingle(),
    db.from("inner_circle_waitlist").select("id", { count: "exact", head: true }).eq("canonical_email", canonical).neq("id", person.id),
    db.from("inner_circle_referral_events").select("id", { count: "exact", head: true }).eq("referred_id", person.id).eq("outcome", "counted"),
  ])
  const decision = decideReferral({
    referredByCode: person.referred_by_code,
    referrer: referrer ? { id: referrer.id, canonicalEmail: referrer.canonical_email || canonicalEmail(referrer.email), ipAddress: referrer.ip_address } : null,
    person: { id: person.id, canonicalEmail: canonical, email: person.email, ipAddress: person.ip_address },
    sameMailboxCount: sameMailbox ?? 0,
    alreadyCounted: (counted ?? 0) > 0,
  })
  if (decision.count && referrer) {
    const { data } = await db.rpc("count_inner_circle_referral", {
      p_referrer_id: referrer.id, p_referred_id: person.id, p_code: person.referred_by_code, p_flags: decision.flags,
    })
    return { confirmedNow, counted: data === true }
  }
  await db.from("inner_circle_referral_events").insert({
    referrer_code: person.referred_by_code,
    referrer_id: referrer?.id ?? null,
    referred_id: person.id,
    outcome: "not_counted",
    reason: decision.count ? "unknown_code" : decision.reason,
  })
  return { confirmedNow, counted: false }
}

/** A person's referral count and rank (null rank with no referrals yet). Same order as the leaderboard. */
export async function referralStanding(db: Admin, person: Pick<Signup, "id" | "referral_count">) {
  if (!person.referral_count) return { referrals: 0, rank: null as number | null }
  const { data: me } = await db.from("inner_circle_waitlist").select("last_referral_at").eq("id", person.id).maybeSingle()
  const [{ count: more }, { count: tiedEarlier }] = await Promise.all([
    db.from("inner_circle_waitlist").select("id", { count: "exact", head: true }).gt("referral_count", person.referral_count),
    me?.last_referral_at
      ? db.from("inner_circle_waitlist").select("id", { count: "exact", head: true })
        .eq("referral_count", person.referral_count).lt("last_referral_at", me.last_referral_at)
      : Promise.resolve({ count: 0 }),
  ])
  return { referrals: person.referral_count, rank: (more ?? 0) + (tiedEarlier ?? 0) + 1 }
}

/**
 * "Find my referral link" and repeat sign-ups: emails the person their links (with a fresh
 * download link and, if still unconfirmed, a confirm link). Nothing is ever shown on screen.
 */
export async function emailExistingLinks(
  db: Admin,
  person: Pick<Signup, "id" | "email" | "first_name" | "full_name" | "referral_code" | "email_confirmed_at" | "newsletter_opt_in">,
  base: string,
): Promise<void> {
  if (!hasEmailEnv()) return
  const hasKit = await kitAvailable(db)
  const [downloadToken, confirmToken, accountToken] = await Promise.all([
    hasKit ? issueToken(db, person.id, "download") : Promise.resolve(null),
    person.email_confirmed_at ? Promise.resolve(null) : issueToken(db, person.id, "confirm"),
    issueToken(db, person.id, "account"),
  ])
  const links = innerCircleLinks(base, { referralCode: person.referral_code, downloadToken, confirmToken, accountToken })
  const message = findMyLinkEmail({ firstName: person.first_name || person.full_name, links, kitAvailable: hasKit })
  await sendEmail({ to: person.email, ...message, unsubscribeUrl: person.newsletter_opt_in ? links.unsubscribeOneClick : null })
}

/** Takes someone off the mailing list and records it as a new consent row (the old ones stay). */
export async function unsubscribe(db: Admin, person: Pick<Signup, "id" | "newsletter_opt_in">, ipAddress: string | null): Promise<void> {
  if (!person.newsletter_opt_in) return
  const { error } = await db.from("inner_circle_waitlist").update({ newsletter_opt_in: false }).eq("id", person.id)
  if (error) throw new Error(error.message)
  await db.from("inner_circle_consents").insert({
    waitlist_id: person.id, kind: "newsletter", granted: false,
    wording_version: CONSENT_WORDING_VERSION, source_page: `${INNER_CIRCLE_PATH}/unsubscribe`, ip_address: ipAddress,
  })
}
