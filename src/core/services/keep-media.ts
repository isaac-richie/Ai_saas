import type { SupabaseClient } from "@supabase/supabase-js"

/**
 * Keeps finished pictures and clips. Providers hand back a temporary link that stops working after a
 * while, so each file is copied to our own storage. A copy that fails is logged with its reason and
 * tried again: by the open page, by My videos and by the nightly sweep, for as long as the
 * temporary file is there.
 */

type Kind = "image" | "video"
export type CopyResult = { ok: true; url: string } | { ok: false; gone: boolean; reason: string }
export type RescueState = "saved" | "lost" | "waiting"

const KEPT = "/storage/v1/object/public/renders/"
/** A brand-new file can answer "not found" for a moment, so only an older one counts as gone. */
export const LOST_AFTER_MS = 24 * 60 * 60 * 1000
export const lostMessage = (kind: Kind) => `This ${kind === "video" ? "video" : "picture"} wasn't saved in time, and its temporary copy is gone.`

/** Links that stop working. Also the only hosts a rescue may read from: creators can edit their own rows. */
export function isTemporaryUrl(url: string | null | undefined): url is string {
  if (!url) return false
  try {
    const { protocol, hostname } = new URL(url)
    return protocol === "https:" && (hostname.endsWith(".aiquickdraw.com") || hostname === "oaidalleapiprodscus.blob.core.windows.net")
  } catch {
    return false
  }
}

const EXTENSIONS: [RegExp, string][] = [[/jpe?g/, "jpg"], [/webp/, "webp"], [/png/, "png"], [/webm/, "webm"], [/quicktime/, "mov"], [/mp4/, "mp4"]]

type CopyInput = { url: string; userId: string; shotId: string; name: string; kind: Kind }
type CopyOptions = { attempts?: number; fetcher?: typeof fetch; wait?: (ms: number) => Promise<void> }

/** Copies one file to storage. `name` is fixed per take, so two copies at once end up as one file. */
export async function copyToStorage(db: SupabaseClient, input: CopyInput, options: CopyOptions = {}): Promise<CopyResult> {
  if (input.url.includes(KEPT)) return { ok: true, url: input.url }
  const { attempts = 3, fetcher = fetch, wait = (ms) => new Promise<void>((done) => setTimeout(done, ms)) } = options
  let file: { bytes: Buffer; type: string } | null = null
  let gone = false
  let reason = "unknown"

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (attempt) await wait(attempt * 1000)
    try {
      if (!file) {
        const response = await fetcher(input.url, { signal: AbortSignal.timeout(input.kind === "video" ? 90_000 : 45_000) })
        gone = response.status === 404 || response.status === 410
        if (!response.ok) { reason = `download answered ${response.status}`; continue }
        const type = (response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase()
        // An error page can arrive as a success; never store one as a picture.
        if (/^text\/|json|xml/.test(type)) { reason = `download was ${type}`; continue }
        const bytes = Buffer.from(await response.arrayBuffer())
        if (!bytes.byteLength) { reason = "download was empty"; continue }
        file = { bytes, type: /^(image|video)\//.test(type) ? type : input.kind === "video" ? "video/mp4" : "image/png" }
      }
      const { bytes, type } = file
      const ext = EXTENSIONS.find(([pattern]) => pattern.test(type))?.[1] ?? (input.kind === "video" ? "mp4" : "png")
      const key = `${input.userId}/shots/${input.shotId}/${input.name.replace(/[^\w-]/g, "_")}.${ext}`
      const bucket = db.storage.from("renders")
      const { error } = await bucket.upload(key, bytes, { contentType: type, upsert: false })
      if (error && !/exist|duplicate/i.test(error.message)) { reason = `storage refused ${bytes.byteLength} bytes: ${error.message}`; continue }
      const url = bucket.getPublicUrl(key).data.publicUrl
      if (url) return { ok: true, url }
      reason = "storage gave no link"
    } catch (error) {
      gone = false
      reason = error instanceof Error ? error.message : "copy failed"
    }
  }
  console.error(`Media not saved (${input.kind} ${input.name}): ${reason}`)
  return { ok: false, gone, reason }
}

export type UnsavedTake = { id: string; shotId: string; userId: string; url: string; createdAt: string; parameters: Record<string, unknown> | null }

export const takeKind = (url: string, parameters: Record<string, unknown> | null): Kind =>
  parameters?.output_type === "video" || /\.(mp4|webm|mov)($|\?)/i.test(url) || url.includes("aiquickdraw.com/p/") ? "video" : "image"

/** Tries again to keep a finished take that is still on a temporary link. */
export async function rescueTake(db: SupabaseClient, take: UnsavedTake, options: CopyOptions & { now?: number } = {}): Promise<{ state: RescueState; url: string | null }> {
  if (!isTemporaryUrl(take.url)) return { state: "waiting", url: take.url }
  const kind = takeKind(take.url, take.parameters)
  const copy = await copyToStorage(db, { url: take.url, userId: take.userId, shotId: take.shotId, name: take.id, kind }, { attempts: 2, ...options })
  // Only while the take still has this link: someone else may have saved it meanwhile.
  const update = async (values: Record<string, unknown>) => {
    const { error } = await db.from("shot_generations").update(values).eq("id", take.id).eq("output_url", take.url)
    if (error) console.error("Saved media not recorded:", error.message)
    return !error
  }
  if (copy.ok) return (await update({ output_url: copy.url })) ? { state: "saved", url: copy.url } : { state: "waiting", url: take.url }

  const age = (options.now ?? Date.now()) - Date.parse(take.createdAt)
  if (!copy.gone || !(age > LOST_AFTER_MS)) return { state: "waiting", url: take.url }
  const recorded = await update({
    status: "failed", output_url: null,
    parameters: { ...(take.parameters ?? {}), output_type: kind, error: lostMessage(kind), file_lost: true, lost_url: take.url },
  })
  if (!recorded) return { state: "waiting", url: take.url }
  await db.from("shots").update({ approved_take_id: null }).eq("id", take.shotId).eq("approved_take_id", take.id)
  return { state: "lost", url: null }
}

type Joined<T> = T | T[] | null | undefined
const one = <T,>(value: Joined<T>): T | null => (Array.isArray(value) ? value[0] ?? null : value ?? null)

/** Every creator's finished takes still on a temporary link, newest first (nightly sweep). */
export async function listUnsavedTakes(db: SupabaseClient, limit: number): Promise<UnsavedTake[]> {
  const { data, error } = await db.from("shot_generations")
    .select("id,shot_id,output_url,parameters,created_at,shots!shot_generations_shot_id_fkey!inner(scenes!inner(projects!inner(user_id)))")
    .in("status", ["completed", "approved"]).like("output_url", "https://%.aiquickdraw.com/%")
    .order("created_at", { ascending: false }).limit(limit)
  if (error) { console.error("Unsaved media lookup failed:", error.message); return [] }
  return (data ?? []).flatMap((row) => {
    const shot = one(row.shots as Joined<{ scenes?: Joined<{ projects?: Joined<{ user_id?: string }> }> }>)
    const userId = one(one(shot?.scenes)?.projects)?.user_id
    if (!userId || !isTemporaryUrl(row.output_url)) return []
    return [{ id: row.id, shotId: row.shot_id, userId, url: row.output_url, createdAt: row.created_at, parameters: (row.parameters ?? null) as Record<string, unknown> | null }]
  })
}
