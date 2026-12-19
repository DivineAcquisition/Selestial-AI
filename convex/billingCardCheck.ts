/**
 * The $1.00 card check before every plan starts (the Owner's decision of December 18, 2026, which retired the Operate
 * trial). Every plan, Recruiter Free and Founding Partner included, needs a card on file, and that card must take a
 * $1.00 hold before Autumn is asked to attach the plan. A hold is authorized on Selestial's own Stripe account and
 * released at once, never captured: the bank approves or declines it the way it would a real charge, and the Owner is
 * not charged for it. Their bank may show it as pending for a few days before it drops off.
 *
 * The purchase (convex/billing.ts runIntent), once the Owner has confirmed it:
 *
 *   no card, or expired  card_needed: the Owner adds one (Selestial's own form, or Autumn's hosted page). The billing
 *                        sync that reads the new card sends the purchase on (resumeCardWaits). After an hour it closes.
 *   a card               checking_card: one check per purchase, run below. When it ends:
 *     approved           the hold is released and the plan is attached, charging the same card (passed).
 *     declined           nothing is attached and nothing is charged; the Owner is told why (declined).
 *     bank wants Owner   3-D Secure can't be done in a hold made off the page. A paid plan goes on: its own first
 *                        payment asks the bank, which proves the funds. A free plan is refused (needs_authentication).
 *     a bank account     can't take a hold: a card is needed (skipped).
 *     Stripe unreachable tried again with the same key (one hold, never two), then refused for now (unverified).
 *
 * A move to a cheaper plan at renewal charges nothing now and isn't checked. The check runs only where the card can be
 * read (a Stripe key in the same mode as Autumn, lib/billing/card.ts). PLAN_CARD_CHECK=off (or the older
 * TRIAL_CARD_CHECK=off) turns it off. Rows from before December 18, 2026 checked Operate trials already running.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./_generated/server";
import { recordCheckoutOpened } from "./acquisition";
import { accountFor } from "./lib/billing/access";
import type { AutumnEnv } from "./lib/billing/autumn";
import { cardReadable, cardStatus, validCard } from "./lib/billing/card";
import { recordEvent } from "./lib/events";
import { authorizePlatformCard, getPlatformCustomerCard, getPlatformPaymentIntent, listPlatformCards, listPlatformSubscriptionCards, refundPlatformCheck, releasePlatformHold, type RawCardCheckIntent } from "./lib/finance/stripe";

const MINUTE = 60_000;
export const CARD_CHECK_CENTS = 100;
/** Waits between tries while Stripe can't be reached. */
const RETRY = [1, 5, 15, 60, 180].map((minutes) => minutes * MINUTE);
/** How long a confirmed plan waits for a card to be added. After that it closes, and the Owner starts again at the current price. */
export const CARD_WAIT_MS = 60 * MINUTE;

const off = (value: string | undefined) => value?.trim().toLowerCase() === "off";
export function cardCheckOn(env: Record<string, string | undefined> = process.env): boolean {
  return !off(env.PLAN_CARD_CHECK) && !off(env.TRIAL_CARD_CHECK);
}

/** Whether a plan start in this environment waits for the card check: switched on, and the card can be read. */
export function cardCheckRequired(env: AutumnEnv): boolean {
  return cardCheckOn() && cardReadable(env);
}

export const CARD_NEEDED_WORDS = "Add a card to start your plan. We place a $1.00 hold to check it and release it right away. You aren't charged for it.";
export const EXPIRED_WORDS = "Your card on file has expired. Add a current card to start your plan. We place a $1.00 hold to check it and release it right away.";
export const DECLINED_WORDS = "Your card was declined for a $1.00 check, so the plan wasn't started. Nothing was charged. Update your card in Plan & Usage › Billing, then try again.";
export const AUTHENTICATION_WORDS = "Your bank asked to approve the $1.00 check, which can't be done here. Nothing was charged. Use a different card in Plan & Usage › Billing, then try again.";
export const NOT_A_CARD_WORDS = "Your payment method on file can't take the $1.00 check: a card is needed. Nothing was charged. Add a card in Plan & Usage › Billing, then try again.";
export const UNVERIFIED_WORDS = "We couldn't check your card just now, so the plan wasn't started. Nothing was charged. Try again in a few minutes.";
export const UNREADABLE_WORDS = "We couldn't read your card on file just now, so the plan wasn't started. Nothing was charged. Try again in a few minutes.";
export const CARD_WAIT_ENDED_WORDS = "No card was added within an hour, so the plan wasn't started. Nothing was charged. Start again whenever you're ready.";

/** A plan with nothing to pay (Recruiter Free, a Founding Partner grant): only the hold itself shows the card works. */
const freeStart = (intent: Pick<Doc<"billingIntents">, "offer">) => intent.offer === "recruiter_free" || intent.offer === "founding_partner";

type Verdict = { kind: "go" } | { kind: "wait" } | { kind: "fail"; problem: string };

/** What a check's result means for the purchase waiting on it. */
export function verdictOf(status: Doc<"billingCardChecks">["status"], free: boolean): Verdict {
  switch (status) {
    case "passed":
      return { kind: "go" };
    case "needs_authentication":
      // A paid plan's first payment asks the bank itself (Autumn's payment page): that proves the funds.
      return free ? { kind: "fail", problem: AUTHENTICATION_WORDS } : { kind: "go" };
    case "pending":
    case "releasing":
      return { kind: "wait" };
    case "declined":
    case "trial_ended":
      return { kind: "fail", problem: DECLINED_WORDS };
    case "skipped":
      return { kind: "fail", problem: NOT_A_CARD_WORDS };
    case "unverified":
      return { kind: "fail", problem: UNVERIFIED_WORDS };
  }
}

export type Gate = { kind: "go" } | { kind: "stop" } | { kind: "card_needed"; expired: boolean } | { kind: "fail"; problem: string };

/**
 * Called by the purchase (convex/billing.ts runIntent) just before a plan is attached, right after the billing sync read
 * the card. "go": the card passed for this purchase. Otherwise the purchase waits for a card, waits for the check
 * opened here, or is refused.
 */
export const gate = internalMutation({
  args: { intentId: v.id("billingIntents") },
  handler: async (ctx, args): Promise<Gate> => {
    const intent = await ctx.db.get(args.intentId);
    if (!intent || intent.stage !== "submitting") return { kind: "stop" };
    const now = Date.now();
    const earlier = intent.cardCheckId ? await ctx.db.get(intent.cardCheckId) : null;
    if (earlier) {
      const verdict = verdictOf(earlier.status, freeStart(intent));
      if (verdict.kind !== "wait") return verdict;
      await ctx.db.patch(intent._id, { stage: "checking_card", updatedAt: now });
      return { kind: "stop" };
    }
    const account = await accountFor(ctx, intent.companyId, intent.env);
    const status = cardStatus(account?.card, now);
    if (status === "none" || status === "expired") return { kind: "card_needed", expired: status === "expired" };
    if (status !== "valid" || !account?.stripeCustomerId) return { kind: "fail", problem: UNREADABLE_WORDS };
    const checkId = await ctx.db.insert("billingCardChecks", { companyId: intent.companyId, env: intent.env, intentId: intent._id, stripeCustomerId: account.stripeCustomerId, status: "pending", cents: CARD_CHECK_CENTS, attempts: 0, createdAt: now, updatedAt: now });
    await ctx.db.patch(intent._id, { stage: "checking_card", cardCheckId: checkId, url: undefined, problem: undefined, updatedAt: now });
    await recordEvent(ctx, { companyId: intent.companyId, type: "billing.card_check_started", actor: { kind: "system" }, subject: { table: "billingCardChecks", id: checkId }, data: { env: intent.env, cents: CARD_CHECK_CENTS, planId: intent.planId ?? null } });
    await ctx.scheduler.runAfter(0, internal.billingCardCheck.run, { checkId });
    return { kind: "stop" };
  },
});

/** No usable card: the purchase waits for one, with Autumn's hosted add-card page when it could be opened. */
export const waitForCard = internalMutation({
  args: { intentId: v.id("billingIntents"), url: v.optional(v.string()), expired: v.boolean() },
  handler: async (ctx, args) => {
    const intent = await ctx.db.get(args.intentId);
    if (!intent || intent.stage !== "submitting") return;
    const now = Date.now();
    await ctx.db.patch(intent._id, { stage: "card_needed", url: args.url, problem: args.expired ? EXPIRED_WORDS : CARD_NEEDED_WORDS, updatedAt: now });
    // The Owner is now at the plan's checkout, the card step: InitiateCheckout, once per purchase (convex/acquisition.ts).
    if (args.url) await recordCheckoutOpened(ctx, (await ctx.db.get(intent._id)) ?? intent);
    await recordEvent(ctx, { companyId: intent.companyId, type: "billing.card_needed", actor: { kind: "system" }, subject: { table: "billingIntents", id: intent._id }, data: { planId: intent.planId ?? null, expired: args.expired } });
    await ctx.scheduler.runAfter(CARD_WAIT_MS, internal.billingCardCheck.cardWaitEnded, { intentId: intent._id });
  },
});

/** An hour later, a purchase still waiting for a card is closed; what it reserved (an early-user place, an introductory month) is given back. */
export const cardWaitEnded = internalMutation({
  args: { intentId: v.id("billingIntents") },
  handler: async (ctx, args) => {
    const intent = await ctx.db.get(args.intentId);
    if (!intent || intent.stage !== "card_needed") return;
    await ctx.scheduler.runAfter(0, internal.billing.intentAnswered, { intentId: intent._id, stage: "failed", problem: CARD_WAIT_ENDED_WORDS });
  },
});

/**
 * Called from every billing sync (convex/billing.ts storeAccount): once the card on file is usable, a purchase that was
 * waiting for it (within the hour) goes on to the check.
 */
export async function resumeCardWaits(ctx: MutationCtx, input: { companyId: Id<"companies">; env: AutumnEnv; account: Pick<Doc<"billingAccounts">, "card">; now: number }): Promise<void> {
  if (!validCard(input.account, input.now)) return;
  const intents = await ctx.db
    .query("billingIntents")
    .withIndex("by_company_created", (q) => q.eq("companyId", input.companyId))
    .order("desc")
    .take(20);
  for (const row of intents) {
    if (row.env !== input.env || row.stage !== "card_needed" || input.now - row.updatedAt >= CARD_WAIT_MS) continue;
    await ctx.db.patch(row._id, { stage: "submitting", url: undefined, problem: undefined, updatedAt: input.now });
    await ctx.scheduler.runAfter(0, internal.billing.runIntent, { intentId: row._id });
  }
}

/** The check ended: the purchase waiting on it is attached, or refused with the reason. */
async function continuePurchase(ctx: MutationCtx, row: Doc<"billingCardChecks">, status: Doc<"billingCardChecks">["status"]): Promise<void> {
  const intent = await ctx.db.get(row.intentId);
  if (!intent || intent.stage !== "checking_card" || intent.cardCheckId !== row._id) return;
  const verdict = verdictOf(status, freeStart(intent));
  if (verdict.kind === "wait") return;
  if (verdict.kind === "go") {
    await ctx.db.patch(intent._id, { stage: "submitting", updatedAt: Date.now() });
    await ctx.scheduler.runAfter(0, internal.billing.runIntent, { intentId: intent._id });
    return;
  }
  // The same ending as any refused purchase: what it reserved is given back (convex/billing.ts intentAnswered).
  await ctx.scheduler.runAfter(0, internal.billing.intentAnswered, { intentId: intent._id, stage: "failed", problem: verdict.problem });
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
    // anything else is unverified.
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
    if (status !== row.status) await continuePurchase(ctx, row, status);
  },
});

type Method = { kind: "ok"; id: string; type: string } | { kind: "none" } | { kind: "unavailable" };

const idOf = (value: unknown): string | null => (typeof value === "string" ? value : value && typeof value === "object" && typeof (value as { id?: unknown }).id === "string" ? (value as { id: string }).id : null);
const typeOf = (value: unknown): string | null => (value && typeof value === "object" && typeof (value as { type?: unknown }).type === "string" ? (value as { type: string }).type : null);

/** The payment method Autumn will charge: a running subscription's own, else the customer's default, else the newest saved one. */
async function chargedMethod(customerId: string): Promise<Method> {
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
    if (row.status !== "pending") return;
    // A hold Stripe was still processing: read it back rather than ask again.
    if (row.paymentIntentId) {
      const read = await getPlatformPaymentIntent(row.paymentIntentId);
      if (read.kind === "ok") return settleIntent(read.data);
      return set("pending", { retry: true, problem: read.message });
    }

    const method = await chargedMethod(row.stripeCustomerId);
    if (method.kind === "unavailable") return set("pending", { retry: true, problem: "Stripe could not be reached." });
    if (method.kind === "none") return set("skipped", { problem: "No saved payment method was found." });
    if (!HOLDABLE.includes(method.type)) return set("skipped", { problem: `The saved payment method (${method.type}) can't take a hold.` });

    const answer = await authorizePlatformCard({ customerId: row.stripeCustomerId, paymentMethodId: method.id, methodType: method.type, checkId: row._id, companyId: row.companyId, cents: row.cents });
    // Sent, and Stripe's answer was lost: the same key again later is the same hold.
    if (answer.kind === "unavailable") return set("pending", { retry: true, problem: answer.message });
    if (answer.kind === "refused") {
      // The bank wants the Owner to approve it (3-D Secure): a hold made off the page can't ask them.
      if (answer.code === "authentication_required") return set("needs_authentication", { problem: answer.message });
      // 402: the card itself was declined (insufficient funds, a lost card, a wrong number, an expired card).
      if (answer.status === 402) return set("declined", { problem: answer.message });
      // Anything else is Selestial's own request going wrong, never the Owner's card.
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
        default:
          return set("declined", { paymentIntentId: intent.id, problem: intent.last_payment_error?.message ?? "The card was declined." });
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
  },
});

/** The latest check, for Plan & usage. */
export async function latestCardCheck(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, env: AutumnEnv) {
  const rows = await ctx.db
    .query("billingCardChecks")
    .withIndex("by_company_created", (q) => q.eq("companyId", companyId))
    .order("desc")
    .take(10);
  const row = rows.find((item) => item.env === env);
  return row ? { status: row.status, cents: row.cents, at: row.updatedAt } : null;
}
