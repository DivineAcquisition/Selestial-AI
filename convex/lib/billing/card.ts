/**
 * The card on file: the card Autumn charges the plan, messaging top-ups and texting fees to, on Selestial's
 * own Stripe account. Selestial keeps only its brand, last four digits and expiry, read from Stripe during the
 * billing sync (reserve.ts syncAccount), never from a request.
 *
 * On the billing account, `card` is:
 *   an object   the card Stripe last reported
 *   null        Stripe was asked and the company has no card there
 *   undefined   never read: Stripe isn't set up here, or it couldn't be reached yet
 *
 * Something that authorizes future charges (a texting registration, automatic top-up) asks `cardProblem`
 * first. It refuses only when Selestial knows there is no usable card: none, or expired. A card that was
 * never read refuses with "we're checking" only where a read can actually happen; where Stripe isn't set up
 * for this deployment it can never be read, and refusing would block the Owner for good.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { bestPaymentMethodFacts, getPlatformCustomerCard, listPlatformCards, listPlatformSubscriptionCards, paymentMethodFactsOf, searchPlatformCustomers, stripeConfig, type CardFacts } from "../finance/stripe";
import { accountFor, billingState } from "./access";
import type { AutumnEnv } from "./autumn";
import { customerHintOfCustomer } from "./lock";

export type StoredCard = CardFacts & { checkedAt: number };
export type CardStatus = "valid" | "expired" | "none" | "unknown";

/** A card works through the last day of its expiry month. */
export function cardExpired(card: Pick<CardFacts, "expMonth" | "expYear">, now: number): boolean {
  return now >= Date.UTC(card.expYear, card.expMonth, 1);
}

export function cardStatus(card: StoredCard | null | undefined, now: number): CardStatus {
  if (card === undefined) return "unknown";
  if (card === null) return "none";
  return cardExpired(card, now) ? "expired" : "valid";
}

/** Whether the company has an unexpired card on file. */
export function validCard(account: Pick<Doc<"billingAccounts">, "card"> | null, now: number): boolean {
  return cardStatus(account?.card, now) === "valid";
}

/** "08/28" */
export function expiryWords(card: Pick<CardFacts, "expMonth" | "expYear">): string {
  return `${String(card.expMonth).padStart(2, "0")}/${String(card.expYear % 100).padStart(2, "0")}`;
}

/** Whether this deployment can read the card at all: billing connected, and a Stripe key for the same mode as Autumn's. */
export function cardReadable(env: AutumnEnv): boolean {
  const config = stripeConfig();
  return !!config && config.livemode === (env === "production");
}

/**
 * Why something that charges the card later can't be turned on now, in words, or null when it can.
 * `why` finishes the sentence: "texting fees are charged to your account".
 */
export async function cardProblem(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, why: string, now = Date.now()): Promise<string | null> {
  const state = billingState();
  if (!state.connected) return null;
  const account = await accountFor(ctx, companyId, state.env);
  const card = account?.card;
  switch (cardStatus(card, now)) {
    case "valid":
      return null;
    case "none":
      return `Add a card in Plan & Usage › Billing first: ${why}.`;
    case "expired":
      return `Your card on file expired ${expiryWords(card!)}. Update it in Plan & Usage › Billing first: ${why}.`;
    case "unknown":
      return cardReadable(state.env) ? "We're checking your card on file; try again in a moment." : null;
  }
}

export type CardRead = { kind: "unknown" } | { kind: "known"; card: StoredCard | null; stripeCustomerId: string | null };

/**
 * Reads the company's card from Stripe. The Stripe customer is the one Autumn's record names, the one already
 * found and checked, or one whose metadata names this company's Autumn customer exactly. Anything Stripe can't answer is "unknown",
 * so the copy already stored is kept; only a clear answer (a card, or no customer or card at all) is "known".
 */
export async function readCard(target: { env: AutumnEnv; customerId: string; stripeCustomerId: string | null; autumnStripeId?: string | null }, now: number): Promise<CardRead> {
  if (!cardReadable(target.env)) return { kind: "unknown" };
  let customer: { id: string; invoice_settings?: { default_payment_method?: unknown } | null } | null = null;
  // Autumn's own record of the company names its Stripe customer (stripe_id). That is the authority, read server
  // to server: Autumn doesn't always put the company's id in the customer's metadata, so a metadata search
  // alone can miss a card that is really there.
  const named = target.autumnStripeId && /^cus_\w+$/.test(target.autumnStripeId) ? target.autumnStripeId : null;
  // Autumn's own answer first: the customer stored from an earlier read may no longer be the one Autumn charges.
  for (const id of [...new Set([named, target.stripeCustomerId].filter((row): row is string => !!row))]) {
    const answer = await getPlatformCustomerCard(id);
    if (answer.kind === "unavailable") return { kind: "unknown" };
    if (answer.kind === "ok" && !answer.data.deleted && (id === named || customerHintOfCustomer(answer.data) === target.customerId)) {
      customer = answer.data;
      break;
    }
  }
  if (!customer) {
    const found = await searchPlatformCustomers(target.customerId);
    if (found.kind !== "ok") return { kind: "unknown" };
    // The metadata must name this company exactly; a search is only a pointer.
    const matches = found.data.data.filter((row) => !row.deleted && customerHintOfCustomer(row) === target.customerId);
    // Autumn makes the Stripe customer when a card is first given, so none at all means no card.
    if (matches.length === 0) return { kind: "known", card: null, stripeCustomerId: null };
    if (matches.length > 1) return { kind: "unknown" };
    const answer = await getPlatformCustomerCard(matches[0].id);
    if (answer.kind !== "ok" || answer.data.deleted) return { kind: "unknown" };
    customer = answer.data;
  }
  let facts = paymentMethodFactsOf(customer.invoice_settings?.default_payment_method);
  if (!facts) {
    const list = await listPlatformCards(customer.id);
    if (list.kind !== "ok") return { kind: "unknown" };
    facts = bestPaymentMethodFacts(list.data.data ?? []);
  }
  // A card given at checkout can be set on the subscription only, not on the customer: that card is charged too.
  if (!facts) {
    const subs = await listPlatformSubscriptionCards(customer.id);
    if (subs.kind !== "ok") return { kind: "unknown" };
    const live = (subs.data.data ?? []).filter((sub) => !["canceled", "incomplete_expired"].includes(String(sub.status)));
    for (const sub of live) {
      facts = paymentMethodFactsOf(sub.default_payment_method);
      if (facts) break;
    }
  }
  return { kind: "known", card: facts ? { ...facts, checkedAt: now } : null, stripeCustomerId: customer.id };
}
