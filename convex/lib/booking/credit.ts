/**
 * A customer's own credit with the company, used on a booking (docs/booking/00-architecture.md, section 15). It is given by
 * the Owner or earned by a referral, and is money the company owes, apart from a discount, a campaign and a code.
 *
 * Nobody learns a balance by typing an email address. A code goes to the address on the customer's own record, and only
 * the booking it was typed back into can see or use the credit. Asking for one always gets the same answer.
 *
 * What a booking uses is reserved first, in a serializable transaction, so two bookings can't use the same dollar. It is
 * applied once, as a credit on the booking's invoice, and given back when the booking isn't made or its invoice is voided.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { sha256 } from "../agreements/hash";
import { recordEvent, type Actor } from "../events";
import { canonical } from "../services/store";
import { dueNow } from "./settings";
import type { SessionQuote } from "./schema";

type Ctx = QueryCtx | MutationCtx;
const MINUTE = 60_000;
const SYSTEM: Actor = { kind: "system" };
/** How long a booking keeps what it reserved while the customer finishes. */
const RESERVED = 2 * 60 * MINUTE;
/** Longer than any bank takes to clear a payment. */
const PAID_FOR = 60 * 24 * 60 * MINUTE;
export const CODE_LIFE = 10 * MINUTE;
export const CODE_TRIES = 5;

/** Each code says the same whether or not there was anything to send one for. */
export const CODE_SENT_WORDS = "If this email has credit here, a code is on its way to it. It works for 10 minutes.";

export const creditCodeHash = (sessionId: Id<"bookingSessions">, code: string) => sha256(`booking-credit:${sessionId}:${code}`);

const counts = (use: Doc<"creditUses">, now: number) => use.status === "applied" || (use.status === "reserved" && use.reservedUntil > now);

/** Every credit of a customer that can still be used, soonest to expire first, with what is left of each. */
export async function usableCredits(ctx: Ctx, companyId: Id<"companies">, customerId: Id<"customers">, except?: Id<"bookingSessions">): Promise<{ credit: Doc<"customerCredits">; leftCents: number }[]> {
  const now = Date.now();
  const credits = await ctx.db
    .query("customerCredits")
    .withIndex("by_company_customer", (q) => q.eq("companyId", companyId).eq("customerId", customerId))
    .take(200);
  const uses = await ctx.db
    .query("creditUses")
    .withIndex("by_company_customer", (q) => q.eq("companyId", companyId).eq("customerId", customerId))
    .take(1000);
  return credits
    .filter((credit) => !credit.withdrawn && (credit.expiresAt === undefined || credit.expiresAt > now))
    .map((credit) => ({ credit, leftCents: credit.cents - uses.filter((use) => use.creditId === credit._id && use.sessionId !== except && counts(use, now)).reduce((sum, use) => sum + use.cents, 0) }))
    .filter((row) => row.leftCents > 0)
    .sort((a, b) => (a.credit.expiresAt ?? Infinity) - (b.credit.expiresAt ?? Infinity) || a.credit.createdAt - b.credit.createdAt);
}

const usesOf = (ctx: Ctx, companyId: Id<"companies">, sessionId: Id<"bookingSessions">) =>
  ctx.db
    .query("creditUses")
    .withIndex("by_company_session", (q) => q.eq("companyId", companyId).eq("sessionId", sessionId))
    .take(100);

/** What this booking has reserved or applied now. */
export async function heldCredit(ctx: Ctx, session: Pick<Doc<"bookingSessions">, "_id" | "companyId" | "paymentState">): Promise<number> {
  const now = Date.now();
  // A booking whose payment is on its way or here keeps what it reserved, however long the bank takes.
  const paying = session.paymentState === "processing" || session.paymentState === "succeeded";
  return (await usesOf(ctx, session.companyId, session._id)).filter((use) => counts(use, now) || (paying && use.status === "reserved")).reduce((sum, use) => sum + use.cents, 0);
}

/**
 * Keeps what this booking may use in step with its price, when the customer proved the credit is theirs and asked to use it.
 * Answers with what is reserved for it now. Nothing is written while that is already right.
 */
export async function settleCredit(ctx: MutationCtx, session: Doc<"bookingSessions">, priceCents: number): Promise<number> {
  const verified = session.verified;
  if (!verified?.use || session.test || priceCents <= 0) {
    await releaseCredit(ctx, session.companyId, session._id);
    return 0;
  }
  const now = Date.now();
  const mine = (await usesOf(ctx, session.companyId, session._id)).filter((use) => use.status === "reserved");
  const live = mine.filter((use) => use.reservedUntil > now);
  const usable = await usableCredits(ctx, session.companyId, verified.customerId, session._id);
  const want = Math.min(priceCents, usable.reduce((sum, row) => sum + row.leftCents, 0));
  const right = live.length === mine.length && live.reduce((sum, use) => sum + use.cents, 0) === want && live.every((use) => use.cents <= (usable.find((row) => row.credit._id === use.creditId)?.leftCents ?? 0));
  if (right) {
    for (const use of live) if (use.reservedUntil < now + RESERVED / 2 || use.reservedUntil > now + RESERVED) await ctx.db.patch(use._id, { reservedUntil: now + RESERVED, updatedAt: now });
    return want;
  }
  await releaseCredit(ctx, session.companyId, session._id);
  let left = want;
  for (const { credit, leftCents } of usable) {
    if (left <= 0) break;
    const cents = Math.min(left, leftCents);
    await ctx.db.insert("creditUses", { companyId: session.companyId, customerId: verified.customerId, creditId: credit._id, sessionId: session._id, cents, status: "reserved", reservedUntil: now + RESERVED, createdAt: now, updatedAt: now });
    left -= cents;
  }
  return want;
}

/** A payment is on its way or here: what it was worked out with stays reserved, however long the bank takes. */
export async function keepCredit(ctx: MutationCtx, session: Pick<Doc<"bookingSessions">, "_id" | "companyId">): Promise<void> {
  const now = Date.now();
  for (const use of await usesOf(ctx, session.companyId, session._id)) if (use.status === "reserved" && use.reservedUntil < now + PAID_FOR / 2) await ctx.db.patch(use._id, { reservedUntil: now + PAID_FOR, updatedAt: now });
}

/** Gives back what a booking reserved. What was applied stays applied; an invoice that is voided gives it back (releaseForInvoice). */
export async function releaseCredit(ctx: MutationCtx, companyId: Id<"companies">, sessionId: Id<"bookingSessions">): Promise<void> {
  const now = Date.now();
  for (const use of await usesOf(ctx, companyId, sessionId)) if (use.status === "reserved") await ctx.db.patch(use._id, { status: "released", updatedAt: now });
}

/** The booking was made: what it really used is applied, once, and the rest of what it reserved is given back. */
export async function applyCreditUses(ctx: MutationCtx, session: Doc<"bookingSessions">, invoiceId: Id<"invoices">, usedCents: number): Promise<void> {
  const now = Date.now();
  let left = usedCents;
  for (const use of await usesOf(ctx, session.companyId, session._id)) {
    if (use.status !== "reserved") continue;
    const cents = Math.min(left, use.cents);
    await ctx.db.patch(use._id, cents > 0 ? { status: "applied", cents, invoiceId, updatedAt: now } : { status: "released", updatedAt: now });
    left -= Math.max(0, cents);
  }
  if (usedCents > 0) await recordEvent(ctx, { companyId: session.companyId, type: "customer_credit.used", actor: SYSTEM, subject: { table: "invoices", id: invoiceId }, data: { amountCents: usedCents } });
}

/** The invoice a credit was used on is void, or its credit was reversed: the customer has it back, unless it expired since. */
export async function releaseForInvoice(ctx: MutationCtx, companyId: Id<"companies">, invoiceId: Id<"invoices">): Promise<number> {
  const uses = await ctx.db
    .query("creditUses")
    .withIndex("by_company_invoice", (q) => q.eq("companyId", companyId).eq("invoiceId", invoiceId))
    .take(100);
  let back = 0;
  for (const use of uses) {
    if (use.status !== "applied") continue;
    await ctx.db.patch(use._id, { status: "released", updatedAt: Date.now() });
    back += use.cents;
  }
  return back;
}

/**
 * The price with credit taken off what is paid. The price itself, its tax and the revenue don't change. The payment policy
 * is worked out on what is left, and neither what is left nor what is due today is ever an amount the provider refuses:
 * the credit leaves a little more, or the whole of it is paid today.
 */
export function withCredit(quote: SessionQuote, heldCents: number, minCents: number): SessionQuote {
  if (heldCents <= 0 || quote.outcome !== "firm" || quote.grandTotalCents === null) return quote;
  const total = quote.grandTotalCents;
  let credit = Math.min(heldCents, total);
  let left = total - credit;
  if (left > 0 && left < minCents && quote.policy && quote.policy.kind !== "none") {
    left = Math.min(total, minCents);
    credit = total - left;
  }
  if (credit <= 0) return quote;
  const due = dueNow(quote.policy, left);
  const dueNowCents = due > 0 && due < minCents ? Math.min(left, minCents) : due;
  return { ...quote, creditCents: credit, dueNowCents, balanceCents: left - dueNowCents, termsHash: sha256(canonical({ terms: quote.termsHash ?? quote.inputHash, credit, due: dueNowCents })) };
}

export type CreditSource = Doc<"customerCredits">["source"];

/** Gives a customer credit. Each referral gives one at most: asked again, it answers with the first. */
export async function giveCredit(ctx: MutationCtx, input: { companyId: Id<"companies">; customerId: Id<"customers">; cents: number; reason: string; source: CreditSource; expiresAt?: number; actor: Actor }): Promise<Id<"customerCredits">> {
  const now = Date.now();
  const id = await ctx.db.insert("customerCredits", { companyId: input.companyId, customerId: input.customerId, cents: input.cents, reason: input.reason, source: input.source, ...(input.expiresAt ? { expiresAt: input.expiresAt } : {}), createdAt: now });
  await recordEvent(ctx, { companyId: input.companyId, type: "customer_credit.given", actor: input.actor, subject: { table: "customers", id: input.customerId }, data: { amountCents: input.cents, source: input.source.kind } });
  return id;
}
