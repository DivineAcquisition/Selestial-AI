/**
 * What finishing a choice does, decided once on the server and said the same way everywhere: the card's badge and
 * split, the calendar, the sticky bar, the review, the confirmation, the email and the Owner's preview. No screen works
 * it out again, so a request can never advertise a deposit and a held time is never called a preference.
 *
 * Pure: the facts come from the session, the company's rules and the engine (session.ts); this only names them.
 */

/** Why a choice is sent as a request instead of being booked. */
export const REQUEST_REASONS = ["out_of_area", "area_check", "estimate", "walkthrough", "agreement", "size", "service", "recurring", "estimated_price", "needs_walkthrough", "answer", "unpayable", "preferred_time", "arrange_payment"] as const;
export type RequestReason = (typeof REQUEST_REASONS)[number];

export const REQUEST_WORDS: Record<string, string> = {
  out_of_area: "This address is outside our service area.",
  estimate: "This page sends a request. The team replies with a price.",
  walkthrough: "This page asks for a walkthrough. The team will arrange a time to see the property.",
  agreement: "The team confirms the terms for this service with you before it's booked.",
  size: "This property is larger than we price online, so we'll prepare a custom quote.",
  service: "This service is priced after a walkthrough, so it's sent as a request.",
  recurring: "Repeating visits are set up by the team, so this is sent as a request.",
  estimated_price: "This is an estimate. The team confirms the price with you.",
  needs_walkthrough: "This property needs a walkthrough before a firm price.",
  answer: "One of your answers means the team needs to see the property first. They'll arrange a time with you.",
  unpayable: "The team confirms this booking with you. Nothing is charged now.",
  preferred_time: "You choose a preferred time. The team confirms it with you.",
  arrange_payment: "You asked to arrange payment with the team. They confirm the booking with you, and nothing is charged now.",
  area_check: "We're confirming that we serve your address. The team will reply to confirm your booking.",
};

/** The same reasons, short, for the company's own results. */
export const REASON_WORDS: Record<string, string> = {
  out_of_area: "Outside the service area",
  area_check: "Address still being checked",
  estimate: "The form asks for estimates",
  walkthrough: "The form asks for walkthroughs",
  agreement: "Terms to agree with the team",
  size: "Larger than priced online",
  service: "Service priced after a walkthrough",
  recurring: "Repeating visits set up by the team",
  estimated_price: "Price is an estimate",
  needs_walkthrough: "Property needs a walkthrough",
  answer: "An answer needs a person",
  unpayable: "Card payments aren't set up",
  preferred_time: "Time to be confirmed",
  arrange_payment: "Payment to arrange with the team",
};

const REQUEST_BADGES: Record<RequestReason, string> = {
  out_of_area: "Ask about service",
  area_check: "Request to book",
  estimate: "Request an estimate",
  walkthrough: "Request a walkthrough",
  agreement: "Request to book",
  size: "Request a custom quote",
  service: "Request a quote",
  recurring: "Request this plan",
  estimated_price: "Request an estimate",
  needs_walkthrough: "Request a walkthrough",
  answer: "Request a walkthrough",
  unpayable: "Request to book",
  preferred_time: "Request a time",
  arrange_payment: "Request to book",
};

/** What a company that set no words for it does with the rest: every online booking leaves an invoice. */
export const DEFAULT_BALANCE_TERMS = "Invoiced after the visit.";

export const OUTCOME_KINDS = [
  /** The price or the choice needs an answer first. */
  "needs_info",
  /** The service's payment terms are missing from the booking rules, so nobody can book it until the Owner fixes them. */
  "unavailable",
  /** A person takes it from here. Nothing is reserved and nothing is collected. */
  "request",
  /** Books a held time with nothing due today. */
  "book",
  /** Books a held time once the amount due today is paid. */
  "book_and_pay",
  "processing",
  "paid",
  /** Paid, and a person has to settle it. */
  "recovery",
] as const;
export type OutcomeKind = (typeof OUTCOME_KINDS)[number];

export type Outcome = {
  kind: OutcomeKind;
  /** Why it is a request, for the Owner's checklist and the funnel. Null otherwise. */
  reason: RequestReason | null;
  badge: string;
  /** One sentence: what happens, and what is due today. */
  headline: string;
  /** Why it is a request, for the customer. */
  why: string | null;
  dueNowCents: number;
  laterCents: number;
  /** When and how the rest is paid, in the company's words. Empty when nothing is left or nobody may collect it. */
  laterWords: string;
  /** What the amounts still depend on. Null once nothing can move them but the customer. */
  conditional: string | null;
  /** The amounts are worked out without the date that decides them. */
  approximate: boolean;
  /** A crew's time is being kept for this customer now. */
  reserves: boolean;
};

export type OutcomeFacts = {
  unavailable?: boolean;
  reason: RequestReason | null;
  /** Why, in the words of the answer that made it one, when there is one. */
  why?: string;
  quote: { outcome: string; grandTotalCents: number | null; dueNowCents: number; balanceCents: number; balanceTerms: string; /** The customer's own credit, used on it. */ creditCents?: number } | null;
  /** The price is worked out without the visit's date, which can change it. The split is then only what it would be. */
  pendingDate: boolean;
  reserves: boolean;
  payment?: { state: string; paidCents: number; needsPerson: boolean };
};

const usd = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const short = (cents: number) => (cents % 100 === 0 ? `$${(cents / 100).toLocaleString("en-US")}` : usd(cents));

export function describeOutcome(f: OutcomeFacts): Outcome {
  const none = { reason: null, why: null, dueNowCents: 0, laterCents: 0, laterWords: "", conditional: null, approximate: false, reserves: f.reserves };
  const total = f.quote?.grandTotalCents ?? null;
  if (f.payment && ["processing", "succeeded", "simulated"].includes(f.payment.state)) {
    const later = Math.max(0, (total ?? 0) - (f.quote?.creditCents ?? 0) - f.payment.paidCents);
    const rest = { laterCents: later, laterWords: later > 0 ? f.quote?.balanceTerms || DEFAULT_BALANCE_TERMS : "" };
    if (f.payment.state === "processing") return { ...none, ...rest, kind: "processing", badge: "Payment processing", headline: "Your payment is processing. Please don't pay again." };
    if (f.payment.needsPerson) return { ...none, ...rest, kind: "recovery", badge: "Needs a person", headline: "Your payment was received. The team will contact you to settle the time. Please don't pay again." };
    return { ...none, ...rest, kind: "paid", badge: "Paid", headline: "Your payment was received. There's nothing more to pay today." };
  }
  if (f.unavailable) return { ...none, kind: "unavailable", badge: "Not available online", headline: "The payment terms for this service are unavailable. Please contact the company.", why: "The payment terms for this service are unavailable. Please contact the company.", reserves: false };
  if (f.reason) return { ...none, kind: "request", reason: f.reason, badge: REQUEST_BADGES[f.reason], headline: "This sends a request. No time is reserved and nothing is due today.", why: f.why ?? REQUEST_WORDS[f.reason], reserves: false };
  if (!f.quote || total === null) return { ...none, kind: "needs_info", badge: "Priced for you", headline: "Answer a few questions to see the price." };
  const { dueNowCents, balanceCents } = f.quote;
  const waits = f.pendingDate ? "The final price and what's due today depend on your date." : null;
  const later = { laterCents: balanceCents, laterWords: balanceCents > 0 ? f.quote.balanceTerms || DEFAULT_BALANCE_TERMS : "" };
  if (dueNowCents <= 0) return { ...none, ...later, kind: "book", badge: "Nothing due today", headline: `Nothing is due today. ${later.laterWords}`.trim(), conditional: waits, approximate: f.pendingDate };
  const about = f.pendingDate ? "About " : "";
  const badge = balanceCents > 0 ? `${about}${short(dueNowCents)} due today` : "Paid when booking";
  const split = `${about}${usd(dueNowCents)} is due today${balanceCents > 0 ? `, ${usd(balanceCents)} later` : ""}.`;
  return { ...none, ...later, kind: "book_and_pay", badge, headline: split, dueNowCents, conditional: waits ?? (f.reserves ? null : "Charged only once your time is held."), approximate: f.pendingDate };
}

// ── What moved since the customer accepted ──────────────────────────────────────────────────────────

export type AcceptedTerms = { grandTotalCents: number; dueNowCents: number; serviceKey?: string; startsAt?: number; followUpStartsAt?: number };

/** The part of the booking to accept again, worst first, or null when it is only the wording of the terms. */
export function whatChanged(accepted: AcceptedTerms, now: { serviceKey: string; grandTotalCents: number | null; dueNowCents: number; startsAt?: number; followUpStartsAt?: number }): "service" | "price" | "due" | "time" | "terms" {
  if (accepted.serviceKey !== undefined && accepted.serviceKey !== now.serviceKey) return "service";
  if (accepted.grandTotalCents !== now.grandTotalCents) return "price";
  if (accepted.dueNowCents !== now.dueNowCents) return "due";
  if ((accepted.startsAt !== undefined && accepted.startsAt !== now.startsAt) || (accepted.followUpStartsAt !== undefined && accepted.followUpStartsAt !== now.followUpStartsAt)) return "time";
  return "terms";
}
