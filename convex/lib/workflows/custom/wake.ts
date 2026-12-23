/**
 * Asks the runs listening to a record to look at it again (runner.ts `look`), once what just changed has been saved.
 * Called for every recorded event (runs.ts), and directly where something a run may stop for is saved without an
 * event of its own: a client writing in. It never decides anything, so asking once too often does no harm.
 */
import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { MutationCtx } from "../../../_generated/server";

export async function wakeRunsFor(ctx: MutationCtx, companyId: Id<"companies">, refs: Iterable<string>): Promise<void> {
  const woken = new Set<Id<"customWorkflowRuns">>();
  for (const ref of refs) {
    for (const row of await ctx.db.query("customWorkflowWatches").withIndex("by_company_ref", (q) => q.eq("companyId", companyId).eq("ref", ref)).take(50)) woken.add(row.runId);
  }
  for (const runId of woken) await ctx.scheduler.runAfter(0, internal.workflowRuns.poke, { runId });
}
