import type { SupabaseClient } from "@supabase/supabase-js"
import type { GenerationResult } from "@/infrastructure/ai/types"
import { normalizeGenerationError } from "@/core/utils/ai/error-normalization"
import { LOST_TASK_MESSAGE, isLostTask } from "./lost-task"

/**
 * Quick videos that finish without the creator's tab. The clip is saved to My videos as "processing"
 * when the provider accepts it. Whoever hears first that it ended (the provider's callback, an open
 * page, or the nightly sweep) finishes it here; doing it twice changes nothing.
 */

/** A task still unfinished after this long is failed and refunded, like the nightly sweep does. */
export const BACKGROUND_GIVE_UP_MS = 24 * 60 * 60 * 1000
export const TASK_ID_PATTERN = /^[\w-]{6,128}$/

const COLUMNS = "id,status,output_url,parameters,created_at,shots!shot_generations_shot_id_fkey!inner(name,scenes!inner(projects!inner(user_id)))"

export type BackgroundTake = {
  id: string
  taskId: string
  userId: string
  title: string
  status: string
  url: string | null
  error: string | null
  createdAt: string
  parameters: Record<string, unknown>
}
export type BackgroundOutcome = { status: "processing" | "completed" | "failed"; url: string | null; error: string | null; changed: boolean }
type Deps = {
  db: SupabaseClient
  checkStatus: (taskId: string) => Promise<GenerationResult>
  settle: (userId: string, taskId: string, commit: boolean) => Promise<void>
  now?: number
}

type Joined<T> = T | T[] | null | undefined
const one = <T,>(value: Joined<T>): T | null => (Array.isArray(value) ? value[0] ?? null : value ?? null)

function toTake(row: unknown): BackgroundTake | null {
  if (!row || typeof row !== "object") return null
  const r = row as Record<string, unknown>
  const shot = one(r.shots as Joined<{ name?: string; scenes?: Joined<{ projects?: Joined<{ user_id?: string }> }> }>)
  // The owner always comes from the project, never from the row's own parameters (creators can edit those).
  const userId = one(one(shot?.scenes)?.projects)?.user_id
  const parameters = (r.parameters ?? {}) as Record<string, unknown>
  if (!userId || typeof r.id !== "string" || typeof parameters.task_id !== "string") return null
  return {
    id: r.id, userId, parameters, taskId: parameters.task_id, title: shot?.name || "Your video", status: String(r.status),
    url: typeof r.output_url === "string" && /^https?:/.test(r.output_url) ? r.output_url : null,
    error: typeof parameters.error === "string" ? parameters.error : null, createdAt: String(r.created_at ?? ""),
  }
}

export async function findBackgroundTake(db: SupabaseClient, taskId: string, userId?: string): Promise<BackgroundTake | null> {
  if (!TASK_ID_PATTERN.test(taskId)) return null
  let query = db.from("shot_generations").select(COLUMNS).eq("parameters->>task_id", taskId).eq("parameters->>background", "true")
  if (userId) query = query.eq("shots.scenes.projects.user_id", userId)
  const { data, error } = await query.limit(1)
  if (error) { console.error("Background video lookup failed:", error.message); return null }
  return toTake(data?.[0])
}

/** The creator's background videos since `since`, newest first. */
export async function listBackgroundTakes(db: SupabaseClient, userId: string, since: Date): Promise<BackgroundTake[] | null> {
  const { data, error } = await db.from("shot_generations").select(COLUMNS)
    .eq("parameters->>background", "true").eq("shots.scenes.projects.user_id", userId)
    .gte("created_at", since.toISOString()).order("created_at", { ascending: false }).limit(20)
  if (error) { console.error("Background video list failed:", error.message); return null }
  return (data ?? []).map(toTake).filter((take): take is BackgroundTake => take !== null)
}

/** Every creator's videos still waiting since before `before`, oldest first (nightly sweep). */
export async function listStaleBackgroundTakes(db: SupabaseClient, before: Date, limit: number): Promise<BackgroundTake[]> {
  const { data, error } = await db.from("shot_generations").select(COLUMNS)
    .eq("parameters->>background", "true").eq("status", "processing")
    .lt("created_at", before.toISOString()).order("created_at", { ascending: true }).limit(limit)
  if (error) { console.error("Stale background videos lookup failed:", error.message); return [] }
  return (data ?? []).map(toTake).filter((take): take is BackgroundTake => take !== null)
}

/**
 * Copies a finished clip to our storage under one path per task, so two finishers that arrive
 * together end up with the same file rather than two.
 */
export async function storeTaskVideo(db: SupabaseClient, userId: string, taskId: string, url: string): Promise<string | null> {
  if (url.includes("/storage/v1/object/public/renders/")) return url
  if (!TASK_ID_PATTERN.test(taskId)) return null
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(90_000) })
    if (!response.ok) return null
    const bytes = Buffer.from(await response.arrayBuffer())
    if (!bytes.byteLength) return null
    const key = `${userId}/fast-video/${taskId}/video.mp4`
    const { error } = await db.storage.from("renders").upload(key, bytes, { contentType: "video/mp4", upsert: false })
    if (error && !/exist|duplicate/i.test(error.message)) return null
    return db.storage.from("renders").getPublicUrl(key).data.publicUrl || null
  } catch {
    return null
  }
}

async function close(db: SupabaseClient, take: BackgroundTake, update: { status: "completed" | "failed"; output_url: string | null; parameters?: Record<string, unknown> }): Promise<boolean> {
  const { data, error } = await db.from("shot_generations").update(update).eq("id", take.id).eq("status", "processing").select("id")
  if (error) throw new Error(`Background video not saved: ${error.message}`)
  return (data?.length ?? 0) > 0
}

/** Asks the provider how the task ended and, if it has, saves the clip or returns the units. */
export async function finishBackgroundTake(take: BackgroundTake, { db, checkStatus, settle, now = Date.now() }: Deps): Promise<BackgroundOutcome> {
  if (take.status === "completed" || take.status === "failed") return { status: take.status, url: take.url, error: take.error, changed: false }
  const waiting: BackgroundOutcome = { status: "processing", url: null, error: null, changed: false }
  const fail = async (message: string): Promise<BackgroundOutcome> => {
    const changed = await close(db, take, { status: "failed", output_url: null, parameters: { ...take.parameters, error: message } })
    await settle(take.userId, take.taskId, false)
    return { status: "failed", url: null, error: message, changed }
  }

  const result = await checkStatus(take.taskId)
  if (result.status === "failed") {
    // A failed status check (a network blip) says nothing about the video itself.
    return result.transient ? waiting : fail(normalizeGenerationError(result.error, "Generation failed"))
  }
  if (result.status === "completed") {
    // The provider charged for it, so the reservation becomes a spent generation.
    await settle(take.userId, take.taskId, true)
    const url = result.url ? await storeTaskVideo(db, take.userId, take.taskId, result.url) : null
    if (!url) return waiting
    const changed = await close(db, take, { status: "completed", output_url: url })
    return { status: "completed", url, error: null, changed }
  }
  if (isLostTask((result.debug as { stateRaw?: unknown } | undefined)?.stateRaw, take.createdAt, now)) return fail(LOST_TASK_MESSAGE)
  const started = Date.parse(take.createdAt)
  if (Number.isFinite(started) && now - started >= BACKGROUND_GIVE_UP_MS) return fail("This video never finished, so it was stopped. Nothing was charged. Try again.")
  return waiting
}
