"use server"

import OpenAI from "openai"
import { zodTextFormat } from "openai/helpers/zod"
import { z } from "zod"
import { createClient } from "@/infrastructure/supabase/server"
import { resolveProductionModel } from "@/core/config/production-model-routing"
import { checkRateLimit } from "@/core/utils/security/rate-limit"
import { openPicture, pictureLink } from "@/core/services/private-pictures"
import { assertPublicHttpsUrl } from "@/core/utils/security/safe-fetch"

const verdictSchema = z.object({
  clear: z.boolean(),
  /** One short question naming the options as they look, when the change could mean more than one thing. */
  question: z.string().max(200).nullable(),
})

const INSTRUCTIONS = [
  "You see one still from a video and a change the creator asked for.",
  "Decide only whether the change is clear about which thing in the picture to change.",
  "It is unclear when it names a kind of thing (\"the note\", \"the cup\", \"her\", \"the sign\") and the picture shows two or more of them, or none.",
  "Changes to the whole picture (lighting, colour, mood, style, time of day) are always clear.",
  "If unclear, write one short, friendly question that names the options by how they look or where they are, for example \"Which note: the one in her hand, or the one on the table?\". If clear, question is null.",
].join(" ")

/**
 * Looks at a still before Visio changes it, so an ambiguous request gets a question instead of a
 * guess. Free to the creator. Any problem here lets the change go ahead as asked.
 */
export async function checkShotChange(input: unknown): Promise<{ clear: boolean; question: string | null }> {
  const go = { clear: true, question: null }
  const parsed = z.object({ stillUrl: pictureLink, note: z.string().trim().min(3).max(400) }).safeParse(input)
  if (!parsed.success || !process.env.OPENAI_API_KEY) return go
  const db = await createClient()
  const { data: { user } } = await db.auth.getUser()
  if (!user || !checkRateLimit(`visio-look:${user.id}`, { max: 20, windowMs: 60_000 }).allowed) return go
  try {
    const still = await openPicture(db, user.id, parsed.data.stillUrl)
    if (!still) return go
    await assertPublicHttpsUrl(still)
    const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY, maxRetries: 0 })
    const result = await client.responses.parse({
      model: resolveProductionModel("reel-director").model,
      store: false,
      max_output_tokens: 400,
      instructions: INSTRUCTIONS,
      input: [{ role: "user", content: [
        { type: "input_text", text: `The change: ${JSON.stringify(parsed.data.note)}` },
        { type: "input_image", image_url: still, detail: "low" },
      ] }],
      text: { format: zodTextFormat(verdictSchema, "verdict") },
    }, { signal: AbortSignal.timeout(15_000) })
    const verdict = verdictSchema.safeParse(JSON.parse(result.output_text || "null"))
    if (!verdict.success || verdict.data.clear || !verdict.data.question?.trim()) return go
    return { clear: false, question: verdict.data.question.trim() }
  } catch {
    return go
  }
}
