/**
 * Keeping a customer's card at Square for a hold they agreed to (docs/finance/payment-protection.md, "Square"), and paying today's
 * part of a booking with that same card. Square's own form on the page gives a one-time token, never a card number. Each card typed
 * is asked for under its own key, so a lost answer is asked again and can't pay or save twice.
 *
 * With a payment, the card is kept from the payment itself, and before the payment is written down: a booking is made the moment it
 * is paid, and its hold needs the card by then.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalAction, internalMutation, type MutationCtx } from "./_generated/server";
import { squareAccess, type Access } from "./financeSquare";
import { factsValidator, recordSquarePayment } from "./financeSquarePay";
import { paymentSettled } from "./financeStripe";
import { sha256 } from "./lib/agreements/hash";
import { oneTimeSource } from "./lib/finance/cardForms";
import { cardOf } from "./lib/finance/holdAccount";
import { squareRefusal } from "./lib/finance/holdBanks";
import { cardSaved } from "./lib/finance/savedCard";
import { authLost, createCard, createCustomer, createPayment, disableCard, findPayment, getPayment, orderOutcome, squareCardLabel, type Answer, type RawPayment } from "./lib/finance/square";

const MINUTE = 60_000;
const BACKOFF = [5_000, 30_000, 2 * MINUTE, 10 * MINUTE];
/** Square replays an answer for the same key for a while. After that a payment is only looked for, never asked for again. */
const REPLAY_WINDOW = 23 * 60 * MINUTE;
type Ready = Extract<Access, { kind: "ok" }>;

const NO_ACCESS = "The card can't be used right now. Nothing was charged. Please contact the company.";
const said = (answer: { status: number; code: string | null; message: string }): string => {
  const refusal = squareRefusal(answer);
  const words: Record<string, string> = { insufficient_funds: "The card doesn't have enough available.", expired_card: "The card's expiry date isn't right.", incorrect_cvc: "The card's security code isn't right.", incorrect_zip: "The card's ZIP code isn't right.", authentication_required: "Your bank needs to check it is you. Try again, or use another card." };
  return refusal.code === "account_invalid" ? NO_ACCESS : `${words[refusal.declineCode ?? ""] ?? "Your card was declined."} Nothing was charged. Try again, or use another card.`;
};

/** The customer the card is kept for in the business's Square directory: one for each permission. */
async function customerFor(access: Ready, permission: Id<"paymentAuthorizations">, name: string, email: string | null): Promise<Answer<{ customer?: { id?: string } }>> {
  // The key is for these words: Square refuses one that was used for others, and a name can be corrected between two tries.
  const ask = (address: string | null) => createCustomer(access.config, access.token, { key: `sc-${sha256(`${permission} ${name} ${address ?? ""}`).slice(0, 40)}`, reference: permission, name, ...(address ? { email: address } : {}) });
  const answer = await ask(email);
  // An address Square doesn't accept is no reason to keep no card.
  return email && answer.kind === "refused" && /EMAIL/.test(answer.code ?? "") ? ask(null) : answer;
}

async function person(ctx: MutationCtx, customerId: Id<"customers">): Promise<{ name: string; email: string | null }> {
  const row = await ctx.db.get(customerId);
  return { name: row?.name ?? "Customer", email: row?.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email) ? row.email : null };
}

// ── A card with nothing to pay ───────────────────────────────────────────────────────────────────────

export const claimForm = internalMutation({
  args: { formId: v.id("cardForms"), tries: v.number() },
  handler: async (ctx, args) => {
    const form = await ctx.db.get(args.formId);
    if (!form?.square?.source || form.status !== "open" || form.square.tries !== args.tries) return null;
    await ctx.db.patch(form._id, { square: { ...form.square, asks: form.square.asks + 1 }, updatedAt: Date.now() });
    return { form, source: form.square.source, connectionId: form.square.connectionId, known: form.square.customerId ?? null, ...(await person(ctx, form.customerId)) };
  },
});

/** Asks Square to keep the card typed on a form. `tries`: which card. */
export const save = internalAction({
  args: { formId: v.id("cardForms"), tries: v.number() },
  handler: async (ctx, args): Promise<void> => {
    const claim = await ctx.runMutation(internal.squareCards.claimForm, args);
    if (!claim) return;
    const refuse = (problem: string) => ctx.runMutation(internal.squareCards.formRefused, { ...args, problem });
    const access = await squareAccess(ctx, claim.connectionId);
    if (access.kind === "lost") return void (await refuse(NO_ACCESS));
    if (access.kind !== "ok") return void (await ctx.runMutation(internal.squareCards.formUnclear, args));
    const lost = async (answer: Answer<unknown>) => {
      if (authLost(answer)) await ctx.runMutation(internal.financeSquarePay.authorizationLost, { connectionId: access.connection._id, reason: "Square stopped accepting Selestial's access to this account." });
    };
    let customerId = claim.known;
    if (!customerId) {
      const made = await customerFor(access, claim.form.authorizationId, claim.name, claim.email);
      if (made.kind === "refused") return void (await lost(made), await refuse(NO_ACCESS));
      customerId = made.kind === "ok" ? (made.data.customer?.id ?? null) : null;
      if (!customerId) return void (await ctx.runMutation(internal.squareCards.formUnclear, args));
    }
    const answer = await createCard(access.config, access.token, { key: `cf-${claim.form._id}-${args.tries}`, source: claim.source, customerId, reference: claim.form._id });
    if (answer.kind === "refused") return void (await lost(answer), await refuse(said(answer)));
    const card = answer.kind === "ok" ? answer.data.card : undefined;
    if (!card?.id) return void (await ctx.runMutation(internal.squareCards.formUnclear, args));
    const kept: boolean = await ctx.runMutation(internal.squareCards.formSaved, { ...args, customerId, cardId: card.id, methodLabel: squareCardLabel(card) ?? null });
    // The form was closed or replaced while Square was keeping it: nobody agreed to anything with this card.
    if (!kept) await disableCard(access.config, access.token, card.id);
  },
});

export const formSaved = internalMutation({
  args: { formId: v.id("cardForms"), tries: v.number(), customerId: v.string(), cardId: v.string(), methodLabel: v.union(v.string(), v.null()) },
  handler: async (ctx, args): Promise<boolean> => {
    const form = (await ctx.db.get(args.formId))!;
    if (form.status !== "open" || form.square?.tries !== args.tries) return form.status === "done" && cardOf((await ctx.db.get(form.authorizationId))!).paymentMethodId === args.cardId;
    await ctx.db.patch(form._id, { square: { ...form.square, customerId: args.customerId } });
    await ctx.runMutation(internal.cardForms.read, { formId: form._id, status: "succeeded", livemode: form.livemode, customerId: args.customerId, paymentMethodId: args.cardId, methodLabel: args.methodLabel, problem: null });
    return true;
  },
});

/** Square said no to this card. The form stays open for another one. */
export const formRefused = internalMutation({
  args: { formId: v.id("cardForms"), tries: v.number(), problem: v.string() },
  handler: async (ctx, args) => {
    const form = (await ctx.db.get(args.formId))!;
    if (form.status !== "open" || form.square?.tries !== args.tries) return;
    await ctx.db.patch(form._id, { square: { ...form.square, source: undefined }, problem: args.problem.slice(0, 200), updatedAt: Date.now() });
  },
});

/** The answer was lost: the same card is asked for again under the same key, and after a while the customer is asked for one again. */
export const formUnclear = internalMutation({
  args: { formId: v.id("cardForms"), tries: v.number() },
  handler: async (ctx, args) => {
    const form = (await ctx.db.get(args.formId))!;
    if (form.status !== "open" || form.square?.tries !== args.tries || !form.square.source) return;
    const wait = BACKOFF[form.square.asks - 1];
    if (wait === undefined) return void (await ctx.db.patch(form._id, { square: { ...form.square, source: undefined }, problem: "Square didn't answer, so the card wasn't saved. Nothing was charged. Please try again.", updatedAt: Date.now() }));
    await ctx.scheduler.runAfter(wait, internal.squareCards.save, args);
  },
});

// ── Today's payment, with the card kept for the hold ─────────────────────────────────────────────────

/** The customer pressed Pay in Square's form on the page. The payment is in flight from here, so nothing else can start beside it. */
export async function payWithCard(ctx: MutationCtx, paymentId: Id<"payments">, source: string): Promise<{ ok: true } | { refused: string }> {
  const payment = await ctx.db.get(paymentId);
  if (!payment?.square?.card || !oneTimeSource(source)) return { refused: "Reload the page and try again." };
  if (payment.status === "processing") return { ok: true };
  if (payment.status !== "awaiting_customer") return { refused: "This checkout is no longer open. Reload the page to continue." };
  const tries = payment.square.card.tries + 1;
  const now = Date.now();
  await ctx.db.patch(paymentId, { status: "processing", problem: undefined, square: { ...payment.square, createTries: payment.square.createTries + 1, card: { ...payment.square.card, source, at: now, tries, asks: 0 } }, updatedAt: now });
  await paymentSettled(ctx, payment, "processing");
  await ctx.scheduler.runAfter(0, internal.squareCards.charge, { paymentId, tries });
  return { ok: true };
}

export const claimCharge = internalMutation({
  args: { paymentId: v.id("payments"), tries: v.number() },
  handler: async (ctx, args) => {
    const payment = await ctx.db.get(args.paymentId);
    const card = payment?.square?.card;
    if (!payment || !card || payment.status !== "processing" || card.tries !== args.tries || !payment.authorizationId) return null;
    await ctx.db.patch(payment._id, { square: { ...payment.square!, card: { ...card, asks: card.asks + 1 } }, checkedAt: Date.now(), updatedAt: Date.now() });
    const invoice = (await ctx.db.get(payment.invoiceId))!;
    const company = (await ctx.db.get(payment.companyId))!;
    return { payment, square: payment.square!, card, authorizationId: payment.authorizationId, first: card.asks === 0, note: `${invoice.number ?? "Booking"} · ${company.name}`.slice(0, 200), ...(await person(ctx, payment.customerId)) };
  },
});

export const charge = internalAction({
  args: { paymentId: v.id("payments"), tries: v.number() },
  handler: async (ctx, args): Promise<void> => {
    const claim = await ctx.runMutation(internal.squareCards.claimCharge, args);
    if (!claim) return;
    const { payment, square } = claim;
    const unclear = () => ctx.runMutation(internal.squareCards.chargeUnclear, args);
    const refuse = (problem: string) => ctx.runMutation(internal.squareCards.chargeRefused, { ...args, problem });
    const access = await squareAccess(ctx, square.connectionId);
    if (access.kind === "lost" && claim.first) return void (await refuse(NO_ACCESS));
    if (access.kind !== "ok") return void (await unclear());
    const reference = `${payment._id}`;
    let customerId = claim.card.customerId ?? null;
    let paid: RawPayment | null = null;
    if (!claim.first) {
      // Asked before, and the answer was lost: it may have gone through.
      const made = square.paymentId ? await getPayment(access.config, access.token, square.paymentId).then((answer) => (answer.kind === "ok" ? (answer.data.payment ?? null) : ("unknown" as const))) : await findPayment(access.config, access.token, { reference, locationId: square.locationId, since: payment.createdAt - MINUTE });
      if (made === "unknown") return void (await unclear());
      // One that failed was for an earlier card, or this one: only money that arrived counts.
      if (made && made.status !== "FAILED") [paid, customerId] = [made, made.customer_id ?? customerId];
      else if (Date.now() - (claim.card.at ?? payment.createdAt) > REPLAY_WINDOW) return void (await refuse("Square has no record of this payment, so nothing was charged. Please try again."));
    }
    if (!paid) {
      if (!claim.card.source) return void (await refuse("Nothing was charged. Please enter your card again."));
      if (!customerId) {
        const made = await customerFor(access, claim.authorizationId, claim.name, claim.email);
        if (made.kind === "refused") return void (await refuse(NO_ACCESS));
        customerId = made.kind === "ok" ? (made.data.customer?.id ?? null) : null;
        if (!customerId) return void (await unclear());
      }
      const answer = await createPayment(access.config, access.token, { key: `bp-${payment._id}-${args.tries}`, source: claim.card.source, customerId, locationId: square.locationId, amountCents: payment.amountCents, reference, note: claim.note, hold: false, byCustomer: true });
      // Asked before in slightly different words: Square has it, and it is looked for.
      if (answer.kind === "refused" && answer.code === "IDEMPOTENCY_KEY_REUSED") return void (await unclear());
      if (answer.kind === "refused") {
        if (authLost(answer)) await ctx.runMutation(internal.financeSquarePay.authorizationLost, { connectionId: access.connection._id, reason: "Square stopped accepting Selestial's access to this account." });
        return void (await refuse(said(answer)));
      }
      paid = answer.kind === "ok" ? (answer.data.payment ?? null) : null;
      if (!paid) return void (await unclear());
    }
    if (paid.status !== "COMPLETED") return void (await unclear());
    // The money is in. The card is kept from this very payment: the same key each time, so asking again keeps one.
    let saved: { customerId: string; paymentMethodId: string } | null = null;
    let label = squareCardLabel(paid.card_details?.card);
    for (let i = 0; i < 3 && customerId && !saved; i += 1) {
      const answer = await createCard(access.config, access.token, { key: `bc-${payment._id}`, source: paid.id!, customerId, reference });
      if (answer.kind === "ok" && answer.data.card?.id) {
        saved = { customerId, paymentMethodId: answer.data.card.id };
        label = squareCardLabel(answer.data.card) ?? label;
      }
      if (answer.kind === "refused") break;
    }
    await ctx.runMutation(internal.squareCards.charged, { paymentId: payment._id, facts: orderOutcome(null, [paid]), orderId: paid.order_id ?? null, saved, methodLabel: label ?? null });
  },
});

export const charged = internalMutation({
  args: { paymentId: v.id("payments"), facts: factsValidator, orderId: v.union(v.string(), v.null()), saved: v.union(v.object({ customerId: v.string(), paymentMethodId: v.string() }), v.null()), methodLabel: v.union(v.string(), v.null()) },
  handler: async (ctx, args) => {
    const payment = (await ctx.db.get(args.paymentId))!;
    if (!payment.square?.card || payment.status === "succeeded") return;
    // Before the payment: the booking is made when it is paid, and plans its hold with this card.
    await cardSaved(ctx, payment, args.saved ?? undefined, args.methodLabel ?? undefined);
    await ctx.db.patch(payment._id, { square: { ...payment.square, ...(args.orderId ? { orderId: args.orderId.slice(0, 100) } : {}), card: { ...payment.square.card, source: undefined, ...(args.saved ? { customerId: args.saved.customerId } : {}) } } });
    await recordSquarePayment(ctx, payment._id, args.facts);
  },
});

/** Square said no. Nothing was taken, and the form is there for another card under a key of its own. */
export const chargeRefused = internalMutation({
  args: { paymentId: v.id("payments"), tries: v.number(), problem: v.string() },
  handler: async (ctx, args) => {
    const payment = (await ctx.db.get(args.paymentId))!;
    if (payment.status !== "processing" || payment.square?.card?.tries !== args.tries) return;
    await ctx.db.patch(payment._id, { status: "awaiting_customer", problem: args.problem.slice(0, 300), square: { ...payment.square, card: { ...payment.square.card, source: undefined } }, updatedAt: Date.now() });
    await paymentSettled(ctx, payment, "awaiting_customer");
  },
});

/** The answer was lost. It stays in flight, so nobody is asked to pay again, and it is looked for before it is asked again. */
export const chargeUnclear = internalMutation({
  args: { paymentId: v.id("payments"), tries: v.number() },
  handler: async (ctx, args) => {
    const payment = (await ctx.db.get(args.paymentId))!;
    if (payment.status !== "processing" || payment.square?.card?.tries !== args.tries) return;
    // After these the ten-minute reconciliation goes on asking (financeSquarePay.reconcile), so there is only ever one line of tries.
    const wait = BACKOFF[payment.square.card.asks - 1];
    if (wait !== undefined) await ctx.scheduler.runAfter(wait, internal.squareCards.charge, args);
  },
});
