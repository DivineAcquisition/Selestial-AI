/**
 * Charging a customer's saved card for what is left (lib/finance/savedCard.ts has the rules). A finished visit asks for it,
 * the hourly sweep asks again when that was lost, and the Owner can ask, or stop it.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import { internalMutation } from "./_generated/server";
import { cancelStartedPayments } from "./finance";
import { owned } from "./lib/access";
import { areaBuilders } from "./lib/builders";
import { userError } from "./lib/errors";
import { byMember } from "./lib/events";
import { requireFinance } from "./lib/finance/authority";
import { askForRest, authorizationFor, collect, stop } from "./lib/finance/savedCard";

const { ownerMutation } = areaBuilders("finance");

export const run = internalMutation({
  args: { invoiceId: v.id("invoices") },
  handler: async (ctx, args) => collect(ctx, args.invoiceId),
});

/** A visit was closed: what is left after its deposit is asked for, in a step of its own so closing the visit never waits on it. */
export const afterVisit = internalMutation({
  args: { jobId: v.id("jobs") },
  handler: async (ctx, args) => askForRest(ctx, args.jobId),
});

/** A payment somebody left open for a while is closed at the provider, so the saved card is never charged beside it. */
export const closeOpen = internalMutation({
  args: { invoiceId: v.id("invoices") },
  handler: async (ctx, args) => cancelStartedPayments(ctx, args.invoiceId),
});

/** Hourly: anything whose time came and whose own run was lost. */
export const sweep = internalMutation({
  // One that can't be settled (its customer was merged into another) keeps its place, so the list is read to the end, a page at a time.
  args: { cursor: v.optional(v.string()), before: v.optional(v.number()) },
  handler: async (ctx, args): Promise<number> => {
    const before = args.before ?? Date.now() - 10 * 60_000;
    const due = await ctx.db
      .query("paymentAuthorizations")
      .withIndex("by_collect", (q) => q.gt("collectAt", 0).lt("collectAt", before))
      .paginate({ cursor: args.cursor ?? null, numItems: 100 });
    if (!due.isDone) await ctx.scheduler.runAfter(0, internal.financeAutopay.sweep, { cursor: due.continueCursor, before });
    for (const row of due.page) if (row.collectInvoiceId) await ctx.scheduler.runAfter(0, internal.financeAutopay.run, { invoiceId: row.collectInvoiceId });
    return due.page.length;
  },
});

/** The Owner charges the saved card for a finished visit now: one closed without a review, or one the run for was lost. */
export const chargeNow = ownerMutation({
  fullPlan: true,
  args: { invoiceId: v.id("invoices") },
  handler: async (ctx, args) => {
    requireFinance(ctx, "initiate_payments");
    const invoice = await owned(ctx, args.invoiceId);
    const answer = await collect(ctx, invoice._id, byMember(ctx));
    return answer.state === "charging" ? { ok: true as const, words: "The saved card is being charged." } : { ok: false as const, words: answer.why };
  },
});

export const stopForInvoice = ownerMutation({
  fullPlan: true,
  args: { invoiceId: v.id("invoices") },
  handler: async (ctx, args) => {
    requireFinance(ctx, "edit");
    const invoice = await owned(ctx, args.invoiceId);
    const row = await authorizationFor(ctx, invoice);
    if (!row) throw userError("There is no saved card to stop for this invoice.");
    await stop(ctx, row, ctx.member._id, byMember(ctx));
    return null;
  },
});
