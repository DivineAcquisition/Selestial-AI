/**
 * The $1.00 card check at the start of the Operate trial (the Owner's decision of December 10, 2026).
 *
 * The trial collects a card first (lib/billing/trial.ts). As soon as billing shows the trial running, Selestial places
 * a $1.00 hold on that card on its own Stripe account and releases it at once. A hold is authorized and never captured:
 * the bank approves or declines it the way it would a real charge, and the Owner is never charged. Their bank may show
 * it as pending for a few days before it drops off.
 *
 *   approved             the hold is released; the trial goes on (passed).
 *   declined             the trial is ended in Autumn straight away, before any Operate work is used, and the Owner sees
 *                        why on Plan & usage (trial_ended). The trial was their one trial: they start Operate with a
 *                        working card and pay from today.
 *   bank wants the Owner 3-D Secure can't be done without them: the hold is dropped and the trial is kept
 *                        (needs_authentication). The first invoice asks them to approve it, as any renewal would.
 *   no card / a bank     nothing to hold (skipped).
 *   Stripe unreachable   tried again with the same key (one hold, never two), then left as unverified; the trial is kept.
 *
 * The check runs only where the card can be read (a Stripe key in the same mode as Autumn, lib/billing/card.ts).
 * TRIAL_CARD_CHECK=off turns it off.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./_generated/server";
import { accountFor, customerIdFor } from "./lib/billing/access";
import { updateSubscription, type AutumnEnv } from "./lib/billing/autumn";
import { cardReadable } from "./lib/billing/card";
import { AUTUMN } from "./lib/billing/catalog";
import type { Projection } from "./lib/billing/projection";
import { syncAccount } from "./lib/billing/reserve";
import { recordEvent } from "./lib/events";
import { authorizePlatformCard, getPlatformCustomerCard, getPlatformPaymentIntent, listPlatformCards, listPlatformSubscriptionCards, refundPlatformCheck, releasePlatformHold, type RawCardCheckIntent } from "./lib/finance/stripe";

const MINUTE = 60_000;
export const CARD_CHECK_CENTS = 100;
/** Waits between tries while Stripe or Autumn can't be reached. */
const RETRY = [1, 5, 15, 60, 180].map((minutes) => minutes * MINUTE);

export function cardCheckOn(env: Record<string, string | undefined> = process.env): boolean {
  return env.TRIAL_CARD_CHECK?.trim().toLowerCase() !== "off";
}

export const DECLINED_WORDS = "Your card was declined for a $1.00 check, so your Operate trial was stopped. Nothing was charged. Update your card, then start Operate.";

/**
 * Called from every billing sync (convex/billing.ts storeAccount). Opens one check per trial purchase once Autumn
 * reports the trial running and Stripe names the customer whose card it collected.
 */
export async function openTrialCardCheck(ctx: MutationCtx, input: { companyId: Id<"companies">; env: AutumnEnv; projection: Projection; stripeCustomerId: string | null; now: number }): Promise<void> {
  if (!cardCheckOn() || !cardReadable(input.env) || !input.stripeCustomerId) return;
  if (input.projection.plan !== "operate" || !input.projection.subscription.trialEndsAt || input.projection.subscription.trialEndsAt <= input.now) return;
  const intents = await ctx.db
    .query("billingIntents")
    .withIndex("by_company_created", (q) => q.eq("companyId", input.companyId))
    .order("desc")
    .take(50);
  const trial = intents.find((row) => row.env === input.env && row.kind === "plan_change" && row.trialDays !== undefined && (row.stage === "done" || row.stage === "payment_needed" || row.stage === "submitting"));
  if (!trial) return;
  if (await ctx.db.query("billingCardChecks").withIndex("by_intent", (q) => q.eq("intentId", trial._id)).first()) return;
  const checkId = await ctx.db.insert("billingCardChecks", { companyId: input.companyId, env: input.env, intentId: trial._id, stripeCustomerId: input.stripeCustomerId, status: "pending", cents: CARD_CHECK_CENTS, attempts: 0, createdAt: input.now, updatedAt: input.now });
  await ctx.scheduler.runAfter(0, internal.billingCardCheck.run, { checkId });
}

export const get = internalQuery({
  args: { checkId: v.id("billingCardChecks") },
  handler: async (ctx, args) => ctx.db.get(args.checkId),
});

const statusValidator = v.union(v.literal("pending"), v.literal("releasing"), v.literal("passed"), v.literal("declined"), v.literal("trial_ended"), v.literal("needs_authentication"), v.literal("skipped"), v.literal("unverified"));

export const update = internalMutation({
  args: { checkId: v.id("billingCardChecks"), status: statusValidator, paymentIntentId: v.optional(v.string()), problem: v.optional(v.string()), retry: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.checkId);
    if (!row) return;
    const now = Date.now();
    const attempts = args.retry ? row.attempts + 1 : row.attempts;
    // Out of tries: a hold that was approved stays approved (Stripe drops an unreleased hold within 7 days by itself);
    // anything else is unverified and the trial is kept.
    const gaveUp = args.retry && attempts > RETRY.length;
    const status = gaveUp ? (args.status === "releasing" ? "passed" : args.status === "declined" ? "declined" : "unverified") : args.status;
    await ctx.db.patch(row._id, { status, attempts, updatedAt: now, ...(args.paymentIntentId ? { paymentIntentId: args.paymentIntentId } : {}), ...(args.problem !== undefined ? { problem: args.problem.slice(0, 300) } : {}) });
    if (args.retry && !gaveUp) await ctx.scheduler.runAfter(RETRY[attempts - 1], internal.billingCardCheck.run, { checkId: row._id });
    if (status !== row.status && ["passed", "declined", "trial_ended", "needs_authentication", "skipped", "unverified"].includes(status)) {
      await recordEvent(ctx, { companyId: row.companyId, type: `billing.card_check_${status}`, actor: { kind: "system" }, subject: { table: "billingCardChecks", id: row._id }, data: { env: row.env, cents: row.cents } });
    }
    if (status === "declined" && row.status !== "declined") {
      const account = await accountFor(ctx, row.companyId, row.env);
      if (account) await ctx.db.patch(account._id, { notices: [{ kind: "card_check_declined" as const, at: now, text: DECLINED_WORDS }, ...account.notices.filter((notice) => notice.kind !== "card_check_declined")].slice(0, 10) });
    }
  },
});

type Method = { kind: "ok"; id: string; type: string } | { kind: "none" } | { kind: "unavailable" };

const idOf = (value: unknown): string | null => (typeof value === "string" ? value : value && typeof value === "object" && typeof (value as { id?: unknown }).id === "string" ? (value as { id: string }).id : null);
const typeOf = (value: unknown): string | null => (value && typeof value === "object" && typeof (value as { type?: unknown }).type === "string" ? (value as { type: string }).type : null);

/** The payment method the trial will bill: the subscription's own, else the customer's default, else the newest saved one. */
async function trialMethod(customerId: string): Promise<Method> {
  const subs = await listPlatformSubscriptionCards(customerId);
  if (subs.kind === "unavailable") return { kind: "unavailable" };
  if (subs.kind === "ok") {
    const live = (subs.data.data ?? []).filter((sub) => sub.status === "trialing").concat((subs.data.data ?? []).filter((sub) => sub.status === "active"));
    for (const sub of live) {
      const id = idOf(sub.default_payment_method);
      const type = typeOf(sub.default_payment_method);
      if (id && type) return { kind: "ok", id, type };
    }
  }
  const customer = await getPlatformCustomerCard(customerId);
  if (customer.kind === "unavailable") return { kind: "unavailable" };
  if (customer.kind === "ok") {
    const method = customer.data.invoice_settings?.default_payment_method;
    const id = idOf(method);
    const type = typeOf(method);
    if (id && type) return { kind: "ok", id, type };
  }
  const list = await listPlatformCards(customerId);
  if (list.kind === "unavailable") return { kind: "unavailable" };
  if (list.kind !== "ok") return { kind: "none" };
  const rows = list.data.data ?? [];
  const best = rows.find((row) => typeOf(row) === "card") ?? rows.find((row) => typeOf(row) === "link") ?? rows[0];
  const id = idOf(best);
  const type = typeOf(best);
  return id && type ? { kind: "ok", id, type } : { kind: "none" };
}

/** Only cards (and Stripe Link, which pays by card) can take a hold that is released later. */
const HOLDABLE = ["card", "link"];

export const run = internalAction({
  args: { checkId: v.id("billingCardChecks") },
  handler: async (ctx, args): Promise<void> => {
    const found: Doc<"billingCardChecks"> | null = await ctx.runQuery(internal.billingCardCheck.get, { checkId: args.checkId });
    if (!found) return;
    const row = found;
    const set = async (status: Doc<"billingCardChecks">["status"], extra: { paymentIntentId?: string; problem?: string; retry?: boolean } = {}): Promise<void> => {
      await ctx.runMutation(internal.billingCardCheck.update, { checkId: row._id, status, ...extra });
    };

    if (row.status === "releasing" && row.paymentIntentId) return release(row.paymentIntentId);
    if (row.status === "declined") return endTrial();
    if (row.status !== "pending") return;
    // A hold Stripe was still processing: read it back rather than ask again.
    if (row.paymentIntentId) {
      const read = await getPlatformPaymentIntent(row.paymentIntentId);
      if (read.kind === "ok") return settleIntent(read.data);
      return set("pending", { retry: true, problem: read.message });
    }

    const method = await trialMethod(row.stripeCustomerId);
    if (method.kind === "unavailable") return set("pending", { retry: true, problem: "Stripe could not be reached." });
    if (method.kind === "none") return set("skipped", { problem: "No saved payment method was found for the trial." });
    if (!HOLDABLE.includes(method.type)) return set("skipped", { problem: `The saved payment method (${method.type}) can't take a hold.` });

    const answer = await authorizePlatformCard({ customerId: row.stripeCustomerId, paymentMethodId: method.id, methodType: method.type, checkId: row._id, companyId: row.companyId, cents: row.cents });
    // Sent, and Stripe's answer was lost: the same key again later is the same hold.
    if (answer.kind === "unavailable") return set("pending", { retry: true, problem: answer.message });
    if (answer.kind === "refused") {
      // The bank wants the Owner to approve it (3-D Secure): it can't be done while they are away. The trial is kept.
      if (answer.code === "authentication_required") return set("needs_authentication", { problem: answer.message });
      // 402: the card itself was declined (insufficient funds, a lost card, a wrong number, an expired card).
      if (answer.status === 402) {
        await set("declined", { problem: answer.message });
        return endTrial();
      }
      // Anything else is Selestial's own request going wrong, never the Owner's card: the trial is kept.
      return set("unverified", { problem: answer.message });
    }
    return settleIntent(answer.data);

    async function settleIntent(intent: RawCardCheckIntent): Promise<void> {
      switch (intent.status) {
        case "requires_capture":
          await set("releasing", { paymentIntentId: intent.id });
          return release(intent.id);
        case "succeeded": {
          // Never captured on purpose; if it ever was, the dollar goes straight back.
          const refund = await refundPlatformCheck(intent.id, row._id);
          return set(refund.kind === "unavailable" ? "releasing" : "passed", { paymentIntentId: intent.id, retry: refund.kind === "unavailable", ...(refund.kind === "refused" ? { problem: `The $1.00 could not be refunded: ${refund.message}` } : {}) });
        }
        case "requires_action": {
          await releasePlatformHold(intent.id, row._id);
          return set("needs_authentication", { paymentIntentId: intent.id, problem: "The bank asked the Owner to approve the check." });
        }
        case "processing":
          return set("pending", { paymentIntentId: intent.id, retry: true });
        default: {
          await set("declined", { paymentIntentId: intent.id, problem: intent.last_payment_error?.message ?? "The card was declined." });
          return endTrial();
        }
      }
    }

    async function release(paymentIntentId: string): Promise<void> {
      const answer = await releasePlatformHold(paymentIntentId, row._id);
      if (answer.kind === "ok") return set("passed", { paymentIntentId });
      if (answer.kind === "unavailable") return set("releasing", { paymentIntentId, retry: true });
      // Refused: read what Stripe has. Already released counts as released; a hold left in place drops off within 7 days.
      const read = await getPlatformPaymentIntent(paymentIntentId);
      if (read.kind === "ok" && read.data.status === "canceled") return set("passed", { paymentIntentId });
      return set("passed", { paymentIntentId, problem: `The hold could not be released: ${answer.message}. Stripe drops it within 7 days.` });
    }

    async function endTrial(): Promise<void> {
      const ended = await updateSubscription({ customerId: customerIdFor(row.companyId), planId: AUTUMN.plans.operate, cancelAction: "cancel_immediately" }, `card-check-end:${row._id}`);
      if (ended.kind === "unavailable") return set("declined", { retry: true });
      await syncAccount(ctx, row.companyId);
      if (ended.kind === "refused") return set("declined", { problem: `Autumn refused to end the trial: ${ended.message}` });
      return set("trial_ended");
    }
  },
});

/** The latest check for Plan & usage: what the Owner sees about it. */
export async function latestCardCheck(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, env: AutumnEnv) {
  const rows = await ctx.db
    .query("billingCardChecks")
    .withIndex("by_company_created", (q) => q.eq("companyId", companyId))
    .order("desc")
    .take(10);
  const row = rows.find((item) => item.env === env);
  return row ? { status: row.status, cents: row.cents, at: row.updatedAt } : null;
}
