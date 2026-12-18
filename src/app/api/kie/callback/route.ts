import { NextResponse, after } from "next/server"
import { createAdminClient, hasSupabaseAdminEnv } from "@/infrastructure/supabase/admin"
import { ProviderFactory } from "@/infrastructure/ai/factory"
import { settleReservationForTask } from "@/core/services/billing"
import { TASK_ID_PATTERN, findBackgroundTake, finishBackgroundTake } from "@/core/services/background-takes"
import { readBoundedBody } from "@/core/utils/security/bounded-body"

export const runtime = "nodejs"
export const maxDuration = 180

/**
 * Kie calls this when a video ends. The message is only a nudge: anyone could send one, so nothing in
 * it is trusted but the task id, and only for a video we are waiting on. The result itself always
 * comes from asking Kie with our own key.
 */
export async function POST(request: Request) {
  const received = NextResponse.json({ code: 200, msg: "success" })
  let taskId = ""
  try {
    const body = JSON.parse(await readBoundedBody(request, 500_000)) as { data?: { taskId?: unknown } }
    taskId = typeof body.data?.taskId === "string" ? body.data.taskId : ""
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 })
  }
  const apiKey = process.env.KIE_AI_API_KEY
  if (!TASK_ID_PATTERN.test(taskId) || !apiKey || !hasSupabaseAdminEnv()) return received

  // Answer Kie at once; saving the file can take a while.
  after(async () => {
    const db = createAdminClient()
    const provider = ProviderFactory.create("kie", { apiKey })
    for (const delay of [0, 5_000, 15_000]) {
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay))
      try {
        const take = await findBackgroundTake(db, taskId)
        if (!take || take.status !== "processing" || !provider.checkStatus) return
        const outcome = await finishBackgroundTake(take, { db, checkStatus: (id) => provider.checkStatus!(id), settle: settleReservationForTask })
        if (outcome.status !== "processing") return
      } catch (error) {
        console.error("Kie callback could not finish a video:", error instanceof Error ? error.message : error)
      }
    }
  })
  return received
}
