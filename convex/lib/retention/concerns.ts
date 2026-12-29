/**
 * A customer's unresolved concerns, which hold any promotion to them: an open recovery or continuity case, and a
 * complaint Care is handling that no open case already counts (docs/workflows/09-cross-agent.md). Kept free of the
 * schema graph so the send policy (lib/messaging/policy.ts) can read it without an import cycle.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { OPEN_STATUSES } from "../clientCare/requestStatus";

export async function openCasesFor(ctx: QueryCtx, companyId: Id<"companies">, customerId: Id<"customers">): Promise<Doc<"retentionCases">[]> {
  const rows = await ctx.db
    .query("retentionCases")
    .withIndex("by_company_customer", (q) => q.eq("companyId", companyId).eq("customerId", customerId))
    .order("desc")
    .take(100);
  return rows.filter((row) => row.status !== "closed");
}

/**
 * The customer's unresolved concerns: an open recovery or continuity case, and a complaint Care is handling that no open
 * case already counts (a complaint reported in conversation before its recovery case is opened, or while that step waits
 * for approval). A feedback request that is out is not a concern, and neither is `own`, the case an offer itself is on.
 */
export async function openConcernsFor(ctx: QueryCtx, companyId: Id<"companies">, customerId: Id<"customers">, own?: Id<"retentionCases">): Promise<{ count: number; cases: Doc<"retentionCases">[]; complaints: Doc<"careRequests">[] }> {
  const cases = (await openCasesFor(ctx, companyId, customerId)).filter((row) => row._id !== own && (row.kind === "recovery" || row.kind === "continuity"));
  const counted = new Set<string>(cases.map((row) => row._id));
  const complaints = (
    await ctx.db
      .query("careRequests")
      .withIndex("by_company_customer", (q) => q.eq("companyId", companyId).eq("customerId", customerId))
      .order("desc")
      .take(100)
  ).filter((row) => row.category === "complaint" && OPEN_STATUSES.includes(row.status) && !(row.retentionCaseId && counted.has(row.retentionCaseId)));
  return { count: cases.length + complaints.length, cases, complaints };
}

/** Why a promotion waits, in words: how many concerns are open and where they are. */
export function concernWords(concerns: { count: number; complaints: unknown[] }): string {
  const where = concerns.complaints.length ? ` (${concerns.complaints.length === concerns.count ? "a complaint Care is handling" : "including a complaint Care is handling"})` : "";
  return `${concerns.count} open ${concerns.count === 1 ? "issue" : "issues"}${where} must be resolved first. No offer goes out over an unresolved concern.`;
}
