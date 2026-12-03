/**
 * Beta allowance: each beta account has a balance of generation units (one unit is up to
 * 10 seconds of video) and a cap on video generations per UTC day. The database enforces both
 * (migration 0061); this file holds the wording and the arithmetic the app shows.
 */

export type QuotaDenialReason = "paused" | "daily_limit" | "beta_balance" | "plan_limit"

export type BetaSettings = {
  startingUnits: number
  /** Video generations per UTC day; null means no daily cap. */
  dailyGenerationCap: number | null
  generationPaused: boolean
}

export type BetaBalance = {
  bonusUnits: number
  unitsUsed: number
  unlimited: boolean
  todayCount: number
}

export const DEFAULT_BETA_SETTINGS: BetaSettings = { startingUnits: 8, dailyGenerationCap: 3, generationPaused: false }

export const DAILY_LIMIT_MESSAGE = "Daily beta generation limit reached. Resets at midnight UTC."
export const PAUSED_MESSAGE = "Generation is paused for a short while. Nothing was charged. Please try again later."

const REASONS: readonly QuotaDenialReason[] = ["paused", "daily_limit", "beta_balance", "plan_limit"]

export function parseDenialReason(value: unknown): QuotaDenialReason | null {
  return typeof value === "string" && (REASONS as readonly string[]).includes(value) ? (value as QuotaDenialReason) : null
}

/** Units this person may still spend. Never negative. */
export function unitsLeft(settings: BetaSettings, balance: Pick<BetaBalance, "bonusUnits" | "unitsUsed">): number {
  return Math.max(0, settings.startingUnits + balance.bonusUnits - balance.unitsUsed)
}

/** Total units this person has been given (starting balance plus top-ups). */
export function unitsGiven(settings: BetaSettings, balance: Pick<BetaBalance, "bonusUnits">): number {
  return Math.max(0, settings.startingUnits + balance.bonusUnits)
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`

/** What a person sees when a generation is refused. `feature` names the tool for older plan limits. */
export function quotaDeniedMessage(input: {
  reason: QuotaDenialReason | null
  featureName: string
  usedCount: number
  maxCount: number | null
  remaining: number | null
  units: number
}): string {
  const { reason, featureName, usedCount, maxCount, remaining, units } = input
  if (reason === "paused") return PAUSED_MESSAGE
  if (reason === "daily_limit") return DAILY_LIMIT_MESSAGE
  const short = remaining != null && remaining > 0 && remaining < units
  if (reason === "beta_balance") {
    return short
      ? `This needs ${plural(units, "beta generation")} and you have ${remaining} left. Choose a shorter length.`
      : "You've used all your beta generations. Ask the Visiowave team if you need more."
  }
  if (maxCount == null) return `Unable to reserve your ${featureName} generations right now. Please try again.`
  return short
    ? `This clip uses ${units} ${featureName} generations and you have ${remaining} left. Choose a shorter length.`
    : `You've used all your ${featureName} generations (${usedCount}/${maxCount}).`
}

/** Reads the settings form an admin submits. Returns null when a value is out of range. */
export function parseBetaSettingsForm(form: { startingUnits: unknown; dailyGenerationCap: unknown }): Pick<BetaSettings, "startingUnits" | "dailyGenerationCap"> | null {
  const whole = (value: unknown) => {
    const text = String(value ?? "").trim()
    if (!/^\d{1,4}$/.test(text)) return null
    const n = Number(text)
    return n <= 1000 ? n : null
  }
  const startingUnits = whole(form.startingUnits)
  if (startingUnits == null) return null
  const capText = String(form.dailyGenerationCap ?? "").trim()
  // An empty daily cap means no cap.
  const dailyGenerationCap = capText === "" ? null : whole(capText)
  if (capText !== "" && dailyGenerationCap == null) return null
  return { startingUnits, dailyGenerationCap }
}

/** Units an admin adds (or, when negative, takes back) in one go. */
export function parseTopUp(value: unknown): number | null {
  const text = String(value ?? "").trim()
  if (!/^-?\d{1,4}$/.test(text)) return null
  const n = Number(text)
  return n !== 0 && Math.abs(n) <= 1000 ? n : null
}
