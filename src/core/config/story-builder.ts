/**
 * The free Story Builder starter kit offered on the Inner Circle page (developer brief, 2 Dec 2026).
 * Everything Ronald still has to supply is here, marked "From Ronald". Until a value is filled in,
 * the page leaves that part out rather than showing a placeholder.
 */

/** Shown to a returning person whose browser holds their sign-up cookie (change request, section 03). */
export const WELCOME_BACK_MESSAGE = "Your starter kit is ready. Download the latest version or copy your referral link below."

/**
 * Downloads the current kit for a browser that signed up here (a fresh personal link each click);
 * any other browser is sent to the sign-up form and returned to the download after it.
 */
export const LATEST_KIT_PATH = "/api/story-builder/latest"

export const STORY_BUILDER_KIT = {
  version: "2.6",
  /** Shown on the page and used as the download's file name. A new version gets a new name. */
  fileName: "visiowave-story-builder-v2.6.zip",
  /** Private Supabase Storage bucket and path. Upload the supplied ZIP here; never a public bucket. */
  storageBucket: "story-kit",
  storagePath: "visiowave-story-builder-v2.6.zip",
  releasedOn: "2026-12-05",
  changelog: [
    { version: "2.6", date: "2026-12-05", notes: "The Visiowave Story Builder helps you develop your stories, create consistent character sheets and build scenes for each shot." },
    { version: "2.5", date: "2026-12-02", notes: "The Visiowave Story Builder helps you develop your stories, create consistent character sheets and build scenes for each shot." },
  ],
  /** Older versions, shown as superseded with a link to the latest. */
  superseded: [] as { version: string; date: string }[],
}

/** From Ronald: the 2 to 3 minute install video (an embeddable YouTube, Vimeo or Loom URL). Empty hides it. */
export const STORY_BUILDER_GUIDE_VIDEO_URL = ""

/** From Ronald: support email for the install guide and emails. Empty hides it. */
export const STORY_BUILDER_SUPPORT_EMAIL = ""

/** From Ronald: each active channel. Empty hides the follow buttons (the download still works). */
export const VISIOWAVE_SOCIALS: { label: string; href: string }[] = []

/** From Ronald (and a solicitor): the referral competition's rules. Null fields show "to be confirmed". */
export const REFERRAL_RULES = {
  /** ISO date, e.g. "2027-01-31". Null until confirmed. */
  endDate: null as string | null,
  /** Plain sentence. The default is what the leaderboard actually does today. */
  tieBreak: "If two people have the same number of valid referrals, the one who reached that number first ranks higher.",
  howWinnerIsTold: "We will email the winner at the address they signed up with, within 7 days of the end date.",
  fraud: "Referrals that break these rules are removed. If we find fraud, we may disqualify the account and choose the next eligible person.",
}

/** The page everything (the kit, emails, the skill) points back to. No tracking parameters. */
export const INNER_CIRCLE_PATH = "/inner-circle"

/** Changes whenever the consent wording on the form changes, so each record says what was agreed to. */
export const CONSENT_WORDING_VERSION = "story-builder-2026-12-02"

export const DOWNLOAD_LINK_DAYS = 7
export const DOWNLOAD_LINK_MAX_USES = 3

export const AI_TOOLS = [
  { id: "chatgpt", label: "ChatGPT" },
  { id: "claude", label: "Claude" },
  { id: "other", label: "Other" },
  { id: "not_sure", label: "Not sure" },
] as const
export type AiTool = (typeof AI_TOOLS)[number]["id"]

/** Wording that must be true everywhere on this flow (brief, section 1 and 12). */
export const STATUS_NOTICE = "Visiowave Studios is not live yet, and we are still in beta. We are not taking any payments for any service at present."
export const LINK_SAFETY_NOTICE = "Please double-check all social links and emails before you interact with them. Only trust links on visiowaveai.com/inner-circle."
export const FOLLOW_PROMPT = "Please make sure you are following Visiowave Studios before downloading, so you hear about updates and new versions."

/** Shown on the sign-up message only to people who asked to be considered for the beta. It never says they are in. */
export const BETA_THANKS = [
  "Thank you for signing up for the Visiowave beta.",
  "We’ll be in touch shortly to let you know if you’ve been selected.",
] as const

/** The page a successful kit download lands on. */
export const DOWNLOAD_THANKS_PATH = "/inner-circle/downloaded"
export const DOWNLOAD_THANKS = ["Thank you for downloading Story Builder!", "Follow Visiowave Studios for more updates."] as const
