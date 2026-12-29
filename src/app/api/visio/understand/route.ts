import { NextResponse } from "next/server"
import OpenAI from "openai"
import { zodTextFormat } from "openai/helpers/zod"
import { z } from "zod"
import { resolveProductionModel } from "@/core/config/production-model-routing"
import { visioGate } from "@/core/services/visio/gate"
import { hasSessionCookie, SCREEN_AREAS, toCommand, understandingPrompt, understandingSchema, UNDERSTAND_INSTRUCTIONS, type Understood } from "@/core/services/visio/understand"
import { readBoundedBody } from "@/core/utils/security/bounded-body"
import { checkRateLimit, getClientIp } from "@/core/utils/security/rate-limit"

export const runtime = "nodejs"
export const maxDuration = 20

const schema = z.object({
  said: z.string().trim().min(1).max(600),
  page: z.string().trim().max(120).regex(/^\/[\w\-/?=&.]*$/),
  editing: z.boolean(),
  screen: z.object({ area: z.enum(SCREEN_AREAS), shots: z.number().int().min(0).max(200), canChange: z.boolean() }).nullable().optional(),
  previous: z.object({ said: z.string().trim().min(1).max(600), asked: z.string().trim().min(1).max(300) }).nullable().optional(),
})

// One client per server instance keeps the connection to OpenAI open between requests, which saves the
// connection setup (often a few hundred milliseconds) on every request after the first.
let openai: OpenAI | null = null
const client = () => (openai ??= new OpenAI({ apiKey: process.env.OPENAI_API_KEY, maxRetries: 0 }))
const model = () => resolveProductionModel("visio-listener").model

async function read(input: z.infer<typeof schema>, signal: AbortSignal): Promise<{ understood: Understood | null; ms: number }> {
  const started = Date.now()
  try {
    const result = await client().responses.parse({
      model: model(),
      store: false,
      // Choosing from a short list doesn't need long thought, and someone is waiting to hear back.
      reasoning: { effort: "low" },
      max_output_tokens: 1200,
      instructions: UNDERSTAND_INSTRUCTIONS,
      input: understandingPrompt(input),
      text: { format: zodTextFormat(understandingSchema, "understanding") },
    }, { signal: AbortSignal.any([signal, AbortSignal.timeout(8_000)]) })
    const reading = understandingSchema.safeParse(JSON.parse(result.output_text || "null"))
    return { understood: reading.success ? toCommand(reading.data, { said: input.said, editing: input.editing, screen: input.screen, previous: input.previous }) : null, ms: Date.now() - started }
  } catch {
    return { understood: null, ms: Date.now() - started }
  }
}

/** What the creator meant, read by a model; free to them. Any failure tells Visio to fall back to its rules. */
export async function POST(request: Request) {
  if (!process.env.OPENAI_API_KEY) return NextResponse.json({ error: "Not set up." }, { status: 503 })
  let input: z.infer<typeof schema>
  try { input = schema.parse(JSON.parse(await readBoundedBody(request, 8_000))) } catch { return NextResponse.json({ error: "Invalid request." }, { status: 400 }) }
  // The local demo has no sign-in; it runs on the developer's own machine with their own key.
  const local = process.env.NODE_ENV === "development"
  if (!local && !hasSessionCookie(request)) return NextResponse.json({ error: "Please sign in." }, { status: 401 })
  // Bounds what a made-up cookie could cost before the real check below turns it away.
  if (!local && !checkRateLimit(`visio-understand-ip:${getClientIp(request)}`, { max: 40, windowMs: 60_000 }).allowed) return NextResponse.json({ error: "Please wait a moment." }, { status: 429 })
  // The model starts reading while the sign-in is checked, instead of after it; a failed check cancels it.
  const cancel = new AbortController()
  const reading = read(input, cancel.signal)
  const blocked = local ? null : await visioGate("understand", 30)
  if (blocked) { cancel.abort(); return blocked }
  const { understood, ms } = await reading
  if (!understood) return NextResponse.json({ error: "Not understood." }, { status: 422 })
  // How long the model took, so the speed can be checked in the browser's network panel.
  return NextResponse.json(understood, { headers: { "Cache-Control": "private, no-store", "Server-Timing": `model;dur=${ms}` } })
}

/** Called when Visio opens: wakes this server and opens the connection to OpenAI while the creator is still talking. Free. */
export async function GET(request: Request) {
  if (process.env.OPENAI_API_KEY && (process.env.NODE_ENV === "development" || hasSessionCookie(request))
    && checkRateLimit(`visio-understand-warm:${getClientIp(request)}`, { max: 6, windowMs: 60_000 }).allowed) {
    await client().models.retrieve(model(), { signal: AbortSignal.timeout(3_000) }).catch(() => {})
  }
  return new NextResponse(null, { status: 204, headers: { "Cache-Control": "no-store" } })
}
