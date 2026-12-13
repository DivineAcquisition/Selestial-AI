/**
 * Internal test companies (the Owner's decision of December 13, 2026). Selestial's own and internal test companies in
 * production may run agent work that has no price there (billing not connected for them, or no published rate) as
 * test work: uncharged, with its model cost recorded, paid by Selestial, and reported apart from customers' work.
 *
 * Only a staff admin marks a company internal, with a note, and every change is kept (`internalCompanyMarks`, one row
 * per change; the newest is in force). It is never inferred from a name, a plan or a price. It changes nothing else:
 *
 *   - an unreleased agent stays unreleased: release flags are not funding, and this never bypasses them;
 *   - a company that has billing and a price is charged as usual;
 *   - plan, permissions and spending controls are checked as for any company.
 */
import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

export type InternalMark = { internal: boolean; at: number; by: Id<"staff">; note: string };

/** The mark in force for a company, or null when it was never marked. */
export async function internalMark(ctx: Pick<QueryCtx, "db">, companyId: Id<"companies">): Promise<InternalMark | null> {
  const row = await ctx.db
    .query("internalCompanyMarks")
    .withIndex("by_company_at", (q) => q.eq("companyId", companyId))
    .order("desc")
    .first();
  return row ? { internal: row.internal, at: row.at, by: row.by, note: row.note } : null;
}

/** Whether a staff admin marked this company as one of Selestial's own or an internal test company. */
export async function isInternalCompany(ctx: Pick<QueryCtx, "db">, companyId: Id<"companies">): Promise<boolean> {
  return (await internalMark(ctx, companyId))?.internal === true;
}

export const INTERNAL_TEST_WHY = "Internal test company: test work, uncharged and paid by Selestial.";
