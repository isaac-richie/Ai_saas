import { createHash, randomBytes, randomInt } from "node:crypto"
import {
  DOWNLOAD_LINK_DAYS, DOWNLOAD_LINK_MAX_USES, INNER_CIRCLE_PATH, LINK_SAFETY_NOTICE, STATUS_NOTICE,
  STORY_BUILDER_KIT, STORY_BUILDER_SUPPORT_EMAIL,
} from "@/core/config/story-builder"

/**
 * The Story Builder sign-up rules: tokens, referral checks, download limits and the leaderboard.
 * No database or network here, so every rule can be tested; the routes do the reading and writing.
 */

// ── Tokens and codes ─────────────────────────────────────────────────────────

export type TokenPurpose = "confirm" | "download" | "account"

/** A long random token for a link. Only its hash is stored, so a database leak can't be replayed. */
export function newToken(): string {
  return randomBytes(24).toString("base64url")
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex")
}

/** Tokens in links are 32 URL-safe characters; anything else is rejected before a lookup. */
export function isWellFormedToken(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{32}$/.test(value)
}

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"

/** Referral codes from a secure random source (10 characters: about 50 bits, not guessable). */
export function newReferralCode(length = 10): string {
  let out = ""
  for (let i = 0; i < length; i += 1) out += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]
  return out
}

export function normalizeReferralCode(value: unknown): string | null {
  if (typeof value !== "string") return null
  const code = value.trim().toUpperCase()
  return /^[A-Z0-9]{4,32}$/.test(code) ? code : null
}

// ── Email identity ───────────────────────────────────────────────────────────

const DOT_INSENSITIVE = new Set(["gmail.com", "googlemail.com"])

/**
 * One address per mailbox: lower case, "+tag" removed, and for Gmail the dots too. Used only to
 * spot the same person signing up twice; we still email the address exactly as given.
 */
export function canonicalEmail(email: string): string {
  const [rawLocal, rawDomain] = email.trim().toLowerCase().split("@")
  if (!rawLocal || !rawDomain) return email.trim().toLowerCase()
  const domain = rawDomain === "googlemail.com" ? "gmail.com" : rawDomain
  let local = rawLocal.split("+")[0]
  if (DOT_INSENSITIVE.has(domain)) local = local.replace(/\./g, "")
  return `${local}@${domain}`
}

/** Throwaway inbox services: sign-ups are kept, but they never count as referrals. */
const DISPOSABLE_DOMAINS = new Set([
  "mailinator.com", "guerrillamail.com", "guerrillamail.net", "sharklasers.com", "10minutemail.com", "tempmail.com",
  "temp-mail.org", "yopmail.com", "trashmail.com", "getnada.com", "dispostable.com", "maildrop.cc", "fakeinbox.com",
  "throwawaymail.com", "mintemail.com", "mohmal.com", "emailondeck.com", "tempinbox.com", "burnermail.io", "moakt.com",
])

export function isDisposableEmail(email: string): boolean {
  const domain = email.trim().toLowerCase().split("@")[1] || ""
  return DISPOSABLE_DOMAINS.has(domain)
}

// ── Referrals ────────────────────────────────────────────────────────────────

export type ReferralDecision =
  | { count: true; flags: string[] }
  | { count: false; reason: "no_referrer" | "unknown_code" | "self_referral" | "repeat_person" | "disposable_email" | "already_counted" }

/**
 * Whether a newly confirmed sign-up counts for the person whose link they used. A referral counts
 * only once, for a real new person who confirmed their email (brief, section 8). Anything worth a
 * second look, such as the same network as the referrer, is counted but flagged for the audit.
 */
export function decideReferral(input: {
  referredByCode: string | null
  referrer: { id: string; canonicalEmail: string; ipAddress: string | null } | null
  person: { id: string; canonicalEmail: string; email: string; ipAddress: string | null }
  /** Other sign-ups with the same canonical email (aliases of this mailbox). */
  sameMailboxCount: number
  alreadyCounted: boolean
}): ReferralDecision {
  if (!input.referredByCode) return { count: false, reason: "no_referrer" }
  if (input.alreadyCounted) return { count: false, reason: "already_counted" }
  if (!input.referrer) return { count: false, reason: "unknown_code" }
  if (input.referrer.id === input.person.id || input.referrer.canonicalEmail === input.person.canonicalEmail) {
    return { count: false, reason: "self_referral" }
  }
  if (input.sameMailboxCount > 0) return { count: false, reason: "repeat_person" }
  if (isDisposableEmail(input.person.email)) return { count: false, reason: "disposable_email" }
  const flags: string[] = []
  if (input.person.ipAddress && input.person.ipAddress === input.referrer.ipAddress) flags.push("same_network_as_referrer")
  return { count: true, flags }
}

export type LeaderboardEntry = { id: string; name: string; referrals: number; lastReferralAt: string | null }

/** Most valid referrals first; on a tie, whoever reached that number first (REFERRAL_RULES.tieBreak). */
export function rankLeaderboard<T extends LeaderboardEntry>(entries: T[]): (T & { rank: number })[] {
  const sorted = entries
    .filter((entry) => entry.referrals > 0)
    .sort((a, b) =>
      b.referrals - a.referrals
      || (a.lastReferralAt ? Date.parse(a.lastReferralAt) : Infinity) - (b.lastReferralAt ? Date.parse(b.lastReferralAt) : Infinity)
      || a.id.localeCompare(b.id))
  return sorted.map((entry, index) => ({ ...entry, rank: index + 1 }))
}

/** Public leaderboard names: first letter only, so nobody's name or email is published. */
export function maskName(name: string | null | undefined): string {
  const letter = (name || "").trim().replace(/^@/, "").charAt(0).toUpperCase()
  return letter ? `${letter}•••` : "Member"
}

// ── Download links ───────────────────────────────────────────────────────────

export type DownloadCheck = { ok: true } | { ok: false; reason: "expired" | "used_up" | "wrong_kind" }

/** A download link works for 7 days or 3 downloads, whichever comes first (brief, section 7). */
export function checkDownloadToken(token: { purpose: string; expiresAt: string; uses: number; maxUses: number | null }, now = Date.now()): DownloadCheck {
  if (token.purpose !== "download") return { ok: false, reason: "wrong_kind" }
  if (Date.parse(token.expiresAt) <= now) return { ok: false, reason: "expired" }
  if (token.maxUses != null && token.uses >= token.maxUses) return { ok: false, reason: "used_up" }
  return { ok: true }
}

export function tokenExpiry(purpose: TokenPurpose, now = Date.now()): { expiresAt: string; maxUses: number | null } {
  if (purpose === "download") return { expiresAt: new Date(now + DOWNLOAD_LINK_DAYS * 86_400_000).toISOString(), maxUses: DOWNLOAD_LINK_MAX_USES }
  if (purpose === "confirm") return { expiresAt: new Date(now + 30 * 86_400_000).toISOString(), maxUses: null }
  // Account links (my referrals, unsubscribe) live as long as the sign-up.
  return { expiresAt: new Date(now + 3650 * 86_400_000).toISOString(), maxUses: null }
}

// ── Consent ──────────────────────────────────────────────────────────────────

export type ConsentKind = "terms" | "licence" | "newsletter"

/** One record per choice, kept separately (brief, section 4). Downloading never adds the newsletter. */
export function consentRecords(input: { terms: boolean; licence: boolean; newsletter: boolean; wordingVersion: string; sourcePage: string }) {
  return (["terms", "licence", "newsletter"] as const).map((kind) => ({
    kind,
    granted: input[kind],
    wording_version: input.wordingVersion,
    source_page: input.sourcePage,
  }))
}

// ── Links and emails ─────────────────────────────────────────────────────────

export function innerCircleLinks(base: string, parts: { referralCode: string; downloadToken?: string | null; confirmToken?: string | null; accountToken?: string | null }) {
  const origin = base.replace(/\/+$/, "")
  return {
    referral: `${origin}${INNER_CIRCLE_PATH}?ref=${parts.referralCode}`,
    download: parts.downloadToken ? `${origin}/api/story-builder/download?t=${parts.downloadToken}` : null,
    confirm: parts.confirmToken ? `${origin}${INNER_CIRCLE_PATH}/confirm?t=${parts.confirmToken}` : null,
    referrals: parts.accountToken ? `${origin}${INNER_CIRCLE_PATH}/referrals?t=${parts.accountToken}` : null,
    unsubscribe: parts.accountToken ? `${origin}${INNER_CIRCLE_PATH}/unsubscribe?t=${parts.accountToken}` : null,
    /** For the List-Unsubscribe header: mail apps POST here for one-click unsubscribe. */
    unsubscribeOneClick: parts.accountToken ? `${origin}/api/inner-circle/unsubscribe?t=${parts.accountToken}` : null,
    guide: `${origin}${INNER_CIRCLE_PATH}/story-builder`,
    rules: `${origin}${INNER_CIRCLE_PATH}/rules`,
  }
}

type Links = ReturnType<typeof innerCircleLinks>

/** The confirmation email: referral link, download link and guide (brief, sections 3 and 5). */
export function signupEmail(input: { firstName: string; links: Links; newsletter: boolean; kitAvailable: boolean }) {
  const { links } = input
  const lines = [
    `Hi ${input.firstName},`,
    "",
    "Thank you, you're signed up to the Inner Circle.",
    "",
    "Please confirm your email so your sign-up (and any referral that brought you here) counts:",
    links.confirm ?? "",
    "",
    "Your referral link (copy it and share it with friends):",
    links.referral,
    "",
    "Every person who joins through your link and confirms their email moves you up our referral leaderboard. The person with the most referrals will be given beta access. Full rules:",
    links.rules,
    ...(links.referrals ? ["", "See your referrals and rank:", links.referrals] : []),
    "",
    ...(input.kitAvailable && links.download
      ? [`Your Story Builder starter kit v${STORY_BUILDER_KIT.version} (this link works for ${DOWNLOAD_LINK_DAYS} days or ${DOWNLOAD_LINK_MAX_USES} downloads):`, links.download, ""]
      : []),
    "Install guide:",
    links.guide,
    "",
    "The kit is a free starter. It is not beta access and it does not generate video.",
    STATUS_NOTICE,
    LINK_SAFETY_NOTICE,
    ...(STORY_BUILDER_SUPPORT_EMAIL ? ["", `Questions: ${STORY_BUILDER_SUPPORT_EMAIL}`] : []),
    "",
    input.newsletter && links.unsubscribe
      ? `You asked for Visiowave news by email. Unsubscribe at any time: ${links.unsubscribe}`
      : "You are not on our mailing list. This is a one-off email about your sign-up.",
    "",
    "Visiowave Studios",
  ]
  return { subject: "Your Inner Circle referral link and Story Builder kit", text: lines.join("\n") }
}

/** "Find my referral link": sent only to the address entered, never shown on screen. */
export function findMyLinkEmail(input: { firstName: string; links: Links; kitAvailable: boolean }) {
  const { links } = input
  const lines = [
    `Hi ${input.firstName},`,
    "",
    "Here is your Inner Circle referral link, as you asked:",
    links.referral,
    ...(links.confirm ? ["", "You haven't confirmed your email yet. Confirm it here so your referrals count:", links.confirm] : []),
    ...(links.referrals ? ["", "See your referrals and rank:", links.referrals] : []),
    ...(input.kitAvailable && links.download
      ? ["", `A new Story Builder download link (works for ${DOWNLOAD_LINK_DAYS} days or ${DOWNLOAD_LINK_MAX_USES} downloads):`, links.download]
      : []),
    "",
    "If you didn't ask for this, you can ignore this email.",
    STATUS_NOTICE,
    LINK_SAFETY_NOTICE,
    "",
    "Visiowave Studios",
  ]
  return { subject: "Your Inner Circle referral link", text: lines.join("\n") }
}
