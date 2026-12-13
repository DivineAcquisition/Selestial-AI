/**
 * A change in the records an objective measures: its active objectives are checked soon, instead of waiting for
 * the sweep. Kept apart from the engine so record modules can call it without importing the runtime.
 */
import { internal } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";

export async function noticeObjectives(ctx: MutationCtx, companyId: Id<"companies">, kind: string): Promise<void> {
  const active = await ctx.db
    .query("objectives")
    .withIndex("by_company_kind_state", (q) => q.eq("companyId", companyId).eq("kind", kind).eq("state", "active"))
    .take(20);
  for (const objective of active) await ctx.scheduler.runAfter(0, internal.objectives.evaluateNow, { objectiveId: objective._id, reason: "event" });
}
