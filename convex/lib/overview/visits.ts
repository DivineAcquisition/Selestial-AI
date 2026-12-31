/**
 * Visits in a time range, read in a handful of company-wide calls rather than one assignment read
 * and one name lookup per visit. A week at a large company is thousands of visits: hydrating every
 * one of them in a single query passes the per-call read limit, so a long range is paged.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { staffing } from "../dispatch/crew";
import { ACTIVE_ASSIGNMENT } from "../statuses";

type Ctx = QueryCtx & { companyId: Id<"companies"> };

const DAY = 24 * 60 * 60 * 1000;

/** The most visits one hydrated read returns. A longer range is paged (`overview.schedulePage`). */
export const VISIT_PAGE = 150;
/** The most visits a count or a staffing check reads in one call. */
export const VISIT_SCAN = 2000;

export type VisitState = "completed" | "in_progress" | "accepted" | "partly_staffed" | "awaiting_acceptance" | "needs_coverage" | "cancelled";

export type Visit = {
  jobId: Id<"jobs">;
  startsAt: number;
  endsAt: number;
  customer: string;
  place: string;
  serviceType: string;
  state: VisitState;
  cleaner: string | null;
  crew: string[];
  requiredCrew: number;
  acceptedCrew: number;
  respondBy: number | null;
};

export const isUnstaffed = (state: VisitState) => state === "needs_coverage" || state === "awaiting_acceptance" || state === "partly_staffed";

async function liveAssignments(ctx: Ctx, from: number, to: number): Promise<Map<string, Doc<"assignments">[]>> {
  const byJob = new Map<string, Doc<"assignments">[]>();
  for (const status of ACTIVE_ASSIGNMENT) {
    const near = await ctx.db
      .query("assignments")
      .withIndex("by_company_status_start", (q) => q.eq("companyId", ctx.companyId).eq("status", status).gte("jobStartsAt", from - DAY).lt("jobStartsAt", to + DAY))
      .take(VISIT_SCAN);
    const unknown = await ctx.db
      .query("assignments")
      .withIndex("by_company_status_start", (q) => q.eq("companyId", ctx.companyId).eq("status", status).eq("jobStartsAt", undefined))
      .take(500);
    for (const row of [...near, ...unknown]) {
      const list = byJob.get(row.jobId) ?? [];
      list.push(row);
      byJob.set(row.jobId, list);
    }
  }
  return byJob;
}

function stateOf(job: Doc<"jobs">, assignments: Doc<"assignments">[]): { state: VisitState; staff: ReturnType<typeof staffing>; offered: Doc<"assignments"> | undefined; crew: Doc<"assignments">[] } {
  const crew = assignments.filter((row) => row.status === "accepted");
  const staff = staffing(job, assignments);
  const offered = assignments.filter((row) => row.status === "offered").sort((a, b) => a.respondBy - b.respondBy)[0];
  let state: VisitState;
  if (job.status === "completed" || job.status === "in_progress" || job.status === "cancelled") state = job.status;
  else if (staff.open === 0) state = "accepted";
  else if (offered) state = "awaiting_acceptance";
  else state = staff.accepted > 0 ? "partly_staffed" : "needs_coverage";
  return { state, staff, offered, crew };
}

async function namesOf(ctx: Ctx, ids: Id<"customers" | "cleaners">[]): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  await Promise.all(
    [...new Set(ids)].map(async (id) => {
      names.set(id, (await ctx.db.get(id))?.name ?? "Unknown");
    }),
  );
  return names;
}

async function placesOf(ctx: Ctx, ids: Id<"properties">[]): Promise<Map<string, string>> {
  const places = new Map<string, string>();
  await Promise.all(
    [...new Set(ids)].map(async (id) => {
      const property = await ctx.db.get(id);
      places.set(id, property && property.companyId === ctx.companyId ? (property.label ?? `${property.address.line1}, ${property.address.city}`) : "Unknown property");
    }),
  );
  return places;
}

/** Hydrate a page of jobs that already belong to this company. */
export async function hydrateVisits(ctx: Ctx, jobs: Doc<"jobs">[], from: number, to: number): Promise<Visit[]> {
  const assignments = await liveAssignments(ctx, from, to);
  const names = await namesOf(ctx, jobs.flatMap((job) => [job.customerId, ...(assignments.get(job._id) ?? []).map((row) => row.cleanerId)]));
  const places = await placesOf(
    ctx,
    jobs.map((job) => job.propertyId),
  );
  return jobs.map((job) => {
    const held = assignments.get(job._id) ?? [];
    const { state, staff, offered, crew } = stateOf(job, held);
    const holder = crew[0] ?? (job.status === "scheduled" ? offered : undefined);
    return {
      jobId: job._id,
      startsAt: job.startsAt,
      endsAt: job.endsAt,
      customer: names.get(job.customerId) ?? "Unknown",
      place: places.get(job.propertyId) ?? "Unknown property",
      serviceType: job.serviceType,
      state,
      cleaner: holder ? (names.get(holder.cleanerId) ?? "Unknown") : null,
      crew: crew.map((row) => names.get(row.cleanerId) ?? "Unknown"),
      requiredCrew: staff.required,
      acceptedCrew: staff.accepted,
      respondBy: staff.open > 0 && offered && job.status === "scheduled" ? offered.respondBy : null,
    };
  });
}

/** Jobs in `[from, to)`, up to `cap`, and whether more exist. */
export async function jobsIn(ctx: Ctx, from: number, to: number, cap: number): Promise<{ jobs: Doc<"jobs">[]; truncated: boolean }> {
  const rows = await ctx.db
    .query("jobs")
    .withIndex("by_company_start", (q) => q.eq("companyId", ctx.companyId).gte("startsAt", from).lt("startsAt", to))
    .take(cap + 1);
  return { jobs: rows.slice(0, cap), truncated: rows.length > cap };
}

/** How many visits in the range are short of an accepted cleaner, without naming anyone. */
export async function unfilledBetween(ctx: Ctx, from: number, to: number): Promise<{ unfilled: number; unfilledWithinDay: number; awaiting: number; truncated: boolean; asOf: number }> {
  const { jobs, truncated } = await jobsIn(ctx, from, to, VISIT_SCAN);
  const assignments = await liveAssignments(ctx, from, to);
  let unfilled = 0;
  let awaiting = 0;
  let unfilledWithinDay = 0;
  const day = from + DAY;
  for (const job of jobs) {
    if (job.status === "cancelled" || job.status === "completed") continue;
    const { state } = stateOf(job, assignments.get(job._id) ?? []);
    if (state === "needs_coverage" || state === "partly_staffed") {
      unfilled += 1;
      if (job.startsAt < day) unfilledWithinDay += 1;
    }
    if (state === "awaiting_acceptance") awaiting += 1;
  }
  return { unfilled, unfilledWithinDay, awaiting, truncated, asOf: from };
}
