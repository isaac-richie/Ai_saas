import { isWellFormedToken } from "@/core/services/story-builder"
import { findByToken, type Signup } from "@/core/services/story-builder-store"
import { createAdminClient } from "@/infrastructure/supabase/admin"

/**
 * The browser a person signed up in keeps an HttpOnly cookie holding their private account token
 * (only its hash is stored). It restores their referral link and download on that browser. An
 * email address alone is never treated as proof of who is asking (change request, sections 03 and 05).
 */
export const INNER_CIRCLE_SESSION_COOKIE = "vw_inner_circle"
const ONE_YEAR_S = 365 * 24 * 60 * 60

export function sessionCookie(token: string) {
  return {
    name: INNER_CIRCLE_SESSION_COOKIE,
    value: token,
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge: ONE_YEAR_S,
  }
}

/** The sign-up this browser belongs to, or null for an unknown, malformed or expired cookie. */
export async function sessionSignup(db: ReturnType<typeof createAdminClient>, cookieValue: string | undefined | null): Promise<Signup | null> {
  if (!isWellFormedToken(cookieValue)) return null
  return findByToken(db, cookieValue, "account").catch(() => null)
}

/**
 * Whether this sign-up asked to be considered for the beta (migration 0063). Read on its own and
 * treated as "no" on any error, so a missing column can never break restoring a sign-up.
 */
export async function hasBetaInterest(db: ReturnType<typeof createAdminClient>, waitlistId: string): Promise<boolean> {
  try {
    const { data, error } = await db.from("inner_circle_waitlist").select("beta_interest").eq("id", waitlistId).maybeSingle()
    return !error && (data as { beta_interest?: boolean } | null)?.beta_interest === true
  } catch {
    return false
  }
}
