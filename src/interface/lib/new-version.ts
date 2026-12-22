/** How often an open tab asks, and the least time between two checks however often it is revisited. */
export const CHECK_EVERY_MS = 5 * 60_000
const CHECK_GAP_MS = 60_000
/** Closing the message quiets it for this long. */
const REMIND_AFTER_MS = 60 * 60_000

/** Decides when an open tab should say that a newer version is live. */
export class VersionWatch {
  private checkedAt = -Infinity
  private quietUntil = -Infinity
  private asking = false

  constructor(private mine: string, private ask: () => Promise<string>, private now = () => Date.now()) {}

  /** True when the message should be on screen. Any doubt (offline, an odd answer) means no. */
  async check(): Promise<boolean> {
    if (!this.mine || this.asking || this.now() < this.quietUntil || this.now() - this.checkedAt < CHECK_GAP_MS) return false
    this.asking = true
    this.checkedAt = this.now()
    try {
      const live = await this.ask()
      return Boolean(live) && live !== this.mine && this.now() >= this.quietUntil
    } catch {
      return false
    } finally {
      this.asking = false
    }
  }

  dismissed() { this.quietUntil = this.now() + REMIND_AFTER_MS }
}

export async function liveBuild(): Promise<string> {
  const response = await fetch("/api/version", { cache: "no-store", signal: AbortSignal.timeout(8_000) })
  if (!response.ok) return ""
  const body = await response.json()
  return typeof body?.build === "string" ? body.build : ""
}
