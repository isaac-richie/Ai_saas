// Keep the current React draft and settings off the DOM, including private reference URLs.
export type FormSettings = unknown
type Draft = {
  brief: string
  count?: number
  setCount?: (value: number) => void
  write: (value: string) => void
  available: boolean
  /** Length, shape and model on the form. */
  settings?: FormSettings
  setSettings?: (value: FormSettings) => void
  /** What the form can really do with what was asked, and a plain note where that differs. */
  fit?: (wanted: { seconds?: number; ratio?: string; model?: string }) => { settings: FormSettings; note: string }
  /** Set when only a finished, saved piece of work is in the way: starts a blank one, and returns how to bring it back. */
  fresh?: () => () => void
  context: unknown[]
  action: string
}
export const productionForms = new WeakMap<HTMLElement, Draft>()

export function productionForm(draft: Draft) {
  return (button: HTMLButtonElement | null) => {
    if (button) productionForms.set(button, draft)
  }
}

// The normal Save button remains save-only. Approval lasts for one synchronous submit.
const approved = new WeakSet<HTMLElement>()
export function pressFilmPlan(button: HTMLElement) {
  approved.add(button)
  try { button.click() } finally { approved.delete(button) }
}

export function takeFilmApproval(button: HTMLElement | null) {
  return !!button && approved.delete(button)
}

// Keep reference URLs and scene details out of the rendered page.
export const quickSettings = new WeakMap<HTMLElement, string>()
export function quickForm(settings: unknown[]) {
  return (bar: HTMLElement | null) => {
    if (bar) quickSettings.set(bar, JSON.stringify(settings))
  }
}
