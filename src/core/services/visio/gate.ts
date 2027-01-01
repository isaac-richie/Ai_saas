import { NextResponse } from "next/server"
import { createClient } from "@/infrastructure/supabase/server"
import { BETA_LOCKED_MESSAGE, hasBetaAccess } from "@/core/services/beta-access"
import { checkRateLimit } from "@/core/utils/security/rate-limit"

/** Who may use Visio's voice, and how often. Null means go ahead. */
export async function visioGate(feature: "performance" | "realtime" | "inspect" | "narration" | "design" | "voices" | "speak" | "listen" | "peek" | "understand", max: number, authorized?: (db: Awaited<ReturnType<typeof createClient>>, id: string) => void): Promise<NextResponse | null> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: "Please sign in." }, { status: 401 })
  if (!(await hasBetaAccess(user.email))) return NextResponse.json({ error: BETA_LOCKED_MESSAGE }, { status: 403 })
  if (!checkRateLimit(`visio-${feature}:${user.id}`, { max, windowMs: 60_000 }).allowed) return NextResponse.json({ error: "Please wait a moment." }, { status: 429 })
  if ((feature === "listen" || feature === "peek" || feature === "understand") && !process.env.OPENAI_API_KEY && (feature === "understand" || !process.env.ELEVENLABS_API_KEY)) return NextResponse.json({ error: "Voice isn't set up on this server." }, { status: 503 })
  authorized?.(supabase, user.id)
  return null
}
