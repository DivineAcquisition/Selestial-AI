/**
 * The offer to protect a payment, and the exact words a customer ticks for it (docs/finance/payment-protection.md). The words
 * name everything the permission is for. Their hash also covers what a reader can't see in them: the quote, the customer, the
 * payment account and the version of the company's rules, so a change to any of these is another permission.
 */
import { sha256 } from "../agreements/hash";
import { canonical } from "../services/store";
import { holdDueAt, fitsOneHold, MAX_ATTEMPTS, type LeadHours } from "./holdRules";
import { dollars } from "./money";

export type HoldTerms = {
  company: string;
  /** Paid by card at this moment. 0: nothing, and the card is only saved. */
  paidNowCents: number;
  capCents: number;
  leadHours: LeadHours;
  startsAt: number;
  /** The visit is on the calendar already: the customer agrees on the private card page, not while booking. */
  booked?: boolean;
  /** A plan's later visits: how often, and the most each hold may be. */
  later?: { often: string; capCents: number };
};

export function holdWords(t: HoldTerms, now: number): string {
  const cap = dollars(t.capCents);
  const soon = holdDueAt(t.startsAt, t.leadHours, now) <= now;
  const when = soon ? `${t.booked ? "as soon as my card is saved" : "right after this booking is confirmed"}, because my cleaning is less than ${t.leadHours} hours away` : `about ${t.leadHours} hours before my cleaning`;
  const start = t.paidNowCents > 0 ? `Pay ${dollars(t.paidNowCents)} today. I authorize ${t.company} to save my card` : `Pay nothing today. I authorize ${t.company} to save my card`;
  const later = t.later ? ` For each later visit (${t.later.often}), ${t.company} may do the same with a hold of up to ${dollars(t.later.capCents)}, about ${t.leadHours} hours before that visit.` : "";
  const retry = soon ? "If my bank doesn't approve the hold, it isn't tried again by itself." : `If my bank doesn't approve the hold, it may be tried again before the visit, ${MAX_ATTEMPTS} times in all.`;
  return `${start} and place a temporary hold of up to ${cap} ${when}. The hold reduces my available funds. After the completed visit is reviewed, ${t.company} may collect the balance owed up to ${cap}.${later} ${retry} If I cancel, or nothing is owed, the hold is released; my bank decides when it stops showing. I can withdraw permission before collection and arrange another payment method.`;
}

export type HoldBinding = { companyId: string; sessionId?: string; invoiceId?: string; customer: string; quoteHash: string; accountId: string; livemode: boolean; policyVersion: number };

/** What a tick on these words is a tick for. */
export const holdHash = (words: string, terms: HoldTerms, bound: HoldBinding): string => sha256(canonical({ words, terms: { cap: terms.capCents, now: terms.paidNowCents, lead: terms.leadHours, later: terms.later ? [terms.later.often, terms.later.capCents] : null }, bound, currency: "usd" }));

/** Why this visit can't be held for, in words, or null. */
export function cannotHold(input: { startsAt: number; endsAt: number; capCents: number; leadHours: LeadHours; minCents: number; visits: number }): string | null {
  if (input.visits > 1) return "Two visits on one invoice keep their usual payment terms: one hold can't safely last until both are reviewed.";
  if (input.capCents < input.minCents) return "There is nothing left to hold.";
  if (!fitsOneHold(input.startsAt, input.endsAt, input.leadHours)) return "This visit is too long for one hold to last until it is reviewed.";
  return null;
}
