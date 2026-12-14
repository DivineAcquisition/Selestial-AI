/**
 * Plan names for screens that need only a name. It imports nothing, on purpose: browser code that shows a plan's name
 * should not pull in lib/billing/catalog.ts, which holds Expand's internal price (plans.ts priceVisible). names.test.ts
 * holds these to the catalog's own names.
 */
export const PLAN_NAMES = { essentials: "Essentials", operate: "Operate", expand: "Expand", recruiter: "Recruiter" } as const;
export type NamedPlan = keyof typeof PLAN_NAMES;

/** A verified plan's name, or null for no plan and the retired staff-set values (growth, scale), which grant nothing. */
export function planName(plan: string | null | undefined): string | null {
  return plan && Object.hasOwn(PLAN_NAMES, plan) ? PLAN_NAMES[plan as NamedPlan] : null;
}
