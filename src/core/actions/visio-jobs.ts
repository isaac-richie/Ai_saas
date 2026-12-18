"use server"

import { createClient } from "@/infrastructure/supabase/server"
import { checkRateLimit } from "@/core/utils/security/rate-limit"
import { MAX_JOB_UNITS } from "@/core/services/visio/job"

/**
 * Starts a budget for one job the creator hands to Visio. The images and clips the job makes carry
 * its id, and the server refuses any that would take it past the limit.
 */
export async function startVisioBudget(maxUnits: unknown): Promise<{ data?: { id: string; max: number }; error?: string }> {
  const max = Number(maxUnits)
  if (!Number.isInteger(max) || max < 1 || max > MAX_JOB_UNITS) return { error: `Give Visio a limit between 1 and ${MAX_JOB_UNITS} units.` }
  const db = await createClient()
  const { data: { user } } = await db.auth.getUser()
  if (!user) return { error: "Please sign in again." }
  if (!checkRateLimit(`visio-budget:${user.id}`, { max: 6, windowMs: 60_000 }).allowed) return { error: "Please wait a moment before starting another job." }
  const { data, error } = await (db as unknown as { from: (t: string) => ReturnType<typeof db.from> }).from("visio_budgets")
    .insert({ user_id: user.id, max_units: max } as never).select("id").single()
  if (error || !data) return { error: error && ["42P01", "PGRST205"].includes(error.code ?? "") ? "Budgeted Visio jobs need a database update (migration 0066)." : "Couldn't start the job. Try again." }
  return { data: { id: String((data as { id: unknown }).id), max } }
}
