/**
 * Where a page lets Visio attach a job's budget id, so the generations it starts carry it and the
 * server can refuse any that would go past the limit. Kept off the page markup.
 */
export const ugcBudget = new WeakMap<HTMLElement, (budgetId: string | null) => void>()
