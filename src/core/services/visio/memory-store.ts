import type { createClient } from "@/infrastructure/supabase/server"
import { readMemory, type CreativeMemory } from "./memory"

/** Reading and saving Visio's memory row. Server code only; the actions check who is signed in. */
type Db = Awaited<ReturnType<typeof createClient>>
export const MEMORY_NOT_READY = "Visio's memory needs a database update (migration 0066)."
const missingTable = (e: { code?: string } | null) => Boolean(e && ["42P01", "PGRST205", "PGRST204", "42703"].includes(e.code ?? ""))
// The memory table is newer than the generated database types.
const table = (db: Db) => (db as unknown as { from: (t: string) => ReturnType<Db["from"]> }).from("creative_memory")

export async function loadMemory(db: Db, userId: string): Promise<{ memory: CreativeMemory } | { error: string }> {
  const { data, error } = await table(db).select("data").eq("user_id", userId).maybeSingle()
  if (missingTable(error)) return { error: MEMORY_NOT_READY }
  if (error) return { error: "Couldn't read Visio's memory. Try again." }
  return { memory: readMemory((data as { data?: unknown } | null)?.data, userId) }
}

// Both studios and the director use the owner-scoped 0066 row. Retry a
// concurrent write against the newest row so neither namespace erases the other.
export async function changeMemory(db: Db, userId: string, mutate: (row: Record<string,unknown>) => Record<string,unknown> | null) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const read = await table(db).select("data,updated_at").eq("user_id",userId).maybeSingle()
    if (read.error) return false
    const row = read.data as unknown as {data:Record<string,unknown>;updated_at:string}|null
    const data = mutate(row?.data ?? {})
    if (!data) return true
    const updated_at = new Date(Math.max(Date.now(), row ? Date.parse(row.updated_at)+1 : 0)).toISOString()
    const write = row
      ? table(db).update({data,updated_at} as never).eq("user_id",userId).eq("updated_at",row.updated_at)
      : table(db).insert({user_id:userId,data,updated_at} as never)
    const saved = await write.select("user_id").maybeSingle()
    if (saved.data && !saved.error) return true
    if (saved.error && saved.error.code !== "23505") return false
  }
  return false
}

export async function saveMemory(db: Db, userId: string, memory: CreativeMemory): Promise<string | null> {
  const ok = await changeMemory(db,userId,row=>({...memory,...(row.director ? {director:row.director} : {})}))
  return ok ? null : "Couldn't save to Visio's memory. Try again."
}

/** How the creator wants names said; empty when there's nothing saved or the table isn't there yet. */
export async function rememberedPronunciations(db: Db, userId: string) {
  const got = await loadMemory(db, userId).catch(() => null)
  return got && "memory" in got ? got.memory.say : []
}
