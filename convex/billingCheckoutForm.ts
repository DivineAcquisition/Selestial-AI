/**
 * A credit pack paid in Stripe's embedded form, for an Owner with no card on file (lib/billing/checkoutForm.ts).
 *
 * Autumn's attach (convex/billing.ts runIntent, `redirect_mode: "elements"`) creates the Checkout Session; `opened`
 * keeps its client secret for the Owner's checkout. The browser confirms it with Stripe.js and says so (`submitted`);
 * `check` then reads Stripe's own record of the session, never the browser's word. A complete, paid session moves the
 * purchase to "done", which the Owner reads as "Checking payment" until Autumn's paid invoice and the credits are read
 * back (lib/billing/checkout.ts). A session Stripe expired unpaid ends the purchase with nothing charged.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { funnelStep } from "./billing";
import { accountFor } from "./lib/billing/access";
import { FORM_CHECK_EVERY_MS, FORM_CHECKS, formOutcome, sessionIdOf } from "./lib/billing/checkoutForm";
import { syncAccount } from "./lib/billing/reserve";
import { ownerMutation } from "./lib/builders";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { getPlatformCheckoutSession } from "./lib/finance/stripe";

const MINUTE = 60_000;
/** A form the Owner never submitted is checked once Stripe would have expired it. */
const EXPIRY_CHECK_MS = 24 * 60 * MINUTE + 2 * MINUTE;

/** Autumn answered the purchase with its Checkout Session. False when the secret isn't one: the caller ends the purchase. */
export const opened = internalMutation({
  args: { intentId: v.id("billingIntents"), clientSecret: v.string() },
  handler: async (ctx, args): Promise<boolean> => {
    const intent = await ctx.db.get(args.intentId);
    const sessionId = sessionIdOf(args.clientSecret);
    if (!intent || !sessionId || intent.stage !== "submitting") return false;
    const now = Date.now();
    await ctx.db.patch(intent._id, { stage: "payment_needed", url: undefined, problem: undefined, form: { sessionId, clientSecret: args.clientSecret, openedAt: now }, updatedAt: now });
    // The session id identifies the purchase for support; the client secret is never recorded.
    await recordEvent(ctx, { companyId: intent.companyId, type: "billing.checkout_form_opened", actor: { kind: "system" }, subject: { table: "billingIntents", id: intent._id }, data: { env: intent.env } });
    await funnelStep(ctx, intent, "form_opened");
    await ctx.scheduler.runAfter(EXPIRY_CHECK_MS, internal.billingCheckoutForm.check, { intentId: intent._id });
    return true;
  },
});

/** The browser says Stripe accepted the payment. Nothing is believed from it: Stripe is asked. */
export const submitted = ownerMutation({
  whileLocked: true,
  args: { intentId: v.id("billingIntents") },
  handler: async (ctx, args) => {
    const intent = await ctx.db.get(args.intentId);
    if (!intent || intent.companyId !== ctx.companyId) throw userError("That purchase was not found.", "not_found");
    if (intent.stage !== "payment_needed" || !intent.form) return null;
    if (intent.form.submittedAt) return null;
    await ctx.db.patch(intent._id, { form: { ...intent.form, submittedAt: Date.now(), checks: 0 }, updatedAt: Date.now() });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "billing.checkout_form_submitted", actor: byMember(ctx), subject: { table: "billingIntents", id: intent._id }, data: { env: intent.env } });
    await ctx.scheduler.runAfter(0, internal.billingCheckoutForm.check, { intentId: intent._id });
    return null;
  },
});

export const forCheck = internalQuery({
  args: { intentId: v.id("billingIntents") },
  handler: async (ctx, args) => {
    const intent = await ctx.db.get(args.intentId);
    if (!intent || intent.stage !== "payment_needed" || !intent.form) return null;
    const account = await accountFor(ctx, intent.companyId, intent.env);
    return { intent, customerIds: account?.stripeCustomerId ? [account.stripeCustomerId] : [] };
  },
});

/** What Stripe said about the session, applied once. Later answers for a purchase that already moved change nothing. */
export const closed = internalMutation({
  args: { intentId: v.id("billingIntents"), sessionId: v.string(), outcome: v.union(v.literal("complete"), v.literal("expired"), v.literal("mismatch"), v.literal("again")), stripeInvoiceId: v.optional(v.string()), retryInMs: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const intent = await ctx.db.get(args.intentId);
    if (!intent || intent.stage !== "payment_needed" || intent.form?.sessionId !== args.sessionId) return;
    const now = Date.now();
    const form = { ...intent.form, clientSecret: undefined };
    if (args.outcome === "complete") {
      // Paid at Stripe. "done" is not "paid": the Owner reads "Checking payment" until Autumn's paid invoice is found.
      await ctx.db.patch(intent._id, { stage: "done", form, ...(args.stripeInvoiceId ? { stripeInvoiceId: args.stripeInvoiceId } : {}), updatedAt: now });
      await recordEvent(ctx, { companyId: intent.companyId, type: `billing.${intent.kind}_done`, actor: { kind: "system" }, subject: { table: "billingIntents", id: intent._id }, data: { planId: intent.planId ?? null, source: "checkout_form" } });
      return;
    }
    if (args.outcome === "expired") {
      await ctx.db.patch(intent._id, { stage: "failed", form, problem: "The payment form closed before a payment was made. Nothing was charged.", updatedAt: now });
      await recordEvent(ctx, { companyId: intent.companyId, type: `billing.${intent.kind}_failed`, actor: { kind: "system" }, subject: { table: "billingIntents", id: intent._id }, data: { planId: intent.planId ?? null, source: "checkout_form_expired" } });
      await funnelStep(ctx, intent, "failed");
      return;
    }
    if (args.outcome === "mismatch") {
      // Stripe's session isn't this purchase's (another customer or the other mode). It is never paid through here:
      // the form is withdrawn, and the purchase waits for Autumn's invoice like any other.
      await ctx.db.patch(intent._id, { form, problem: "Billing is checking this payment. You won’t be charged twice.", updatedAt: now });
      await recordEvent(ctx, { companyId: intent.companyId, type: "billing.checkout_form_mismatch", actor: { kind: "system" }, subject: { table: "billingIntents", id: intent._id }, data: { env: intent.env } });
      return;
    }
    const checks = (intent.form.checks ?? 0) + 1;
    await ctx.db.patch(intent._id, { form: { ...intent.form, checks }, updatedAt: now });
    if (args.retryInMs !== undefined && checks < FORM_CHECKS) await ctx.scheduler.runAfter(args.retryInMs, internal.billingCheckoutForm.check, { intentId: intent._id });
  },
});

/** Reads the session from Stripe and applies the answer. */
export const check = internalAction({
  args: { intentId: v.id("billingIntents") },
  handler: async (ctx, args): Promise<void> => {
    const found: { intent: Doc<"billingIntents">; customerIds: string[] } | null = await ctx.runQuery(internal.billingCheckoutForm.forCheck, { intentId: args.intentId });
    if (!found?.intent.form) return;
    const { intent, customerIds } = found;
    const form = intent.form!;
    const answer = await getPlatformCheckoutSession(form.sessionId);
    if (answer.kind !== "ok") {
      // Stripe didn't answer: asked again shortly while the Owner waits, otherwise in a few minutes.
      return void await ctx.runMutation(internal.billingCheckoutForm.closed, { intentId: intent._id, sessionId: form.sessionId, outcome: "again", retryInMs: form.submittedAt ? FORM_CHECK_EVERY_MS : 10 * MINUTE });
    }
    const outcome = formOutcome(answer.data, { sessionId: form.sessionId, customerIds, livemode: intent.env === "production" });
    if (outcome.kind === "complete") {
      await ctx.runMutation(internal.billingCheckoutForm.closed, { intentId: intent._id, sessionId: form.sessionId, outcome: "complete", ...(outcome.stripeInvoiceId ? { stripeInvoiceId: outcome.stripeInvoiceId } : {}) });
      // Autumn's record is read now; its webhook does the same. Credits count only once Autumn shows them.
      await syncAccount(ctx, intent.companyId);
      return;
    }
    if (outcome.kind === "expired" || outcome.kind === "mismatch") return void await ctx.runMutation(internal.billingCheckoutForm.closed, { intentId: intent._id, sessionId: form.sessionId, outcome: outcome.kind });
    // Still open. After Pay: asked again shortly (a bank can take a moment). Before Pay: once Stripe would have closed it.
    const untilExpiry = outcome.expiresAt !== null ? Math.max(outcome.expiresAt - Date.now() + 2 * MINUTE, MINUTE) : EXPIRY_CHECK_MS;
    await ctx.runMutation(internal.billingCheckoutForm.closed, { intentId: intent._id, sessionId: form.sessionId, outcome: "again", retryInMs: form.submittedAt ? FORM_CHECK_EVERY_MS : untilExpiry });
  },
});
