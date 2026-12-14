/**
 * Retention objective: "recover $X in bookings within N days, with a P% discount ceiling" (a target). The cohort is
 * fixed at the start and shown: customers whose last completed visit is at least `inactiveDays` old, with nothing
 * scheduled, who aren't archived, and who have no open serious case (a complaint is never answered with a
 * win-back offer). It is re-checked before anything goes out: Retention's own send path checks consent, opt-outs,
 * quiet hours and open cases again at delivery (lib/retention), and the objective never sends anything itself.
 *
 * What counts: a confirmed booking made after the start by a cohort customer who had a return (reactivation) case
 * opened after the start and before the booking: bookings that follow eligible outreach, not every booking. Its
 * value is the booking's own price after any discount, in whole cents. A booking whose discount goes past the
 * ceiling is shown but not counted; a cancelled booking, or one whose visit was cancelled, stops counting and says why. Replies are milestones, never
 * value. Selestial never claims outreach caused a booking; it reports bookings that followed it.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";

export const RETENTION_KIND = "retention.recovered_bookings";
export const RETENTION_METRIC = { key: "recovered_booking_value", version: "recovered-bookings-2026-12-14", unit: "cents" } as const;
export const RETENTION_ACTIONS = ["retention.reactivation_offer", "retention.send_case_message", "retention.offer_recurring_plan", "retention.hand_off", "retention.request_feedback"] as const;
export const RETENTION_WITH_YOU = ["Any discount above the ceiling, refunds and credits.", "Customers with an open complaint or a serious concern: a person handles them."];
const DAY = 24 * 60 * 60 * 1000;
/** Customers read at most when building the cohort. */
export const COHORT_CAP = 3000;

type Ctx = QueryCtx | MutationCtx;

export type CohortMember = { customerId: Id<"customers">; lastVisitAt: number };
export type Cohort = { members: CohortMember[]; excluded: { serious: number; scheduled: number; archived: number }; partial: boolean };

/** Customers inactive at least `inactiveDays` at `now`, with the exclusions counted and shown. */
export async function inactiveCohort(ctx: Ctx, companyId: Id<"companies">, inactiveDays: number, now: number): Promise<Cohort> {
  const customers = await ctx.db
    .query("customers")
    .withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", "active"))
    .take(COHORT_CAP + 1);
  const partial = customers.length > COHORT_CAP;
  const cutoff = now - inactiveDays * DAY;
  const members: CohortMember[] = [];
  const excluded = { serious: 0, scheduled: 0, archived: 0 };
  for (const customer of customers.slice(0, COHORT_CAP)) {
    if (customer.archivedAt !== undefined) {
      excluded.archived += 1;
      continue;
    }
    const recent = await ctx.db
      .query("jobs")
      .withIndex("by_company_customer_start", (q) => q.eq("companyId", companyId).eq("customerId", customer._id))
      .order("desc")
      .take(20);
    if (recent.some((job) => job.status === "scheduled" || job.status === "in_progress")) {
      if (recent.some((job) => job.startsAt <= now && job.status === "completed")) excluded.scheduled += 1;
      continue;
    }
    const last = recent.find((job) => job.status === "completed" && job.startsAt <= now);
    if (!last || last.startsAt > cutoff) continue;
    if (await seriousOpen(ctx, companyId, customer._id)) {
      excluded.serious += 1;
      continue;
    }
    members.push({ customerId: customer._id, lastVisitAt: last.startsAt });
  }
  return { members, excluded, partial };
}

/** An open case with a serious concern, or one a person is holding: no win-back offer goes near it. */
export async function seriousOpen(ctx: Ctx, companyId: Id<"companies">, customerId: Id<"customers">): Promise<boolean> {
  const cases = await ctx.db
    .query("retentionCases")
    .withIndex("by_company_customer", (q) => q.eq("companyId", companyId).eq("customerId", customerId))
    .order("desc")
    .take(20);
  return cases.some((row) => row.status !== "closed" && (row.serious !== undefined || row.heldBy !== undefined || row.kind === "recovery"));
}

/** A booking's discount from its reference price, in whole percent, or null when there was no override. */
export function discountPercent(booking: Pick<Doc<"bookings">, "override">): number | null {
  const override = booking.override;
  if (!override || override.referenceCents === null || override.referenceCents <= 0) return null;
  const off = override.referenceCents - override.proposedCents;
  return off <= 0 ? 0 : Math.round((off / override.referenceCents) * 1000) / 10;
}

export type Candidate = { bookingId: Id<"bookings">; customerId: Id<"customers">; cents: number; at: number; status: Doc<"bookings">["status"]; discount: number | null; caseAt: number | null };
export type Judged = Candidate & { role: "counted" | "excluded"; words: string };

/** Whether each booking counts, and why not. Pure, so the rules are tested on their own. */
export function judge(candidates: Candidate[], ceiling: number, money: (cents: number) => string): Judged[] {
  return candidates.map((row) => {
    if (row.caseAt === null) return { ...row, role: "excluded", words: "Booked without return outreach from this objective, so it isn't counted here." };
    if (row.status === "cancelled") return { ...row, role: "excluded", words: `Cancelled: ${money(row.cents)} no longer counts.` };
    if (row.status !== "confirmed") return { ...row, role: "excluded", words: "Not confirmed yet." };
    if (row.discount !== null && row.discount > ceiling) return { ...row, role: "excluded", words: `Discounted ${row.discount}%, past the ${ceiling}% ceiling, so it isn't counted.` };
    return { ...row, role: "counted", words: `Returned and booked: ${money(row.cents)}${row.discount ? ` after a ${row.discount}% discount` : ""}.` };
  });
}

/** Bookings since the start by cohort customers, with the first return case opened for each after the start. */
export async function candidates(ctx: Ctx, companyId: Id<"companies">, cohort: Set<string>, since: number, until: number): Promise<{ rows: Candidate[]; partial: boolean }> {
  const bookings = await ctx.db
    .query("bookings")
    .withIndex("by_company_created", (q) => q.eq("companyId", companyId).gte("createdAt", since).lte("createdAt", until))
    .take(2001);
  const partial = bookings.length > 2000;
  const caseAt = new Map<string, number | null>();
  const rows: Candidate[] = [];
  for (const booking of bookings.slice(0, 2000)) {
    if (!cohort.has(booking.customerId)) continue;
    if (!caseAt.has(booking.customerId)) {
      const cases = await ctx.db
        .query("retentionCases")
        .withIndex("by_company_customer", (q) => q.eq("companyId", companyId).eq("customerId", booking.customerId).gte("createdAt", since))
        .take(20);
      const first = cases.filter((row) => row.kind === "reactivation").sort((a, b) => a.createdAt - b.createdAt)[0];
      caseAt.set(booking.customerId, first ? first.createdAt : null);
    }
    const opened = caseAt.get(booking.customerId) ?? null;
    // A confirmed booking is cancelled by cancelling its visit: then it no longer counts either.
    const visit = booking.jobId ? await ctx.db.get(booking.jobId) : null;
    const status = visit?.status === "cancelled" ? "cancelled" : booking.status;
    rows.push({ bookingId: booking._id, customerId: booking.customerId, cents: Math.max(0, Math.round(booking.priceCents)), at: booking.createdAt, status, discount: discountPercent(booking), caseAt: opened !== null && opened <= booking.createdAt ? opened : null });
  }
  return { rows, partial };
}
