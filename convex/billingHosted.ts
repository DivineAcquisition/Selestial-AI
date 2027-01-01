/**
 * A purchase paid on the provider's own page (lib/billing/hosted.ts, docs/billing/16-hosted-checkout.md).
 *
 * convex/billing.ts runs every purchase. This file keeps what is particular to a page: opening it, reading back what
 * became of it, closing one that is no longer offered, and telling staff about a payment that Autumn's record never
 * followed. Every check here only reads Stripe and Autumn; none of them sends a purchase again.
 *
 * What a page's life proves:
 *   the Owner left, or came back   nothing. Success and Back addresses choose words, never access.
 *   Stripe says it completed       that it completed. The plan or credits still need Autumn's record.
 *   Stripe says it expired         nothing was paid on it.
 *   Selestial stops offering it    that it can no longer be reached from here. A late payment is still matched for 7 days.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx } from "./_generated/server";
import { recordCheckoutOpened } from "./acquisition";
import { funnelStep, releaseReserved } from "./billing";
import { accountFor } from "./lib/billing/access";
import { cardReadable } from "./lib/billing/card";
import { HOSTED_CHECKS_MS, LOST_CHECKS_MS, SETTLE_CHECKS_MS, sessionOutcome, type SessionOutcome } from "./lib/billing/hosted";
import { PAGE_EXPIRED_WORDS, PAGE_LOST_WORDS, PAGE_REFUSED_WORDS, PAGE_TIMED_OUT_WORDS, PAGE_UNAVAILABLE_WORDS, STARTED_OVER_WORDS } from "./lib/billing/hostedPurchase";
import { syncAccount } from "./lib/billing/reserve";
import { ownerMutation } from "./lib/builders";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { getPlatformCheckoutSession } from "./lib/finance/stripe";

type Intent = Doc<"billingIntents">;

/** The moment Autumn is first asked for the page, kept so that asking again after a lost answer sends the same request. Null: no longer waiting. */
export const sending = internalMutation({
  args: { intentId: v.id("billingIntents") },
  handler: async (ctx, args): Promise<number | null> => {
    const intent = await ctx.db.get(args.intentId);
    if (!intent?.hosted || intent.stage !== "submitting") return null;
    if (intent.hosted.sentAt !== undefined) return intent.hosted.sentAt;
    const sentAt = Date.now();
    await ctx.db.patch(intent._id, { hosted: { ...intent.hosted, sentAt } });
    return sentAt;
  },
});

/** Autumn would show a page for this purchase, and whose, or it is a free trial that starts without one. Kept with the total the Owner is about to review. */
export const offered = internalMutation({
  args: { intentId: v.id("billingIntents"), offered: v.optional(v.union(v.literal("stripe_checkout"), v.literal("autumn_checkout"))), startsHere: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const intent = await ctx.db.get(args.intentId);
    if (intent?.hosted) await ctx.db.patch(intent._id, { hosted: { ...intent.hosted, offered: args.offered, startsHere: args.startsHere } });
  },
});

/**
 * Autumn doesn't promise a page for this purchase. It goes back to being paid in Selestial, and the Owner reviews it
 * again with that said and an amount on the button: never charged on the strength of "Continue".
 */
export const notOffered = internalMutation({
  args: { intentId: v.id("billingIntents"), preview: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const intent = await ctx.db.get(args.intentId);
    if (!intent?.hosted || (intent.stage !== "previewing" && intent.stage !== "submitting")) return;
    await ctx.db.patch(intent._id, { hosted: undefined, stage: "awaiting_confirmation", ...(args.preview ? { preview: JSON.parse(args.preview) } : {}), problem: PAGE_UNAVAILABLE_WORDS, grantBaseline: undefined, confirmedMethod: undefined, updatedAt: Date.now() });
    await recordEvent(ctx, { companyId: intent.companyId, type: "billing.hosted_not_offered", actor: { kind: "system" }, subject: { table: "billingIntents", id: intent._id }, data: { kind: intent.hosted.kind, env: intent.env } });
    await funnelStep(ctx, intent, "preview_ready");
  },
});

const destinationValidator = v.union(v.literal("stripe_checkout"), v.literal("stripe_invoice"), v.literal("autumn_checkout"));

/** Autumn answered with a page. The Owner's browser goes there; the address is kept only while it is offered. */
export const opened = internalMutation({
  args: { intentId: v.id("billingIntents"), url: v.string(), destination: destinationValidator, host: v.string(), sessionId: v.optional(v.string()), attempted: v.boolean(), stripeInvoiceId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const intent = await ctx.db.get(args.intentId);
    if (!intent?.hosted || intent.stage !== "submitting") return;
    const now = Date.now();
    await ctx.db.patch(intent._id, {
      stage: "payment_needed",
      url: args.url,
      problem: undefined,
      ...(args.stripeInvoiceId ? { stripeInvoiceId: args.stripeInvoiceId } : {}),
      hosted: { ...intent.hosted, destination: args.destination, host: args.host, ...(args.sessionId ? { sessionId: args.sessionId } : {}), openedAt: now, ...(args.attempted ? { early: "attempted" as const } : {}) },
      updatedAt: now,
    });
    await recordEvent(ctx, { companyId: intent.companyId, type: "billing.hosted_page_opened", actor: { kind: "system" }, subject: { table: "billingIntents", id: intent._id }, data: { kind: intent.hosted.kind, env: intent.env, destination: args.destination, host: args.host } });
    if (args.attempted) await recordEvent(ctx, { companyId: intent.companyId, type: "billing.hosted_attempted_early", actor: { kind: "system" }, subject: { table: "billingIntents", id: intent._id }, data: { kind: intent.hosted.kind, env: intent.env } });
    await funnelStep(ctx, intent, "page_opened");
    await recordCheckoutOpened(ctx, (await ctx.db.get(intent._id)) ?? intent);
    await ctx.scheduler.runAfter(HOSTED_CHECKS_MS[0], internal.billingHosted.check, { intentId: intent._id, step: 0, mode: "page" });
  },
});

/**
 * Autumn answered without a page, or with a paid invoice beside it: the saved card may have been charged before the
 * Owner saw anything. Nothing is opened or sent again. It is read back until the record says what happened, and staff
 * hear about it if it never does. Any of these means hosted checkout should be turned off (docs/billing/16, monitoring).
 */
export const maybeCharged = internalMutation({
  args: { intentId: v.id("billingIntents"), stripeInvoiceId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const intent = await ctx.db.get(args.intentId);
    if (!intent?.hosted || intent.stage !== "submitting") return;
    await ctx.db.patch(intent._id, { stage: "done", url: undefined, problem: undefined, ...(args.stripeInvoiceId ? { stripeInvoiceId: args.stripeInvoiceId } : {}), hosted: { ...intent.hosted, early: "maybe_charged" }, updatedAt: Date.now() });
    await recordEvent(ctx, { companyId: intent.companyId, type: "billing.hosted_charged_early", actor: { kind: "system" }, subject: { table: "billingIntents", id: intent._id }, data: { kind: intent.hosted.kind, env: intent.env } });
    await ctx.scheduler.runAfter(SETTLE_CHECKS_MS[0], internal.billingHosted.check, { intentId: intent._id, step: 0, mode: "settle" });
  },
});

/**
 * A free trial that started on the card on file, with no page and nothing charged. The Owner reads that it started once
 * Autumn's record shows the plan, as with any purchase; it is read until then, and staff hear about it if it never does.
 */
export const startedHere = internalMutation({
  args: { intentId: v.id("billingIntents") },
  handler: async (ctx, args) => {
    const intent = await ctx.db.get(args.intentId);
    if (!intent?.hosted?.startsHere || intent.stage !== "submitting") return;
    await ctx.db.patch(intent._id, { stage: "done", url: undefined, problem: undefined, updatedAt: Date.now() });
    await recordEvent(ctx, { companyId: intent.companyId, type: "billing.trial_started_without_page", actor: { kind: "system" }, subject: { table: "billingIntents", id: intent._id }, data: { kind: intent.hosted.kind, env: intent.env } });
    await ctx.scheduler.runAfter(SETTLE_CHECKS_MS[0], internal.billingHosted.check, { intentId: intent._id, step: 0, mode: "settle" });
  },
});

/** Autumn already has the order, but the answer with its page was lost. Nobody was sent to pay: it is read back twice, then closed. */
export const pageLost = internalMutation({
  args: { intentId: v.id("billingIntents") },
  handler: async (ctx, args) => {
    const intent = await ctx.db.get(args.intentId);
    if (!intent?.hosted || intent.stage !== "submitting") return;
    await ctx.db.patch(intent._id, { stage: "payment_needed", url: undefined, problem: "Billing has this purchase, but its payment page didn't open. We're checking that nothing was charged.", updatedAt: Date.now() });
    await ctx.scheduler.runAfter(LOST_CHECKS_MS[0], internal.billingHosted.check, { intentId: intent._id, step: 0, mode: "lost" });
  },
});

/** Autumn's page is somewhere Selestial doesn't know: the Owner is not sent there, so it can't be paid. Only the host is recorded. */
export const refused = internalMutation({
  args: { intentId: v.id("billingIntents"), host: v.string() },
  handler: async (ctx, args) => {
    const intent = await ctx.db.get(args.intentId);
    if (!intent?.hosted) return;
    await recordEvent(ctx, { companyId: intent.companyId, type: "billing.hosted_page_refused", actor: { kind: "system" }, subject: { table: "billingIntents", id: intent._id }, data: { host: args.host, env: intent.env } });
    await close(ctx, intent, "timed_out", PAGE_REFUSED_WORDS);
  },
});

/** The page is no longer offered. What it reserved is given back, except an early-user place, which its own 24 hours still hold. */
async function close(ctx: MutationCtx, intent: Intent, closed: NonNullable<NonNullable<Intent["hosted"]>["closed"]>, words: string) {
  const now = Date.now();
  await ctx.db.patch(intent._id, { stage: "failed", url: undefined, problem: words, hosted: { ...intent.hosted!, closedAt: now, closed }, updatedAt: now });
  await recordEvent(ctx, { companyId: intent.companyId, type: "billing.hosted_page_closed", actor: { kind: "system" }, subject: { table: "billingIntents", id: intent._id }, data: { kind: intent.hosted!.kind, env: intent.env, reason: closed } });
  await funnelStep(ctx, intent, "page_closed");
  // Only Stripe's own "expired" proves the page can't be paid any more. Until then an early-user place stays held for this
  // company (it can use it again), so a late payment can't take the offer past its last place.
  await releaseReserved(ctx, intent, { early: closed === "expired", now });
  if (intent.kind === "messaging_top_up") await ctx.scheduler.runAfter(0, internal.messagingFunds.purchaseAnswered, { intentId: intent._id, paid: false, problem: words });
}

/** The Owner wants a different purchase. Billing is asked first whether this one was paid; only then is its page let go. */
export const startOver = ownerMutation({
  whileLocked: true,
  args: { intentId: v.id("billingIntents") },
  handler: async (ctx, args) => {
    const intent = await ctx.db.get(args.intentId);
    if (!intent || intent.companyId !== ctx.companyId) throw userError("That purchase was not found.", "not_found");
    if (!intent.hosted) throw userError("This purchase isn't on a payment page.");
    if (intent.stage === "card_needed") {
      // Confirmed, still waiting for a card: Autumn was never asked for anything.
      await close(ctx, intent, "started_over", "You started over. Nothing was charged.");
      return null;
    }
    if (intent.stage !== "payment_needed" || intent.hosted.closedAt !== undefined) return null;
    await recordEvent(ctx, { companyId: ctx.companyId, type: "billing.hosted_start_over", actor: byMember(ctx), subject: { table: "billingIntents", id: intent._id }, data: { kind: intent.hosted.kind } });
    await ctx.scheduler.runAfter(0, internal.billingHosted.check, { intentId: intent._id, step: 0, mode: "start_over" });
    return null;
  },
});

/** The purchase while there is still something to learn about it, with the Stripe customer its page must belong to. */
export const forCheck = internalQuery({
  args: { intentId: v.id("billingIntents") },
  handler: async (ctx, args) => {
    const intent = await ctx.db.get(args.intentId);
    if (!intent?.hosted || intent.fulfilledAt !== undefined || intent.hosted.closedAt !== undefined) return null;
    if (intent.stage !== "payment_needed" && intent.stage !== "done") return null;
    const account = await accountFor(ctx, intent.companyId, intent.env);
    return { intent, customerId: account?.stripeCustomerId ?? null };
  },
});

export const pageAnswered = internalMutation({
  args: {
    intentId: v.id("billingIntents"),
    outcome: v.union(v.literal("completed"), v.literal("mismatch"), v.literal("expired"), v.literal("timed_out"), v.literal("started_over"), v.literal("lost"), v.literal("stuck")),
    stripeInvoiceId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const intent = await ctx.db.get(args.intentId);
    if (!intent?.hosted || intent.fulfilledAt !== undefined || intent.hosted.closedAt !== undefined) return;
    if (intent.stage !== "payment_needed" && intent.stage !== "done") return;
    const now = Date.now();
    if (args.outcome === "completed") {
      if (intent.hosted.completedAt !== undefined) return;
      // The page is used up, so it is no longer offered. Payment and what it bought are still read from Autumn.
      await ctx.db.patch(intent._id, { stage: "done", url: undefined, problem: undefined, ...(args.stripeInvoiceId ? { stripeInvoiceId: args.stripeInvoiceId } : {}), hosted: { ...intent.hosted, completedAt: now }, updatedAt: now });
      await recordEvent(ctx, { companyId: intent.companyId, type: "billing.hosted_page_completed", actor: { kind: "system" }, subject: { table: "billingIntents", id: intent._id }, data: { kind: intent.hosted.kind, env: intent.env } });
      return;
    }
    if (args.outcome === "mismatch") {
      await recordEvent(ctx, { companyId: intent.companyId, type: "billing.hosted_page_mismatch", actor: { kind: "system" }, subject: { table: "billingIntents", id: intent._id }, data: { env: intent.env } });
      await ctx.db.patch(intent._id, { url: undefined, reconcile: "stuck", problem: "Billing is checking this payment. You won't be charged twice.", updatedAt: now });
      return;
    }
    if (args.outcome === "stuck") {
      if (intent.reconcile !== undefined) return;
      await ctx.db.patch(intent._id, { reconcile: "stuck", updatedAt: now });
      await recordEvent(ctx, { companyId: intent.companyId, type: "billing.hosted_not_applied", actor: { kind: "system" }, subject: { table: "billingIntents", id: intent._id }, data: { kind: intent.hosted.kind, env: intent.env, paid: intent.paidAt !== undefined } });
      return;
    }
    // A page that completed, or whose invoice is paid, is never closed: it is waiting for what it bought.
    if (intent.stage !== "payment_needed" || intent.paidAt !== undefined || intent.hosted.completedAt !== undefined) return;
    if (args.outcome === "expired") return close(ctx, intent, "expired", PAGE_EXPIRED_WORDS);
    if (args.outcome === "lost") return close(ctx, intent, "timed_out", PAGE_LOST_WORDS);
    if (args.outcome === "started_over") return close(ctx, intent, "started_over", STARTED_OVER_WORDS);
    return close(ctx, intent, "timed_out", PAGE_TIMED_OUT_WORDS);
  },
});

const modeValidator = v.union(v.literal("page"), v.literal("settle"), v.literal("lost"), v.literal("start_over"));

/** Reads Stripe's page (when it is Stripe's) and Autumn's record, and plans the next read. A set number of reads, then it is closed or handed to staff. */
export const check = internalAction({
  args: { intentId: v.id("billingIntents"), step: v.number(), mode: modeValidator },
  handler: async (ctx, args): Promise<void> => {
    const found: { intent: Intent; customerId: string | null } | null = await ctx.runQuery(internal.billingHosted.forCheck, { intentId: args.intentId });
    if (!found) return;
    const hosted = found.intent.hosted!;
    const apply = (outcome: "completed" | "mismatch" | "expired" | "timed_out" | "started_over" | "lost" | "stuck", stripeInvoiceId?: string | null) => ctx.runMutation(internal.billingHosted.pageAnswered, { intentId: args.intentId, outcome, ...(stripeInvoiceId ? { stripeInvoiceId } : {}) });
    const again = (mode: typeof args.mode, step: number, waits: number[]) => ctx.scheduler.runAfter(waits[step] - (step > 0 ? waits[step - 1] : 0), internal.billingHosted.check, { intentId: args.intentId, step, mode });

    let page: SessionOutcome | null = null;
    if (hosted.sessionId && hosted.completedAt === undefined && cardReadable(found.intent.env)) {
      const answer = await getPlatformCheckoutSession(hosted.sessionId);
      if (answer.kind === "ok") page = sessionOutcome(answer.data, { sessionId: hosted.sessionId, customerId: found.customerId, livemode: found.intent.env === "production" });
    }
    if (page?.kind === "mismatch") return void (await apply("mismatch"));
    if (page?.kind === "complete") await apply("completed", page.stripeInvoiceId);
    const synced = await syncAccount(ctx, found.intent.companyId);
    const left: { intent: Intent } | null = await ctx.runQuery(internal.billingHosted.forCheck, { intentId: args.intentId });
    if (!left) return;

    const moving = left.intent.paidAt !== undefined || left.intent.hosted!.completedAt !== undefined || page?.kind === "processing";
    if (moving || args.mode === "settle") {
      const step = args.mode === "settle" ? args.step + 1 : 0;
      if (step < SETTLE_CHECKS_MS.length) return void (await again("settle", step, SETTLE_CHECKS_MS));
      return void (await apply("stuck"));
    }
    if (page?.kind === "expired") return void (await apply("expired"));
    if (args.mode === "start_over") {
      // Not let go while billing can't say whether it was paid: the Owner can ask again in a moment.
      if (synced) await apply("started_over");
      return;
    }
    const waits = args.mode === "lost" ? LOST_CHECKS_MS : HOSTED_CHECKS_MS;
    const next = args.step + 1;
    if (next < waits.length) return void (await again(args.mode, next, waits));
    await apply(args.mode === "lost" ? "lost" : "timed_out");
  },
});

/** Staff, after putting Autumn right: reads the purchase again. It sends nothing. `npx convex run billingHosted:recheck '{"intentId":"…"}'` */
export const recheck = internalMutation({
  args: { intentId: v.id("billingIntents") },
  handler: async (ctx, args) => {
    const intent = await ctx.db.get(args.intentId);
    if (!intent?.hosted || intent.fulfilledAt !== undefined) return { checking: false };
    await ctx.scheduler.runAfter(0, internal.billing.syncCompany, { companyId: intent.companyId });
    return { checking: true };
  },
});

/**
 * The numbers to watch while hosted checkout is rolled out, from the newest 2,000 purchases. No company, amount or card.
 * `npx convex run billingHosted:monitor '{"days":7}'`
 */
export const monitor = internalQuery({
  args: { days: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const since = Date.now() - (args.days ?? 7) * 24 * 60 * 60_000;
    const rows = (await ctx.db.query("billingIntents").order("desc").take(2_000)).filter((row) => row.hosted !== undefined && row.createdAt >= since);
    const waits = rows.filter((row) => row.fulfilledAt !== undefined && row.paidAt !== undefined).map((row) => Math.max(0, row.fulfilledAt! - row.paidAt!)).sort((a, b) => a - b);
    const count = (test: (row: Intent) => boolean) => rows.filter(test).length;
    return {
      started: rows.length,
      opened: count((row) => row.hosted!.openedAt !== undefined),
      paid: count((row) => row.paidAt !== undefined),
      fulfilled: count((row) => row.fulfilledAt !== undefined),
      /** Free trials meant to start without a second page, and those Autumn sent to one all the same. Expect 0 of the latter. */
      trialsHere: count((row) => row.hosted!.startsHere === true),
      trialsSentToPage: count((row) => row.hosted!.startsHere === true && row.hosted!.openedAt !== undefined),
      abandoned: count((row) => row.hosted!.closed !== undefined && row.paidAt === undefined),
      paidAfterClosing: count((row) => row.hosted!.closedAt !== undefined && row.paidAt !== undefined),
      paidNotApplied: count((row) => row.paidAt !== undefined && row.fulfilledAt === undefined),
      withStaff: count((row) => row.reconcile !== undefined),
      /** Must be 0. Either one means Autumn touched the saved card before the Owner confirmed: turn the flag off. */
      chargedEarly: count((row) => row.hosted!.early === "maybe_charged"),
      attemptedEarly: count((row) => row.hosted!.early === "attempted"),
      medianPaidToFulfilledMs: waits.length ? waits[Math.floor(waits.length / 2)] : null,
      longestPaidToFulfilledMs: waits.length ? waits[waits.length - 1] : null,
    };
  },
});
