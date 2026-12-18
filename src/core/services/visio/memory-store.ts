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

export async function saveMemory(db: Db, userId: string, memory: CreativeMemory): Promise<string | null> {
  const { error } = await table(db).upsert({ user_id: userId, data: memory, updated_at: new Date().toISOString() } as never, { onConflict: "user_id" })
  if (missingTable(error)) return MEMORY_NOT_READY
  return error ? "Couldn't save to Visio's memory. Try again." : null
}

/** How the creator wants names said; empty when there's nothing saved or the table isn't there yet. */
export async function rememberedPronunciations(db: Db, userId: string) {
  const got = await loadMemory(db, userId).catch(() => null)
  return got && "memory" in got ? got.memory.say : []
}
