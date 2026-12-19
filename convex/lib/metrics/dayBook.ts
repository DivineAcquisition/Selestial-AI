/**
 * The owner's "today" figure on the mobile Home card: the booked value of one local service day, and how many of that
 * day's visits are done, active and next. Pure: the Convex reader (convex/mobile.ts ownerHome) hands in plain rows.
 *
 * It reuses the revenue definitions (./revenue.ts exclusionOf), so a visit counts toward booked value here exactly when
 * it would count toward completed service revenue once completed:
 *   - each visit is one job: a crew of three is still one visit and one price, never three
 *   - the day is the visit's local service day (start time on the company's clock), the same convention as Home's
 *     weekly measures and the Performance dashboard
 *   - a cancelled visit (skipped plan visits included) is not booked: it is counted apart and never in the value
 *   - a correction visit's price is the crew's pay basis, never revenue: it is a visit, not value
 *   - a visit without a price is "unpriced": a visit, left out of the value, and reported
 *   - imported history still held by a migration is not the company's yet: left out of everything
 *   - booked value is the operational value of the work, not cash, not invoiced and not collected
 *
 * Done, Active and Next split the day's live visits by execution and add up to `visits`:
 *   - done: the office completed it (jobs.status "completed")
 *   - active: under way (jobs.status "in_progress"), including a visit the crew submitted that is waiting for review
 *     (`awaitingReview` counts those separately inside `active`)
 *   - next: scheduled and not started
 * Staffing (who is covered) is a different dimension and is reported apart, never folded into these counts.
 */
import type { Id } from "../../_generated/dataModel";
import { exclusionOf, type RevenueJob } from "./revenue";

export const DAY_BOOK_VERSION = 1;

export const DAY_BOOK_DEFINITION =
  "Booked value: the price of the day's live visits (scheduled, under way or completed), by the visit's local service day. One price per visit, however many cleaners. Cancelled visits, correction visits, visits without a price and imported history held by a migration are left out and reported. It is the value of booked work, not cash collected.";

export type DayBookJob = Pick<RevenueJob, "priceCents" | "correction" | "held"> & {
  id: Id<"jobs"> | string;
  status: "scheduled" | "in_progress" | "completed" | "cancelled";
  /** The crew reported it done and the office has not completed it yet. */
  submitted: boolean;
  /** Every required place has an accepted cleaner. */
  staffed: boolean;
};

export type DayBucket = "done" | "active" | "next";

export type DayBook = {
  version: number;
  bookedCents: number;
  /** Live visits: scheduled, under way or completed. Corrections and unpriced visits included; cancelled and held excluded. */
  visits: number;
  pricedVisits: number;
  done: number;
  active: number;
  next: number;
  awaitingReview: number;
  unpricedVisits: number;
  correctionVisits: number;
  cancelledVisits: number;
  heldImports: number;
  /** Live, not completed and short of an accepted cleaner. */
  unstaffed: number;
  /** The ids behind each count, so a tap opens exactly the visits that make it up. */
  ids: Record<DayBucket | "unpriced" | "cancelled" | "unstaffed", string[]>;
};

export function bucketOf(job: Pick<DayBookJob, "status">): DayBucket | null {
  if (job.status === "completed") return "done";
  if (job.status === "in_progress") return "active";
  if (job.status === "scheduled") return "next";
  return null;
}

export function dayBook(jobs: readonly DayBookJob[]): DayBook {
  const out: DayBook = {
    version: DAY_BOOK_VERSION,
    bookedCents: 0,
    visits: 0,
    pricedVisits: 0,
    done: 0,
    active: 0,
    next: 0,
    awaitingReview: 0,
    unpricedVisits: 0,
    correctionVisits: 0,
    cancelledVisits: 0,
    heldImports: 0,
    unstaffed: 0,
    ids: { done: [], active: [], next: [], unpriced: [], cancelled: [], unstaffed: [] },
  };
  // A job read twice (two crew rows, two reads) is still one visit.
  const seen = new Set<string>();
  for (const job of jobs) {
    const id = String(job.id);
    if (seen.has(id)) continue;
    seen.add(id);
    const revenue: RevenueJob = { id, startsAt: 0, priceCents: job.priceCents, correction: job.correction, held: job.held, service: "", segment: "unclassified", area: null, recurring: false };
    const excluded = exclusionOf(revenue);
    if (excluded === "import_held") {
      out.heldImports += 1;
      continue;
    }
    const bucket = bucketOf(job);
    if (!bucket) {
      out.cancelledVisits += 1;
      out.ids.cancelled.push(id);
      continue;
    }
    out.visits += 1;
    out[bucket] += 1;
    out.ids[bucket].push(id);
    if (bucket === "active" && job.submitted) out.awaitingReview += 1;
    if (bucket !== "done" && !job.staffed) {
      out.unstaffed += 1;
      out.ids.unstaffed.push(id);
    }
    if (excluded === "correction") out.correctionVisits += 1;
    else if (excluded === "unpriced") {
      out.unpricedVisits += 1;
      out.ids.unpriced.push(id);
    } else {
      out.pricedVisits += 1;
      out.bookedCents += job.priceCents!;
    }
  }
  return out;
}

/** What the figure leaves out, in words, or null when nothing is. Never a number in place of a missing one. */
export function dayBookNote(book: DayBook): string | null {
  const parts: string[] = [];
  const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
  if (book.unpricedVisits) parts.push(`${n(book.unpricedVisits, "visit")} without a price`);
  if (book.correctionVisits) parts.push(`${n(book.correctionVisits, "correction visit")} (not revenue)`);
  if (book.cancelledVisits) parts.push(`${n(book.cancelledVisits, "cancelled visit")}`);
  if (book.heldImports) parts.push(`${n(book.heldImports, "imported visit")} still held by a migration`);
  return parts.length ? `Not in the value: ${parts.join(", ")}.` : null;
}
