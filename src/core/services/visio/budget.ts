/**
 * A delegated Visio job carries a budget: the most units it may spend. Every generation the job
 * starts takes its units from the budget first, in one database statement, so the cap holds even
 * when several requests arrive at once. Nothing is spent from the allowance when the budget says no.
 */
type Rpc = { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }> }

export const BUDGET_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function spendFromBudget(db: unknown, budgetId: string | null | undefined, units: number): Promise<{ ok: true } | { error: string }> {
  if (!budgetId) return { ok: true }
  if (!BUDGET_ID.test(budgetId)) return { error: "This Visio job's budget couldn't be checked. Nothing was spent." }
  const { data, error } = await (db as Rpc).rpc("spend_visio_budget", { p_budget: budgetId, p_units: units })
  if (error) return { error: "Budgeted Visio jobs need a database update (migration 0066). Nothing was spent." }
  if (data !== true) return { error: "This Visio job reached its budget, so I stopped. Nothing more was spent." }
  return { ok: true }
}

/** Gives the units back when the generation was refused before it started. */
export async function returnToBudget(db: unknown, budgetId: string | null | undefined, units: number) {
  if (!budgetId || !BUDGET_ID.test(budgetId)) return
  await (db as Rpc).rpc("release_visio_budget", { p_budget: budgetId, p_units: units }).then(() => undefined, () => undefined)
}
