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
 *
 * A new Recruiter start (docs/recruiter/14-activation-repairs.md, `coveredStart`) is stricter, and only it:
 *   - it is never attached without a passed check: a switched-off check or a card that can't be read refuses it
 *     (CHECK_UNAVAILABLE_WORDS), and a retry after a lost answer is checked like the first try;
 *   - the hold is placed with the Owner on the page. When the bank asks them to approve it, the purchase waits
 *     (`authenticating`) while their browser shows the bank's step (`authentication`, `authenticated`), then reads the
 *     hold again. Not approved within AUTH_WAIT_MS: the hold is cancelled and nothing starts. The paid plan's "the first
 *     payment asks the bank" exception does not apply;
 *   - a different card on file than the one checked means a new check, never the old result.
 * Companies already on a plan (an upgrade from Recruiter Free included) keep the rules above, and nothing already
 * active is ever checked again.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./_generated/server";
import { recordCheckoutOpened } from "./acquisition";
import { accountFor } from "./lib/billing/access";
import { ownerMutation, ownerQuery } from "./lib/builders";
import { userError } from "./lib/errors";
import { byMember } from "./lib/events";
import type { AutumnEnv } from "./lib/billing/autumn";
import { cardReadable, cardStatus, validCard } from "./lib/billing/card";
import { recordEvent } from "./lib/events";
import { authorizePlatformCard, getPlatformCustomerCard, getPlatformPaymentIntent, listPlatformCards, listPlatformSubscriptionCards, refundPlatformCheck, releasePlatformHold, stripeConfig, type RawCardCheckIntent } from "./lib/finance/stripe";

const MINUTE = 60_000;
export const CARD_CHECK_CENTS = 100;
/** Waits between tries while Stripe can't be reached. */
export const RETRY = [1, 5, 15, 60, 180].map((minutes) => minutes * MINUTE);
/** How long a confirmed plan waits for a card to be added. After that it closes, and the Owner starts again at the current price. */
export const CARD_WAIT_MS = 60 * MINUTE;
/** How long a new Recruiter start waits for the Owner to approve the hold in their bank's window. */
export const AUTH_WAIT_MS = 30 * MINUTE;
/** A release Stripe didn't confirm is asked again this many times, an hour apart; the hold drops off within 7 days anyway. */
const RELEASE_RETRIES = 6;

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
/** A new Recruiter start where the card can't be checked here: refused, never started unchecked. */
export const CHECK_UNAVAILABLE_WORDS = "We couldn't verify your card right now, so Recruiter wasn't started. Nothing was charged, and your setup answers are saved. Try again in a few minutes, or write to support@selestial.io if this keeps happening.";
/** A new Recruiter start whose hold the bank asked the Owner to approve, and it wasn't approved. */
export const STRICT_AUTHENTICATION_WORDS = "Your bank asked you to approve the $1.00 check and it wasn't approved, so Recruiter wasn't started. Nothing was charged. Try again and approve it in your bank's window, or use a different card.";

/**
 * A new Recruiter start: the Recruiter path (Recruiter Free, the $39 first month, or Recruiter at its regular price) for a
 * company with no plan yet. These alone get the strict check. An upgrade (from Recruiter Free, say) is a subscriber's
 * plan change and keeps the general rules.
 */
export function coveredStart(intent: Pick<Doc<"billingIntents">, "kind" | "offer" | "planId">, currentPlan: string | null | undefined): boolean {
  if (intent.kind !== "plan_change" || currentPlan) return false;
  return intent.offer === "recruiter_free" || intent.offer === "recruiter_intro" || intent.planId === "recruiter";
}

/** The card on file as one comparable string: brand, last four and expiry, nothing more. */
export function cardKeyOf(card: { brand: string; last4: string; expMonth: number; expYear: number } | null | undefined): string | null {
  return card ? `${card.brand} ${card.last4} ${card.expMonth}/${card.expYear}` : null;
}

/** A plan with nothing to pay (Recruiter Free, a Founding Partner grant): only the hold itself shows the card works. */
const freeStart = (intent: Pick<Doc<"billingIntents">, "offer">) => intent.offer === "recruiter_free" || intent.offer === "founding_partner";

type Verdict = { kind: "go" } | { kind: "wait" } | { kind: "fail"; problem: string };

/** What a check's result means for the purchase waiting on it. `strict`: a new Recruiter start (coveredStart). */
export function verdictOf(status: Doc<"billingCardChecks">["status"], free: boolean, strict = false): Verdict {
  switch (status) {
    case "passed":
      return { kind: "go" };
    case "needs_authentication":
      // A new Recruiter start needs the hold itself approved: the bank's step was offered on the page and not finished.
      if (strict) return { kind: "fail", problem: STRICT_AUTHENTICATION_WORDS };
      // A paid plan's first payment asks the bank itself (Autumn's payment page): that proves the funds.
      return free ? { kind: "fail", problem: AUTHENTICATION_WORDS } : { kind: "go" };
    case "pending":
    case "releasing":
    case "authenticating":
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
  args: { intentId: v.id("billingIntents"), strict: v.optional(v.boolean()) },
  handler: async (ctx, args): Promise<Gate> => {
    const intent = await ctx.db.get(args.intentId);
    if (!intent || intent.stage !== "submitting") return { kind: "stop" };
    const now = Date.now();
    const account = await accountFor(ctx, intent.companyId, intent.env);
    const earlier = intent.cardCheckId ? await ctx.db.get(intent.cardCheckId) : null;
    const strict = earlier?.strict ?? args.strict ?? false;
    if (earlier) {
      const verdict = verdictOf(earlier.status, freeStart(intent), strict);
      // A new Recruiter start checked one card and now has another on file: that result doesn't speak for the new card.
      const changed = strict && verdict.kind === "go" && earlier.cardKey !== undefined && cardKeyOf(account?.card) !== earlier.cardKey;
      if (!changed) {
        if (verdict.kind !== "wait") return verdict;
        await ctx.db.patch(intent._id, { stage: "checking_card", updatedAt: now });
        return { kind: "stop" };
      }
      await recordEvent(ctx, { companyId: intent.companyId, type: "billing.card_check_superseded", actor: { kind: "system" }, subject: { table: "billingCardChecks", id: earlier._id }, data: { reason: "card_changed" } });
    }
    const status = cardStatus(account?.card, now);
    if (status === "none" || status === "expired") return { kind: "card_needed", expired: status === "expired" };
    if (status !== "valid" || !account?.stripeCustomerId) return { kind: "fail", problem: strict ? CHECK_UNAVAILABLE_WORDS : UNREADABLE_WORDS };
    const checkId = await ctx.db.insert("billingCardChecks", { companyId: intent.companyId, env: intent.env, intentId: intent._id, stripeCustomerId: account.stripeCustomerId, status: "pending", cents: CARD_CHECK_CENTS, attempts: 0, createdAt: now, updatedAt: now, ...(strict ? { strict: true } : {}), ...(cardKeyOf(account.card) ? { cardKey: cardKeyOf(account.card)! } : {}) });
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

export const FOLLOW_UP_DECLINED_WORDS = "The card you paid with was declined for a $1.00 check. Your plan is active and the check wasn't charged. Update your card in Plan & Usage › Billing so your next payment goes through.";

/**
 * A plan paid on the provider's own page can be paid with another card than the one checked before it opened. The $1.00
 * check then covers the wrong card, so the card now on file gets one of its own. The plan has already started and was
 * paid for: this check never stops it (docs/billing/16-hosted-checkout.md, open decisions). One per card per purchase.
 */
export async function checkCardThatPaid(ctx: MutationCtx, input: { intent: Doc<"billingIntents">; account: Doc<"billingAccounts">; now: number }): Promise<boolean> {
  const { intent, account, now } = input;
  const earlier = intent.cardCheckId ? await ctx.db.get(intent.cardCheckId) : null;
  const cardKey = cardKeyOf(account.card);
  if (!earlier || earlier.cardKey === undefined || !cardKey || cardKey === earlier.cardKey || !account.stripeCustomerId || !cardCheckRequired(intent.env)) return false;
  const rows = await ctx.db
    .query("billingCardChecks")
    .withIndex("by_company_created", (q) => q.eq("companyId", intent.companyId))
    .order("desc")
    .take(20);
  if (rows.some((row) => row.intentId === intent._id && row.cardKey === cardKey)) return false;
  const checkId = await ctx.db.insert("billingCardChecks", { companyId: intent.companyId, env: intent.env, intentId: intent._id, stripeCustomerId: account.stripeCustomerId, status: "pending", cents: CARD_CHECK_CENTS, attempts: 0, followUp: true, cardKey, createdAt: now, updatedAt: now });
  await recordEvent(ctx, { companyId: intent.companyId, type: "billing.card_check_followed_up", actor: { kind: "system" }, subject: { table: "billingCardChecks", id: checkId }, data: { env: intent.env, reason: "paid_with_another_card" } });
  await ctx.scheduler.runAfter(0, internal.billingCardCheck.run, { checkId });
  return true;
}

/** The check ended: the purchase waiting on it is attached, or refused with the reason. */
export async function continuePurchase(ctx: MutationCtx, row: Doc<"billingCardChecks">, status: Doc<"billingCardChecks">["status"]): Promise<void> {
  const intent = await ctx.db.get(row.intentId);
  if (!intent || intent.stage !== "checking_card" || intent.cardCheckId !== row._id) return;
  const verdict = verdictOf(status, freeStart(intent), row.strict ?? false);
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

const statusValidator = v.union(v.literal("pending"), v.literal("releasing"), v.literal("passed"), v.literal("declined"), v.literal("trial_ended"), v.literal("needs_authentication"), v.literal("skipped"), v.literal("unverified"), v.literal("authenticating"));
const releaseValidator = v.union(v.literal("released"), v.literal("already_released"), v.literal("unconfirmed"));

export const update = internalMutation({
  args: { checkId: v.id("billingCardChecks"), status: statusValidator, paymentIntentId: v.optional(v.string()), problem: v.optional(v.string()), retry: v.optional(v.boolean()), paymentMethodId: v.optional(v.string()), clientSecret: v.optional(v.string()), release: v.optional(releaseValidator) },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.checkId);
    if (!row) return;
    const now = Date.now();
    const attempts = args.retry ? row.attempts + 1 : row.attempts;
    // Out of tries: a hold that was approved stays approved (Stripe drops an unreleased hold within 7 days by itself),
    // and its release is recorded as not confirmed, to be asked again; anything else is unverified.
    const gaveUp = args.retry && attempts > RETRY.length;
    const status = gaveUp ? (args.status === "releasing" ? "passed" : args.status === "declined" ? "declined" : "unverified") : args.status;
    const release = gaveUp && args.status === "releasing" ? "unconfirmed" : args.release;
    const waitingForBank = status === "authenticating";
    await ctx.db.patch(row._id, {
      status,
      attempts,
      updatedAt: now,
      ...(args.paymentIntentId ? { paymentIntentId: args.paymentIntentId } : {}),
      ...(args.paymentMethodId ? { paymentMethodId: args.paymentMethodId } : {}),
      ...(args.problem !== undefined ? { problem: args.problem.slice(0, 300) } : {}),
      // The bank's step is open only while it waits: the secret is dropped the moment it isn't.
      clientSecret: waitingForBank ? (args.clientSecret ?? row.clientSecret) : undefined,
      ...(waitingForBank && row.status !== "authenticating" ? { authExpiresAt: now + AUTH_WAIT_MS } : {}),
      ...(release ? { releaseOutcome: release, ...(release !== "unconfirmed" ? { releasedAt: now } : {}) } : {}),
    });
    if (args.retry && !gaveUp) await ctx.scheduler.runAfter(RETRY[attempts - 1], internal.billingCardCheck.run, { checkId: row._id });
    if (waitingForBank && row.status !== "authenticating") {
      await recordEvent(ctx, { companyId: row.companyId, type: "billing.card_check_authenticating", actor: { kind: "system" }, subject: { table: "billingCardChecks", id: row._id }, data: { env: row.env } });
      await ctx.scheduler.runAfter(AUTH_WAIT_MS, internal.billingCardCheck.authenticationEnded, { checkId: row._id });
    }
    if (release === "unconfirmed" && (row.releaseAttempts ?? 0) < RELEASE_RETRIES) {
      await ctx.db.patch(row._id, { releaseAttempts: (row.releaseAttempts ?? 0) + 1 });
      await ctx.scheduler.runAfter(60 * MINUTE, internal.billingCardCheck.retryRelease, { checkId: row._id });
    }
    if (release && release !== row.releaseOutcome) await recordEvent(ctx, { companyId: row.companyId, type: `billing.card_check_hold_${release}`, actor: { kind: "system" }, subject: { table: "billingCardChecks", id: row._id }, data: { env: row.env } });
    if (status !== row.status && ["passed", "declined", "trial_ended", "needs_authentication", "skipped", "unverified"].includes(status)) {
      await recordEvent(ctx, { companyId: row.companyId, type: `billing.card_check_${status}`, actor: { kind: "system" }, subject: { table: "billingCardChecks", id: row._id }, data: { env: row.env, cents: row.cents } });
    }
    if (status === "declined" && row.status !== "declined") {
      const account = await accountFor(ctx, row.companyId, row.env);
      if (account) await ctx.db.patch(account._id, { notices: [{ kind: "card_check_declined" as const, at: now, text: row.followUp ? FOLLOW_UP_DECLINED_WORDS : DECLINED_WORDS }, ...account.notices.filter((notice) => notice.kind !== "card_check_declined")].slice(0, 10) });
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
    const set = async (status: Doc<"billingCardChecks">["status"], extra: { paymentIntentId?: string; problem?: string; retry?: boolean; paymentMethodId?: string; clientSecret?: string; release?: "released" | "already_released" | "unconfirmed" } = {}): Promise<void> => {
      await ctx.runMutation(internal.billingCardCheck.update, { checkId: row._id, status, ...extra });
    };

    let method: Method | null = null;
    if (row.status === "releasing" && row.paymentIntentId) return release(row.paymentIntentId);
    // The Owner came back from the bank's step: read the hold as Stripe has it. Their browser's word is never proof.
    if (row.status === "authenticating" && row.paymentIntentId) {
      const read = await getPlatformPaymentIntent(row.paymentIntentId);
      if (read.kind !== "ok") return; // Read again on the next "authenticated" or when the wait ends; nothing is decided now.
      if (read.data.status === "requires_action") return; // Still with the Owner.
      if (read.data.status === "requires_payment_method" || read.data.status === "canceled") return set("needs_authentication", { paymentIntentId: row.paymentIntentId, problem: read.data.last_payment_error?.message ?? "The bank's approval wasn't completed." });
      return settleIntent(read.data);
    }
    if (row.status !== "pending") return;
    // A hold Stripe was still processing: read it back rather than ask again.
    if (row.paymentIntentId) {
      const read = await getPlatformPaymentIntent(row.paymentIntentId);
      if (read.kind === "ok") return settleIntent(read.data);
      return set("pending", { retry: true, problem: read.message });
    }

    method = await chargedMethod(row.stripeCustomerId);
    if (method.kind === "unavailable") return set("pending", { retry: true, problem: "Stripe could not be reached." });
    if (method.kind === "none") return set("skipped", { problem: "No saved payment method was found." });
    if (!HOLDABLE.includes(method.type)) return set("skipped", { problem: `The saved payment method (${method.type}) can't take a hold.` });

    const answer = await authorizePlatformCard({ customerId: row.stripeCustomerId, paymentMethodId: method.id, methodType: method.type, checkId: row._id, companyId: row.companyId, cents: row.cents, onSession: row.strict === true });
    // The Owner changed the card between two tries, so the same key asked for another hold. Stripe refuses that for good: the
    // Owner starts again now, instead of after hours of asking. A first hold nobody read drops off within 7 days.
    if (answer.kind === "unavailable" && answer.asked && answer.status !== 409) return set("unverified", { problem: answer.message });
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
          await set("releasing", { paymentIntentId: intent.id, ...(method?.kind === "ok" ? { paymentMethodId: method.id } : {}) });
          return release(intent.id);
        case "succeeded": {
          // Never captured on purpose; if it ever was, the dollar goes straight back.
          const refund = await refundPlatformCheck(intent.id, row._id);
          return set(refund.kind === "unavailable" ? "releasing" : "passed", { paymentIntentId: intent.id, retry: refund.kind === "unavailable", ...(refund.kind === "refused" ? { problem: `The $1.00 could not be refunded: ${refund.message}` } : {}) });
        }
        case "requires_action": {
          // A new Recruiter start: the Owner is on the page, so their browser shows the bank's step and the hold waits.
          if (row.strict && intent.client_secret) return set("authenticating", { paymentIntentId: intent.id, clientSecret: intent.client_secret, problem: "The bank asked the Owner to approve the check." });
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
      if (answer.kind === "ok") return set("passed", { paymentIntentId, release: "released" });
      if (answer.kind === "unavailable") return set("releasing", { paymentIntentId, retry: true });
      // Refused: read what Stripe has. Already released counts as released; a hold left in place drops off within 7 days,
      // and is asked about again (retryRelease) so the record says what happened.
      const read = await getPlatformPaymentIntent(paymentIntentId);
      if (read.kind === "ok" && read.data.status === "canceled") return set("passed", { paymentIntentId, release: "already_released" });
      return set("passed", { paymentIntentId, release: "unconfirmed", problem: `The hold could not be released: ${answer.message}. Stripe drops it within 7 days.` });
    }
  },
});

/**
 * The wait for the bank's approval ended without it (AUTH_WAIT_MS): the hold is cancelled and the purchase is refused,
 * nothing started and nothing charged. A hold that was approved meanwhile is read and finished instead.
 */
export const authenticationEnded = internalAction({
  args: { checkId: v.id("billingCardChecks") },
  handler: async (ctx, args): Promise<void> => {
    const row: Doc<"billingCardChecks"> | null = await ctx.runQuery(internal.billingCardCheck.get, args);
    if (!row || row.status !== "authenticating" || !row.paymentIntentId) return;
    const read = await getPlatformPaymentIntent(row.paymentIntentId);
    if (read.kind === "ok" && read.data.status === "requires_capture") {
      await ctx.runAction(internal.billingCardCheck.run, args);
      return;
    }
    const released = await releasePlatformHold(row.paymentIntentId, row._id);
    await ctx.runMutation(internal.billingCardCheck.update, { checkId: row._id, status: "needs_authentication", problem: "The bank's approval wasn't completed in time.", ...(released.kind === "ok" ? { release: "released" as const } : {}) });
  },
});

/** A release Stripe didn't confirm, asked again (an hour apart, a few times). It never decides the purchase. */
export const retryRelease = internalAction({
  args: { checkId: v.id("billingCardChecks") },
  handler: async (ctx, args): Promise<void> => {
    const row: Doc<"billingCardChecks"> | null = await ctx.runQuery(internal.billingCardCheck.get, args);
    if (!row || row.releaseOutcome !== "unconfirmed" || !row.paymentIntentId) return;
    const answer = await releasePlatformHold(row.paymentIntentId, row._id);
    const read = answer.kind === "ok" ? null : await getPlatformPaymentIntent(row.paymentIntentId);
    const release = answer.kind === "ok" ? "released" : read?.kind === "ok" && read.data.status === "canceled" ? "already_released" : "unconfirmed";
    await ctx.runMutation(internal.billingCardCheck.update, { checkId: row._id, status: row.status, release });
  },
});

/** The check a purchase is waiting on, when it belongs to this company. */
async function checkOfIntent(ctx: QueryCtx & { companyId: Id<"companies"> }, intentId: Id<"billingIntents">) {
  const intent = await ctx.db.get(intentId);
  if (!intent || intent.companyId !== ctx.companyId) return null;
  const check = intent.cardCheckId ? await ctx.db.get(intent.cardCheckId) : null;
  return check && check.companyId === ctx.companyId ? { intent, check } : null;
}

/**
 * For the Owner's purchase dialog: the bank's approval step, while a new Recruiter start waits on it. Only the Owner of
 * this company, only while it waits. The secret opens Stripe's own window in their browser and is never shown as text.
 */
export const authentication = ownerQuery({
  args: { intentId: v.id("billingIntents") },
  handler: async (ctx, args) => {
    const found = await checkOfIntent(ctx, args.intentId);
    if (!found || found.check.status !== "authenticating" || !found.check.clientSecret) return null;
    const publishableKey = stripeConfig()?.publishableKey ?? null;
    if (!publishableKey) return null;
    return { clientSecret: found.check.clientSecret, publishableKey, expiresAt: found.check.authExpiresAt ?? null };
  },
});

/** The Owner finished the bank's step (approved or not): the hold is read again from Stripe, which alone decides. */
export const authenticated = ownerMutation({
  args: { intentId: v.id("billingIntents") },
  handler: async (ctx, args) => {
    const found = await checkOfIntent(ctx, args.intentId);
    if (!found) throw userError("That purchase was not found.", "not_found");
    if (found.check.status !== "authenticating") return null;
    await recordEvent(ctx, { companyId: ctx.companyId, type: "billing.card_check_authentication_returned", actor: byMember(ctx), subject: { table: "billingCardChecks", id: found.check._id } });
    await ctx.scheduler.runAfter(0, internal.billingCardCheck.run, { checkId: found.check._id });
    return null;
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
