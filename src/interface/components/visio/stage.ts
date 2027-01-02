/** Moves Visio's cursor over the real page and works its controls. Every wait honours pause and stop. */
export type Point = { x: number; y: number }
export type CursorState = Point & { visible: boolean; pressing: boolean }

export class VisioStopped extends Error {}

export class Stage {
  private paused = false
  private stopped = false
  private waiters: (() => void)[] = []
  private undo: (() => void)[] = []
  private at: Point

  constructor(start: Point, private readonly reduced: boolean, private readonly draw: (cursor: CursorState) => void, private readonly glow: (rect: DOMRect | null) => void, private readonly voice = false) {
    this.at = start
  }

  setPaused(paused: boolean) {
    this.paused = paused
    if (!paused) this.wake()
  }
  stop() {
    this.stopped = true
    this.wake()
  }
  private wake() {
    this.waiters.splice(0).forEach((resume) => resume())
  }
  /** Throws once stopped; holds while paused. */
  async ready() {
    while (this.paused && !this.stopped) await new Promise<void>((resolve) => this.waiters.push(resolve))
    if (this.stopped) throw new VisioStopped()
  }
  async wait(ms: number) {
    await new Promise((resolve) => setTimeout(resolve, this.reduced ? Math.min(ms, 120) : ms))
    await this.ready()
  }

  /** Puts something back if the person says no. */
  onCancel(undo: () => void) { this.undo.push(undo) }
  /** What is on the page now stays, even if the person says no later. */
  keep() { this.undo = [] }
  cancel() {
    this.stop()
    this.undo.splice(0).forEach((undo) => undo())
  }

  /** The first visible match right now. */
  look(selector: string, text?: string): HTMLElement | null {
    return [...document.querySelectorAll<HTMLElement>(selector)].find((el) => {
      const rect = el.getBoundingClientRect()
      return rect.width > 0 && rect.height > 0 && !el.closest("[data-visio]") && (!text || el.textContent?.trim() === text)
    }) ?? null
  }

  /** The first visible match, waiting for pages that are still opening. */
  async find(selector: string, text?: string, waitMs = 6000): Promise<HTMLElement> {
    const interval = this.voice ? 32 : 100
    for (let tries = 0; tries * interval < waitMs; tries++) {
      await this.ready()
      const match = this.look(selector, text)
      if (match) return match
      await new Promise((resolve) => setTimeout(resolve, interval))
    }
    throw new Error(`Visio couldn't find ${text ?? selector}`)
  }

  async moveTo(el: HTMLElement, across = 0.5) {
    el.scrollIntoView({ block: "center", behavior: this.reduced ? "auto" : "smooth" })
    await this.settle(el)
    const from = this.at
    const target = el.getBoundingClientRect()
    const distance = Math.hypot(target.left + target.width * across - from.x, target.top + Math.min(target.height / 2, 60) - from.y)
    // Short moves should feel precise. Keep the travel time independent of refresh rate.
    const duration = Math.min(480, 160 + distance * 0.32)
    let elapsed = 0
    while (true) {
      await this.ready()
      // Measured each frame, so a page that shifts under the cursor is still hit.
      const rect = el.getBoundingClientRect()
      const to = { x: rect.left + rect.width * across, y: rect.top + Math.min(rect.height / 2, 60) }
      const start = performance.now()
      const t = this.reduced ? 1 : elapsed / duration
      const ease = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
      const bow = this.reduced ? 0 : Math.sin(Math.PI * t) * Math.min(26, Math.abs(to.x - from.x) * 0.06)
      this.at = { x: from.x + (to.x - from.x) * ease, y: from.y + (to.y - from.y) * ease - bow }
      this.draw({ ...this.at, visible: true, pressing: false })
      if (t === 1) break
      await frame()
      elapsed = Math.min(duration, elapsed + Math.max(1, performance.now() - start))
    }
    this.glow(el.getBoundingClientRect())
    await this.wait(160)
  }

  private async settle(el: HTMLElement) {
    let last = el.getBoundingClientRect().top
    for (let still = 0, i = 0; still < 4 && i < 90; i++) {
      await frame()
      const top = el.getBoundingClientRect().top
      still = Math.abs(top - last) < 0.5 ? still + 1 : 0
      last = top
    }
    await this.ready()
  }

  async press(el: HTMLElement, act: (el: HTMLElement) => void = (target) => target.click()) {
    // Voice turns need the React commit, not the cursor choreography.
    if (this.voice) {
      await this.ready()
      el.scrollIntoView({ block: "nearest", behavior: "instant" })
      await this.ready()
      act(el)
      await frame()
      await frame()
      await this.ready()
      return
    }
    await this.moveTo(el)
    this.draw({ ...this.at, visible: true, pressing: true })
    await this.wait(170)
    act(el)
    this.draw({ ...this.at, visible: true, pressing: false })
    await this.wait(280)
    this.glow(null)
  }

  async type(el: HTMLTextAreaElement | HTMLInputElement, text: string) {
    const initial = el.value
    await this.press(el, () => el.focus({ preventScroll: true }))
    if (!el.isConnected || el.value !== initial || el.matches(":disabled") || el.readOnly) throw new Error("Draft changed")
    const before = el.value
    let written = before
    if (before !== text) this.onCancel(() => { if (el.isConnected && el.value === written) setValue(el, before) })
    this.glow(el.getBoundingClientRect())
    const step = this.reduced ? text.length : Math.max(1, Math.ceil(text.length / 70))
    for (let end = step; ; end += step) {
      await this.ready()
      if (el.value !== written) throw new Error("Draft changed")
      written = text.slice(0, end)
      setValue(el, written)
      if (end >= text.length) break
      await this.wait(34)
    }
    el.blur()
    await this.wait(350)
    this.glow(null)
  }

  async slide(el: HTMLInputElement, value: number) {
    const min = Number(el.min), max = Number(el.max), from = Number(el.value)
    let written = el.value
    if (![min, max, from, value].every(Number.isSafeInteger) || value < min || value > max) throw new Error("Invalid duration")
    this.onCancel(() => { if (el.isConnected && el.value === written) setValue(el, String(from)) })
    const place = (v: number) => (v - min) / Math.max(1, max - min)
    await this.moveTo(el, place(from))
    for (let v = from; v !== value; ) {
      v += Math.sign(value - v)
      if (el.value !== written || !el.isConnected) throw new Error("Duration changed")
      written = String(v)
      setValue(el, written)
      const rect = el.getBoundingClientRect()
      this.at = { x: rect.left + rect.width * place(v), y: rect.top + rect.height / 2 }
      this.draw({ ...this.at, visible: true, pressing: true })
      await this.wait(70)
    }
    this.draw({ ...this.at, visible: true, pressing: false })
    await this.wait(300)
    this.glow(null)
  }
}

const frame = () => new Promise<void>((resolve) => {
  // A hidden tab gets no animation frames; the timer keeps Visio going there.
  const timer = setTimeout(done, 60)
  const id = requestAnimationFrame(done)
  function done() { clearTimeout(timer); cancelAnimationFrame(id); resolve() }
})

/** React only notices a change made through the native setter plus an input event. */
function setValue(el: HTMLTextAreaElement | HTMLInputElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value)
  el.dispatchEvent(new Event("input", { bubbles: true }))
}
