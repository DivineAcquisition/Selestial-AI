/**
 * Inquiry conversion, as a cohort. Pure.
 *
 * Cohort: distinct external inquiries created in the period (filed from a form, text, email, Google lead, booking
 * page, the API or Prospector). Left out, and counted: deals a person entered by hand and imported history (a
 * separate manual pipeline), inquiries closed as spam or as a duplicate, and repeats of the same intake key.
 *
 * Booked: the inquiry's booking was confirmed by the cutoff. A quote sent or accepted never counts; a confirmed
 * booking does, once, however many booking events arrived. A booking cancelled after confirming still counts as an
 * initial conversion and is reported again as cancelled, so "booked" and "still booked" are never confused.
 *
 * A cohort keeps converting after its period ends. The comparison cohort is observed for the same time after its own
 * end (a matched observation window), and while the current cohort is younger than MATURITY_DAYS the change is
 * withheld: the figure is shown "so far", with how many inquiries are still open.
 */
import type { Window } from "./result";

export const MATURITY_DAYS = 7;
const DAY = 86_400_000;

export const MANUAL_SOURCES = ["manual", "import"];

export type Inquiry = {
  id: string;
  createdAt: number;
  source: string;
  dedupeKey: string | null;
  lostReason: string | null;
  /** Still being worked: neither booked nor closed. */
  open: boolean;
  booking: { confirmedAt: number | null; cancelled: boolean } | null;
};

export type InquiryVerdict = { eligible: true; booked: boolean; stillBooked: boolean } | { eligible: false; reason: "manual" | "spam" | "duplicate" };

export const INQUIRY_EXCLUSION_WORDS = { manual: "Entered by hand or imported: kept in the manual pipeline", spam: "Closed as spam", duplicate: "A repeat of an inquiry already counted" } as const;

export function judgeInquiries(rows: readonly Inquiry[], cutoff: number): Map<string, InquiryVerdict> {
  const out = new Map<string, InquiryVerdict>();
  const seen = new Set<string>();
  for (const row of [...rows].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))) {
    if (MANUAL_SOURCES.includes(row.source)) out.set(row.id, { eligible: false, reason: "manual" });
    else if (row.lostReason === "spam") out.set(row.id, { eligible: false, reason: "spam" });
    else if (row.lostReason === "duplicate" || (row.dedupeKey !== null && seen.has(row.dedupeKey))) out.set(row.id, { eligible: false, reason: "duplicate" });
    else {
      if (row.dedupeKey !== null) seen.add(row.dedupeKey);
      const booked = row.booking !== null && row.booking.confirmedAt !== null && row.booking.confirmedAt < cutoff;
      out.set(row.id, { eligible: true, booked, stillBooked: booked && !row.booking!.cancelled });
    }
  }
  return out;
}

export type Cohort = { eligible: number; booked: number; stillBooked: number; cancelled: number; open: number; excluded: { manual: number; spam: number; duplicate: number } };

export function cohortOf(rows: readonly Inquiry[], cutoff: number): Cohort {
  const verdicts = judgeInquiries(rows, cutoff);
  const out: Cohort = { eligible: 0, booked: 0, stillBooked: 0, cancelled: 0, open: 0, excluded: { manual: 0, spam: 0, duplicate: 0 } };
  for (const row of rows) {
    const verdict = verdicts.get(row.id)!;
    if (!verdict.eligible) {
      out.excluded[verdict.reason] += 1;
      continue;
    }
    out.eligible += 1;
    if (verdict.booked) {
      out.booked += 1;
      if (verdict.stillBooked) out.stillBooked += 1;
      else out.cancelled += 1;
    } else if (row.open) out.open += 1;
  }
  return out;
}

/** How long the current cohort has been observed since its period ended, and whether that is long enough to compare. */
export function observation(current: Window, asOf: number) {
  const observedMs = Math.max(0, asOf - current.to);
  const mature = observedMs >= MATURITY_DAYS * DAY;
  return { observedMs, mature, comparableFrom: current.to + MATURITY_DAYS * DAY };
}

/** The cumulative rate through the period, by the day inquiries arrived: sums of numerator and denominator, then divided. */
export function cumulativeConversion(rows: readonly Inquiry[], cutoff: number, days: readonly { day: string; from: number; to: number }[]) {
  const verdicts = judgeInquiries(rows, cutoff);
  let eligible = 0;
  let booked = 0;
  return days.map((d) => {
    for (const row of rows) {
      if (row.createdAt < d.from || row.createdAt >= d.to) continue;
      const verdict = verdicts.get(row.id)!;
      if (!verdict.eligible) continue;
      eligible += 1;
      if (verdict.booked) booked += 1;
    }
    return { day: d.day, eligible, booked };
  });
}
