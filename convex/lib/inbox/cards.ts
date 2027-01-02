/**
 * The record a text is about, drawn in the Inbox as a card beside the text: the visit, the job offer, the invoice's
 * pay link, the booking. The card shows the record's own state now (paid, accepted, cancelled), kept apart from the
 * text's delivery.
 *
 * RCS-ready: each card also carries `fallback`, the plain words the same thing goes as by SMS, so moving a
 * conversation to RCS (smsConversations.channel) only changes how the card is carried, never what it says.
 */
import type { Doc } from "../../_generated/dataModel";

export type CardKind = "visit" | "offer" | "payment" | "booking" | "quote" | "link";
export type CardTone = "neutral" | "info" | "good" | "warning" | "bad";

export type Card = {
  kind: CardKind;
  /** What it is, in a word or two: "Job offer", "Invoice 1042". */
  label: string;
  /** The headline: the visit's day and time, the amount. */
  title: string;
  detail: string | null;
  /** The record's state now, in words. */
  state: string;
  tone: CardTone;
  open: { label: string; path: string } | null;
  fallback: string;
};

const OFFER = new Set(["offer", "backup_offer"]);
const VISIT = new Set(["assignment_confirmed", "reminder", "offer_withdrawn", "assignment_ended", "before_photos", "after_photos", "checklist_link", "check_in_nudge", "reconfirm", "departure_check", "booking_confirmed", "booking_confirmation", "visit_notice", "crew_notice"]);
const PAYMENT = new Set(["invoice_sent", "payment_reminder"]);
const BOOKING = new Set(["booking_request", "booking_request_received", "booking_recovery", "sales_booking"]);
const QUOTE = new Set(["sales_quote", "proposal_sent", "signature_request"]);

const ASSIGNMENT: Record<string, [string, CardTone]> = {
  offered: ["Offer open", "info"],
  accepted: ["Accepted", "good"],
  declined: ["Declined", "bad"],
  expired: ["Expired", "warning"],
  cancelled: ["Withdrawn", "neutral"],
  completed: ["Visit done", "good"],
  in_progress: ["In progress", "info"],
};

const JOB: Record<string, [string, CardTone]> = {
  scheduled: ["Scheduled", "info"],
  in_progress: ["In progress", "info"],
  completed: ["Done", "good"],
  cancelled: ["Cancelled", "neutral"],
};

export function money(cents: number): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: cents % 100 === 0 ? 0 : 2 }).format(cents / 100);
}

export function visitWhen(startsAt: number, endsAt: number | null, timezone: string): string {
  const day = new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "short", month: "short", day: "numeric" }).format(new Date(startsAt));
  const time = (at: number) => new Intl.DateTimeFormat("en-US", { timeZone: timezone, hour: "numeric", minute: "2-digit" }).format(new Date(at));
  return endsAt ? `${day} · ${time(startsAt)} – ${time(endsAt)}` : `${day} · ${time(startsAt)}`;
}

function calendarPath(job: Doc<"jobs">, timezone: string): string {
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(new Date(job.startsAt));
  return `/app/calendar?view=day&date=${encodeURIComponent(date)}&item=${encodeURIComponent(`jobs:${job._id}`)}`;
}

/** The card for one outgoing text, or null when it is about nothing with a state of its own. */
export function cardFor(
  message: Pick<Doc<"messages">, "purpose" | "body">,
  records: { job: Doc<"jobs"> | null; assignment: Doc<"assignments"> | null; invoice: Doc<"invoices"> | null; cleanerName: string | null },
  timezone: string,
): Card | null {
  const { job, assignment, invoice } = records;
  const fallback = message.body;
  if (OFFER.has(message.purpose) && job) {
    const [state, tone] = assignment ? (ASSIGNMENT[assignment.status] ?? [assignment.status, "neutral" as CardTone]) : ["Offer sent", "info" as CardTone];
    return { kind: "offer", label: "Job offer", title: visitWhen(job.startsAt, job.endsAt, timezone), detail: records.cleanerName ? `To ${records.cleanerName}` : null, state, tone, open: { label: "Open visit", path: calendarPath(job, timezone) }, fallback };
  }
  if ((VISIT.has(message.purpose) || (OFFER.has(message.purpose) && !job)) && job) {
    const [state, tone] = JOB[job.status] ?? [job.status, "neutral" as CardTone];
    return { kind: "visit", label: "Visit", title: visitWhen(job.startsAt, job.endsAt, timezone), detail: records.cleanerName ? `With ${records.cleanerName}` : null, state, tone, open: { label: "Open visit", path: calendarPath(job, timezone) }, fallback };
  }
  if (PAYMENT.has(message.purpose) && invoice) {
    const t = invoice.totals;
    const owed = Math.max(0, t.totalCents - t.creditedCents - t.paidCents + t.refundedCents);
    const paid = invoice.status === "paid" || (t.totalCents > 0 && owed === 0);
    const state = invoice.status === "void" ? "Voided" : paid ? "Paid" : t.paidCents > 0 ? `${money(owed)} still due` : "Not paid yet";
    const tone: CardTone = invoice.status === "void" ? "neutral" : paid ? "good" : t.paidCents > 0 ? "warning" : "info";
    return { kind: "payment", label: invoice.number ? `Invoice ${invoice.number}` : "Invoice", title: money(t.totalCents), detail: invoice.dueAt ? `Due ${new Intl.DateTimeFormat("en-US", { timeZone: timezone, month: "short", day: "numeric" }).format(new Date(invoice.dueAt))}` : null, state, tone, open: { label: "Open invoice", path: `/app/finance?tab=invoices&invoice=${invoice._id}` }, fallback };
  }
  if (BOOKING.has(message.purpose)) {
    return { kind: "booking", label: "Booking", title: job ? visitWhen(job.startsAt, job.endsAt, timezone) : "Booking link", detail: null, state: job ? (JOB[job.status]?.[0] ?? "Booked") : "Link sent", tone: job ? "good" : "info", open: job ? { label: "Open visit", path: calendarPath(job, timezone) } : null, fallback };
  }
  if (QUOTE.has(message.purpose)) {
    return { kind: "quote", label: message.purpose === "signature_request" ? "Agreement" : "Quote", title: message.purpose === "signature_request" ? "Sent to sign" : "Quote sent", detail: null, state: "Link sent", tone: "info", open: null, fallback };
  }
  return null;
}
