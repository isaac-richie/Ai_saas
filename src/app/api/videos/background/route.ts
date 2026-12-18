import { NextResponse } from "next/server"
import { createClient } from "@/infrastructure/supabase/server"
import { ProviderFactory } from "@/infrastructure/ai/factory"
import { BETA_LOCKED_MESSAGE, hasBetaAccess } from "@/core/services/beta-access"
import { resolveKieApiKey } from "@/core/services/kie-key"
import { settleReservationForTask } from "@/core/services/billing"
import { finishBackgroundTake, listBackgroundTakes } from "@/core/services/background-takes"
import { checkRateLimit } from "@/core/utils/security/rate-limit"

export const runtime = "nodejs"
export const maxDuration = 120

/** Leave a new video to the page that started it and to Kie's callback before checking here. */
const MIN_AGE_MS = 45_000

/** The creator's recent background videos. Checks the ones still running, in case no callback came. */
export async function POST() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: "Please sign in." }, { status: 401 })
  if (!(await hasBetaAccess(user.email))) return NextResponse.json({ error: BETA_LOCKED_MESSAGE }, { status: 403 })
  if (!checkRateLimit(`background-videos:${user.id}`, { max: 30, windowMs: 60_000 }).allowed) {
    return NextResponse.json({ error: "Please wait a moment." }, { status: 429 })
  }

  const takes = await listBackgroundTakes(supabase, user.id, new Date(Date.now() - 24 * 60 * 60 * 1000))
  if (!takes) return NextResponse.json({ error: "Couldn't check your videos." }, { status: 503 })

  const due = takes.filter((take) => take.status === "processing" && Date.now() - Date.parse(take.createdAt) >= MIN_AGE_MS).slice(0, 4)
  const apiKey = due.length ? await resolveKieApiKey(user.id) : null
  const finished = new Map<string, { status: string; url: string | null; error: string | null }>()
  if (apiKey) {
    const provider = ProviderFactory.create("kie", { apiKey })
    await Promise.all(due.map(async (take) => {
      try {
        if (provider.checkStatus) finished.set(take.id, await finishBackgroundTake(take, { db: supabase, checkStatus: (id) => provider.checkStatus!(id), settle: settleReservationForTask }))
      } catch (error) {
        console.error("Background video check failed:", error instanceof Error ? error.message : error)
      }
    }))
  }

  return NextResponse.json({
    videos: takes.map((take) => {
      const now = finished.get(take.id) ?? take
      return { id: take.id, taskId: take.taskId, title: take.title, status: now.status, url: now.url, error: now.error }
    }),
  })
}
