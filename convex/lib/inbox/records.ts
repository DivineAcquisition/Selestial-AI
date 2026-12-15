/**
 * What the Inbox's details column says about the records a conversation is with, in words, on the company's clock.
 *
 * Every time here comes from a record's own fields (a visit's start and end, a quote's expiry), never from the words of
 * a text. The details column shows these as they are and the composer can put a visit's time into a reply; nothing
 * is read back out of a message to make a price, a time or a route.
 */
import type { Doc } from "../../_generated/dataModel";
import { STAGE_WORDS } from "../chat/applicantListTools";
import { money, visitWhen, type CardTone } from "./cards";

/** A day on the company's clock: "Fri, Dec 18". */
export function dayWords(at: number, timezone: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "short", month: "short", day: "numeric" }).format(new Date(at));
}

/** A whole date on the company's clock: "Dec 18, 2026". */
export function dateWords(at: number, timezone: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: timezone, month: "short", day: "numeric", year: "numeric" }).format(new Date(at));
}

/**
 * A visit's time as a person would write it in a text: "Friday, December 18, between 9:00 AM and 11:00 AM", or
 * "Friday, December 18, at 9:00 AM" without an end. On the company's clock, whoever is writing and wherever they are.
 */
export function visitWords(startsAt: number, endsAt: number | null | undefined, timezone: string): string {
  const day = new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "long", month: "long", day: "numeric" }).format(new Date(startsAt));
  const time = (at: number) => new Intl.DateTimeFormat("en-US", { timeZone: timezone, hour: "numeric", minute: "2-digit" }).format(new Date(at));
  return endsAt && endsAt > startsAt ? `${day}, between ${time(startsAt)} and ${time(endsAt)}` : `${day}, at ${time(startsAt)}`;
}

export type VisitFact = { id: string; at: number; when: string; words: string; title: string };

export function visitFact(job: Pick<Doc<"jobs">, "_id" | "startsAt" | "endsAt" | "serviceType">, timezone: string): VisitFact {
  return { id: job._id, at: job.startsAt, when: visitWhen(job.startsAt, job.endsAt, timezone), words: visitWords(job.startsAt, job.endsAt, timezone), title: job.serviceType };
}

const QUOTE: Record<Doc<"salesQuotes">["status"], [string, CardTone]> = {
  saved: ["Saved, not sent", "neutral"],
  awaiting_approval: ["Waiting for approval", "warning"],
  sent: ["Sent", "info"],
  accepted: ["Accepted", "good"],
  declined: ["Declined", "bad"],
  expired: ["Expired", "warning"],
  superseded: ["Replaced by a newer quote", "neutral"],
  withdrawn: ["Withdrawn", "neutral"],
};

export type QuoteFact = { id: string; state: string; tone: CardTone; total: string; first: string | null; expires: string | null };

/** The latest quote for a lead or client. A first visit priced differently is said apart from the ongoing price. */
export function quoteFact(quote: Pick<Doc<"salesQuotes">, "_id" | "status" | "visit" | "first" | "expiresAt">, now: number, timezone: string): QuoteFact {
  const [state, tone] = QUOTE[quote.status] ?? [quote.status, "neutral" as CardTone];
  const live = quote.status === "sent" || quote.status === "saved" || quote.status === "awaiting_approval";
  return {
    id: quote._id,
    state,
    tone,
    total: money(quote.visit.totalCents),
    first: quote.first ? money(quote.first.totalCents) : null,
    expires: live && quote.expiresAt > now ? dayWords(quote.expiresAt, timezone) : null,
  };
}

const BOOKING: Record<Doc<"bookings">["status"], [string, CardTone]> = {
  requested: ["Requested", "info"],
  awaiting: ["Waiting on the client", "warning"],
  confirmed: ["Confirmed", "good"],
  cancelled: ["Cancelled", "neutral"],
};

export type BookingFact = { id: string; state: string; tone: CardTone; when: string };

export function bookingFact(booking: Pick<Doc<"bookings">, "_id" | "status" | "slot">, timezone: string): BookingFact {
  const [state, tone] = BOOKING[booking.status] ?? [booking.status, "neutral" as CardTone];
  return { id: booking._id, state, tone, when: visitWhen(booking.slot.startsAt, booking.slot.endsAt, timezone) };
}

export type OfferFact = { count: number; next: { when: string; respondBy: string } | null };

/** A cleaner's open job offers: how many, and the soonest, with when it has to be answered by. */
export function offerFact(offers: { startsAt: number; endsAt: number | null; respondBy: number }[], timezone: string): OfferFact {
  const first = [...offers].sort((a, b) => a.startsAt - b.startsAt)[0];
  if (!first) return { count: 0, next: null };
  const respondBy = new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "short", hour: "numeric", minute: "2-digit" }).format(new Date(first.respondBy));
  return { count: offers.length, next: { when: visitWhen(first.startsAt, first.endsAt, timezone), respondBy } };
}

export type StageFact = { words: string; closed: boolean; applied: string };

/** Where an applicant's latest application is, in the words the Applicants page uses. */
export function stageFact(application: Pick<Doc<"applications">, "stage" | "appliedAt">, timezone: string): StageFact {
  return { words: STAGE_WORDS[application.stage] ?? application.stage, closed: application.stage === "withdrawn" || application.stage === "closed", applied: dateWords(application.appliedAt, timezone) };
}
