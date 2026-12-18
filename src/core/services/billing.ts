import type { SupabaseClient } from "@supabase/supabase-js"
import { createAdminClient, hasSupabaseAdminEnv } from "@/infrastructure/supabase/admin"
import { BETA_LOCKED_MESSAGE, hasBetaAccess, isAdminEmail } from "@/core/services/beta-access"
import { DEFAULT_BETA_SETTINGS, parseDenialReason, quotaDeniedMessage, unitsGiven, unitsLeft, type BetaSettings } from "@/core/services/beta-allowance"

type SupabaseLike = SupabaseClient

export type BillingFeature = "studio" | "fast_video"

export type UsageQuotaResult = {
  allowed: boolean
  usedCount: number
  maxCount: number | null
  remaining: number | null
  reservationId?: string
  message?: string
}

export type BillingSnapshot = {
  planCode: string
  planName: string
  status: string
  maxProjects: number | null
  maxStudioGenerations: number | null
  maxFastVideoGenerations: number | null
  studioGenerationsUsed: number
  fastVideoGenerationsUsed: number
  /** The beta balance for video generations; null when it isn't set up on this server yet. */
  beta: {
    unlimited: boolean
    unitsLeft: number
    unitsGiven: number
    todayCount: number
    dailyCap: number | null
    paused: boolean
  } | null
}

const FEATURE_NAME: Record<BillingFeature, string> = {
  studio: "Scene Studio",
  fast_video: "Quick video",
}

export async function ensureUserBillingState(supabase: SupabaseLike, userId: string) {
  await supabase.rpc("ensure_user_billing_state", { p_user_id: userId })
}

export async function consumeUsageQuota(
  supabase: SupabaseLike,
  userId: string,
  feature: BillingFeature
): Promise<UsageQuotaResult> {
  const { data, error } = await supabase.rpc("consume_usage_quota", {
    p_user_id: userId,
    p_feature: feature,
  })

  if (error) {
    return {
      allowed: false,
      usedCount: 0,
      maxCount: null,
      remaining: null,
      message: "Unable to verify your plan limits right now. Please try again.",
    }
  }

  const row = Array.isArray(data) ? data[0] : data
  const usedCount = Number(row?.used_count ?? 0)
  const rawMax = row?.max_count == null ? null : Number(row.max_count)
  const maxCount = rawMax
  const remaining = row?.remaining == null ? null : Number(row.remaining)
  // The RPC performs the increment and limit check in the database. Never
  // reinterpret a denial here: doing so lets a job run without a recorded use.
  const allowed = row?.allowed === true

  if (!allowed) {
    return {
      allowed: false,
      usedCount,
      maxCount,
      remaining,
      message: maxCount == null
        ? `Unable to check your ${FEATURE_NAME[feature]} generations right now. Please try again.`
        : `You've used all your ${FEATURE_NAME[feature]} generations (${usedCount}/${maxCount}).`,
    }
  }

  return {
    allowed: true,
    usedCount,
    maxCount,
    remaining,
  }
}

/**
 * Reserve application allowance units (one by default). These are not Kie credit charges.
 * Fast Track passes more than one unit for longer clips.
 */
export async function reserveUsageQuota(
  supabase: SupabaseLike,
  userId: string,
  feature: BillingFeature,
  reservationId = crypto.randomUUID(),
  units = 1,
  /** Clips that share a batch (one reel) count once toward the beta daily cap. */
  batch?: string
): Promise<UsageQuotaResult> {
  if (!hasSupabaseAdminEnv()) return {
    allowed: false, usedCount: 0, maxCount: null, remaining: null,
    message: "Generations aren't set up on this server yet. Please contact the studio owner.",
  }
  // Private beta: generation is only for admins and approved Inner Circle members.
  const { data: { user: viewer } } = await supabase.auth.getUser()
  if (!(await hasBetaAccess(viewer?.email))) return {
    allowed: false, usedCount: 0, maxCount: null, remaining: null, message: BETA_LOCKED_MESSAGE,
  }
  const wholeUnits = Math.max(1, Math.floor(units))
  // The people who run the studio are never held back by the beta balance or daily cap.
  if (isAdminEmail(viewer?.email)) await markUnlimited(viewer!.email!)
  const args = { p_user_id: userId, p_feature: feature, p_reservation_id: reservationId, p_units: wholeUnits }
  let { data, error } = await supabase.rpc("reserve_usage_quota", batch ? { ...args, p_batch: batch } : args)
  // Until migration 0065 is applied there is no p_batch: each clip counts on its own.
  if (batch && error?.code === "PGRST202") ({ data, error } = await supabase.rpc("reserve_usage_quota", args))
  // Until migration 0042 is applied the database only has the one-unit function.
  // Fall back to it rather than block every generation.
  if (error?.code === "PGRST202") {
    console.warn("reserve_usage_quota(p_units) is missing; apply migration 0042. Reserving one unit.")
    ;({ data, error } = await supabase.rpc("reserve_usage_quota", {
      p_user_id: userId,
      p_feature: feature,
      p_reservation_id: reservationId,
    }))
  }
  if (error) return {
    allowed: false, usedCount: 0, maxCount: null, remaining: null,
    message: "Unable to reserve your Generations right now. Please try again.",
  }
  const row = Array.isArray(data) ? data[0] : data
  const usedCount = Number(row?.used_count ?? 0)
  const maxCount = row?.max_count == null ? null : Number(row.max_count)
  const remaining = row?.remaining == null ? null : Number(row.remaining)
  if (row?.allowed !== true || !row?.reservation_id) return {
    allowed: false, usedCount, maxCount, remaining,
    message: quotaDeniedMessage({
      reason: parseDenialReason(row?.reason), featureName: FEATURE_NAME[feature], usedCount, maxCount, remaining, units: wholeUnits,
    }),
  }
  return { allowed: true, usedCount, maxCount, remaining, reservationId: String(row.reservation_id) }
}

/** Admins: no beta balance or daily cap. Best effort; before migration 0061 there is nothing to mark. */
async function markUnlimited(email: string) {
  try {
    await createAdminClient().rpc("adjust_beta_allowance", { p_email: email, p_add_units: 0, p_unlimited: true })
  } catch {
    // The reservation below still runs; at worst an admin uses the normal balance.
  }
}

/**
 * Keeps a reservation open while the provider works on the task, so a task that fails later
 * gives its units back. False when it can't be linked (before migration 0061): commit instead.
 */
export async function attachReservationToTask(userId: string, reservationId: string, taskId: string): Promise<boolean> {
  if (!hasSupabaseAdminEnv()) return false
  try {
    const { data, error } = await createAdminClient()
      .from("usage_reservations")
      .update({ provider_task_id: taskId, updated_at: new Date().toISOString() })
      .eq("id", reservationId)
      .eq("user_id", userId)
      .eq("status", "reserved")
      .select("id")
    return !error && (data?.length ?? 0) > 0
  } catch {
    return false
  }
}

/** When a provider task finishes: commit its open reservation, or give the units back if it failed. */
export async function settleReservationForTask(userId: string, taskId: string, commit: boolean): Promise<void> {
  if (!hasSupabaseAdminEnv() || !taskId) return
  try {
    const { data } = await createAdminClient()
      .from("usage_reservations")
      .select("id")
      .eq("user_id", userId)
      .eq("provider_task_id", taskId)
      .eq("status", "reserved")
    for (const row of data || []) await settleUsageQuota(userId, String(row.id), commit)
  } catch {
    // Settling is retried on the next status check.
  }
}

/** When the held reservation for a provider task was made, or null when none is held. */
export async function reservationStartedAt(userId: string, taskId: string): Promise<string | null> {
  if (!hasSupabaseAdminEnv() || !taskId) return null
  try {
    const { data } = await createAdminClient()
      .from("usage_reservations")
      .select("created_at")
      .eq("user_id", userId)
      .eq("provider_task_id", taskId)
      .eq("status", "reserved")
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle()
    return data?.created_at ? String(data.created_at) : null
  } catch {
    return null
  }
}

/** The beta balance for the settings page. Null before migration 0061 is applied. */
async function readBetaSnapshot(userId: string): Promise<BillingSnapshot["beta"]> {
  if (!hasSupabaseAdminEnv()) return null
  try {
    const admin = createAdminClient()
    const [{ data: settingsRow, error: settingsError }, { data: balance }, jobs] = await Promise.all([
      admin.from("beta_settings").select("starting_units, daily_generation_cap, generation_paused").maybeSingle(),
      admin.from("beta_balances").select("bonus_units, units_used, unlimited").eq("user_id", userId).maybeSingle(),
      admin.rpc("beta_jobs_today", { p_user_id: userId }),
    ])
    // Before migration 0065 there is no beta_jobs_today: count each generation instead.
    let count: number | null = jobs.error ? null : Number(jobs.data ?? 0)
    if (count === null) {
      const legacy = await admin.from("usage_reservations").select("id", { count: "exact", head: true })
        .eq("user_id", userId).eq("feature", "fast_video").neq("status", "released").gt("beta_units", 0)
        .gte("created_at", utcDayStart().toISOString())
      count = legacy.count ?? 0
    }
    if (settingsError) return null
    const settings: BetaSettings = settingsRow ? {
      startingUnits: Number(settingsRow.starting_units),
      dailyGenerationCap: settingsRow.daily_generation_cap == null ? null : Number(settingsRow.daily_generation_cap),
      generationPaused: Boolean(settingsRow.generation_paused),
    } : DEFAULT_BETA_SETTINGS
    const mine = { bonusUnits: Number(balance?.bonus_units ?? 0), unitsUsed: Number(balance?.units_used ?? 0) }
    return {
      unlimited: Boolean(balance?.unlimited),
      unitsLeft: unitsLeft(settings, mine),
      unitsGiven: unitsGiven(settings, mine),
      todayCount: count ?? 0,
      dailyCap: settings.dailyGenerationCap,
      paused: settings.generationPaused,
    }
  } catch {
    return null
  }
}

function utcDayStart(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
}

/** Commit accepted jobs, or release a reservation after a definite rejection. */
export async function settleUsageQuota(
  userId: string,
  reservationId: string,
  commit: boolean
): Promise<boolean> {
  if (!hasSupabaseAdminEnv()) return false
  try {
    const { data, error } = await createAdminClient().rpc("settle_usage_quota", {
      p_user_id: userId,
      p_reservation_id: reservationId,
      p_commit: commit,
    })
    return !error && data === true
  } catch {
    return false
  }
}

export async function canCreateProject(supabase: SupabaseLike, userId: string) {
  await ensureUserBillingState(supabase, userId)

  const { data: entitlement, error: entitlementError } = await supabase
    .from("entitlements")
    .select("max_projects")
    .eq("user_id", userId)
    .maybeSingle()

  if (entitlementError) {
    return {
      allowed: false,
      message: "Could not validate project limit. Please try again.",
    }
  }

  const maxProjects: number | null =
    entitlement?.max_projects == null ? null : Number(entitlement.max_projects)
  if (maxProjects == null) {
    return { allowed: true }
  }

  const { count, error: countError } = await supabase
    .from("projects")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)

  if (countError) {
    return {
      allowed: false,
      message: "Could not validate project usage. Please try again.",
    }
  }

  const current = Number(count ?? 0)
  if (current >= maxProjects) {
    return {
      allowed: false,
      message: `Free plan project limit reached (${maxProjects}/${maxProjects}). Upgrade to Studio Pro for unlimited projects.`,
    }
  }

  return {
    allowed: true,
  }
}

export async function getBillingSnapshotForUser(
  supabase: SupabaseLike,
  userId: string
): Promise<BillingSnapshot | null> {
  await ensureUserBillingState(supabase, userId)

  const { data: entitlement } = await supabase
    .from("entitlements")
    .select("plan_code, max_projects, max_studio_generations, max_fast_video_generations")
    .eq("user_id", userId)
    .maybeSingle()

  const { data: usage } = await supabase
    .from("usage_counters")
    .select("studio_generations_used, fast_video_generations_used")
    .eq("user_id", userId)
    .maybeSingle()

  const { data: subscription } = await supabase
    .from("subscriptions")
    .select("plan_code, status")
    .eq("user_id", userId)
    .maybeSingle()

  const planCode = (entitlement?.plan_code || subscription?.plan_code || "creator_free") as string
  const { data: plan } = await supabase
    .from("plans")
    .select("code, name")
    .eq("code", planCode)
    .maybeSingle()

  return {
    planCode,
    planName: plan?.name || (planCode === "studio_pro" ? "Studio Pro" : "Creator Free"),
    status: subscription?.status || "active",
    maxProjects: entitlement?.max_projects == null ? null : Number(entitlement.max_projects),
    maxStudioGenerations:
      entitlement?.max_studio_generations == null ? null : Number(entitlement.max_studio_generations),
    maxFastVideoGenerations:
      entitlement?.max_fast_video_generations == null ? null : Number(entitlement.max_fast_video_generations),
    studioGenerationsUsed: Number(usage?.studio_generations_used ?? 0),
    fastVideoGenerationsUsed: Number(usage?.fast_video_generations_used ?? 0),
    beta: await readBetaSnapshot(userId),
  }
}
