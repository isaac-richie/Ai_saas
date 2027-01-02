import { NextResponse } from "next/server"
import { z } from "zod"
import { STUDIO_VOICE_IDS } from "@/core/config/voices"
import { visioGate } from "@/core/services/visio/gate"
import { streamSpeech } from "@/core/services/speech/stream"
import { speak } from "@/core/services/speech/speak"
import { readBoundedBody } from "@/core/utils/security/bounded-body"
import { createClient } from "@/infrastructure/supabase/server"
import { sayAsRemembered } from "@/core/services/visio/memory"
import { rememberedPronunciations } from "@/core/services/visio/memory-store"

/** The signed-in creator's names and how to say them; none when signed out. */
async function pronunciations() {
  try {
    const db = await createClient()
    const { data: { user } } = await db.auth.getUser()
    return user ? await rememberedPronunciations(db, user.id) : []
  } catch { return [] }
}

export const runtime = "nodejs"
export const maxDuration = 30

const schema = z.object({ text: z.string().trim().min(1).max(400), voice: z.enum(STUDIO_VOICE_IDS) })

/** One line of Visio's, read aloud in a studio voice. */
export async function POST(request: Request) {
  // The local demo has no sign-in; it runs on the developer's own machine with their own key.
  let names: ReturnType<typeof rememberedPronunciations> | undefined
  if (process.env.NODE_ENV !== "development") {
    const blocked = await visioGate("speak", 30, (db, id) => { names = rememberedPronunciations(db, id) })
    if (blocked) return blocked
  }
  let input: z.infer<typeof schema>
  try { input = schema.parse(JSON.parse(await readBoundedBody(request, 4_000))) } catch { return NextResponse.json({ error: "Invalid request." }, { status: 400 }) }
  try {
    const headers: Record<string, string> = { "Cache-Control": "private, no-store" }
    const selected = (provider: "ElevenLabs" | "OpenAI") => { headers["X-Visio-Voice"] = provider }
    if (request.headers.get("accept") === "audio/pcm") {
      const stream = await streamSpeech(sayAsRemembered(input.text, await (names ?? pronunciations())), input.voice, request.signal, selected)
      return new NextResponse(stream, { headers: { ...headers, "Content-Type": "audio/pcm", "X-Accel-Buffering": "no" } })
    }
    const audio = await speak({ text: sayAsRemembered(input.text, await (names ?? pronunciations())), voice: input.voice, style: "conversation", selected })
    return new NextResponse(audio, { headers: { ...headers, "Content-Type": "audio/mpeg" } })
  } catch {
    return NextResponse.json({ error: "The voice service isn't available." }, { status: 503 })
  }
}
