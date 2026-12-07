/**
 * What Prospector counts, and how. Sourced is not caused: a contract or payment from an account Prospector found
 * is shown as "sourced by Prospector", never as revenue Prospector made.
 *
 *  - A qualified positive reply: an organization whose interest Prospector qualified (decision 5), counted once.
 *  - A walkthrough booked: an assessment saved on Calendar with a time, for the customer of an opportunity
 *    Prospector handed to Sales, made after the handoff (decision 6). A request or a sent link never counts.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";

type Ctx = QueryCtx | MutationCtx;

export async function walkthroughsBooked(ctx: Ctx, companyId: Id<"companies">, orgs: readonly Doc<"prospectorOrganizations">[]): Promise<{ count: number; organizationIds: Id<"prospectorOrganizations">[] }> {
  const handed = orgs.filter((org) => org.opportunityId && org.handedOffAt !== undefined);
  if (!handed.length) return { count: 0, organizationIds: [] };
  const byCustomer = new Map<Id<"customers">, Doc<"prospectorOrganizations">>();
  for (const org of handed) {
    const opportunity = await ctx.db.get(org.opportunityId!);
    if (opportunity && opportunity.companyId === companyId && opportunity.customerId) byCustomer.set(opportunity.customerId, org);
  }
  const rows: Doc<"assessments">[] = [];
  for (const status of ["scheduled", "completed"] as const) {
    rows.push(
      ...(await ctx.db
        .query("assessments")
        .withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", status))
        .order("desc")
        .take(500)),
    );
  }
  const counted = new Set<Id<"prospectorOrganizations">>();
  for (const row of rows) {
    const org = byCustomer.get(row.customerId);
    if (!org || row.scheduledAt === undefined || row.createdAt < (org.handedOffAt ?? Infinity)) continue;
    counted.add(org._id);
  }
  return { count: counted.size, organizationIds: [...counted] };
}
