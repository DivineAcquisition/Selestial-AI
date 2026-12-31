/**
 * The proposed offers (convex/lib/economics/proposals.ts) as Autumn plans, for the SANDBOX only and never part of what
 * `atmn push` sends: billing/autumn.config.ts doesn't read this file. `proposedCatalog` is the planned catalog with the new
 * plans beside it, so the drift check can show what approving them would do: only additions, no edited price, nothing gone.
 *
 * Stripe's products and prices are made by Autumn from these; Selestial never makes one itself.
 */
import { PROPOSAL_VERSION, PROPOSED_OFFERS } from "../convex/lib/economics/proposals";
import { AUTUMN } from "../convex/lib/billing/catalog";
import { catalogDrift, plannedCatalog, type Drift, type LivePlan, type PlannedCatalog, type PlannedPlan } from "./catalog.plan";

export function proposedPlans(planned: PlannedCatalog): PlannedPlan[] {
  return PROPOSED_OFFERS.flatMap((row) => {
    if (!row.autumnPlanId) return [];
    const like = planned.plans.find((plan) => plan.id === AUTUMN.plans[row.plan])!;
    return [{ ...like, id: row.autumnPlanId, name: row.name, monthlyCents: Math.round(row.path.startUsd * 100) }];
  });
}

export function proposedCatalog(env: Record<string, string | undefined> = process.env): PlannedCatalog {
  if (env.AUTUMN_SECRET_KEY?.trim().startsWith("am_sk_live_")) throw new Error("The proposed offers are for the sandbox only.");
  const planned = plannedCatalog(env);
  return { ...planned, version: `${planned.version}+${PROPOSAL_VERSION}`, plans: [...planned.plans, ...proposedPlans(planned)] };
}

const asLive = (plans: readonly PlannedPlan[]): LivePlan[] => plans.map((plan) => ({ id: plan.id, ...(plan.monthlyCents !== undefined ? { price: { amount: plan.monthlyCents / 100, interval: "month" } } : {}), items: plan.items.map((item) => ({ feature_id: item.featureId, ...(item.included !== undefined ? { included: item.included } : {}), ...(item.price ? { price: { amount: item.price.amount, billing_units: item.price.billingUnits } } : {}) })) }));

/** Applying the proposal to the catalog as it is planned today, and taking it back. Neither calls Autumn. */
export function dryRunCatalog(env: Record<string, string | undefined> = process.env): { apply: Drift; rollBack: { archive: string[]; drift: Drift } } {
  const now = plannedCatalog(env);
  const next = proposedCatalog(env);
  const features = now.features.map((row) => ({ id: row.id }));
  const apply = catalogDrift(next, { plans: asLive(now.plans), features });
  const archive = proposedPlans(now).map((plan) => plan.id);
  const after = asLive(next.plans).map((plan) => (archive.includes(plan.id) ? { ...plan, archived: true } : plan));
  return { apply, rollBack: { archive, drift: catalogDrift(now, { plans: after, features }) } };
}
