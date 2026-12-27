/**
 * Running a building: who works there, whether a shift is covered, and what the site asks for.
 *
 * The site's team is a preference. Dispatch asks its people first and applies every check it applies to anyone. An offer
 * that is out is not coverage: a shift is covered when every place is accepted.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { localParts } from "../availability";
import { staffing } from "../dispatch/crew";
import { arrivalWords, lengthWords } from "../dispatch/sms";
import { addLocalDays, startOfDate, startOfLocalDay } from "../time";

type Ctx = QueryCtx | MutationCtx;
export type Facility = Doc<"facilities">;

const MINUTE = 60_000;
const DAY = 86_400_000;
export const DEFAULT_ALERT_HOURS = 4;

export const facilityOf = (ctx: Ctx, companyId: Id<"companies">, propertyId: Id<"properties">): Promise<Facility | null> =>
  ctx.db
    .query("facilities")
    .withIndex("by_company_property", (q) => q.eq("companyId", companyId).eq("propertyId", propertyId))
    .first();

/** The recurring plan a visit came from, if any. */
export async function planOfJob(ctx: Ctx, job: Pick<Doc<"jobs">, "_id" | "companyId">): Promise<Id<"recurringPlans"> | null> {
  const visit = await ctx.db
    .query("planVisits")
    .withIndex("by_company_job", (q) => q.eq("companyId", job.companyId).eq("jobId", job._id))
    .first();
  return visit?.planId ?? null;
}

/** The team for a plan's shifts, or the building's own when that plan has none. */
export function teamFor(facility: Pick<Facility, "teams">, planId: Id<"recurringPlans"> | null): Facility["teams"][number] | null {
  return (planId ? facility.teams.find((team) => team.planId === planId) : undefined) ?? facility.teams.find((team) => team.planId === undefined) ?? null;
}

/** The people on a team now: a permanent crew's current members count as regulars. */
export async function teamPeople(ctx: Ctx, companyId: Id<"companies">, team: Facility["teams"][number] | null): Promise<{ regular: Id<"cleaners">[]; backup: Id<"cleaners">[] }> {
  if (!team) return { regular: [], backup: [] };
  const crew = team.crewId ? await ctx.db.get(team.crewId) : null;
  const members =
    crew && crew.companyId === companyId && crew.status === "active"
      ? await ctx.db
          .query("crewMemberships")
          .withIndex("by_company_crew", (q) => q.eq("companyId", companyId).eq("crewId", crew._id))
          .take(200)
      : [];
  const regular = [...new Set([...members.filter((row) => row.to === undefined).sort((a, b) => Number(b.role === "lead") - Number(a.role === "lead")).map((row) => row.cleanerId), ...team.regularIds])];
  return { regular, backup: team.backupIds.filter((id) => !regular.includes(id)) };
}

/** What a building adds to a visit's staffing: who to ask first, and the skills it needs. Null for any other property. */
export async function siteStaffing(ctx: Ctx, job: Doc<"jobs">): Promise<{ regular: string[]; backup: string[]; skills: string[] } | null> {
  const facility = await facilityOf(ctx, job.companyId, job.propertyId);
  if (!facility) return null;
  const team = facility.teams.some((row) => row.planId) ? teamFor(facility, await planOfJob(ctx, job)) : teamFor(facility, null);
  return { ...(await teamPeople(ctx, job.companyId, team)), skills: facility.requiredSkills };
}

/** The closure a calendar date falls in. */
export const closedOn = (facility: Pick<Facility, "closures"> | null, date: string) => facility?.closures.find((row) => row.from <= date && date <= row.to) ?? null;

/** The closure any part of a shift runs into, on the site's clock. */
export function closureDuring(facility: Pick<Facility, "closures"> | null, span: { startsAt: number; endsAt: number }, timezone: string) {
  if (!facility) return null;
  return facility.closures.find((row) => span.startsAt < addLocalDays(startOfDate(row.to, timezone), 1, timezone) && span.endsAt > startOfDate(row.from, timezone)) ?? null;
}

const minuteOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/**
 * Why a shift is outside the hours the client allows, or null. A window whose end is not after its start runs overnight,
 * and its day is the day it starts. Shown, never enforced: the client may have agreed to it.
 */
export function outsideHours(details: Doc<"properties">["details"], span: { startsAt: number; endsAt: number }, timezone: string): string | null {
  const start = localParts(span.startsAt, timezone);
  const window = details?.serviceWindow;
  const days = details?.serviceDays?.length ? details.serviceDays : null;
  const offered = (weekday: number) => !days || days.includes(weekday);
  if (!window) return offered(start.weekday) ? null : "It starts on a day the client doesn't allow.";
  const [from, to] = [minuteOf(window.from), minuteOf(window.to)];
  // A shift after midnight may belong to the window that opened the evening before.
  for (const back of [0, 1]) {
    const opened = back ? addLocalDays(startOfLocalDay(span.startsAt, timezone), -1, timezone) : startOfLocalDay(span.startsAt, timezone);
    if (!offered(localParts(opened, timezone).weekday)) continue;
    const at = (day: number, minute: number) => clockInstant(day, minute, timezone);
    const closes = to > from ? at(opened, to) : at(addLocalDays(opened, 1, timezone), to);
    if (span.startsAt >= at(opened, from) && span.endsAt <= closes) return null;
  }
  return offered(start.weekday) ? "It runs outside the hours the client allows." : "It starts on a day the client doesn't allow.";
}

/** The instant a local day's clock reads `minute`. On a day the clocks change this is not midnight plus the minutes. */
function clockInstant(dayStart: number, minute: number, timezone: string): number {
  const guess = dayStart + minute * MINUTE;
  let off = localParts(guess, timezone).minute - minute;
  if (off > 720) off -= 1440;
  if (off < -720) off += 1440;
  return guess - off * MINUTE;
}

// ── Where one place on a shift stands ───────────────────────────────────────────────────────────────

/** Each is a recorded fact of its own. "Inspected" is about the visit, so it is read separately. */
export type PlaceStage = "offered" | "accepted" | "clocked_in" | "completed";
export function placeStage(row: Pick<Doc<"assignments">, "status" | "checkIn" | "completion">): PlaceStage | null {
  if (row.status === "offered") return "offered";
  if (row.status !== "accepted") return null;
  return row.completion ? "completed" : row.checkIn ? "clocked_in" : "accepted";
}

export type ShiftCover = "covered" | "short" | "uncovered";
export function shiftCover(job: Pick<Doc<"jobs">, "requiredCrew">, assignments: Pick<Doc<"assignments">, "status">[]): { cover: ShiftCover; required: number; accepted: number; offersOut: number; open: number } {
  const { state, ...counts } = staffing(job, assignments);
  return { ...counts, cover: state === "full" ? "covered" : state === "partial" ? "short" : "uncovered" };
}

// ── Hours in a week ─────────────────────────────────────────────────────────────────────────

/** The company's week (Sunday to Saturday, on its clock) an instant is in. */
export function weekOf(at: number, timezone: string): { from: number; to: number } {
  const day = startOfLocalDay(at, timezone);
  const from = addLocalDays(day, -localParts(day, timezone).weekday, timezone);
  return { from, to: addLocalDays(from, 7, timezone) };
}

/**
 * Minutes a cleaner has in the week of `around`: recorded time for shifts they have clocked out of, booked time for the
 * rest. A shift counts in the week it starts. It is a planning number: not payroll, and not a finding about overtime.
 */
export async function weekMinutes(ctx: Ctx, company: Pick<Doc<"companies">, "_id" | "timezone">, cleanerId: Id<"cleaners">, around: number, exceptJob?: Id<"jobs">): Promise<number> {
  const week = weekOf(around, company.timezone);
  const rows = await ctx.db
    .query("assignments")
    .withIndex("by_company_cleaner_status_start", (q) => q.eq("companyId", company._id).eq("cleanerId", cleanerId).eq("status", "accepted").gte("jobStartsAt", week.from - DAY).lt("jobStartsAt", week.to + DAY))
    .take(200);
  let minutes = 0;
  for (const row of rows) {
    if (row.jobId === exceptJob) continue;
    const job = await ctx.db.get(row.jobId);
    if (!job || job.status === "cancelled" || job.startsAt < week.from || job.startsAt >= week.to) continue;
    const entries = await ctx.db
      .query("timeEntries")
      .withIndex("by_company_assignment", (q) => q.eq("companyId", company._id).eq("assignmentId", row._id))
      .take(50);
    const worked = entries.filter((entry) => entry.kind === "work");
    const done = worked.length > 0 && entries.every((entry) => entry.endedAt !== undefined);
    minutes += done ? entries.reduce((sum, entry) => sum + (entry.kind === "work" ? 1 : -1) * Math.max(0, entry.endedAt! - entry.startedAt), 0) / MINUTE : (job.endsAt - job.startsAt) / MINUTE;
  }
  return Math.max(0, Math.round(minutes));
}

/** A warning when a shift would take someone past the hours the Owner wants to hear about. Null at or under it, or when it is off. */
export function hoursWarning(minutes: number, markHours: number): string | null {
  if (markHours <= 0 || minutes <= markHours * 60) return null;
  return `${Math.round(minutes / 6) / 10} hours booked or worked that week, over your ${markHours}-hour mark`;
}

/** The clock a building runs on. */
export const siteTimezone = (property: Pick<Doc<"properties">, "timezone"> | null, company: Pick<Doc<"companies">, "timezone">) => property?.timezone ?? company.timezone;

/**
 * The company as a text to a cleaner about this job should read it: on the building's clock, and naming it, when that is
 * not the company's own. Anywhere else nothing changes.
 */
export async function atSiteClock<C extends Pick<Doc<"companies">, "timezone">>(ctx: Ctx, company: C, job: Pick<Doc<"jobs">, "propertyId" | "startsAt">): Promise<C & { zone?: string }> {
  const zone = (await ctx.db.get(job.propertyId))?.timezone;
  if (!zone || zone === company.timezone) return company;
  return { ...company, timezone: zone, zone: new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "short" }).formatToParts(new Date(job.startsAt)).find((part) => part.type === "timeZoneName")?.value ?? zone };
}

/** When a cleaner arrives and how long the shift is, on the building's clock (see atSiteClock). */
export async function shiftWords(ctx: Ctx, company: Pick<Doc<"companies">, "timezone">, job: Doc<"jobs">): Promise<{ when: string; duration: string }> {
  const at = await atSiteClock(ctx, company, job);
  return { when: `${arrivalWords(job, at.timezone)}${at.zone ? ` ${at.zone}` : ""}`, duration: lengthWords(job, at.timezone) };
}
