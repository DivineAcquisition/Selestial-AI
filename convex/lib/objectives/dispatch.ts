/**
 * Dispatch objective: "keep at least P% of visits covered H hours ahead" (a standard). Each visit is checked once,
 * at its checkpoint (start − H): covered means every required place has an accepted cleaner (lib/dispatch/crew.ts
 * coverageOf); an offer that is out earns nothing. The result recorded at the checkpoint stands, even if the visit is
 * cancelled or moved later (owner decision D13); a moved visit still ahead gets its own check at its new time. Visits
 * booked inside the H hours are kept out of the percentage and shown as booked late (D14). The level is the share of
 * covered checks over the last 7 days (D12). Uncovered visits inside the window now are shown separately, so a late
 * recovery never erases an earlier miss.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { coverageOf } from "../dispatch/crew";
import { jobAssignments } from "../dispatch/facts";
import { liveAssignmentsOf, VISIT_SCAN } from "../overview/visits";

export const DISPATCH_KIND = "dispatch.coverage";
export const DISPATCH_METRIC = { key: "coverage_ahead", version: "coverage-ahead-2026-12-12", unit: "%" } as const;
export const WINDOW_DAYS = 7;
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
/** Fewer checks than this in the window: too few visits to judge the level. */
export const MIN_CHECKS = 5;

export const DISPATCH_ACTIONS = ["dispatch.request_acceptance", "dispatch.send_replacement_offer", "dispatch.run_backup_coverage", "dispatch.broadcast_offer", "dispatch.send_reminder"] as const;
export const DISPATCH_WITH_YOU = ["Reassigning a confirmed visit, declaring a no-show and any pay change.", "Opening a hiring role if a staffing request comes to you."];

type Ctx = QueryCtx | MutationCtx;

export type Check = { jobId: string; startsAt: number; checkpoint: number; covered: boolean; late: boolean };

/** The percentage over the checks in the window, or null when there are too few to judge. */
export function levelOf(checks: Pick<Check, "covered" | "late">[]): { covered: number; eligible: number; late: number; level: number | null } {
  const eligible = checks.filter((check) => !check.late);
  const covered = eligible.filter((check) => check.covered).length;
  const late = checks.length - eligible.length;
  return { covered, eligible: eligible.length, late, level: eligible.length ? Math.floor((covered / eligible.length) * 1000) / 10 : null };
}

/** How a standard is doing: too few visits to say, at or above target, within two points, or below. */
export function standardHealth(level: number | null, eligible: number, target: number): "insufficient_data" | "on_track" | "at_risk" | "behind" {
  if (level === null || eligible < MIN_CHECKS) return "insufficient_data";
  if (level >= target) return "on_track";
  if (level >= target - 2) return "at_risk";
  return "behind";
}

/** Visits whose checkpoint fell in (from, to], with whether each is covered now (read at its checkpoint). */
export async function checksBetween(ctx: Ctx, companyId: Id<"companies">, leadHours: number, from: number, to: number): Promise<{ checks: Check[]; truncated: boolean }> {
  const lead = leadHours * HOUR;
  const jobs = await ctx.db
    .query("jobs")
    .withIndex("by_company_start", (q) => q.eq("companyId", companyId).gt("startsAt", from + lead).lte("startsAt", to + lead))
    .take(501);
  const checks: Check[] = [];
  for (const job of jobs.slice(0, 500)) {
    // Cancelled before its checkpoint: it never needed covering.
    if (job.status === "cancelled") continue;
    const checkpoint = job.startsAt - lead;
    const late = job._creationTime > checkpoint;
    const covered = coverageOf(await jobAssignments(ctx, job), job) === "covered";
    checks.push({ jobId: job._id, startsAt: job.startsAt, checkpoint, covered, late });
  }
  return { checks, truncated: jobs.length > 500 };
}

/** Visits ahead that are inside the lead window now and not covered, and how many of those have no offer out. */
export async function uncoveredSoon(ctx: Ctx, companyId: Id<"companies">, leadHours: number, now: number): Promise<{ uncovered: Doc<"jobs">[]; noOffer: Doc<"jobs">[] }> {
  const jobs = await ctx.db
    .query("jobs")
    .withIndex("by_company_status_start", (q) => q.eq("companyId", companyId).eq("status", "scheduled").gt("startsAt", now).lte("startsAt", now + leadHours * HOUR))
    .take(300);
  const uncovered: Doc<"jobs">[] = [];
  const noOffer: Doc<"jobs">[] = [];
  for (const job of jobs) {
    const state = coverageOf(await jobAssignments(ctx, job), job);
    if (state === "covered") continue;
    uncovered.push(job);
    if (state === "uncovered") noOffer.push(job);
  }
  return { uncovered, noOffer };
}

/** The next checkpoint after `now` among scheduled visits, for an exact check at that moment. */
export async function nextCheckpoint(ctx: Ctx, companyId: Id<"companies">, leadHours: number, now: number): Promise<number | null> {
  const lead = leadHours * HOUR;
  const next = await ctx.db
    .query("jobs")
    .withIndex("by_company_status_start", (q) => q.eq("companyId", companyId).eq("status", "scheduled").gt("startsAt", now + lead))
    .first();
  return next ? next.startsAt - lead : null;
}

/** Upcoming week, for the plan card: visits, covered, offered, uncovered. */
export async function weekAhead(ctx: Ctx, companyId: Id<"companies">, now: number) {
  const jobs = await ctx.db
    .query("jobs")
    .withIndex("by_company_status_start", (q) => q.eq("companyId", companyId).eq("status", "scheduled").gt("startsAt", now).lte("startsAt", now + WINDOW_DAYS * DAY))
    .take(VISIT_SCAN);
  const live = await liveAssignmentsOf({ ...ctx, companyId } as QueryCtx & { companyId: Id<"companies"> }, jobs);
  let covered = 0;
  let offered = 0;
  for (const job of jobs) {
    const state = coverageOf(live.get(job._id) ?? [], job);
    if (state === "covered") covered += 1;
    else if (state === "offered") offered += 1;
  }
  return { visits: jobs.length, covered, offered, uncovered: jobs.length - covered - offered };
}

/** An open capacity shortage Dispatch already found, with the staffing request it led to (never a second one). */
export async function openShortage(ctx: Ctx, companyId: Id<"companies">) {
  const open = await ctx.db
    .query("situations")
    .withIndex("by_company_status_seen", (q) => q.eq("companyId", companyId).eq("status", "open"))
    .order("desc")
    .take(50);
  return open.find((row) => row.kind === "capacity_shortfall") ?? null;
}
