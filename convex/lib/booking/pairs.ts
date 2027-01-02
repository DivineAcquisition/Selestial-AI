/**
 * Two visits sold as one purchase: a first service, then a second one within a number of days, each at its own price with
 * its own discount. One price, one acceptance, one invoice and one payment; two visits, each with its own length, crew,
 * scope, checklist and tax treatment (docs/booking/00-architecture.md, section 12).
 *
 * Pure: the offer's shape, its rules and its words. The page reads this file too, so nothing from the server is in it; how
 * two prices become one is in pairQuote.ts.
 */
import { v } from "convex/values";

import { userError } from "../errors";
import type { Spec } from "../services/spec";
import { formatCents } from "../services/words";
import type { Cadence } from "./summary";

export const visitDiscountValidator = v.object({ kind: v.union(v.literal("percent"), v.literal("fixed")), value: v.number() });
export type VisitDiscount = typeof visitDiscountValidator.type;

const visitValidator = v.object({
  /** A published service, by key. It doesn't have to be sold on its own on the same form. */
  serviceKey: v.string(),
  /** Taken off this visit's cleaning amount, inside the service's own discount limit. Absent: the service's price. */
  off: v.optional(visitDiscountValidator),
});

export const pairOfferValidator = v.object({
  id: v.string(),
  name: v.string(),
  blurb: v.string(),
  badge: v.string(),
  hidden: v.boolean(),
  first: visitValidator,
  second: visitValidator,
  /** The second visit is this many of the company's calendar days after the first, no fewer and no more. */
  minDays: v.number(),
  maxDays: v.number(),
  /** Its own payment policy, by id. Absent: the first service's. Null: nothing is paid online. */
  paymentPolicyId: v.optional(v.union(v.string(), v.null())),
});
export type PairOffer = typeof pairOfferValidator.type;

export const PAIR_LIMITS = { offers: 6, days: 90, name: 80, blurb: 240 } as const;

/** What the second quote kept about each visit, beside the amounts for both. */
export const pairQuoteValidator = v.object({
  id: v.string(),
  name: v.string(),
  minDays: v.number(),
  maxDays: v.number(),
  first: v.object({ totalCents: v.number(), taxCents: v.number(), taxable: v.boolean() }),
  second: v.object({
    serviceKey: v.string(),
    serviceId: v.id("services"),
    versionId: v.id("serviceVersions"),
    version: v.number(),
    input: v.string(),
    totalCents: v.number(),
    taxCents: v.number(),
    taxable: v.boolean(),
    elapsedMinutes: v.number(),
    crew: v.number(),
    windowMinutes: v.number(),
  }),
});
export type PairQuote = typeof pairQuoteValidator.type;

type Clean = (value: string, label: string, max: number, allowEmpty?: boolean) => string;

function discount(input: VisitDiscount | undefined, which: string): VisitDiscount | undefined {
  if (!input || input.value === 0) return undefined;
  if (input.kind === "percent" && (!Number.isInteger(input.value) || input.value < 1 || input.value > 100)) throw userError(`The ${which} visit's discount is a whole percent from 1 to 100.`);
  if (input.kind === "fixed" && (!Number.isSafeInteger(input.value) || input.value < 1 || input.value > 10_000_00)) throw userError(`The ${which} visit's discount is an amount up to $10,000.`);
  return { kind: input.kind, value: input.value };
}

/** Checked and tidied, the way the rest of a form is (definition.ts normalizeDefinition). */
export function normalizePair(input: PairOffer, plain: Clean): PairOffer {
  if (!/^[\w-]{1,40}$/.test(input.id)) throw userError("A two-visit offer needs a short id.");
  for (const days of [input.minDays, input.maxDays]) if (!Number.isInteger(days) || days < 1 || days > PAIR_LIMITS.days) throw userError(`The second visit is from 1 to ${PAIR_LIMITS.days} days after the first.`);
  if (input.maxDays < input.minDays) throw userError("The latest day for the second visit can't be before the earliest.");
  const firstOff = discount(input.first.off, "first");
  const secondOff = discount(input.second.off, "second");
  return {
    id: input.id,
    name: plain(input.name, "A two-visit offer's name", PAIR_LIMITS.name, false),
    blurb: plain(input.blurb, "A two-visit offer's description", PAIR_LIMITS.blurb),
    badge: plain(input.badge, "A card label", 30),
    hidden: input.hidden === true,
    first: { serviceKey: plain(input.first.serviceKey, "The first service", 80, false), ...(firstOff ? { off: firstOff } : {}) },
    second: { serviceKey: plain(input.second.serviceKey, "The second service", 80, false), ...(secondOff ? { off: secondOff } : {}) },
    minDays: input.minDays,
    maxDays: input.maxDays,
    ...(input.paymentPolicyId === undefined ? {} : { paymentPolicyId: input.paymentPolicyId === null ? null : plain(input.paymentPolicyId, "A two-visit offer's payment policy", 40, false) }),
  };
}

/** Why a service can't be one of the two visits, or null. The second one is booked without asking anything more about it. */
export function pairBlocker(spec: Spec, which: "first" | "second"): string | null {
  const method = spec.pricing.method;
  if (method === "custom_quote") return `"${spec.name}" is priced after a walkthrough`;
  if (method === "recurring_package") return `"${spec.name}" is a monthly plan`;
  if (method === "hourly_per_cleaner" || method === "hourly_per_crew") return `"${spec.name}" is priced by the hour, so it has no firm price to sell`;
  if (which === "first") return null;
  if (method === "spaces") return `"${spec.name}" is priced by the spaces chosen, which only the first visit can ask`;
  if (method === "per_unit") return `"${spec.name}" is priced by a count, which only the first visit can ask`;
  if (spec.questions.some((question) => question.required)) return `"${spec.name}" has questions that must be answered, which only the first visit can ask`;
  return null;
}

/** "1 to 14 days", "7 days". */
export const daysWords = (pair: Pick<PairOffer, "minDays" | "maxDays">) => (pair.minDays === pair.maxDays ? `${pair.minDays} day${pair.minDays === 1 ? "" : "s"}` : `${pair.minDays} to ${pair.maxDays} days`);

export const discountWords = (off: VisitDiscount) => `${off.kind === "percent" ? `${off.value}%` : formatCents(off.value)} off`;

/** How a purchase of two visits is described wherever one says how often. */
export function pairCadence(pair: Pick<PairOffer, "minDays" | "maxDays">, extras: boolean): Cadence {
  return { kind: "two_visits", visits: `Two visits, the second ${daysWords(pair)} after the first`, price: "for both visits", first: null, renews: null, renewalCents: null, extras: extras ? "Extras are done on the first visit." : null };
}
