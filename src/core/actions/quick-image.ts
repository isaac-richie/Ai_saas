"use server"

import { createHmac, timingSafeEqual } from "crypto"
import { z } from "zod"
import { createClient } from "@/infrastructure/supabase/server"
import { ProviderFactory } from "@/infrastructure/ai/factory"
import { attachReservationToTask, reserveUsageQuota, settleReservationForTask, settleUsageQuota } from "@/core/services/billing"
import { enforcePromptCompliance } from "@/core/utils/ai/prompt-compliance"
import { normalizeGenerationError } from "@/core/utils/ai/error-normalization"
import { promptBudgetFor } from "@/core/config/prompt-limits"
import { condensePrompt } from "@/core/services/prompt-condenser"
import { PICTURE_GONE, openPicture, pictureLink } from "@/core/services/private-pictures"
import { quickImageModel } from "@/core/config/quick-image"
import { returnToBudget, spendFromBudget } from "@/core/services/visio/budget"

/**
 * Quick video's "Generate image" (developer brief, issue 1): one still from the idea, on Kie, that
 * the creator can then animate as the clip's Start Frame. Counts as one Scene Studio generation,
 * held while Kie works and given back if the image fails.
 */
/** Kie's Nano Banana takes up to 8 reference images. */
const MAX_QUICK_IMAGE_REFERENCES = 8

const startSchema = z.object({
  prompt: z.string().trim().min(2, "Write your idea first.").max(20_000),
  aspectRatio: z.string().trim().max(10).optional(),
  /** The Assistant Director's target: OpenAI means GPT Image; anything else uses the default model. */
  provider: z.enum(["openai", "runway", "kie"]).optional(),
  /** Images the still must match (Reels' cast portraits): the same faces, hair and clothes. */
  references: z.array(pictureLink).max(MAX_QUICK_IMAGE_REFERENCES).optional(),
  /** A Visio job's budget: the image counts against it before anything is reserved. */
  budget: z.string().uuid().optional(),
})

const TASK_ID = /^[A-Za-z0-9_-]{6,120}$/

function signingKey() {
  return process.env.ENCRYPTION_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || ""
}

/** Ties a task to the person who started it, so a status check can't read someone else's image. */
function signTask(userId: string, taskId: string) {
  return createHmac("sha256", signingKey()).update(`quick-image:${userId}:${taskId}`).digest("hex")
}

function validTicket(userId: string, taskId: string, ticket: string) {
  if (!signingKey() || !/^[a-f0-9]{64}$/.test(ticket)) return false
  return timingSafeEqual(Buffer.from(signTask(userId, taskId), "hex"), Buffer.from(ticket, "hex"))
}

async function fitPrompt(prompt: string, model: string) {
  const budget = promptBudgetFor(model)
  if (prompt.length <= budget) return prompt
  try {
    return (await condensePrompt(prompt, budget, "image", { timeoutMs: 20_000 })).prompt
  } catch {
    const cut = prompt.slice(0, budget)
    return cut.slice(0, Math.max(cut.lastIndexOf(". ") + 1, cut.lastIndexOf(" "))).trimEnd()
  }
}

export async function startQuickImage(input: unknown): Promise<{ error: string } | { data: { taskId: string; ticket: string } }> {
  const parsed = startSchema.safeParse(input)
  if (!parsed.success) return { error: parsed.error.issues[0]?.message || "Write your idea first." }

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "Please sign in again." }
  const apiKey = process.env.KIE_AI_API_KEY
  if (!apiKey || !signingKey()) return { error: "Image generation isn't set up on this server yet." }

  const model = quickImageModel(parsed.data.provider)
  const compliance = enforcePromptCompliance({ prompt: parsed.data.prompt, outputType: "image" })
  if (compliance.blocked) return { error: compliance.reason || "This idea can't be generated. Change it and try again." }
  const prompt = await fitPrompt(compliance.prompt, model)

  // Opened before anything is counted, so a missing picture costs nothing.
  const references: string[] = []
  for (const url of parsed.data.references ?? []) {
    const picture = await openPicture(supabase, user.id, url)
    if (!picture) return { error: PICTURE_GONE }
    references.push(picture)
  }

  const budget = parsed.data.budget
  const allowed = await spendFromBudget(supabase, budget, 1)
  if ("error" in allowed) return { error: allowed.error }
  const quota = await reserveUsageQuota(supabase, user.id, "studio")
  if (!quota.allowed || !quota.reservationId) {
    await returnToBudget(supabase, budget, 1)
    return { error: quota.message || "You've used all your image generations for now." }
  }

  try {
    const provider = ProviderFactory.create("kie", { apiKey })
    const result = await provider.generate({
      prompt,
      negative_prompt: compliance.negativePrompt || undefined,
      model,
      output_type: "image",
      aspect_ratio: parsed.data.aspectRatio || "16:9",
      reference_image_urls: references.length ? references : undefined,
    })
    const taskId = result.provider_check_id || null
    if (result.status === "failed" || !taskId) {
      await settleUsageQuota(user.id, quota.reservationId, false)
      await returnToBudget(supabase, budget, 1)
      return { error: normalizeGenerationError(result.error, "The image couldn't be started. Try again.") }
    }
    // Held until the status check sees how it ended; if it can't be linked, it's spent now.
    const held = await attachReservationToTask(user.id, quota.reservationId, taskId)
    if (!held) await settleUsageQuota(user.id, quota.reservationId, true)
    return { data: { taskId, ticket: signTask(user.id, taskId) } }
  } catch (error) {
    // Unknown whether Kie took the job, so the generation stays reserved for the nightly check.
    return { error: normalizeGenerationError(error instanceof Error ? error.message : undefined, "The image couldn't be started. Try again.") }
  }
}

export async function pollQuickImage(input: { taskId: string; ticket: string }): Promise<
  { error: string } | { data: { status: "processing" } | { status: "completed"; url: string } | { status: "failed"; error: string } }
> {
  const taskId = String(input?.taskId ?? "")
  const ticket = String(input?.ticket ?? "")
  if (!TASK_ID.test(taskId)) return { error: "Unknown image." }

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "Please sign in again." }
  if (!validTicket(user.id, taskId, ticket)) return { error: "Unknown image." }
  const apiKey = process.env.KIE_AI_API_KEY
  if (!apiKey) return { error: "Image generation isn't set up on this server yet." }

  const provider = ProviderFactory.create("kie", { apiKey })
  if (!provider.checkStatus) return { error: "Image status isn't available." }
  const result = await provider.checkStatus(taskId)

  if (result.status === "failed") {
    // A failed status check (a network blip) says nothing about the image, so keep waiting.
    if (result.transient) return { data: { status: "processing" } }
    await settleReservationForTask(user.id, taskId, false)
    return { data: { status: "failed", error: normalizeGenerationError(result.error, "The image didn't come through.") } }
  }
  if (result.status === "completed" && result.url) {
    await settleReservationForTask(user.id, taskId, true)
    return { data: { status: "completed", url: result.url } }
  }
  return { data: { status: "processing" } }
}

/** The creator gave up waiting: stop counting it against them if Kie never finished it. */
export async function abandonQuickImage(input: { taskId: string; ticket: string }): Promise<{ ok: boolean }> {
  const taskId = String(input?.taskId ?? "")
  const ticket = String(input?.ticket ?? "")
  if (!TASK_ID.test(taskId)) return { ok: false }
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user || !validTicket(user.id, taskId, ticket)) return { ok: false }
  const apiKey = process.env.KIE_AI_API_KEY
  if (!apiKey) return { ok: false }
  const provider = ProviderFactory.create("kie", { apiKey })
  const result = provider.checkStatus ? await provider.checkStatus(taskId) : null
  // Finished after all: it was made, so it counts. Still running or failed: give it back.
  await settleReservationForTask(user.id, taskId, result?.status === "completed" && Boolean(result.url))
  return { ok: true }
}
