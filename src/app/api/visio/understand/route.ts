import { NextResponse } from "next/server"
import OpenAI from "openai"
import { zodTextFormat } from "openai/helpers/zod"
import { z } from "zod"
import { resolveProductionModel } from "@/core/config/production-model-routing"
import { visioGate } from "@/core/services/visio/gate"
import { toCommand, understandingPrompt, understandingSchema, UNDERSTAND_INSTRUCTIONS } from "@/core/services/visio/understand"
import { readBoundedBody } from "@/core/utils/security/bounded-body"

export const runtime = "nodejs"
export const maxDuration = 20

const schema = z.object({
  said: z.string().trim().min(1).max(600),
  page: z.string().trim().max(120).regex(/^\/[\w\-/?=&.]*$/),
  editing: z.boolean(),
  previous: z.object({ said: z.string().trim().min(1).max(600), asked: z.string().trim().min(1).max(300) }).nullable().optional(),
})

// One client per server instance keeps the connection to OpenAI open between requests, which saves the
// connection setup (often a few hundred milliseconds) on every request after the first.
let openai: OpenAI | null = null
const client = () => (openai ??= new OpenAI({ apiKey: process.env.OPENAI_API_KEY, maxRetries: 0 }))

/** What the creator meant, read by a model; free to them. Any failure tells Visio to fall back to its rules. */
export async function POST(request: Request) {
  // The local demo has no sign-in; it runs on the developer's own machine with their own key.
  if (process.env.NODE_ENV !== "development") {
    const blocked = await visioGate("understand", 30)
    if (blocked) return blocked
  }
  if (!process.env.OPENAI_API_KEY) return NextResponse.json({ error: "Not set up." }, { status: 503 })
  let input: z.infer<typeof schema>
  try { input = schema.parse(JSON.parse(await readBoundedBody(request, 6_000))) } catch { return NextResponse.json({ error: "Invalid request." }, { status: 400 }) }
  try {
    const started = Date.now()
    const result = await client().responses.parse({
      model: resolveProductionModel("visio-listener").model,
      store: false,
      max_output_tokens: 300,
      instructions: UNDERSTAND_INSTRUCTIONS,
      input: understandingPrompt(input),
      text: { format: zodTextFormat(understandingSchema, "understanding") },
    }, { signal: AbortSignal.timeout(8_000) })
    const reading = understandingSchema.safeParse(JSON.parse(result.output_text || "null"))
    const understood = reading.success ? toCommand(reading.data, { said: input.said, editing: input.editing }) : null
    if (!understood) return NextResponse.json({ error: "Not understood." }, { status: 422 })
    // How long the model took, so the speed can be checked in the browser's network panel.
    return NextResponse.json(understood, { headers: { "Cache-Control": "private, no-store", "Server-Timing": `model;dur=${Date.now() - started}` } })
  } catch {
    return NextResponse.json({ error: "Not available." }, { status: 503 })
  }
}
