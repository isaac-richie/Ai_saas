// Both playback promises and microphone callbacks can outlive the UI that started them.
export class Conversation {
  private generation = 0
  private enabled = false

  get active() { return this.enabled }

  setActive(value: boolean) {
    this.enabled = value
    if (!value) this.invalidate()
  }

  invalidate() { this.generation++ }

  turn() {
    const id = ++this.generation
    return () => id === this.generation
  }

  async reply(play: () => Promise<void | boolean>, listen: () => void, unavailable?: () => void) {
    const current = this.turn()
    const heard = await play()
    if (!current() || !this.enabled) return
    if (heard === false) unavailable?.()
    else listen()
  }
}

export function endsConversation(text: string, name: string) {
  const normalize = (s: string) => s.toLowerCase().replace(/[.,!?]/g, "").trim().replace(/\s+/g, " ")
  let words = normalize(text).replace(/^hey /, "")
  for (const who of [normalize(name), "visio"]) {
    if (words.startsWith(who + " ")) words = words.slice(who.length + 1)
    if (words.endsWith(" " + who)) words = words.slice(0, -who.length).trim()
  }
  return /^(please )?(stop|stop listening|cancel|cancel that|never ?mind|goodbye|bye|end conversation|that's all|that’s all)( please)?$/.test(words)
}

/** Only reuse a recent quick-video brief for a narrowly scoped correction. */
export function recentBrief<T>(entry: { at: number; value: T } | null, now = Date.now()) {
  return entry && now >= entry.at && now - entry.at < 120_000 ? entry.value : null
}

export function rememberBrief<T>(value: T) {
  return { at: Date.now(), value }
}

export function asksToRepeat(text: string) {
  return /^(?:please )?(?:repeat(?: that)?|say that again|what did you say|one more time)(?: please)?[?.!]*$/i.test(text.trim().replace(/,/g, ""))
}

/** Route explicit requests for creative feedback away from production tools. */
export function asksForDirection(raw: string, name: string) {
  const text = raw.trim().toLowerCase().replace(/^hey +/, "")
  const greeting = [name.toLowerCase(), "visio"].find(n => n && text.startsWith(n) && /^[, ]/.test(text.slice(n.length)))
  const request = greeting ? text.slice(greeting.length).replace(/^[, ]+/, "") : text
  return /^(?:(?:please|can you|could you) )?(?:let[’']?s brainstorm|brainstorm|help me brainstorm|let[’']?s discuss|give me (?:some |three |3 )?(?:creative )?ideas|(?:challenge|critique|review|improve) (?:my|this|the) (?:idea|pitch|concept|brief|story|script|hook)|give me (?:a stronger|two better) (?:hook|hooks|concept|concepts)|what[’']?s weak about (?:my|this) (?:idea|pitch|concept))\b/i.test(request)
}
