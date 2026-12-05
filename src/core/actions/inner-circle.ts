"use server"

import { revalidatePath } from "next/cache"
import { createAdminClient } from "@/infrastructure/supabase/admin"
import { createClient } from "@/infrastructure/supabase/server"
import { isAdminEmail } from "@/core/services/beta-access"
import { parseBetaSettingsForm, parseTopUp } from "@/core/services/beta-allowance"

const STATUSES = ["pending", "active"] as const

/** Admin only: let an Inner Circle member into the private beta ("active"), or take access back ("pending"). */
export async function setInnerCircleAccess(formData: FormData) {
  const id = String(formData.get("id") || "")
  const status = String(formData.get("status") || "")
  if (!/^[0-9a-f-]{36}$/i.test(id) || !(STATUSES as readonly string[]).includes(status)) return

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!isAdminEmail(user?.email)) return

  await createAdminClient().from("inner_circle_waitlist").update({ status }).eq("id", id)
  revalidatePath("/dashboard/inner-circle")
}

export type AllowanceActionState = { ok?: string; error?: string } | null

/**
 * Admin only: permanently delete a sign-up (a duplicate or a fake). Their tokens, consents and
 * referral records go with it. If they were counted as someone's referral, that referrer's count
 * drops by one so the leaderboard stays fair.
 */
export async function deleteInnerCircleMember(_prev: AllowanceActionState, formData: FormData): Promise<AllowanceActionState> {
  if (!(await requireAdmin())) return { error: "Only admins can delete members." }
  const id = String(formData.get("id") || "")
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { error: "Missing member." }

  const db = createAdminClient()
  // Read before deleting: the delete removes this person's referral records too.
  const { data: counted } = await db.from("inner_circle_referral_events")
    .select("referrer_id").eq("referred_id", id).eq("outcome", "counted").maybeSingle()

  const { data: removed, error } = await db.from("inner_circle_waitlist").delete().eq("id", id).select("id")
  if (error) return { error: "That didn't delete. Try again." }
  if (!removed?.length) {
    revalidatePath("/dashboard/inner-circle")
    return { error: "This member was already deleted." }
  }

  if (counted?.referrer_id) {
    const { data: referrer } = await db.from("inner_circle_waitlist").select("referral_count").eq("id", counted.referrer_id).maybeSingle()
    if (referrer) {
      await db.from("inner_circle_waitlist")
        .update({ referral_count: Math.max(0, (referrer.referral_count ?? 0) - 1) })
        .eq("id", counted.referrer_id)
    }
  }
  revalidatePath("/dashboard/inner-circle")
  return { ok: "Deleted." }
}

async function requireAdmin() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  return isAdminEmail(user?.email)
}

const NOT_SET_UP = "Beta balances aren't set up yet. Apply migration 0061 in Supabase first."

/** Admin only: add units to a tester's beta balance (a negative number takes units back). */
export async function topUpBetaUnits(_prev: AllowanceActionState, formData: FormData): Promise<AllowanceActionState> {
  if (!(await requireAdmin())) return { error: "Only admins can change balances." }
  const email = String(formData.get("email") || "").trim().toLowerCase()
  const units = parseTopUp(formData.get("units"))
  if (!email.includes("@")) return { error: "Missing email." }
  if (units == null) return { error: "Enter a whole number of units, up to 1000." }
  const { error } = await createAdminClient().rpc("adjust_beta_allowance", { p_email: email, p_add_units: units, p_unlimited: null })
  if (error) return { error: allowanceError(error) }
  revalidatePath("/dashboard/inner-circle")
  return { ok: units > 0 ? `Added ${units}.` : `Took back ${-units}.` }
}

/** Admin only: switch a tester's beta limits off (unlimited) or back on. */
export async function setBetaUnlimited(_prev: AllowanceActionState, formData: FormData): Promise<AllowanceActionState> {
  if (!(await requireAdmin())) return { error: "Only admins can change balances." }
  const email = String(formData.get("email") || "").trim().toLowerCase()
  const unlimited = formData.get("unlimited") === "true"
  if (!email.includes("@")) return { error: "Missing email." }
  const { error } = await createAdminClient().rpc("adjust_beta_allowance", { p_email: email, p_add_units: 0, p_unlimited: unlimited })
  if (error) return { error: allowanceError(error) }
  revalidatePath("/dashboard/inner-circle")
  return { ok: unlimited ? "Now unlimited." : "Limits back on." }
}

/** Admin only: the starting balance everyone gets and the daily cap. */
export async function saveBetaSettings(_prev: AllowanceActionState, formData: FormData): Promise<AllowanceActionState> {
  if (!(await requireAdmin())) return { error: "Only admins can change beta settings." }
  const parsed = parseBetaSettingsForm({ startingUnits: formData.get("startingUnits"), dailyGenerationCap: formData.get("dailyGenerationCap") })
  if (!parsed) return { error: "Use whole numbers from 0 to 1000. Leave the daily cap empty for no cap." }
  const { error } = await createAdminClient().from("beta_settings")
    .upsert({ id: true, starting_units: parsed.startingUnits, daily_generation_cap: parsed.dailyGenerationCap, updated_at: new Date().toISOString() })
  if (error) return { error: allowanceError(error) }
  revalidatePath("/dashboard/inner-circle")
  return { ok: "Saved." }
}

/** Admin only: the emergency switch that stops every new generation (studio and video). */
export async function setGenerationPaused(_prev: AllowanceActionState, formData: FormData): Promise<AllowanceActionState> {
  if (!(await requireAdmin())) return { error: "Only admins can pause generation." }
  const paused = formData.get("paused") === "true"
  const { error } = await createAdminClient().from("beta_settings")
    .upsert({ id: true, generation_paused: paused, updated_at: new Date().toISOString() })
  if (error) return { error: allowanceError(error) }
  revalidatePath("/dashboard/inner-circle")
  return { ok: paused ? "Generation paused." : "Generation is back on." }
}

function allowanceError(error: { message?: string; code?: string }) {
  if (error.message?.includes("no_account")) return "This person hasn't signed in to the studio yet. Top them up after their first sign-in."
  if (error.code === "PGRST202" || error.code === "42P01" || error.code === "PGRST205") return NOT_SET_UP
  return "That didn't save. Try again."
}
