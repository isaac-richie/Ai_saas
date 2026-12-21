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

  async reply(play: () => Promise<void>, listen: () => void) {
    const current = this.turn()
    await play()
    if (current() && this.enabled) listen()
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
