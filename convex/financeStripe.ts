/**
 * Finance's Stripe work: connecting the company's own Stripe account, creating card payments for the pay
 * page, sending refunds, and reading back what Stripe says (docs/finance/00-plan.md).
 *
 * The rule for every call that moves money: one request key per record, kept for every try. If Stripe's
 * answer is unclear, the record is marked "checking" and the same request is asked again (Stripe
 * replays the original answer for 24 hours) or the object is looked up. A new key is never used to try
 * again, so an unclear answer can never become a second charge or a second refund.
 *
 * Webhooks only say which object changed. The object itself is always read back from Stripe, so an
 * event arriving late, twice or out of order can never move a record backwards.
 */
import { transferReversed as partnerTransferReversed } from "./partners";
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx } from "./_generated/server";
import { bookingPaymentChanged } from "./lib/booking/payments";
import { areaBuilders } from "./lib/builders";
import { userError } from "./lib/errors";
import { byMember, recordEvent, type Actor } from "./lib/events";
import { requireFinance } from "./lib/finance/authority";
import { controlOn } from "./lib/recurring/controls";
import { automaticSettled, cardSaved } from "./lib/finance/savedCard";
import { FINAL_DISPUTES } from "./lib/finance/invoiceState";
import { recompute } from "./lib/finance/ledger";
import { stripeFactsValidator as factsValidator } from "./lib/finance/schema";
import { jobCrew, splitEvenly, syncJobEarnings } from "./lib/finance/teamPay";
import {
  accountControl,
  accountFacts,
  cancelPaymentIntent,
  chargeSavedCard,
  createAccount,
  createAccountLink,
  createConnectedCustomer,
  createPaymentIntent,
  createRefund,
  listRefunds,
  paymentFacts,
  refundFacts,
  retrieveAccount,
  retrievePaymentIntent,
  retrieveRefund,
  searchPaymentIntents,
  stripeConfig,
  type RawPaymentIntent,
  type StripeEvent,
} from "./lib/finance/stripe";
import { currentStripeAccount, rowOfAccount } from "./lib/finance/stripeState";
import { appOrigin } from "./lib/invitations";
import { allow } from "./lib/rateLimit";
import { addRefundCredit, cancelStartedPayments, closeOversizedPayments } from "./finance";

/** Finance area (convex/lib/areas.ts): every company function here is refused to a member whose areas leave it out. */
const { ownerMutation } = areaBuilders("finance");

const SYSTEM: Actor = { kind: "system" };
const MINUTE = 60_000;
/** Stripe replays an answer for the same request key for 24 hours. After that, look the object up. */
const REPLAY_WINDOW = 23 * 60 * MINUTE;
/** Waits between asking again after an unclear answer. */
const BACKOFF = [30_000, 2 * MINUTE, 10 * MINUTE, 30 * MINUTE];

// ── Connecting the company's Stripe account ──────────────────────────────────────────────────────

/** The Owner starts (or continues) Stripe's own onboarding for the company's account. */
export const connect = ownerMutation({
  fullPlan: true,
  args: {},
  handler: async (ctx) => {
    requireFinance(ctx, "edit");
    const config = stripeConfig();
    if (!config) throw userError("Card payments aren't available on Selestial yet. You can still record payments you receive.");
    if (!(await allow(ctx, `stripe-connect:${ctx.companyId}`, 10, 10 * MINUTE))) return { ok: false as const, problem: "Too many tries. Wait a few minutes and try again." };
    const now = Date.now();
    let row = await currentStripeAccount(ctx, ctx.companyId);
    // Stripe makes its set-up pages only for accounts a platform opened. The company's own is finished where they sign in to it.
    if (row?.controlled === false && row.status !== "disconnected" && row.livemode === config.livemode) return { ok: false as const, problem: "This is your own Stripe account. Finish what Stripe asks for in your Stripe Dashboard, then check again here." };
    if (!row || row.status === "disconnected" || row.livemode !== config.livemode) {
      const id = await ctx.db.insert("stripeAccounts", {
        companyId: ctx.companyId,
        livemode: config.livemode,
        status: "onboarding",
        chargesEnabled: false,
        payoutsEnabled: false,
        detailsSubmitted: false,
        requirementsDue: 0,
        createAttempt: 1,
        connectedBy: ctx.member._id,
        createdAt: now,
        updatedAt: now,
      });
      row = (await ctx.db.get(id))!;
    }
    await ctx.db.patch(row._id, { onboarding: { state: "working", requestedBy: ctx.member._id, requestedAt: now }, updatedAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "stripe.connect_started", actor: byMember(ctx), subject: { table: "stripeAccounts", id: row._id } });
    await ctx.scheduler.runAfter(0, internal.financeStripe.onboard, { rowId: row._id, email: ctx.identity.email ?? "" });
    return { ok: true as const };
  },
});

/** Back from Stripe, or the Owner asked: read the account again. */
export const refreshAccount = ownerMutation({
  fullPlan: true,
  args: {},
  handler: async (ctx) => {
    requireFinance(ctx, "read");
    const row = await currentStripeAccount(ctx, ctx.companyId);
    if (!row?.accountId || row.status === "disconnected") return { ok: false };
    if (!(await allow(ctx, `stripe-refresh:${ctx.companyId}`, 20, 10 * MINUTE))) return { ok: false };
    await ctx.scheduler.runAfter(0, internal.financeStripe.syncAccount, { rowId: row._id });
    return { ok: true };
  },
});

export const rowFor = internalQuery({
  args: { rowId: v.id("stripeAccounts") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.rowId);
    const company = row ? await ctx.db.get(row.companyId) : null;
    return row && company ? { row, companyName: company.name } : null;
  },
});

export const onboard = internalAction({
  args: { rowId: v.id("stripeAccounts"), email: v.string() },
  handler: async (ctx, args) => {
    const found = await ctx.runQuery(internal.financeStripe.rowFor, { rowId: args.rowId });
    if (!found) return;
    const { row } = found;
    let accountId = row.accountId;
    if (!accountId) {
      const created = await createAccount({ companyId: row.companyId, email: args.email, businessName: found.companyName, attempt: row.createAttempt });
      if (created.kind !== "ok") {
        // Unclear or refused: nothing is assumed. Asking again uses the same request key, so at most one account is made.
        await ctx.runMutation(internal.financeStripe.onboardingFailed, { rowId: row._id, problem: created.kind === "refused" ? `Stripe didn't create the account: ${created.message}` : "Stripe didn't answer. Try again in a minute." });
        return;
      }
      accountId = created.data.id;
      await ctx.runMutation(internal.financeStripe.accountCreated, { rowId: row._id, accountId, facts: { ...accountFacts(created.data), ...accountControl(created.data) } });
    }
    const origin = appOrigin();
    if (!origin) {
      await ctx.runMutation(internal.financeStripe.onboardingFailed, { rowId: row._id, problem: "Selestial's app address isn't set on this deployment, so Stripe has nowhere to send you back." });
      return;
    }
    const link = await createAccountLink({ accountId, refreshUrl: `${origin}/app/finance/setup?stripe=refresh`, returnUrl: `${origin}/app/finance/setup?stripe=returned` });
    if (link.kind !== "ok") {
      await ctx.runMutation(internal.financeStripe.onboardingFailed, { rowId: row._id, problem: link.kind === "refused" ? `Stripe refused: ${link.message}` : "Stripe didn't answer. Try again in a minute." });
      return;
    }
    await ctx.runMutation(internal.financeStripe.onboardingReady, { rowId: row._id, url: link.data.url, expiresAt: link.data.expires_at * 1000 });
  },
});

async function applyAccount(ctx: MutationCtx, row: Doc<"stripeAccounts">, facts: typeof factsValidator.type) {
  const now = Date.now();
  await ctx.db.patch(row._id, { ...facts, problem: facts.problem, checkedAt: now, updatedAt: now });
  if (row.status !== facts.status) {
    await recordEvent(ctx, { companyId: row.companyId, type: facts.status === "active" && row.status !== "restricted" ? "stripe.connected" : "stripe.updated", actor: SYSTEM, subject: { table: "stripeAccounts", id: row._id }, data: { status: facts.status } });
  }
}

export const accountCreated = internalMutation({
  args: { rowId: v.id("stripeAccounts"), accountId: v.string(), facts: factsValidator },
  handler: async (ctx, args) => {
    const row = (await ctx.db.get(args.rowId))!;
    if (row.accountId && row.accountId !== args.accountId) return;
    await ctx.db.patch(row._id, { accountId: args.accountId });
    await applyAccount(ctx, { ...row, accountId: args.accountId }, args.facts);
  },
});

export const onboardingFailed = internalMutation({
  args: { rowId: v.id("stripeAccounts"), problem: v.string() },
  handler: async (ctx, args) => {
    const row = (await ctx.db.get(args.rowId))!;
    if (!row.onboarding) return;
    await ctx.db.patch(row._id, { onboarding: { ...row.onboarding, state: "failed", problem: args.problem.slice(0, 300), url: undefined }, updatedAt: Date.now() });
  },
});

export const onboardingReady = internalMutation({
  args: { rowId: v.id("stripeAccounts"), url: v.string(), expiresAt: v.number() },
  handler: async (ctx, args) => {
    const row = (await ctx.db.get(args.rowId))!;
    if (!row.onboarding || !args.url.startsWith("https://connect.stripe.com/")) return;
    await ctx.db.patch(row._id, { onboarding: { ...row.onboarding, state: "ready", url: args.url, expiresAt: args.expiresAt, problem: undefined }, updatedAt: Date.now() });
  },
});

export const syncAccount = internalAction({
  args: { rowId: v.id("stripeAccounts") },
  handler: async (ctx, args) => {
    const found = await ctx.runQuery(internal.financeStripe.rowFor, { rowId: args.rowId });
    if (!found?.row.accountId) return;
    const answer = await retrieveAccount(found.row.accountId);
    if (answer.kind === "ok") await ctx.runMutation(internal.financeStripe.accountRead, { rowId: args.rowId, facts: { ...accountFacts(answer.data), ...accountControl(answer.data) } });
    else if (answer.kind === "refused" && (answer.status === 403 || answer.status === 401)) await ctx.runMutation(internal.financeStripe.accountLost, { rowId: args.rowId });
  },
});

export const accountRead = internalMutation({
  args: { rowId: v.id("stripeAccounts"), facts: factsValidator },
  handler: async (ctx, args) => {
    const row = (await ctx.db.get(args.rowId))!;
    if (row.status === "disconnected") return;
    await applyAccount(ctx, row, args.facts);
  },
});

/** Stripe says Selestial can no longer reach the account: the company disconnected it from Stripe's side. */
export const accountLost = internalMutation({
  args: { rowId: v.id("stripeAccounts") },
  handler: async (ctx, args) => {
    const row = (await ctx.db.get(args.rowId))!;
    if (row.status === "disconnected") return;
    const now = Date.now();
    await ctx.db.patch(row._id, { status: "disconnected", chargesEnabled: false, disconnectedAt: now, problem: "This Stripe account was disconnected from Selestial.", updatedAt: now });
    await recordEvent(ctx, { companyId: row.companyId, type: "stripe.updated", actor: SYSTEM, subject: { table: "stripeAccounts", id: row._id }, data: { status: "disconnected" } });
  },
});

// ── Card payments from the pay page ──────────────────────────────────────────────────────────────

export const paymentFor = internalQuery({
  args: { paymentId: v.id("payments") },
  handler: async (ctx, args) => {
    const payment = await ctx.db.get(args.paymentId);
    if (!payment) return null;
    const invoice = (await ctx.db.get(payment.invoiceId))!;
    const customer = await ctx.db.get(payment.customerId);
    const company = (await ctx.db.get(payment.companyId))!;
    return { payment, invoice, customerEmail: customer?.email ?? null, companyName: company.name };
  },
});

/** The payment Stripe has from an earlier try, by the mark every try carries. "unknown" when Stripe didn't answer. */
async function madeEarlier(accountId: string, paymentId: Id<"payments">): Promise<RawPaymentIntent | null | "unknown"> {
  const search = await searchPaymentIntents(accountId, paymentId);
  return search.kind === "ok" ? (search.data.data.find((pi) => pi.metadata?.selestial_payment === paymentId) ?? null) : "unknown";
}

/** Asks Stripe to create the payment the customer started. Every try uses the payment's own request key. */
export const createIntent = internalAction({
  args: { paymentId: v.id("payments") },
  handler: async (ctx, args) => {
    const found = await ctx.runQuery(internal.financeStripe.paymentFor, { paymentId: args.paymentId });
    if (!found?.payment.stripe || found.payment.stripe.paymentIntentId) return;
    const { payment, invoice } = found;
    const stripe = payment.stripe!;
    // Canceled before Stripe was ever asked: nothing to do. Canceled after an unclear answer: ask again with the same
    // request key, so the payment Stripe may have made is found and canceled there too (intentCreated).
    if (payment.status === "canceled" && stripe.createTries === 0) return;
    if (payment.automatic) return void (await ctx.runAction(internal.financeStripe.chargeSaved, { paymentId: args.paymentId }));
    if (Date.now() - payment.createdAt > REPLAY_WINDOW) {
      // Stripe no longer replays the first answer: look for the payment instead of creating it again.
      const intent = await madeEarlier(stripe.accountId, payment._id);
      if (intent === "unknown") return;
      if (intent) await ctx.runMutation(internal.financeStripe.intentCreated, { paymentId: payment._id, intentId: intent.id, clientSecret: intent.client_secret ?? null, facts: paymentFacts(intent) });
      else await ctx.runMutation(internal.financeStripe.intentRefused, { paymentId: payment._id, problem: "Stripe has no record of this payment, so nothing was charged. The customer can try again." });
      return;
    }
    await ctx.runMutation(internal.financeStripe.noteTry, { paymentId: payment._id });
    // The customer agreed to have the rest charged later: the card is saved to a customer of the company's own account.
    // When Stripe won't make one, they still pay today, and the rest is paid by link.
    let saveTo: string | undefined;
    if (payment.authorizationId) {
      const saving = await ctx.runQuery(internal.financeStripe.savingFor, { authorizationId: payment.authorizationId });
      saveTo = saving?.customerId;
      if (saving && !saveTo) {
        const made = await createConnectedCustomer({ accountId: stripe.accountId, authorizationId: payment.authorizationId, companyId: payment.companyId, name: saving.name, email: found.customerEmail ?? undefined });
        // Asked before with other words: they still pay today, as when Stripe refuses it.
        if (made.kind === "unavailable" && !made.asked) return void (await ctx.runMutation(internal.financeStripe.intentUnclear, { paymentId: payment._id }));
        if (made.kind === "ok") {
          saveTo = made.data.id;
          await ctx.runMutation(internal.financeStripe.customerMade, { authorizationId: payment.authorizationId, customerId: made.data.id });
        }
      }
    }
    const answer = await createPaymentIntent({
      accountId: stripe.accountId,
      paymentId: payment._id,
      invoiceId: invoice._id,
      companyId: payment.companyId,
      // The invoice amount and the tip go in one charge; Selestial keeps them apart in its records.
      amountCents: payment.amountCents + (payment.tipCents ?? 0),
      description: `${invoice.number ?? "Invoice"}${payment.tipCents ? " + tip" : ""} · ${found.companyName}`.slice(0, 200),
      receiptEmail: found.customerEmail ?? undefined,
      saveTo,
    });
    if (answer.kind === "ok") {
      await ctx.runMutation(internal.financeStripe.intentCreated, { paymentId: payment._id, intentId: answer.data.id, clientSecret: answer.data.client_secret ?? null, facts: paymentFacts(answer.data) });
    } else if (answer.kind === "refused") {
      await ctx.runMutation(internal.financeStripe.intentRefused, { paymentId: payment._id, problem: answer.code === "account_invalid" || answer.status === 403 ? "This business can't take card payments right now." : "Card payment couldn't be started. Nothing was charged." });
    } else {
      // Stripe has it from an earlier try: found by its mark. Not findable yet: still unclear, and asked about again.
      const intent = answer.asked ? await madeEarlier(stripe.accountId, payment._id) : null;
      if (intent && intent !== "unknown") await ctx.runMutation(internal.financeStripe.intentCreated, { paymentId: payment._id, intentId: intent.id, clientSecret: intent.client_secret ?? null, facts: paymentFacts(intent) });
      else await ctx.runMutation(internal.financeStripe.intentUnclear, { paymentId: payment._id });
    }
  },
});

export const savingFor = internalQuery({
  args: { authorizationId: v.id("paymentAuthorizations") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.authorizationId);
    const customer = row && row.status === "pending" ? await ctx.db.get(row.customerId) : null;
    return row?.stripe && customer ? { customerId: row.stripe.customerId, name: customer.name } : null;
  },
});

export const customerMade = internalMutation({
  args: { authorizationId: v.id("paymentAuthorizations"), customerId: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.authorizationId);
    if (row?.stripe && !row.stripe.customerId) await ctx.db.patch(row._id, { stripe: { ...row.stripe, customerId: args.customerId }, updatedAt: Date.now() });
  },
});

/**
 * Asked in its own transaction right before the saved card is charged: the money is still owed, nobody took the permission
 * back, and this is the first time Stripe hears of it. Once Stripe was asked, the same request is finished whatever changed
 * since, because the answer that was lost may have been a charge.
 */
export const claimSaved = internalMutation({
  args: { paymentId: v.id("payments") },
  handler: async (ctx, args) => {
    const payment = await ctx.db.get(args.paymentId);
    if (!payment?.automatic || !payment.stripe || payment.stripe.paymentIntentId || !["processing", "canceled"].includes(payment.status)) return null;
    const authorization = payment.authorizationId ? await ctx.db.get(payment.authorizationId) : null;
    const saved = authorization?.stripe;
    if (payment.stripe.createTries === 0) {
      const invoice = (await ctx.db.get(payment.invoiceId))!;
      const others = invoice.totals.processingCents - payment.amountCents;
      // Read in this same step, the last one before the bank is asked: switched off a moment ago, nothing new is sent.
      const stopped = !(await controlOn(ctx, payment.companyId, "collect"));
      if (stopped || payment.status !== "processing" || authorization?.status !== "active" || invoice.status !== "open" || invoice.totals.balanceCents - others < payment.amountCents) {
        await ctx.db.patch(payment._id, { status: "canceled", problem: stopped ? "Charging saved cards was switched off before the card was charged, so it wasn't." : "What was owed changed before the card was charged, so it wasn't.", updatedAt: Date.now() });
        const after = await recompute(ctx, payment.invoiceId);
        // Still owed: asked for by link when the permission is gone, or worked out again for what is left.
        if (after.status === "open" && after.totals.balanceCents - after.totals.processingCents > 0) {
          if (authorization?.status !== "active") await automaticSettled(ctx, payment, "canceled", "The customer's permission to charge the saved card was stopped.");
          else await ctx.scheduler.runAfter(0, internal.financeAutopay.run, { invoiceId: payment.invoiceId });
        }
        return null;
      }
    }
    if (!saved?.customerId || !saved.paymentMethodId) return null;
    await ctx.db.patch(payment._id, { stripe: { ...payment.stripe, createTries: payment.stripe.createTries + 1 }, checkedAt: Date.now() });
    return { customerId: saved.customerId, paymentMethodId: saved.paymentMethodId, late: Date.now() - payment.createdAt > REPLAY_WINDOW };
  },
});

/** Charges the card the customer saved, for a payment that is already written down as processing (lib/finance/savedCard.ts). */
export const chargeSaved = internalAction({
  args: { paymentId: v.id("payments") },
  handler: async (ctx, args) => {
    const claim = await ctx.runMutation(internal.financeStripe.claimSaved, { paymentId: args.paymentId });
    const found = claim ? await ctx.runQuery(internal.financeStripe.paymentFor, { paymentId: args.paymentId }) : null;
    if (!claim || !found) return;
    const { payment, invoice } = found;
    const stripe = payment.stripe!;
    if (claim.late) {
      // Stripe no longer replays the first answer: look for the charge instead of making another.
      const intent = await madeEarlier(stripe.accountId, payment._id);
      if (intent === "unknown") return void (await ctx.runMutation(internal.financeStripe.savedUnclear, { paymentId: payment._id }));
      if (intent) await ctx.runMutation(internal.financeStripe.intentCreated, { paymentId: payment._id, intentId: intent.id, clientSecret: null, facts: paymentFacts(intent) });
      else await ctx.runMutation(internal.financeStripe.savedRefused, { paymentId: payment._id, problem: "Stripe has no record of this charge, so nothing was taken." });
      return;
    }
    const answer = await chargeSavedCard({ accountId: stripe.accountId, paymentId: payment._id, invoiceId: invoice._id, companyId: payment.companyId, amountCents: payment.amountCents, description: `${invoice.number ?? "Invoice"} · ${found.companyName}`.slice(0, 200), receiptEmail: found.customerEmail ?? undefined, customerId: claim.customerId, paymentMethodId: claim.paymentMethodId });
    if (answer.kind === "ok") await ctx.runMutation(internal.financeStripe.intentCreated, { paymentId: payment._id, intentId: answer.data.id, clientSecret: null, facts: paymentFacts(answer.data) });
    else if (answer.kind === "refused") await ctx.runMutation(internal.financeStripe.savedRefused, { paymentId: payment._id, problem: answer.code === "authentication_required" ? "The customer's bank wants them to approve this payment themselves." : `The saved card was declined: ${answer.message}`.slice(0, 200) });
    else {
      // Stripe has this charge from an earlier try, and it may have gone through: found by its mark, never written off.
      const intent = answer.asked ? await madeEarlier(stripe.accountId, payment._id) : null;
      if (intent && intent !== "unknown") await ctx.runMutation(internal.financeStripe.intentCreated, { paymentId: payment._id, intentId: intent.id, clientSecret: null, facts: paymentFacts(intent) });
      else await ctx.runMutation(internal.financeStripe.savedUnclear, { paymentId: payment._id });
    }
  },
});

/** Stripe refused the saved card. Nothing was taken; the customer is asked by link. */
export const savedRefused = internalMutation({
  args: { paymentId: v.id("payments"), problem: v.string() },
  handler: async (ctx, args) => {
    const payment = (await ctx.db.get(args.paymentId))!;
    if (payment.status !== "processing") return;
    await ctx.db.patch(payment._id, { status: "failed", problem: args.problem, updatedAt: Date.now() });
    await recordEvent(ctx, { companyId: payment.companyId, type: "payment.failed", actor: SYSTEM, subject: { table: "payments", id: payment._id }, data: { amountCents: payment.amountCents, source: "saved_card" } });
    await paymentSettled(ctx, payment, "failed", args.problem);
  },
});

/** Stripe's answer was lost. The charge may have gone through, so it stays processing and the same request is made again. */
export const savedUnclear = internalMutation({
  args: { paymentId: v.id("payments") },
  handler: async (ctx, args) => {
    const payment = (await ctx.db.get(args.paymentId))!;
    if (!payment.stripe || payment.stripe.paymentIntentId) return;
    const wait = BACKOFF[Math.min(Math.max(payment.stripe.createTries, 1) - 1, BACKOFF.length - 1)]!;
    await ctx.db.patch(payment._id, { problem: "Stripe didn't answer clearly. Selestial is checking before anything is tried again.", updatedAt: Date.now() });
    await ctx.scheduler.runAfter(wait, internal.financeStripe.chargeSaved, { paymentId: payment._id });
  },
});

export const noteTry = internalMutation({
  args: { paymentId: v.id("payments") },
  handler: async (ctx, args) => {
    const payment = (await ctx.db.get(args.paymentId))!;
    if (!payment.stripe) return;
    await ctx.db.patch(payment._id, { stripe: { ...payment.stripe, createTries: payment.stripe.createTries + 1 }, checkedAt: Date.now() });
  },
});

const paymentFactsValidator = v.object({
  status: v.union(v.literal("awaiting_customer"), v.literal("processing"), v.literal("succeeded"), v.literal("failed"), v.literal("canceled"), v.literal("reserved")),
  receivedCents: v.number(),
  feeCents: v.optional(v.number()),
  methodLabel: v.optional(v.string()),
  method: v.union(v.literal("card"), v.literal("bank_debit")),
  problem: v.optional(v.string()),
  disputed: v.boolean(),
  refundedCents: v.optional(v.number()),
  savedAs: v.optional(v.object({ customerId: v.string(), paymentMethodId: v.string() })),
});

export const intentCreated = internalMutation({
  args: { paymentId: v.id("payments"), intentId: v.string(), clientSecret: v.union(v.string(), v.null()), facts: paymentFactsValidator },
  handler: async (ctx, args) => {
    const payment = (await ctx.db.get(args.paymentId))!;
    if (!payment.stripe) return;
    const canceledMeanwhile = payment.status === "canceled";
    await ctx.db.patch(payment._id, { stripe: { ...payment.stripe, paymentIntentId: args.intentId, clientSecret: canceledMeanwhile ? undefined : (args.clientSecret ?? undefined) }, updatedAt: Date.now() });
    // The invoice was settled while Stripe was answering: stop this payment before the customer can use it.
    if (canceledMeanwhile) {
      await ctx.scheduler.runAfter(0, internal.financeStripe.cancelStarted, { paymentId: payment._id });
      return;
    }
    await applyPayment(ctx, payment._id, args.facts);
  },
});

export const intentRefused = internalMutation({
  args: { paymentId: v.id("payments"), problem: v.string() },
  handler: async (ctx, args) => {
    const payment = (await ctx.db.get(args.paymentId))!;
    if (payment.status === "succeeded" || payment.status === "processing" || payment.status === "canceled") return;
    await ctx.db.patch(payment._id, { status: "failed", problem: args.problem, updatedAt: Date.now() });
    await recordEvent(ctx, { companyId: payment.companyId, type: "payment.failed", actor: SYSTEM, subject: { table: "payments", id: payment._id }, data: { amountCents: payment.amountCents } });
  },
});

/** Stripe's answer to "create" was lost. Mark it checking and ask again later with the same request key. */
export const intentUnclear = internalMutation({
  args: { paymentId: v.id("payments") },
  handler: async (ctx, args) => {
    const payment = (await ctx.db.get(args.paymentId))!;
    if (!payment.stripe || payment.stripe.paymentIntentId) return;
    const wait = BACKOFF[Math.min(payment.stripe.createTries - 1, BACKOFF.length - 1)] ?? BACKOFF[0];
    if (payment.status === "canceled") {
      // Stopped meanwhile: it stays canceled, and is asked about again only to cancel what Stripe may have made.
      await ctx.scheduler.runAfter(wait, internal.financeStripe.createIntent, { paymentId: payment._id });
      return;
    }
    const first = payment.status !== "checking";
    await ctx.db.patch(payment._id, { status: "checking", problem: "Stripe didn't answer clearly. Selestial is checking before anything is tried again.", updatedAt: Date.now() });
    if (first) await recordEvent(ctx, { companyId: payment.companyId, type: "payment.checking", actor: SYSTEM, subject: { table: "payments", id: payment._id }, data: { amountCents: payment.amountCents } });
    await ctx.scheduler.runAfter(wait, internal.financeStripe.createIntent, { paymentId: payment._id });
  },
});

/** Reads a card payment back from Stripe. */
export const syncPayment = internalAction({
  args: { paymentId: v.id("payments") },
  handler: async (ctx, args) => {
    const found = await ctx.runQuery(internal.financeStripe.paymentFor, { paymentId: args.paymentId });
    const stripe = found?.payment.stripe;
    if (!found || !stripe) return;
    if (found.payment.holdId) return void (await ctx.runAction(internal.paymentHolds.check, { holdId: found.payment.holdId }));
    if (!stripe.paymentIntentId) {
      // Never created as far as Selestial knows: finish the creation with the same request key.
      if (found.payment.status === "checking" || (found.payment.automatic && found.payment.status === "processing")) await ctx.runAction(internal.financeStripe.createIntent, { paymentId: args.paymentId });
      return;
    }
    const answer = await retrievePaymentIntent(stripe.accountId, stripe.paymentIntentId);
    if (answer.kind === "ok") await ctx.runMutation(internal.financeStripe.paymentRead, { paymentId: args.paymentId, facts: paymentFacts(answer.data as RawPaymentIntent) });
    else await ctx.runMutation(internal.financeStripe.noteChecked, { paymentId: args.paymentId });
  },
});

export const noteChecked = internalMutation({
  args: { paymentId: v.id("payments") },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.paymentId, { checkedAt: Date.now() });
  },
});

export const paymentRead = internalMutation({
  args: { paymentId: v.id("payments"), facts: paymentFactsValidator },
  handler: async (ctx, args) => applyPayment(ctx, args.paymentId, args.facts),
});

const EVENT_FOR: Partial<Record<Doc<"payments">["status"], string>> = { processing: "payment.processing", succeeded: "payment.succeeded", failed: "payment.failed" };

/** Writes what Stripe says about a payment. Stripe's current answer is the truth; a voided or refunded record keeps its history. */
async function applyPayment(ctx: MutationCtx, paymentId: Id<"payments">, facts: typeof paymentFactsValidator.type) {
  const payment = (await ctx.db.get(paymentId))!;
  if (!payment.stripe) return;
  // A hold's capture is settled by the hold and by nothing else (lib/finance/holds.ts).
  if (payment.holdId) return void (await ctx.scheduler.runAfter(0, internal.paymentHolds.check, { holdId: payment.holdId }));
  const now = Date.now();
  // Reserved is neither declined nor waiting for the customer: the bank still has their money aside, so nothing is asked of
  // them, and a person looks at a payment that should have been taken and wasn't.
  if (facts.status === "reserved") {
    await ctx.db.patch(payment._id, { checkedAt: now, ...(payment.status === "succeeded" ? {} : { status: "processing" as const, problem: "Stripe is holding this amount and has not taken it." }), updatedAt: now });
    await recompute(ctx, payment.invoiceId);
    return;
  }
  // Once received, a payment is only changed by refunds and disputes, never moved back by a late event.
  // A saved card that still waits for the customer was refused: there is nobody at a page to ask.
  const waits = payment.automatic && facts.status === "awaiting_customer";
  const status = payment.status === "succeeded" ? "succeeded" : waits ? "failed" : facts.status;
  const settled = status !== "awaiting_customer";
  await ctx.db.patch(payment._id, {
    status,
    method: facts.method,
    // What Stripe received less the tip is what paid the invoice; the tip is the cleaners'.
    amountCents: status === "succeeded" && facts.receivedCents > 0 ? facts.receivedCents - (payment.tipCents ?? 0) : payment.amountCents,
    problem: status === "failed" ? (facts.problem ?? (waits ? "The customer's bank wants them to approve this payment themselves." : "The payment was declined.")) : undefined,
    stripe: { ...payment.stripe, feeCents: facts.feeCents ?? payment.stripe.feeCents, methodLabel: facts.methodLabel ?? payment.stripe.methodLabel, clientSecret: settled ? undefined : payment.stripe.clientSecret },
    succeededAt: status === "succeeded" ? (payment.succeededAt ?? now) : payment.succeededAt,
    checkedAt: now,
    updatedAt: now,
  });
  if (status !== payment.status && EVENT_FOR[status]) {
    await recordEvent(ctx, { companyId: payment.companyId, type: EVENT_FOR[status]!, actor: SYSTEM, subject: { table: "payments", id: payment._id }, data: { amountCents: payment.amountCents } });
  }
  if (waits && payment.status !== "failed") await ctx.scheduler.runAfter(0, internal.financeStripe.cancelStarted, { paymentId: payment._id });
  if (status === "succeeded" && payment.status !== "succeeded" && payment.authorizationId && !payment.automatic) await cardSaved(ctx, payment, facts.savedAs, facts.methodLabel);
  await paymentSettled(ctx, payment, status, facts.problem);
  // A refund made in Stripe can be reported before the payment it is on, when there was nothing to take it off yet: it is
  // read back now, by Stripe's own record of what was returned.
  if (status === "succeeded" && (facts.refundedCents ?? 0) > payment.refundedCents) await ctx.scheduler.runAfter(0, internal.financeStripe.syncStripeRefunds, { paymentId: payment._id });
}

/**
 * What follows a card payment's new state, whichever provider reported it: the crew's tip, the invoice's
 * totals, the online booking it pays for, and closing every other unfinished payment once it is paid.
 * Recompute is from the rows, so a webhook and a reconciliation reporting the same payment count it once.
 */
export async function paymentSettled(ctx: MutationCtx, payment: Doc<"payments">, status: Doc<"payments">["status"], why?: string) {
  if (status === "succeeded" && payment.status !== "succeeded" && (payment.tipCents ?? 0) > 0) await tipReceived(ctx, payment);
  const before = (await ctx.db.get(payment.invoiceId))!;
  const after = await recompute(ctx, payment.invoiceId);
  // An online booking's invoice: the booking follows the money (convex/lib/booking/payments.ts).
  if (status !== payment.status && before.bookingSessionId) await bookingPaymentChanged(ctx, (await ctx.db.get(payment._id))!);
  if (before.status !== "paid" && after.status === "paid") {
    await recordEvent(ctx, { companyId: payment.companyId, type: "invoice.paid", actor: SYSTEM, subject: { table: "invoices", id: after._id }, data: { amountCents: after.totals.totalCents } });
    await cancelStartedPayments(ctx, after._id, payment._id);
  } else if (status !== payment.status && (status === "succeeded" || status === "processing")) await closeOversizedPayments(ctx, after._id);
  if (status !== payment.status) await automaticSettled(ctx, payment, status, why);
}

/** A tip paid with a card payment arrived: all of it to the job's crew, split evenly, counted in their earnings. */
async function tipReceived(ctx: MutationCtx, payment: Doc<"payments">) {
  const existing = await ctx.db
    .query("tips")
    .withIndex("by_company_payment", (q) => q.eq("companyId", payment.companyId).eq("paymentId", payment._id))
    .first();
  if (existing) return;
  const invoice = await ctx.db.get(payment.invoiceId);
  const job = invoice?.jobId ? await ctx.db.get(invoice.jobId) : null;
  if (!invoice || !job) return;
  const crew = await jobCrew(ctx, job);
  const now = Date.now();
  const tipId = await ctx.db.insert("tips", { companyId: payment.companyId, jobId: job._id, invoiceId: invoice._id, paymentId: payment._id, amountCents: payment.tipCents!, source: "pay_page", status: "received", allocations: splitEvenly(payment.tipCents!, crew.map((a) => a.cleanerId)), createdAt: now, updatedAt: now });
  await recordEvent(ctx, { companyId: payment.companyId, type: "tip.received", actor: SYSTEM, subject: { table: "tips", id: tipId }, data: { amountCents: payment.tipCents!, jobId: job._id } });
  await syncJobEarnings(ctx, job);
}

/** Stops a payment the customer started and did not finish. If it already went through, reads it instead. */
export const cancelStarted = internalAction({
  args: { paymentId: v.id("payments") },
  handler: async (ctx, args) => {
    const found = await ctx.runQuery(internal.financeStripe.paymentFor, { paymentId: args.paymentId });
    const stripe = found?.payment.stripe;
    if (!found || !stripe) return;
    if (!stripe.paymentIntentId) {
      await ctx.runMutation(internal.financeStripe.markCanceled, { paymentId: args.paymentId });
      return;
    }
    const answer = await cancelPaymentIntent(stripe.accountId, stripe.paymentIntentId, found.payment._id);
    if (answer.kind === "ok") await ctx.runMutation(internal.financeStripe.paymentRead, { paymentId: args.paymentId, facts: paymentFacts(answer.data) });
    else await ctx.runAction(internal.financeStripe.syncPayment, { paymentId: args.paymentId });
  },
});

export const markCanceled = internalMutation({
  args: { paymentId: v.id("payments") },
  handler: async (ctx, args) => {
    const payment = (await ctx.db.get(args.paymentId))!;
    if (payment.status !== "awaiting_customer") return;
    await ctx.db.patch(payment._id, { status: "canceled", updatedAt: Date.now(), stripe: payment.stripe ? { ...payment.stripe, clientSecret: undefined } : undefined });
  },
});

// ── Refunds ──────────────────────────────────────────────────────────────────────────────────────

export const refundFor = internalQuery({
  args: { refundId: v.id("refunds") },
  handler: async (ctx, args) => {
    const refund = await ctx.db.get(args.refundId);
    const payment = refund ? await ctx.db.get(refund.paymentId) : null;
    return refund && payment ? { refund, payment } : null;
  },
});

/** Sends a confirmed refund to Stripe, under the refund's own request key on every try. */
export const sendRefund = internalAction({
  args: { refundId: v.id("refunds") },
  handler: async (ctx, args) => {
    const found = await ctx.runQuery(internal.financeStripe.refundFor, { refundId: args.refundId });
    const stripe = found?.payment.stripe;
    if (!found || !stripe?.paymentIntentId || found.refund.stripeRefundId) return;
    if (!["sending", "checking"].includes(found.refund.status)) return;
    if (Date.now() - found.refund.createdAt > REPLAY_WINDOW) {
      const list = await listRefunds(stripe.accountId, stripe.paymentIntentId);
      if (list.kind === "ok") {
        const match = list.data.data.find((r) => r.metadata?.selestial_refund === found.refund._id);
        if (match) await ctx.runMutation(internal.financeStripe.refundRead, { refundId: args.refundId, stripeRefundId: match.id, facts: refundFacts(match) });
        else await ctx.runMutation(internal.financeStripe.refundRefused, { refundId: args.refundId, problem: "Stripe has no record of this refund, so no money was returned. Start it again if it's still needed." });
      }
      return;
    }
    await ctx.runMutation(internal.financeStripe.refundTry, { refundId: args.refundId });
    const answer = await createRefund({ accountId: stripe.accountId, paymentIntentId: stripe.paymentIntentId, refundId: found.refund._id, amountCents: found.refund.amountCents });
    if (answer.kind === "ok") await ctx.runMutation(internal.financeStripe.refundRead, { refundId: args.refundId, stripeRefundId: answer.data.id, facts: refundFacts(answer.data) });
    else if (answer.kind === "refused") await ctx.runMutation(internal.financeStripe.refundRefused, { refundId: args.refundId, problem: `Stripe didn't refund it: ${answer.message}` });
    else await ctx.runMutation(internal.financeStripe.refundUnclear, { refundId: args.refundId });
  },
});

export const refundTry = internalMutation({
  args: { refundId: v.id("refunds") },
  handler: async (ctx, args) => {
    const refund = (await ctx.db.get(args.refundId))!;
    await ctx.db.patch(refund._id, { tries: refund.tries + 1, updatedAt: Date.now() });
  },
});

export const refundRefused = internalMutation({
  args: { refundId: v.id("refunds"), problem: v.string() },
  handler: async (ctx, args) => {
    const refund = (await ctx.db.get(args.refundId))!;
    if (refund.status === "succeeded") return;
    await ctx.db.patch(refund._id, { status: "failed", problem: args.problem.slice(0, 300), updatedAt: Date.now() });
    await recordEvent(ctx, { companyId: refund.companyId, type: "refund.failed", actor: SYSTEM, subject: { table: "refunds", id: refund._id }, data: { amountCents: refund.amountCents } });
  },
});

export const refundUnclear = internalMutation({
  args: { refundId: v.id("refunds") },
  handler: async (ctx, args) => {
    const refund = (await ctx.db.get(args.refundId))!;
    if (refund.stripeRefundId) return;
    await ctx.db.patch(refund._id, { status: "checking", problem: "Stripe didn't answer clearly. Selestial is checking before anything is tried again.", updatedAt: Date.now() });
    const wait = BACKOFF[Math.min(refund.tries - 1, BACKOFF.length - 1)] ?? BACKOFF[0];
    await ctx.scheduler.runAfter(wait, internal.financeStripe.sendRefund, { refundId: refund._id });
  },
});

const refundFactsValidator = v.object({ status: v.union(v.literal("pending"), v.literal("succeeded"), v.literal("failed"), v.literal("canceled")), problem: v.optional(v.string()) });

export const refundRead = internalMutation({
  args: { refundId: v.id("refunds"), stripeRefundId: v.string(), facts: refundFactsValidator },
  handler: async (ctx, args) => {
    const refund = (await ctx.db.get(args.refundId))!;
    await applyRefund(ctx, refund, args.stripeRefundId, args.facts);
  },
});

/** Writes what Stripe says about a refund, and adds the payment and the invoice up again. */
async function applyRefund(ctx: MutationCtx, refund: Doc<"refunds">, stripeRefundId: string, facts: typeof refundFactsValidator.type) {
  const args = { stripeRefundId, facts };
  {
    if (refund.stripeRefundId && refund.stripeRefundId !== args.stripeRefundId) return;
    const now = Date.now();
    const wasDone = refund.status === "succeeded";
    // A refund that went through is only changed by Stripe reporting it failed afterwards (rare, bank-side). "Pending" is
    // an answer Stripe gave before it was done, read last.
    const status = args.facts.status;
    if (wasDone && status === "pending") return;
    await ctx.db.patch(refund._id, { stripeRefundId: args.stripeRefundId, status, problem: args.facts.problem, settledAt: status === "succeeded" ? (refund.settledAt ?? now) : refund.settledAt, updatedAt: now });
    const payment = (await ctx.db.get(refund.paymentId))!;
    if (!wasDone && status === "succeeded") {
      await ctx.db.patch(payment._id, { refundedCents: payment.refundedCents + refund.amountCents, updatedAt: now });
      if (refund.alsoCredit) await addRefundCredit(ctx, refund._id);
      await recordEvent(ctx, { companyId: refund.companyId, type: "refund.succeeded", actor: SYSTEM, subject: { table: "refunds", id: refund._id }, data: { amountCents: refund.amountCents } });
    } else if (wasDone && status !== "succeeded") {
      await ctx.db.patch(payment._id, { refundedCents: Math.max(0, payment.refundedCents - refund.amountCents), updatedAt: now });
      await recordEvent(ctx, { companyId: refund.companyId, type: "refund.failed", actor: SYSTEM, subject: { table: "refunds", id: refund._id }, data: { amountCents: refund.amountCents } });
    } else if (status === "failed" && refund.status !== "failed") {
      await recordEvent(ctx, { companyId: refund.companyId, type: "refund.failed", actor: SYSTEM, subject: { table: "refunds", id: refund._id }, data: { amountCents: refund.amountCents } });
    }
    await recompute(ctx, refund.invoiceId);
  }
}

// ── Refunds made in the Stripe Dashboard ─────────────────────────────────────────────────────────

/** What the Owner reads on a refund they made in Stripe rather than in Selestial. */
export const STRIPE_REFUND_REASON = "Refunded in Stripe";

/**
 * A company's Stripe Dashboard can refund a payment without Selestial. When Stripe reports a refund
 * Selestial did not start, the payment's refunds are read back from Stripe (the event itself is never
 * trusted) and each one Selestial has no record of is written down once, by Stripe's refund id, so the
 * invoice and the money received say what really happened.
 */
export const syncStripeRefunds = internalAction({
  args: { paymentId: v.id("payments") },
  handler: async (ctx, args) => {
    const found = await ctx.runQuery(internal.financeStripe.paymentFor, { paymentId: args.paymentId });
    const stripe = found?.payment.stripe;
    if (!found || !stripe?.paymentIntentId) return;
    const list = await listRefunds(stripe.accountId, stripe.paymentIntentId);
    if (list.kind !== "ok") return;
    for (const refund of list.data.data) {
      // A refund Selestial sent carries its own id and is followed by its own record.
      if (refund.metadata?.selestial_refund) continue;
      if (typeof refund.id !== "string" || !Number.isSafeInteger(refund.amount) || refund.amount <= 0) continue;
      await ctx.runMutation(internal.financeStripe.stripeRefundRead, { paymentId: args.paymentId, stripeRefundId: refund.id.slice(0, 100), amountCents: refund.amount, facts: refundFacts(refund) });
    }
  },
});

export const stripeRefundRead = internalMutation({
  args: { paymentId: v.id("payments"), stripeRefundId: v.string(), amountCents: v.number(), facts: refundFactsValidator },
  handler: async (ctx, args) => {
    const payment = await ctx.db.get(args.paymentId);
    if (!payment || payment.source !== "stripe") return;
    const existing = await ctx.db
      .query("refunds")
      .withIndex("by_stripe_refund", (q) => q.eq("stripeRefundId", args.stripeRefundId))
      .first();
    if (existing) {
      // Known already: only Stripe's later word on one made in Stripe is applied here. One Selestial sent has its own path.
      if (existing.paymentId === payment._id && existing.origin === "stripe_dashboard") await applyRefund(ctx, existing, args.stripeRefundId, args.facts);
      return;
    }
    // A refund that never went through returned nothing: there is nothing to record.
    if (args.facts.status === "failed" || args.facts.status === "canceled") return;
    if (payment.status !== "succeeded") return;
    // The charge may include a tip; only what paid the invoice can come back off it.
    const amountCents = Math.min(args.amountCents, payment.amountCents - payment.refundedCents);
    if (amountCents <= 0) return;
    const now = Date.now();
    const refundId = await ctx.db.insert("refunds", {
      companyId: payment.companyId,
      paymentId: payment._id,
      invoiceId: payment.invoiceId,
      customerId: payment.customerId,
      amountCents,
      reason: STRIPE_REFUND_REASON,
      status: "pending",
      alsoCredit: false,
      origin: "stripe_dashboard",
      tries: 0,
      clientKey: `stripe-${args.stripeRefundId}`.slice(0, 80),
      createdAt: now,
      updatedAt: now,
    });
    await recordEvent(ctx, { companyId: payment.companyId, type: "refund.found_in_stripe", actor: SYSTEM, subject: { table: "refunds", id: refundId }, data: { amountCents, stripeAmountCents: args.amountCents } });
    await applyRefund(ctx, (await ctx.db.get(refundId))!, args.stripeRefundId, args.facts);
  },
});

export const syncRefund = internalAction({
  args: { refundId: v.id("refunds") },
  handler: async (ctx, args) => {
    const found = await ctx.runQuery(internal.financeStripe.refundFor, { refundId: args.refundId });
    const stripe = found?.payment.stripe;
    if (!found || !stripe) return;
    if (!found.refund.stripeRefundId) {
      await ctx.runAction(internal.financeStripe.sendRefund, { refundId: args.refundId });
      return;
    }
    const answer = await retrieveRefund(stripe.accountId, found.refund.stripeRefundId);
    if (answer.kind === "ok") await ctx.runMutation(internal.financeStripe.refundRead, { refundId: args.refundId, stripeRefundId: answer.data.id, facts: refundFacts(answer.data) });
  },
});

// ── Webhooks ─────────────────────────────────────────────────────────────────────────────────────

/**
 * A verified Connect event. Recorded once by its id, so a repeat changes nothing; then the object it
 * names is read back from Stripe. Events for accounts Selestial doesn't know are ignored.
 */
export const webhookReceived = internalMutation({
  args: {
    event: v.object({
      id: v.string(),
      type: v.string(),
      account: v.union(v.string(), v.null()),
      livemode: v.boolean(),
      objectId: v.union(v.string(), v.null()),
      objectType: v.union(v.string(), v.null()),
      paymentIntentId: v.union(v.string(), v.null()),
      disputeStatus: v.union(v.string(), v.null()),
      amount: v.union(v.number(), v.null()),
    }),
  },
  handler: async (ctx, { event }: { event: StripeEvent }) => {
    const seen = await ctx.db
      .query("providerReceipts")
      .withIndex("by_provider_event", (q) => q.eq("provider", "stripe").eq("eventId", event.id))
      .unique();
    if (seen) return { handled: false };
    await ctx.db.insert("providerReceipts", { provider: "stripe", eventId: event.id, receivedAt: Date.now() });
    // Selestial Partners: a payout transfer Stripe reversed (an event on Selestial's own account, convex/partners.ts).
    if (event.type === "transfer.reversed" && event.objectType === "transfer" && event.objectId) {
      await partnerTransferReversed(ctx, event.objectId);
      return { handled: true };
    }
    if (!event.account) return { handled: false };
    const row = await rowOfAccount(ctx, event.account);
    if (!row) {
      // A partner's Express payout account: readiness is read back from Stripe, never taken from the event.
      if (event.type === "account.updated") {
        const partner = await ctx.db
          .query("partners")
          .withIndex("by_stripe_account", (q) => q.eq("stripeAccountId", event.account!))
          .first();
        if (partner) {
          await ctx.scheduler.runAfter(0, internal.partners.syncPartnerAccount, { stripeAccountId: event.account });
          return { handled: true };
        }
      }
      return { handled: false };
    }

    if (event.type === "account.updated") {
      await ctx.scheduler.runAfter(0, internal.financeStripe.syncAccount, { rowId: row._id });
      return { handled: true };
    }
    if (event.type === "account.application.deauthorized") {
      await ctx.scheduler.runAfter(0, internal.financeStripe.syncAccount, { rowId: row._id });
      return { handled: true };
    }

    const intentId = event.objectType === "payment_intent" ? event.objectId : event.paymentIntentId;
    const payment = intentId
      ? await ctx.db
          .query("payments")
          .withIndex("by_intent", (q) => q.eq("stripe.paymentIntentId", intentId))
          .first()
      : null;
    if (payment && payment.companyId !== row.companyId) return { handled: false };
    // A hold or a card form of Payment Protection. The event only says which: it is read back from the account it is on.
    const setupId = event.objectType === "setup_intent" ? event.objectId : null;
    if (setupId || (intentId && event.objectType !== "dispute" && event.objectType !== "refund" && event.type !== "charge.refunded")) {
      const form = await ctx.db
        .query("cardForms")
        .withIndex("by_intent", (q) => q.eq("intentId", setupId ?? intentId!))
        .first();
      if (setupId) {
        if (!form || form.companyId !== row.companyId || form.accountId !== event.account || form.livemode !== event.livemode) return { handled: false };
        await ctx.scheduler.runAfter(0, internal.cardForms.sync, { formId: form._id });
        return { handled: true };
      }
      const hold =
        (await ctx.db
          .query("paymentHolds")
          .withIndex("by_intent", (q) => q.eq("intentId", intentId!))
          .first()) ?? (form?.holdId ? await ctx.db.get(form.holdId) : null);
      if (hold) {
        if (hold.companyId !== row.companyId || hold.accountId !== event.account || hold.livemode !== event.livemode) return { handled: false };
        await ctx.scheduler.runAfter(0, internal.paymentHolds.check, { holdId: hold._id });
        return { handled: true };
      }
    }

    if (event.objectType === "dispute" && payment) {
      const now = Date.now();
      // Stripe may deliver a dispute's events out of order: a late "under_review" must never undo a final
      // "won" or "lost" the company already sees (platform review P4-003).
      const next = event.disputeStatus ?? "needs_response";
      const settled = payment.dispute && FINAL_DISPUTES.has(payment.dispute.status);
      if (!settled || FINAL_DISPUTES.has(next)) await ctx.db.patch(payment._id, { dispute: { status: next, amountCents: event.amount ?? payment.amountCents, at: now }, updatedAt: now });
      // Lost, the bank gave the money back: the invoice is owed again.
      await recompute(ctx, payment.invoiceId);
      if (event.type === "charge.dispute.created") await recordEvent(ctx, { companyId: payment.companyId, type: "payment.disputed", actor: SYSTEM, subject: { table: "payments", id: payment._id }, data: { amountCents: event.amount ?? payment.amountCents } });
      return { handled: true };
    }
    if (event.objectType === "refund" && event.objectId) {
      const refund = await ctx.db
        .query("refunds")
        .withIndex("by_stripe_refund", (q) => q.eq("stripeRefundId", event.objectId!))
        .first();
      if (refund && refund.companyId === row.companyId) {
        await ctx.scheduler.runAfter(0, internal.financeStripe.syncRefund, { refundId: refund._id });
        return { handled: true };
      }
      // Not one Selestial started: a refund made in the Stripe Dashboard, on a payment of this company's.
      if (!refund && payment) {
        await ctx.scheduler.runAfter(0, internal.financeStripe.syncStripeRefunds, { paymentId: payment._id });
        return { handled: true };
      }
      return { handled: false };
    }
    if (payment) {
      await ctx.scheduler.runAfter(0, internal.financeStripe.syncPayment, { paymentId: payment._id });
      if (event.type === "charge.refunded") {
        const refunds = await ctx.db
          .query("refunds")
          .withIndex("by_company_payment", (q) => q.eq("companyId", payment.companyId).eq("paymentId", payment._id))
          .take(50);
        for (const refund of refunds) if (refund.status !== "succeeded" && refund.status !== "recorded") await ctx.scheduler.runAfter(0, internal.financeStripe.syncRefund, { refundId: refund._id });
        // And any refund on this charge made in the Stripe Dashboard, which Selestial has no record of yet.
        await ctx.scheduler.runAfter(0, internal.financeStripe.syncStripeRefunds, { paymentId: payment._id });
      }
      return { handled: true };
    }
    return { handled: false };
  },
});

// ── Keeping records true when a webhook is late or missing ───────────────────────────────────────

/** Every few minutes: read back anything still in flight, and stop payments customers abandoned. */
/**
 * One provider's unsettled refunds, oldest first. Refunds don't carry their provider, so the other provider's rows
 * are read past (up to a bound) rather than counted against this sweep's share.
 */
export async function refundsDue(ctx: MutationCtx, source: "stripe" | "square", status: Doc<"refunds">["status"], before: number, limit: number) {
  const found: Doc<"refunds">[] = [];
  let read = 0;
  for await (const refund of ctx.db.query("refunds").withIndex("by_status_updated", (q) => q.eq("status", status).lt("updatedAt", before))) {
    if (++read > limit * 10) break;
    const payment = await ctx.db.get(refund.paymentId);
    if (payment?.source === source) found.push(refund);
    if (found.length >= limit) break;
  }
  return found;
}

export const reconcile = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    // Square's attempts are read back by financeSquarePay.reconcile.
    const due = async (status: Doc<"payments">["status"], olderThan: number, limit = 50) =>
      ctx.db
        .query("payments")
        .withIndex("by_source_status_updated", (q) => q.eq("source", "stripe").eq("status", status).lt("updatedAt", now - olderThan))
        .take(limit);
    // What each sweep takes goes to the back of the line, whatever the answer: payments on an account that can't be read any
    // more (the company disconnected it) kept the front for good, and nobody else's payment was ever reached.
    for (const payment of await due("processing", 20 * MINUTE)) {
      await ctx.db.patch(payment._id, { updatedAt: now });
      if (!payment.checkedAt || now - payment.checkedAt > 20 * MINUTE) await ctx.scheduler.runAfter(0, internal.financeStripe.syncPayment, { paymentId: payment._id });
    }
    for (const payment of await due("checking", 30 * MINUTE)) {
      await ctx.db.patch(payment._id, { updatedAt: now });
      await ctx.scheduler.runAfter(0, internal.financeStripe.syncPayment, { paymentId: payment._id });
    }
    for (const payment of await due("awaiting_customer", 20 * MINUTE)) {
      await ctx.db.patch(payment._id, { updatedAt: now });
      // A form left open a day is closed; a newer one is read, in case it was paid and Stripe's notice never came.
      if (now - payment.createdAt > 24 * 60 * MINUTE) await ctx.scheduler.runAfter(0, internal.financeStripe.cancelStarted, { paymentId: payment._id });
      else if (!payment.checkedAt || now - payment.checkedAt > 20 * MINUTE) await ctx.scheduler.runAfter(0, internal.financeStripe.syncPayment, { paymentId: payment._id });
    }
    // A declined card's form stays open for another card. That one is read too for two days, in case it was paid and the notice never came.
    const declined = await ctx.db
      .query("payments")
      .withIndex("by_source_status_updated", (q) => q.eq("source", "stripe").eq("status", "failed").gt("updatedAt", now - 2 * 24 * 60 * MINUTE).lt("updatedAt", now - 20 * MINUTE))
      .take(200);
    for (const payment of declined) {
      if (!payment.automatic && payment.stripe?.paymentIntentId && now - payment.createdAt < 2 * 24 * 60 * MINUTE) await ctx.scheduler.runAfter(0, internal.financeStripe.syncPayment, { paymentId: payment._id });
    }
    for (const status of ["pending", "checking", "sending"] as const) {
      for (const refund of await refundsDue(ctx, "stripe", status, now - 15 * MINUTE, 50)) {
        await ctx.db.patch(refund._id, { updatedAt: now });
        await ctx.scheduler.runAfter(0, internal.financeStripe.syncRefund, { refundId: refund._id });
      }
    }
  },
});
