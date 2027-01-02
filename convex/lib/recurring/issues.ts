/**
 * What about a recurring client needs a person, worked out from the records. Pure: the facts come in, the list goes out, so a
 * test can ask it anything. One cause in one period is one issue, whoever looks and however often.
 *
 * What was meant to happen is not an issue: a pause, a start that is still ahead, a day past what is booked so far, a visit a
 * person skipped.
 */
import { addDays } from "../sales/cadence";
import type { IssueCode } from "./schema";
import type { Terms } from "./sources";

const HOUR = 3_600_000;
/** A visit this close with nobody on it is today's work, not the schedule's. */
export const STAFF_BY = 72 * HOUR;
/** A card charge the bank has not answered for this long is asked about by a person. */
export const ANSWER_BY = 30 * 60_000;
/** How long before a plan's last day it is worth a conversation. */
export const ENDING_DAYS = 30;
export const BENEFITS_DAYS = 14;
/** The daily step books a horizon ahead. Three days behind is the step failing, not a day's wait. */
const BEHIND_DAYS = 3;

export type Facts = {
  now: number;
  today: string;
  horizonDays: number;
  next: { jobId: string; day: string; startsAt: number; open: number; held: boolean } | null;
  /** A visit whose time has passed and that nobody finished or cancelled. */
  late: { jobId: string; day: string; endsAt: number } | null;
  /** Days the plan's own rules give inside what should be booked, that have neither a visit nor a decision. */
  missing: string[];
  /** Days the plan couldn't book, waiting for a person. */
  undecided: { day: string; visitId: string }[];
  serviceArchived: boolean;
  money: {
    /** The newest invoice whose charge the bank hasn't answered for, and one whose charge was refused. */
    unknown: { invoiceId: string; cents: number; since: number } | null;
    failed: { invoiceId: string; cents: number } | null;
    overdue: { invoiceId: string; cents: number; count: number } | null;
    /** The plan is to be charged to a card, and there is no permission to. */
    noPermission: boolean;
  };
  benefits: { expiresOn: string; units: number } | null;
};

export type Issue = { code: IssueCode; period: string; money: boolean; urgency: "now" | "soon" | "later"; jobId?: string; invoiceId?: string; facts?: { day?: string; at?: number; count?: number; cents?: number } };

/** The first is the one a list shows. */
const ORDER: IssueCode[] = ["payment_unknown", "visit_overdue", "no_next_visit", "no_cleaner", "payment_failed", "date_undecided", "service_archived", "booking_behind", "card_not_allowed", "invoice_overdue", "import_held", "benefits_expiring", "ending_soon"];
export const rankOf = (code: IssueCode) => ORDER.indexOf(code);

export function detect(terms: Pick<Terms, "state" | "held" | "frequency" | "startsOn" | "lastDay" | "pause" | "bookedThrough">, f: Facts): Issue[] {
  const out: Issue[] = [];
  const money = f.money;
  // What is owed is owed whether or not the plan still runs.
  if (money.unknown) out.push({ code: "payment_unknown", period: money.unknown.invoiceId, money: true, urgency: "now", invoiceId: money.unknown.invoiceId, facts: { cents: money.unknown.cents, at: money.unknown.since } });
  if (money.failed && money.failed.invoiceId !== money.unknown?.invoiceId) out.push({ code: "payment_failed", period: money.failed.invoiceId, money: true, urgency: "now", invoiceId: money.failed.invoiceId, facts: { cents: money.failed.cents } });
  if (money.overdue && money.overdue.invoiceId !== money.failed?.invoiceId && money.overdue.invoiceId !== money.unknown?.invoiceId) out.push({ code: "invoice_overdue", period: money.overdue.invoiceId, money: true, urgency: "soon", invoiceId: money.overdue.invoiceId, facts: { cents: money.overdue.cents, count: money.overdue.count } });
  if (f.late) out.push({ code: "visit_overdue", period: f.late.jobId, money: false, urgency: "now", jobId: f.late.jobId, facts: { day: f.late.day, at: f.late.endsAt } });

  if (terms.held) return sorted([...out, { code: "import_held", period: "held", money: false, urgency: "later" }]);
  if (terms.state === "ended") return sorted(out);

  // A cleaner for the next visit matters whether the plan began yesterday or begins tomorrow.
  if (f.next && !f.next.held && f.next.open > 0 && f.next.startsAt - f.now <= STAFF_BY) out.push({ code: "no_cleaner", period: f.next.jobId, money: false, urgency: f.next.startsAt - f.now <= 24 * HOUR ? "now" : "soon", jobId: f.next.jobId, facts: { day: f.next.day, at: f.next.startsAt, count: f.next.open } });
  for (const row of f.undecided.slice(0, 1)) out.push({ code: "date_undecided", period: row.visitId, money: false, urgency: "soon", facts: { day: row.day, count: f.undecided.length } });

  // A plan that starts tomorrow is looked at like one that runs: its first visit is the one that matters most. `missing` already
  // leaves out every day in a pause.
  if (f.serviceArchived) out.push({ code: "service_archived", period: "service", money: false, urgency: "soon" });
  // Nothing is booked though the plan's own days say something should be. Archived says why already.
  else if (!f.next && f.missing.length) out.push({ code: "no_next_visit", period: f.missing[0]!, money: false, urgency: "now", facts: { day: f.missing[0]!, count: f.missing.length } });
  else if (terms.state === "running" && terms.frequency !== "on_request" && terms.bookedThrough !== null && terms.bookedThrough < addDays(f.today, f.horizonDays - BEHIND_DAYS) && !(terms.lastDay && terms.bookedThrough >= terms.lastDay) && !(terms.pause && !terms.pause.until && addDays(terms.bookedThrough, 1) >= terms.pause.from)) out.push({ code: "booking_behind", period: terms.bookedThrough, money: false, urgency: "soon", facts: { day: terms.bookedThrough } });
  if (money.noPermission) out.push({ code: "card_not_allowed", period: "card", money: true, urgency: "soon" });
  if (f.benefits && f.benefits.units > 0) out.push({ code: "benefits_expiring", period: f.benefits.expiresOn, money: false, urgency: "later", facts: { day: f.benefits.expiresOn, count: f.benefits.units } });
  if (terms.lastDay && terms.lastDay >= f.today && terms.lastDay <= addDays(f.today, ENDING_DAYS)) out.push({ code: "ending_soon", period: terms.lastDay, money: false, urgency: "later", facts: { day: terms.lastDay } });
  return sorted(out);
}

const sorted = (rows: Issue[]) => rows.sort((a, b) => rankOf(a.code) - rankOf(b.code));
export const issueKey = (ref: string, issue: Pick<Issue, "code" | "period">) => `${ref}|${issue.code}|${issue.period}`;
