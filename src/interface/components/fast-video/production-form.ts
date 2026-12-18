// Keep the current React draft and settings off the DOM, including private reference URLs.
type Draft = {
  brief: string
  count?: number
  setCount?: (value: number) => void
  write: (value: string) => void
  available: boolean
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
