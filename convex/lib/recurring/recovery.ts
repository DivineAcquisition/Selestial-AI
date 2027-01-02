/** What the bank has that this copy of the records doesn't, as the last look at it found (convex/recurringRecovery.ts). */
import type { Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { latest } from "./controls";

/** A payment the bank took on a client's saved card that no record here names. Its amount, its day and its id at the bank. */
export type Unmatched = { intentId: string; cents: number; at: number; authorizationId: string };

export async function lastCompare(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">) {
  return ctx.db
    .query("recurringOperations")
    .withIndex("by_company_kind", (q) => q.eq("companyId", companyId).eq("kind", "bank_compare"))
    .order("desc")
    .first();
}

/**
 * Why charging can't be switched on yet, or null. Only after Selestial switched it off for a restore: until the bank's list has
 * been read since then, all of it, and every payment on it is recorded here.
 */
export async function notYetComparable(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">): Promise<string | null> {
  const last = await lastCompare(ctx, companyId);
  if (last?.result && last.result !== "[]") return "Your bank has card payments that aren't recorded here yet. Record each one on its bill in Revenue, then ask Selestial to compare again.";
  const off = await latest(ctx, companyId, "collect");
  if (off?.by.kind !== "system" || off.on) return null;
  return last && last.updatedAt >= off.at && last.state === "done" ? null : "Selestial restored your records from a backup and is still holding them against your bank. Charging can be switched on once that is done.";
}
