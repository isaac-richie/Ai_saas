/** Quick video's "Generate image": which Kie model makes the still, and how long it may take. */

/** OpenAI as the Assistant Director's target means GPT Image (on Kie); otherwise Nano Banana Pro. */
export function quickImageModel(provider?: string | null): string {
  return provider === "openai" ? "gpt-image/1.5" : "nano-banana-pro"
}

/** Kie images normally arrive in 15–60 seconds; past this the wait stops and the creator can retry. */
export const QUICK_IMAGE_TIME_LIMIT_MS = 3 * 60_000
export const QUICK_IMAGE_POLL_MS = 4_000
