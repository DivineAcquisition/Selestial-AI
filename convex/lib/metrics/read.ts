/**
 * Reads the records the measures are calculated from. Each read is one indexed range on the company, bounded, and
 * says whether it was complete: a read cut short is never presented as a total (the measure becomes "incomplete" and
 * its comparison is withheld). Only the fields a calculation needs leave this file.
 *
 * Bounds: a Convex query may read a limited number of documents and bytes, so a section reads at most READ_CAP rows
 * per source and period. That is exact for a company completing up to 100 visits a day over a 30-day period; beyond
 * it the figure is labelled incomplete until daily summaries are in place (docs/performance/00-architecture.md).
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { normalizePostalCode } from "../settings/business";
import type { Inquiry } from "./conversion";
import { shiftDay } from "./periods";
import type { Window } from "./result";
import { segmentOf, type RevenueJob } from "./revenue";
import type { PlanHistory } from "./retention";

export const READ_CAP = 3000;

export type Read<T> = { rows: T[]; complete: boolean };

export async function visitsIn(ctx: QueryCtx, companyId: Id<"companies">, status: Doc<"jobs">["status"], from: number, to: number, cap = READ_CAP): Promise<Read<Doc<"jobs">>> {
  const rows = await ctx.db
    .query("jobs")
    .withIndex("by_company_status_start", (q) => q.eq("companyId", companyId).eq("status", status).gte("startsAt", from).lt("startsAt", to))
    .take(cap + 1);
  return { rows: rows.slice(0, cap), complete: rows.length <= cap };
}

/** Properties read once each, shared by every visit at them. */
export class PlaceCache {
  private readonly map = new Map<string, Doc<"properties"> | null>();
  constructor(private readonly ctx: QueryCtx, private readonly companyId: Id<"companies">) {}
  async get(id: Id<"properties">): Promise<Doc<"properties"> | null> {
    if (!this.map.has(id)) {
      const row = await this.ctx.db.get(id);
      this.map.set(id, row && row.companyId === this.companyId ? row : null);
    }
    return this.map.get(id)!;
  }
  /** Reads many together. One after another, a company with 1,500 visits a week waited seven seconds for them (docs/launch/capacity.md). */
  async warm(ids: Iterable<Id<"properties">>): Promise<void> {
    const missing = [...new Set(ids)].filter((id) => !this.map.has(id));
    for (let i = 0; i < missing.length; i += AT_ONCE) await Promise.all(missing.slice(i, i + AT_ONCE).map((id) => this.get(id)));
  }
}
/** Reads in flight at one time: Convex takes a thousand from one call. */
const AT_ONCE = 500;

/** Visits a Sales recurring plan made, between two days: one range per state, not one read per visit. */
export async function salesPlanVisitJobs(ctx: QueryCtx, companyId: Id<"companies">, fromDay: string, lastDay: string): Promise<Set<string>> {
  const out = new Set<string>();
  for (const state of ["scheduled", "moved", "exception"] as const) {
    const rows = await ctx.db
      .query("planVisits")
      .withIndex("by_company_state", (q) => q.eq("companyId", companyId).eq("state", state).gte("date", shiftDay(fromDay, { days: -7 })).lte("date", shiftDay(lastDay, { days: 7 })))
      .take(READ_CAP);
    for (const row of rows) if (row.jobId) out.add(row.jobId);
  }
  return out;
}

/** The fields revenue needs from each visit, with its segment and service area. `places` null: neither is asked for, so no address is read. */
export async function revenueRows(jobs: readonly Doc<"jobs">[], places: PlaceCache | null, salesPlanJobs: Set<string>): Promise<RevenueJob[]> {
  const out: RevenueJob[] = [];
  await places?.warm(jobs.map((job) => job.propertyId));
  for (const job of jobs) {
    const place = (await places?.get(job.propertyId)) ?? null;
    const recurring = job.planId !== undefined || salesPlanJobs.has(job._id);
    out.push({
      id: job._id,
      startsAt: job.startsAt,
      priceCents: job.priceCents ?? null,
      correction: job.recovery !== undefined,
      held: job.migration?.held === true,
      service: job.serviceSnapshot?.name ?? job.serviceType ?? "",
      segment: segmentOf(place?.kind ?? null, recurring),
      area: place ? normalizePostalCode(place.address.postalCode) || null : null,
      recurring,
    });
  }
  return out;
}

export type RevenueFilters = { area?: string; service?: string; segment?: string };
export function filterRevenue(rows: readonly RevenueJob[], filters: RevenueFilters): RevenueJob[] {
  return rows.filter((row) => (!filters.area || row.area === filters.area) && (!filters.service || row.service === filters.service) && (!filters.segment || row.segment === filters.segment));
}

export type InquiryRow = Inquiry & { customerId: string | null; stage: string; receivedAt: number; firstResponseAt: number | null };

/**
 * Inquiries created in a window, through the creation index (an update never moves one out of its period), with
 * the booking each led to.
 */
export async function inquiriesIn(ctx: QueryCtx, companyId: Id<"companies">, window: Pick<Window, "from" | "to">, cap = READ_CAP): Promise<Read<InquiryRow>> {
  const rows = await ctx.db
    .query("salesOpportunities")
    .withIndex("by_company_created", (q) => q.eq("companyId", companyId).gte("createdAt", window.from).lt("createdAt", window.to))
    .take(cap + 1);
  const out: InquiryRow[] = [];
  const bookings = new Map((await Promise.all(rows.slice(0, cap).map((row) => (row.bookingId ? ctx.db.get(row.bookingId) : null)))).flatMap((row) => (row ? [[row._id as string, row] as const] : [])));
  for (const row of rows.slice(0, cap)) {
    // A deal a person started has no intake: it is in the manual pipeline, never an inquiry.
    const source = row.intake?.kind ?? "manual";
    let booking: Inquiry["booking"] = null;
    if (row.bookingId) {
      const found = bookings.get(row.bookingId);
      if (found && found.companyId === companyId) booking = { confirmedAt: found.confirmedAt ?? (found.status === "confirmed" ? found.updatedAt : null), cancelled: found.status === "cancelled" };
    }
    out.push({ id: row._id, createdAt: row.createdAt, source, dedupeKey: row.dedupeKey ?? null, lostReason: row.lostReason ?? null, open: row.stage !== "won" && row.stage !== "lost", booking, customerId: row.customerId ?? null, stage: row.stage, receivedAt: row.receivedAt ?? row.createdAt, firstResponseAt: row.firstResponseAt ?? null });
  }
  return { rows: out, complete: rows.length <= cap };
}

/** Value a month from a per-visit price and a cadence, when both are known. */
function monthlyFrom(priceCents: number | null | undefined, visitsPerMonth: number | null): number | null {
  if (priceCents === null || priceCents === undefined || visitsPerMonth === null) return null;
  return Math.round(priceCents * visitsPerMonth);
}

/** Visits a month for a service plan's schedule (servicePlans.cadence). The assumption is stated beside any estimate. */
export const SCHEDULE_PER_MONTH: Record<string, number> = { every_7_days: 52 / 12, every_14_days: 26 / 12, every_28_days: 13 / 12, twice_per_month: 2, once_per_month: 1 };
function perMonth(cadence: string | null): number | null {
  return cadence === null ? null : (SCHEDULE_PER_MONTH[cadence] ?? null);
}

/** Visits a month for a Sales recurring plan's cadence (recurringPlanVersions.cadence). */
export function cadencePerMonth(cadence: Doc<"recurringPlanVersions">["cadence"]): number {
  switch (cadence.kind) {
    case "weekly":
      return (52 / 12) * Math.max(1, cadence.weekdays.length);
    case "every_2_weeks":
      return 26 / 12;
    case "every_4_weeks":
      return 13 / 12;
    case "monthly":
      return 1;
    case "twice_monthly":
      return 2;
  }
}

/**
 * Every recurring plan the company has, from both plan systems, as dated histories. Standing arrangements are not
 * recurring service and are left out.
 */
export async function planHistories(ctx: QueryCtx, companyId: Id<"companies">, cap = READ_CAP): Promise<Read<PlanHistory>> {
  const out: PlanHistory[] = [];
  let complete = true;
  for (const state of ["setup", "active", "paused", "ended"] as const) {
    const rows = await ctx.db
      .query("servicePlans")
      .withIndex("by_company_state", (q) => q.eq("companyId", companyId).eq("state", state))
      .take(cap + 1);
    if (rows.length > cap) complete = false;
    for (const plan of rows.slice(0, cap)) {
      if (plan.kind !== "recurring") continue;
      const pauses = plan.pausedFrom ? [{ from: plan.pausedFrom, until: plan.pausedUntil ?? null }] : [];
      out.push({ id: plan._id, customerId: plan.customerId, system: "service_plan", startDay: plan.startsOn, endDay: plan.endsOn ?? null, notStarted: plan.state === "setup" || plan.migration?.held === true, ended: plan.state === "ended", pauses, monthlyCents: monthlyFrom(plan.priceCents, perMonth(plan.cadence)) });
    }
  }
  for (const status of ["pending", "active", "paused", "ended"] as const) {
    const rows = await ctx.db
      .query("recurringPlans")
      .withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", status))
      .take(cap + 1);
    if (rows.length > cap) complete = false;
    for (const plan of rows.slice(0, cap)) {
      // endDate is the last day of service, a pause's until its last paused day: both made exclusive here.
      const pauses = plan.pause ? [{ from: plan.pause.from, until: plan.pause.until ? shiftDay(plan.pause.until, { days: 1 }) : null }] : [];
      out.push({ id: plan._id, customerId: plan.customerId, system: "recurring_plan", startDay: plan.startDate, endDay: plan.endDate ? shiftDay(plan.endDate, { days: 1 }) : null, notStarted: plan.status === "pending", ended: plan.status === "ended", pauses, monthlyCents: null });
    }
  }
  return { rows: out, complete };
}
