/**
 * The cleaners who work with a company now. Read by status, one at a time: taken in one go they come in the order their
 * statuses are spelled, so the people who left came first, and once a few hundred had left nobody else was ever reached.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { CLEANER_STATUSES } from "../statuses";

const WORKING = CLEANER_STATUSES.filter((status) => status !== "ended");
/** The most of each status one page reads, as the Cleaners page does (records.ts). */
const AT_MOST = 1000;

export async function currentCleaners(ctx: Pick<QueryCtx, "db">, companyId: Id<"companies">): Promise<Doc<"cleaners">[]> {
  const rows: Doc<"cleaners">[] = [];
  for (const status of WORKING)
    rows.push(
      ...(await ctx.db
        .query("cleaners")
        .withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", status))
        .take(AT_MOST)),
    );
  return rows;
}
