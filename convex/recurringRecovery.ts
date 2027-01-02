/**
 * After a restore (docs/recurring/09-runbook.md, "After a restore"): the records are as they were at the backup, and the bank is
 * as it is now. A visit finished and paid for since then looks unfinished here, and closing it again would charge the card
 * again. So, before anyone is let in: stop charging for every company, hold the bank's own list against these records, and let
 * a company charge again only once nothing on that list is missing here.
 *
 * Nothing here charges, refunds or records a payment. Staff run it from a terminal, on the restored deployment.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { recordEvent } from "./lib/events";
import { listHolds } from "./lib/finance/stripe";
import { controlOn } from "./lib/recurring/controls";
import { notYetComparable, type Unmatched } from "./lib/recurring/recovery";

/** Turns charging saved cards off for every company, a page at a time. Run again, it changes nothing more. */
export const stopCharging = internalMutation({
  args: { reason: v.string(), cursor: v.optional(v.union(v.string(), v.null())), stopped: v.optional(v.number()) },
  handler: async (ctx, args): Promise<{ stopped: number; cursor: string | null; done: boolean }> => {
    const page = await ctx.db.query("companies").paginate({ cursor: args.cursor ?? null, numItems: 100 });
    let stopped = args.stopped ?? 0;
    for (const company of page.page) {
      if (company.deletedAt !== undefined || !(await controlOn(ctx, company._id, "collect"))) continue;
      await ctx.db.insert("recurringControls", { companyId: company._id, control: "collect", on: false, reason: args.reason.slice(0, 300), by: { kind: "system" }, at: Date.now() });
      await recordEvent(ctx, { companyId: company._id, type: "recurring.control_changed", actor: { kind: "system" }, subject: { table: "companies", id: company._id }, data: { control: "collect", on: false, reason: args.reason.slice(0, 300) } });
      stopped += 1;
    }
    return { stopped, cursor: page.isDone ? null : page.continueCursor, done: page.isDone };
  },
});

/** Lets a company charge again that doesn't have Recurring to do it from. Refused until its bank's list and these records agree. */
export const allowCharging = internalMutation({
  args: { companyId: v.id("companies"), reason: v.string() },
  handler: async (ctx, args): Promise<{ on: boolean; why: string | null }> => {
    if (await controlOn(ctx, args.companyId, "collect")) return { on: true, why: null };
    const why = await notYetComparable(ctx, args.companyId);
    if (why) return { on: false, why };
    await ctx.db.insert("recurringControls", { companyId: args.companyId, control: "collect", on: true, reason: args.reason.slice(0, 300), by: { kind: "system" }, at: Date.now() });
    await recordEvent(ctx, { companyId: args.companyId, type: "recurring.control_changed", actor: { kind: "system" }, subject: { table: "companies", id: args.companyId }, data: { control: "collect", on: true, reason: args.reason.slice(0, 300) } });
    return { on: true, why: null };
  },
});

/** The cards a company's clients agreed to have charged, by the bank's own customer for each. */
export const cards = internalQuery({
  args: { companyId: v.id("companies"), cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, args) => {
    const page = await ctx.db
      .query("paymentAuthorizations")
      .withIndex("by_company_customer", (q) => q.eq("companyId", args.companyId))
      .paginate({ cursor: args.cursor, numItems: 50 });
    return { cards: page.page.flatMap((row) => (row.stripe?.customerId ? [{ id: row._id, accountId: row.stripe.accountId, customerId: row.stripe.customerId }] : [])), cursor: page.continueCursor, done: page.isDone };
  },
});

/** Which of these the records here don't name: neither as a card payment, nor as one somebody wrote down by its id at the bank. */
export const missing = internalQuery({
  args: { companyId: v.id("companies"), intentIds: v.array(v.string()) },
  handler: async (ctx, args) => {
    const out: string[] = [];
    for (const id of args.intentIds) {
      const named = await ctx.db
        .query("payments")
        .withIndex("by_intent", (q) => q.eq("stripe.paymentIntentId", id))
        .first();
      if (named?.companyId === args.companyId) continue;
      const written = await ctx.db
        .query("payments")
        .withIndex("by_company_reference", (q) => q.eq("companyId", args.companyId).eq("manual.reference", id))
        .first();
      if (!written || written.status === "voided") out.push(id);
    }
    return out;
  },
});

export const compared = internalMutation({
  args: { companyId: v.id("companies"), since: v.number(), looked: v.number(), unread: v.number(), unmatched: v.array(v.object({ intentId: v.string(), cents: v.number(), at: v.number(), authorizationId: v.string() })) },
  handler: async (ctx, args) => {
    const now = Date.now();
    await ctx.db.insert("recurringOperations", { companyId: args.companyId, key: `bank:${now}`, kind: "bank_compare", state: args.unread ? "failed" : "done", stage: "done", done: args.looked, problems: args.unread ? [`${args.unread} clients' cards couldn't be read at the bank. Run it again.`] : [], result: JSON.stringify(args.unmatched satisfies Unmatched[]), by: { kind: "system" }, startedAt: args.since, updatedAt: now });
    return null;
  },
});

/** Holds the bank's list of payments since `since` against these records. It reads the bank and writes only what it found. */
export const compare = internalAction({
  args: { companyId: v.id("companies"), since: v.number() },
  handler: async (ctx, args): Promise<{ looked: number; unread: number; unmatched: Unmatched[] }> => {
    const unmatched: Unmatched[] = [];
    let [looked, unread] = [0, 0];
    for (let cursor: string | null = null, done = false; !done; ) {
      const page: { cards: { id: Id<"paymentAuthorizations">; accountId: string; customerId: string }[]; cursor: string; done: boolean } = await ctx.runQuery(internal.recurringRecovery.cards, { companyId: args.companyId, cursor });
      for (const card of page.cards) {
        // The newest hundred of this client's: far more than one client pays between a backup and its restore.
        const answer = await listHolds(card.accountId, card.customerId);
        if (answer.kind !== "ok") {
          unread += 1;
          continue;
        }
        const taken = answer.data.data.filter((pi) => pi.status === "succeeded" || pi.status === "processing").filter((pi) => pi.created === undefined || pi.created * 1000 >= args.since);
        looked += taken.length;
        const gone: string[] = await ctx.runQuery(internal.recurringRecovery.missing, { companyId: args.companyId, intentIds: taken.map((pi) => pi.id) });
        for (const pi of taken) if (gone.includes(pi.id) && !unmatched.some((row) => row.intentId === pi.id)) unmatched.push({ intentId: pi.id, cents: pi.amount_received || pi.amount, at: pi.created ? pi.created * 1000 : args.since, authorizationId: card.id });
      }
      cursor = page.cursor;
      done = page.done;
    }
    await ctx.runMutation(internal.recurringRecovery.compared, { companyId: args.companyId, since: args.since, looked, unread, unmatched });
    return { looked, unread, unmatched };
  },
});
