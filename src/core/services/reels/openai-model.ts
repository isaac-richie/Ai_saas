/**
 * The live model behind the Reel Director: OpenAI structured output against the reel plan schema,
 * with the creator's images attached. directReel (director.ts) validates and retries; this only calls.
 * Swapping in another provider means writing another DirectorModel; nothing else changes.
 */
import OpenAI from "openai"
import { zodTextFormat } from "openai/helpers/zod"
import type { ZodType } from "zod"
import { resolveProductionModel } from "@/core/config/production-model-routing"
import { reelPlanSchema, type DirectorModel } from "./director"

type DirectorTask = { role: string; schema: ZodType; name: string }
const REEL_TASK: DirectorTask = { role: "reel-director", schema: reelPlanSchema, name: "reel_plan" }

export function openAiDirectorModel(apiKey = process.env.OPENAI_API_KEY, task = REEL_TASK, modelOverride?: string): DirectorModel {
  if (!apiKey) throw new Error("The Director isn't set up on this server yet.")
  const client = new OpenAI({ apiKey, maxRetries: task.role === "anime-director" ? 0 : 1 })
  return async (instructions, input, imageUrls) => {
    const result = await client.responses.parse({
      model: modelOverride || resolveProductionModel(task.role).model,
      store: false,
      max_output_tokens: task.role === "reel-director" ? 8000 : 16000,
      instructions,
      input: [{
        role: "user",
        content: [
          { type: "input_text", text: input },
          ...imageUrls.map((url) => ({ type: "input_image" as const, image_url: url, detail: "low" as const })),
        ],
      }],
      // Our own validation reports every problem, so the retry can be told exactly what to fix.
      text: { format: { ...zodTextFormat(task.schema, task.name) } },
    }, { signal: AbortSignal.timeout(task.role === "music-director" ? 130_000 : task.name === "anime_story" ? 65_000 : 90_000) })
    if (!result.output_text) return null
    try { return JSON.parse(result.output_text) } catch { return result.output_text }
  }
}
