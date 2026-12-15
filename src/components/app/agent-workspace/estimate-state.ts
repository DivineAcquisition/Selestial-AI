/**
 * Where an estimate stands beside a Sales conversation: the quote the customer was (or will be) offered, against the
 * price the draft gives now. Quoted, booked and paid are separate facts and stay separate: a quote is never shown
 * as a booking, and a live price that moved is never shown as the quote.
 */
export type QuoteFacts = {
  status: "saved" | "awaiting_approval" | "sent" | "accepted" | "declined" | "expired" | "superseded" | "withdrawn";
  kind: "one_time" | "recurring";
  firstCents: number | null;
  visitCents: number;
};
export type LivePrice = { kind: "one_time" | "recurring"; firstCents: number | null; ongoingCents: number | null };

export type Standing =
  | { state: "booked"; booking: "requested" | "confirmed" }
  | { state: "none"; liveCents: number | null }
  | { state: "accepted"; quotedCents: number }
  | { state: "closed"; quotedCents: number; words: string }
  | { state: "unpriced"; quotedCents: number }
  | { state: "matches"; quotedCents: number; words: string }
  | { state: "changed"; quotedCents: number; liveCents: number };

const LIVE_WORDS: Partial<Record<QuoteFacts["status"], string>> = { saved: "Saved, not sent", awaiting_approval: "Waiting for approval", sent: "Sent to the customer" };
const CLOSED_WORDS: Partial<Record<QuoteFacts["status"], string>> = { declined: "Declined by the customer", expired: "Expired", superseded: "Replaced", withdrawn: "Withdrawn" };

/** What the customer pays first on a quote: the first visit when it differs, otherwise the visit. */
export function quotedFirst(quote: Pick<QuoteFacts, "firstCents" | "visitCents">): number {
  return quote.firstCents ?? quote.visitCents;
}

export function standing(quote: QuoteFacts | null, live: LivePrice | null, booking: "requested" | "confirmed" | null): Standing {
  if (booking) return { state: "booked", booking };
  if (!quote) return { state: "none", liveCents: live?.firstCents ?? null };
  const quotedCents = quotedFirst(quote);
  if (quote.status === "accepted") return { state: "accepted", quotedCents };
  const closed = CLOSED_WORDS[quote.status];
  if (closed) return { state: "closed", quotedCents, words: closed };
  if (!live || live.firstCents === null) return { state: "unpriced", quotedCents };
  const same = quote.kind === live.kind && quotedCents === live.firstCents && (live.kind !== "recurring" || quote.visitCents === live.ongoingCents);
  return same ? { state: "matches", quotedCents, words: LIVE_WORDS[quote.status] ?? "Saved" } : { state: "changed", quotedCents, liveCents: live.firstCents };
}
