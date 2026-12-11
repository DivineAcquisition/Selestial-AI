/**
 * Changing the card on file without leaving Selestial. Selestial's Stripe account creates a SetupIntent for the company's
 * Stripe customer, and the Owner's browser fills it in with Stripe's Payment Element and the publishable key. The card number
 * goes straight to Stripe and never reaches Selestial. This replaces the redirect to the hosted billing portal for the card
 * itself. The portal is still there for billing contacts and receipts.
 *
 *   start      (Owner) records a setup and asks Stripe for a SetupIntent.
 *   setup      (Owner) the form's state: the client secret and publishable key while it is open.
 *   confirmed  (Owner) the browser says Stripe accepted the card. Nothing is believed yet.
 *   finish     reads the SetupIntent back from Stripe. Only a succeeded SetupIntent for this setup and this customer
 *              becomes the default card. Unpaid plan invoices are then paid with it, and the card is read again.
 *
 * When no Stripe customer exists yet (Autumn creates one at the first payment), or Stripe isn't set up for this mode, the
 * setup ends as "fallback" and the page uses the hosted page, as it did before.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { accountFor, billingState, customerIdFor } from "./lib/billing/access";
import { getCustomer } from "./lib/billing/autumn";
import { cardReadable, readCard } from "./lib/billing/card";
import { ownerMutation, ownerQuery } from "./lib/builders";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { createPlatformSetupIntent, getPlatformCustomerCard, getPlatformSetupIntent, listPlatformSubscriptions, payPlatformInvoice, setPlatformDefaultCard, setPlatformSubscriptionCard, stripeConfig } from "./lib/finance/stripe";
import { allow } from "./lib/rateLimit";

const MINUTE = 60_000;
/** The form stays usable this long. After that the Owner starts again, and the secret is no longer handed out. */
export const SETUP_TTL = 60 * MINUTE;
const UNREACHABLE = "Stripe could not be reached. Nothing was changed. Try again in a few minutes.";

const idOf = (value: string | { id: string } | null | undefined) => (typeof value === "string" ? value : (value?.id ?? null));

export const start = ownerMutation({
  // `makeDefault: false` adds a payment method without changing which one is charged (the billing workspace's "Add").
  // A customer with no default yet always gets the new one as the default.
  args: { makeDefault: v.optional(v.boolean()) },
  // Updating the card is how a locked account gets paid.
  whileLocked: true,
  handler: async (ctx, args): Promise<Id<"billingCardSetups">> => {
    const state = billingState();
    if (!state.connected) throw userError("Billing isn’t available yet.", "limit");
    if (!(await allow(ctx, `billing.cardSetup:${ctx.companyId}`, 10, 10 * MINUTE))) throw userError("That is a lot of card changes in a few minutes. Wait a moment and try again.", "limit");
    const now = Date.now();
    const account = await accountFor(ctx, ctx.companyId, state.env);
    const embedded = cardReadable(state.env) && !!stripeConfig()?.publishableKey;
    const setupId = await ctx.db.insert("billingCardSetups", { companyId: ctx.companyId, env: state.env, memberId: ctx.member._id, status: embedded ? "creating" : "fallback", ...(args.makeDefault === false ? { makeDefault: false } : {}), ...(account?.stripeCustomerId ? { stripeCustomerId: account.stripeCustomerId } : {}), createdAt: now, updatedAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "billing.card_setup_started", actor: byMember(ctx), subject: { table: "billingCardSetups", id: setupId }, data: { embedded } });
    if (embedded) await ctx.scheduler.runAfter(0, internal.billingCardUpdate.create, { setupId });
    return setupId;
  },
});

/** What the card form needs. The client secret is handed out only while the form is open and unexpired. */
export const setup = ownerQuery({
  whileLocked: true,
  args: { setupId: v.id("billingCardSetups") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.setupId);
    if (!row || row.companyId !== ctx.companyId) return null;
    const expired = row.status === "ready" && Date.now() - row.createdAt > SETUP_TTL;
    const open = row.status === "ready" && !expired;
    return {
      status: expired ? ("failed" as const) : row.status,
      clientSecret: open ? (row.clientSecret ?? null) : null,
      publishableKey: open ? (stripeConfig()?.publishableKey ?? null) : null,
      problem: expired ? "This form timed out. Close it and start again." : (row.problem ?? null),
      locked: ctx.company.billingLockedAt !== undefined,
    };
  },
});

/** The browser says Stripe accepted the card. The server checks with Stripe before anything changes. */
export const confirmed = ownerMutation({
  whileLocked: true,
  args: { setupId: v.id("billingCardSetups") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.setupId);
    if (!row || row.companyId !== ctx.companyId) throw userError("That card change wasn't found. Close this and start again.", "not_found");
    if (row.status === "saving" || row.status === "saved") return null;
    if (row.status !== "ready" || !row.setupIntentId) throw userError("This card form is no longer open. Close it and start again.");
    if (!(await allow(ctx, `billing.cardConfirm:${ctx.companyId}`, 10, 10 * MINUTE))) throw userError("Checked a moment ago. Try again shortly.", "limit");
    await ctx.db.patch(row._id, { status: "saving", updatedAt: Date.now() });
    await ctx.scheduler.runAfter(0, internal.billingCardUpdate.finish, { setupId: row._id });
    return null;
  },
});

// ── Internal ─────────────────────────────────────────────────────────────────────────────────────

export const row = internalQuery({
  args: { setupId: v.id("billingCardSetups") },
  handler: async (ctx, args) => ctx.db.get(args.setupId),
});

export const update = internalMutation({
  args: {
    setupId: v.id("billingCardSetups"),
    status: v.union(v.literal("ready"), v.literal("saved"), v.literal("failed"), v.literal("fallback")),
    stripeCustomerId: v.optional(v.string()),
    setupIntentId: v.optional(v.string()),
    clientSecret: v.optional(v.string()),
    problem: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.setupId);
    if (!row) return;
    const { setupId, ...fields } = args;
    // The secret is kept only while the form is open.
    const patch: Partial<Doc<"billingCardSetups">> = { ...fields, updatedAt: Date.now(), ...(args.status === "ready" ? {} : { clientSecret: undefined }) };
    await ctx.db.patch(setupId, patch);
    if (args.status === "saved" || args.status === "failed") await recordEvent(ctx, { companyId: row.companyId, type: `billing.card_setup_${args.status}`, actor: { kind: "system" }, subject: { table: "billingCardSetups", id: setupId }, data: {} });
  },
});

export const create = internalAction({
  args: { setupId: v.id("billingCardSetups") },
  handler: async (ctx, args): Promise<void> => {
    const setup = await ctx.runQuery(internal.billingCardUpdate.row, { setupId: args.setupId });
    if (!setup || setup.status !== "creating") return;
    const end = async (fields: { status: "failed" | "fallback"; problem?: string }): Promise<void> => {
      await ctx.runMutation(internal.billingCardUpdate.update, { setupId: setup._id, ...fields });
    };
    // The Stripe customer whose metadata names this company exactly: the one Autumn charges.
    const customerId = customerIdFor(setup.companyId);
    const autumn = await getCustomer(customerId);
    const read = await readCard({ env: setup.env, customerId, stripeCustomerId: setup.stripeCustomerId ?? null, autumnStripeId: autumn.kind === "ok" && typeof autumn.data.stripe_id === "string" ? autumn.data.stripe_id : null }, Date.now());
    if (read.kind === "unknown") return end({ status: "failed", problem: UNREACHABLE });
    // No Stripe customer yet: Autumn's hosted page creates one with the card.
    if (!read.stripeCustomerId) return end({ status: "fallback" });
    const answer = await createPlatformSetupIntent({ customerId: read.stripeCustomerId, setupId: setup._id, companyId: setup.companyId });
    if (answer.kind !== "ok" || !answer.data.client_secret) return end({ status: "failed", problem: answer.kind === "refused" ? "Stripe couldn't open the card form. Nothing was changed. Try again, or contact support@selestial.io." : UNREACHABLE });
    await ctx.runMutation(internal.billingCardUpdate.update, { setupId: setup._id, status: "ready", stripeCustomerId: read.stripeCustomerId, setupIntentId: answer.data.id, clientSecret: answer.data.client_secret });
  },
});

export const finish = internalAction({
  args: { setupId: v.id("billingCardSetups") },
  handler: async (ctx, args): Promise<void> => {
    const setup = await ctx.runQuery(internal.billingCardUpdate.row, { setupId: args.setupId });
    if (!setup || setup.status !== "saving" || !setup.setupIntentId || !setup.stripeCustomerId) return;
    const fail = async (problem: string): Promise<void> => {
      await ctx.runMutation(internal.billingCardUpdate.update, { setupId: setup._id, status: "failed", problem });
    };
    const answer = await getPlatformSetupIntent(setup.setupIntentId);
    if (answer.kind !== "ok") return fail(answer.kind === "unavailable" ? "We couldn't confirm the card with Stripe. Your card on file below updates once Stripe reports it." : "Stripe didn't accept this card. Nothing was changed.");
    const intent = answer.data;
    // What the browser said proves nothing: only Stripe's own record of this setup, for this customer, counts.
    if (intent.id !== setup.setupIntentId || idOf(intent.customer) !== setup.stripeCustomerId || intent.metadata?.selestial_card_setup !== setup._id) return fail("This card change couldn't be confirmed. Nothing was changed.");
    const paymentMethod = idOf(intent.payment_method);
    if (intent.status !== "succeeded" || !paymentMethod) return fail(intent.last_setup_error?.message?.slice(0, 300) || "The card wasn't saved. Nothing was changed.");

    // Only added, not made the default, when the Owner asked for that and there is a default already.
    if (setup.makeDefault === false) {
      const customer = await getPlatformCustomerCard(setup.stripeCustomerId);
      if (customer.kind === "ok" && customer.data.invoice_settings?.default_payment_method) {
        await ctx.runMutation(internal.billingCardUpdate.update, { setupId: setup._id, status: "saved" });
        await ctx.runAction(internal.billing.syncCompany, { companyId: setup.companyId });
        return;
      }
    }
    const made = await setPlatformDefaultCard(setup.stripeCustomerId, paymentMethod);
    if (made.kind !== "ok") return fail("The card was saved but couldn't be made your default yet. Try again in a few minutes.");
    // A subscription that names its own card keeps charging that one unless it is moved too.
    const subs = await listPlatformSubscriptions(setup.stripeCustomerId);
    if (subs.kind === "ok") {
      for (const sub of subs.data.data) {
        const current = idOf(sub.default_payment_method);
        if (current && current !== paymentMethod && !["canceled", "incomplete_expired"].includes(sub.status)) await setPlatformSubscriptionCard(sub.id, paymentMethod);
      }
    }
    // An unpaid plan invoice (the reason an account locks) is paid with the new card, then checked with Stripe.
    const unpaid = await ctx.runQuery(internal.billingLock.unpaidFor, { companyId: setup.companyId });
    for (const invoice of unpaid) {
      if (invoice.stripeCustomerId && invoice.stripeCustomerId !== setup.stripeCustomerId) continue;
      await payPlatformInvoice(invoice.invoiceId, paymentMethod, `card-setup:${setup._id}:${invoice.invoiceId}`);
    }
    await ctx.runMutation(internal.billingCardUpdate.update, { setupId: setup._id, status: "saved" });
    if (unpaid.length) await ctx.runAction(internal.billingLock.recheck, { companyId: setup.companyId });
    // The card on file is read back from Stripe, like every other time.
    await ctx.runAction(internal.billing.syncCompany, { companyId: setup.companyId });
  },
});
