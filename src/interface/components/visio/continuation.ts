import type { Stage } from './stage'
import type { VisioCommand } from '@/core/services/visio/command'

type Action = Extract<VisioCommand, {kind: 'continue'}>['action']
const controls = new WeakMap<HTMLElement, { action: Action; question: string; snapshot: string }>()

// Compare the actual draft, including assets, without putting private data in the page markup.
export function voiceAction(action: Action, question: string, context: unknown, available = true) {
  return {
    'data-visio-action': action,
    ref(button: HTMLButtonElement | null) {
      if (!button) return
      if (available) controls.set(button, { action, question, snapshot: JSON.stringify(context) })
      else controls.delete(button)
    },
  }
}

export async function prepareContinuation(stage: Stage, action: Action, problem: (message: string) => Error) {
  const selector = `button[data-visio-action="${action}"]`
  const button = stage.look(selector)
  const original = button && controls.get(button)
  const url = location.href
  if (!button || !original || original.action !== action || button.matches(':disabled')) {
    if (action === 'mimic_generate' && !location.pathname.startsWith('/dashboard/mimic')) throw problem('That’s in Mimic. Say “open Mimic”, set up your take, then ask again.')
    if (action === 'editor_export' && !/^\/dashboard\/edit/.test(location.pathname)) throw problem('Open your video in the Editor first. Say “open the editor”.')
    if (action.startsWith('film_') && !location.search.includes('mode=film')) throw problem('That’s in Longer film. Say “open film” and pick the film first.')
    if ((action === 'ugc_generate' || action.startsWith('motion_')) && !location.pathname.startsWith('/dashboard/fast-video')) throw problem('That’s in Create. Say “open create” and plan the ads first.')
    if (action === 'mimic_generate' || action === 'motion_preview') throw problem('Review your assets and confirm your rights on the page first.')
    throw problem('Open the matching project and finish the current review step first.')
  }
  const check = () => {
    const current = controls.get(button)
    if (url !== location.href || stage.look(selector) !== button || button.matches(':disabled') ||
        current?.snapshot !== original.snapshot || current?.question !== original.question || current?.action !== action) {
      throw problem('The project, settings or cost changed. Review them and ask again.')
    }
  }
  await stage.moveTo(button)
  check()
  let used = false
  return { question: original.question, async submit() {
    if (used) throw problem('This request has already been submitted.')
    used = true
    await stage.press(button, () => { check(); button.click() })
    return { line: 'Request sent. Check this project for progress or any steps that need your review.' }
  } }
}
