import { NextResponse } from "next/server"
import { createAdminClient, hasSupabaseAdminEnv } from "@/infrastructure/supabase/admin"
import { ProviderFactory } from "@/infrastructure/ai/factory"
import { settleReservationForTask, settleUsageQuota } from "@/core/services/billing"
import { finishBackgroundTake, listStaleBackgroundTakes } from "@/core/services/background-takes"
import { listUnsavedTakes, rescueTake } from "@/core/services/keep-media"
import { expireMusicVideos, sweepMusicTasks } from "@/core/services/music/live"
import { SWEEP_MIN_AGE_MS, providerOutcome, sweepAction } from "@/core/services/stale-reservations"

export const runtime = "nodejs"
export const maxDuration = 300

/** Nightly (vercel.json): settles held generations whose creator never came back for the result. */
function isAuthorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET
  if (!secret) return false
  return request.headers.get("authorization") === `Bearer ${secret}`
}

export async function GET(request: Request) {
  if (!isAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  if (!hasSupabaseAdminEnv()) return NextResponse.json({ error: "Needs Supabase admin credentials." }, { status: 503 })
  const apiKey = process.env.KIE_AI_API_KEY
  if (!apiKey) return NextResponse.json({ error: "Needs KIE_AI_API_KEY." }, { status: 503 })

  const startedAt = Date.now()
  const db = createAdminClient()
  const cutoff = new Date(Date.now() - SWEEP_MIN_AGE_MS).toISOString()
  const { data: rows, error } = await db.from("usage_reservations")
    .select("id,user_id,provider_task_id,created_at")
    .eq("status", "reserved")
    .not("provider_task_id", "is", null)
    .lt("created_at", cutoff)
    .order("created_at", { ascending: true })
    .limit(100)
  if (error) return NextResponse.json({ error: "Apply migration 0061 first." }, { status: 503 })

  const provider = ProviderFactory.create("kie", { apiKey })
  const counts = { commit: 0, refund: 0, wait: 0, failed: 0 }
  for (const row of rows || []) {
    try {
      const result = provider.checkStatus ? await provider.checkStatus(String(row.provider_task_id)) : null
      const outcome = providerOutcome(result?.status, result?.transient ?? !result)
      const action = sweepAction(outcome, Date.now() - new Date(String(row.created_at)).getTime())
      if (action !== "wait") await settleUsageQuota(String(row.user_id), String(row.id), action === "commit")
      counts[action] += 1
    } catch {
      counts.failed += 1
    }
  }
  // Quick videos whose callback never arrived and whose creator hasn't been back: save them too.
  const videos = { completed: 0, failed: 0, processing: 0 }
  for (const take of await listStaleBackgroundTakes(db, new Date(cutoff), 25)) {
    if (Date.now() - startedAt > 200_000) break
    try {
      if (provider.checkStatus) videos[(await finishBackgroundTake(take, { db, checkStatus: (id) => provider.checkStatus!(id), settle: settleReservationForTask })).status] += 1
    } catch (error) {
      console.error("Sweep could not finish a video:", error instanceof Error ? error.message : error)
    }
  }
  // Finished scene pictures and clips whose copy to our storage failed: try again before the link dies.
  const kept = { saved: 0, lost: 0, waiting: 0 }
  for (const take of await listUnsavedTakes(db, 25)) {
    if (Date.now() - startedAt > 220_000) break
    try {
      kept[(await rescueTake(db, take, { attempts: 1 })).state] += 1
    } catch (error) {
      console.error("Sweep could not save a take:", error instanceof Error ? error.message : error)
    }
  }
  // Music videos: anything still open that nobody came back for.
  const music = await sweepMusicTasks(new Date(cutoff), 25).catch((error: unknown) => {
    console.error("Sweep could not check music videos:", error instanceof Error ? error.message : error)
    return null
  })
  // Then songs and pictures nobody has come back to. Finished edits have their own copy.
  const expired = await expireMusicVideos(50).catch((error: unknown) => {
    console.error("Sweep could not clean up music videos:", error instanceof Error ? error.message : error)
    return null
  })
  return NextResponse.json({ ok: true, checked: rows?.length ?? 0, ...counts, videos, kept, music, expired })
}
