/**
 * Read-only helpers for the presenter demo's Sales scenario (convex/lib/presenter/scenarios/sales.ts).
 * Internal only: nothing here is reachable from a browser.
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import { internalQuery, type QueryCtx } from "./_generated/server";
import { phoneKeyOf } from "./lib/compliance/recipients";

async function customerByPhone(ctx: QueryCtx, companyId: Id<"companies">, phone: string): Promise<Doc<"customers"> | null> {
  const key = phoneKeyOf(phone);
  if (!key) return null;
  return ctx.db
    .query("customers")
    .withIndex("by_company_phone_key", (q) => q.eq("companyId", companyId).eq("phoneKey", key))
    .first();
}

/** The first of these numbers no client or prospect of the company has yet, so a restart texts in as someone new. */
export const freshNumber = internalQuery({
  args: { companyId: v.id("companies"), phones: v.array(v.string()) },
  handler: async (ctx, args) => {
    for (const [index, phone] of args.phones.entries()) if (!(await customerByPhone(ctx, args.companyId, phone))) return index;
    return null;
  },
});

/**
 * Where the prospect who texted from this number stands: their newest opportunity, what the agent prepared for it
 * (and whether it waits for approval or went), the quote, and the booking with its visit.
 */
export const prospect = internalQuery({
  args: { companyId: v.id("companies"), phone: v.string() },
  handler: async (ctx, args) => {
    const customer = await customerByPhone(ctx, args.companyId, args.phone);
    if (!customer) return null;
    const opportunity = await ctx.db
      .query("salesOpportunities")
      .withIndex("by_company_customer", (q) => q.eq("companyId", args.companyId).eq("customerId", customer._id))
      .order("desc")
      .first();
    if (!opportunity) return { customerId: customer._id, name: customer.name, opportunity: null };
    const actions = await ctx.db
      .query("salesActions")
      .withIndex("by_company_opportunity", (q) => q.eq("companyId", args.companyId).eq("opportunityId", opportunity._id))
      .order("desc")
      .take(30);
    const quote = opportunity.quoteId ? await ctx.db.get(opportunity.quoteId) : null;
    const booking = opportunity.bookingId ? await ctx.db.get(opportunity.bookingId) : null;
    const approvals: { actionId: Id<"salesActions">; status: Doc<"approvals">["status"] }[] = [];
    for (const action of actions) {
      const approval = action.approvalId ? await ctx.db.get(action.approvalId) : null;
      if (approval) approvals.push({ actionId: action._id, status: approval.status });
    }
    return {
      customerId: customer._id,
      name: customer.name,
      opportunity: { id: opportunity._id, stage: opportunity.stage, milestone: opportunity.milestone ?? null },
      actions: actions.map((row) => ({ id: row._id, kind: row.kind, status: row.status, approval: approvals.find((a) => a.actionId === row._id)?.status ?? null })),
      quote: quote ? { id: quote._id, status: quote.status, totalCents: quote.visit?.totalCents ?? null } : null,
      booking: booking ? { id: booking._id, status: booking.status, jobId: booking.jobId ?? null, startsAt: booking.slot.startsAt } : null,
    };
  },
});
