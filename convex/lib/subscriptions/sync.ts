/**
 * What happens on Selestial's side when billing sync stores a new plan for a company (convex/billing.ts storeAccount):
 * the team-limit exemption ends if the company left Operate or higher, and a waitlist invitation the company used is
 * recorded as converted. Nothing here grants a plan: Autumn already said what the company has.
 */
import type { Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import type { PlanId } from "../billing/catalog";
import { onPlanStored } from "./limits";

export async function afterPlanStored(ctx: MutationCtx, companyId: Id<"companies">, plan: PlanId | null, now = Date.now()): Promise<void> {
  await onPlanStored(ctx, companyId, plan, now);
  if (plan !== "expand") return;
  const entries = await ctx.db
    .query("waitlistEntries")
    .withIndex("by_company_plan", (q) => q.eq("companyId", companyId).eq("plan", "expand"))
    .take(5);
  for (const entry of entries) {
    if (entry.conversion) continue;
    await ctx.db.patch(entry._id, { conversion: { companyId, plan, at: now }, invitation: { ...entry.invitation, state: entry.invitation.state === "invited" ? "accepted" : entry.invitation.state }, updatedAt: now });
  }
}
