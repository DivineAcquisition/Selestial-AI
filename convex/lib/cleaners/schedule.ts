/**
 * A cleaner's time as the record knows it: the jobs they hold (from Dispatch's assignments), the time away
 * and date exceptions they gave, and their weekly pattern. Read here, decided in attention.ts and in
 * Dispatch's own eligibility rules.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { localParts, type Span } from "../availability";
import { addLocalDays, atLocalMinute, clock, dayName, startOfDate, startOfLocalDay } from "../time";
import { conflictsOf, type Absence, type Commitment } from "./attention";

type Ctx = QueryCtx | MutationCtx;

const DAY = 24 * 60 * 60 * 1000;
/**
 * A bound on the company-wide read, far past any company's visits in the windows it is read for (three weeks at
 * most), and well inside what one read may take. One cleaner's work is read by cleanerCommitments instead.
 */
const COMPANY_JOBS_LIMIT = 4000;

export function jobLabel(job: Pick<Doc<"jobs">, "serviceType" | "startsAt">, customer: string | null, timezone: string): string {
  return `${job.serviceType} for ${customer ?? "a customer"}, ${dayName(job.startsAt, timezone)} ${clock(job.startsAt, timezone)}`;
}

/**
 * Live jobs from `from` to `to`, and every offered or accepted assignment on them, by cleaner. `names: false`
 * labels a job without the customer's name, for someone outside the company or a caller that shows no labels;
 * `names: "later"` leaves the name out for now so the caller names only the commitments it shows
 * (nameCommitments): looking up every held visit's customer took most of a second at a larger company.
 *
 * Read in a handful of calls whatever the company's size (docs/launch/capacity.md): the visits in the window in
 * one range, the company's live offers and visits by their kept start in one range per status (a little either
 * side, checked against the job itself), and a customer's name only for a visit someone holds. Reading the
 * assignments visit by visit reached the backend's per-call read limit at about 2,000 visits in the window.
 * A reschedule ends every live assignment and offers again at the new time, so the kept start follows the job.
 */
export async function commitmentsBetween(ctx: Ctx, company: Doc<"companies">, from: number, to: number, names: boolean | "later" = true): Promise<Map<string, Commitment[]>> {
  const customers = new Map<string, string | null>();
  const out = new Map<string, Commitment[]>();
  // Every visit in the window, not the first 1,000: at a busy company a cleaner's later visits fell past them and
  // read as free time (platform review P2-066).
  const window = await ctx.db
    .query("jobs")
    .withIndex("by_company_start", (q) => q.eq("companyId", company._id).gte("startsAt", from).lt("startsAt", to))
    .take(COMPANY_JOBS_LIMIT + 1);
  const complete = window.length <= COMPANY_JOBS_LIMIT;
  const jobs = new Map<string, Doc<"jobs">>(window.slice(0, COMPANY_JOBS_LIMIT).map((job) => [job._id, job]));
  for (const status of ["offered", "accepted"] as const) {
    const near = await ctx.db
      .query("assignments")
      .withIndex("by_company_status_start", (q) => q.eq("companyId", company._id).eq("status", status).gte("jobStartsAt", from - DAY).lt("jobStartsAt", to + DAY))
      .take(COMPANY_JOBS_LIMIT);
    // Offers kept from before the start was recorded on them.
    const unknown = await ctx.db
      .query("assignments")
      .withIndex("by_company_status_start", (q) => q.eq("companyId", company._id).eq("status", status).eq("jobStartsAt", undefined))
      .take(500);
    for (const row of [...near, ...unknown]) {
      // A job outside the window read is outside the window, unless the window was too big to read whole.
      const job = jobs.get(row.jobId) ?? (complete ? null : await ctx.db.get(row.jobId));
      if (!job || job.companyId !== company._id || job.status === "cancelled" || job.startsAt < from || job.startsAt >= to) continue;
      if (names === true && !customers.has(job.customerId)) customers.set(job.customerId, (await ctx.db.get(job.customerId))?.name ?? null);
      // Formatting a day and time costs real time at this volume: a label left for later is made when it is named.
      const label = names === "later" ? "" : jobLabel(job, customers.get(job.customerId) ?? null, company.timezone);
      const list = out.get(row.cleanerId) ?? [];
      list.push({ jobId: job._id, assignmentId: row._id, startsAt: job.startsAt, endsAt: job.endsAt, label, status, ...(names === "later" ? { unnamed: { customerId: job.customerId, serviceType: job.serviceType } } : {}) });
      out.set(row.cleanerId, list);
    }
  }
  return out;
}

/**
 * The most customers one call names. Past it a label says "a customer" rather than the read running out of time
 * (docs/launch/capacity.md); it is reached only when hundreds of cleaners each have a conflict at once.
 */
export const NAMING_LIMIT = 600;

/** Reads many customers' names together, for nameCommitments to use. */
export async function nameClients(ctx: Ctx, ids: Iterable<string>, cache: Map<string, string | null>): Promise<void> {
  const missing = [...new Set(ids)].filter((id) => !cache.has(id)).slice(0, Math.max(0, NAMING_LIMIT - cache.size));
  const found = await Promise.all(missing.map((id) => ctx.db.get(id as Id<"customers">)));
  missing.forEach((id, i) => cache.set(id, found[i]?.name ?? null));
}

/** Puts the customer's name into labels left unnamed by commitmentsBetween(…, "later"), reading each customer once. */
export async function nameCommitments(ctx: Ctx, company: Doc<"companies">, list: Commitment[], cache: Map<string, string | null>): Promise<void> {
  for (const row of list) {
    if (!row.unnamed) continue;
    const { customerId, serviceType } = row.unnamed;
    if (!cache.has(customerId) && cache.size < NAMING_LIMIT) cache.set(customerId, (await ctx.db.get(customerId as Id<"customers">))?.name ?? null);
    row.label = jobLabel({ serviceType, startsAt: row.startsAt }, cache.get(customerId) ?? null, company.timezone);
    delete row.unnamed;
  }
}

/**
 * One cleaner's offered and accepted work on live jobs starting from `from` to `to`, read from that cleaner's own
 * assignments by the job's start, so how busy the rest of the company is never hides it (platform review P2-066: the
 * company's first 1,000 visits were read, whoever did them). Rows from before the start was kept are read too.
 */
export async function cleanerCommitments(ctx: Ctx, company: Doc<"companies">, cleanerId: Id<"cleaners">, from: number, to: number, clientNames = true): Promise<Commitment[]> {
  const customers = new Map<string, string | null>();
  const out: Commitment[] = [];
  for (const status of ["offered", "accepted"] as const) {
    // A little either side: the start kept on the offer is checked against the job itself below.
    const near = await ctx.db
      .query("assignments")
      .withIndex("by_company_cleaner_status_start", (q) => q.eq("companyId", company._id).eq("cleanerId", cleanerId).eq("status", status).gte("jobStartsAt", from - DAY).lt("jobStartsAt", to + DAY))
      .take(2000);
    const unknown = await ctx.db
      .query("assignments")
      .withIndex("by_company_cleaner_status_start", (q) => q.eq("companyId", company._id).eq("cleanerId", cleanerId).eq("status", status).eq("jobStartsAt", undefined))
      .take(500);
    for (const row of [...near, ...unknown]) {
      const job = await ctx.db.get(row.jobId);
      if (!job || job.companyId !== company._id || job.status === "cancelled" || job.startsAt < from || job.startsAt >= to) continue;
      if (!customers.has(job.customerId)) customers.set(job.customerId, (await ctx.db.get(job.customerId))?.name ?? null);
      out.push({ jobId: job._id, assignmentId: row._id, startsAt: job.startsAt, endsAt: job.endsAt, label: jobLabel(job, clientNames ? (customers.get(job.customerId) ?? null) : null, company.timezone), status: row.status as "offered" | "accepted" });
    }
  }
  return out.sort((a, b) => a.startsAt - b.startsAt);
}

/** One local day's span on the company's clock, from a YYYY-MM-DD date. */
export function daySpan(date: string, timezone: string): Span {
  const start = startOfDate(date, timezone);
  return { startsAt: start, endsAt: addLocalDays(start, 1, timezone) };
}

/** An exception's span: the whole day, or the minutes it names. */
export function exceptionSpan(row: Pick<Doc<"availabilityExceptions">, "date" | "startMinute" | "endMinute">, timezone: string): Span {
  const day = daySpan(row.date, timezone);
  if (row.startMinute === undefined || row.endMinute === undefined) return day;
  // On the clock, so 9 to 12 is 9 to 12 on the day the clocks change too (platform review P2-026).
  return { startsAt: atLocalMinute(day.startsAt, row.startMinute, timezone), endsAt: atLocalMinute(day.startsAt, row.endMinute, timezone) };
}

export type TimeFacts = { absences: Absence[]; extraAvailable: Span[] };

/** Time away and date exceptions from `from` onward, for every cleaner in the company. */
export async function companyTime(ctx: Ctx, company: Doc<"companies">, from: number): Promise<Map<string, TimeFacts>> {
  const out = new Map<string, TimeFacts>();
  const get = (id: string) => {
    const found = out.get(id) ?? { absences: [], extraAvailable: [] };
    out.set(id, found);
    return found;
  };
  // Read by time from `from` on, so the nearest time away comes first. Read by cleaner, the company's first 5,000 rows of
  // all time were taken, and a cleaner away this week showed as free once enough had been recorded (platform review P2-080).
  const off = await ctx.db
    .query("timeOff")
    .withIndex("by_company_end", (q) => q.eq("companyId", company._id).gt("endsAt", from))
    .take(5000);
  for (const row of off) get(row.cleanerId).absences.push({ kind: "time_off", span: { startsAt: row.startsAt, endsAt: row.endsAt }, note: row.note });
  const fromDay = localParts(from, company.timezone).day;
  const exceptions = await ctx.db
    .query("availabilityExceptions")
    .withIndex("by_company_date", (q) => q.eq("companyId", company._id).gte("date", fromDay))
    .take(5000);
  for (const row of exceptions) {
    if (row.date < fromDay) continue;
    const span = exceptionSpan(row, company.timezone);
    if (row.kind === "unavailable") get(row.cleanerId).absences.push({ kind: "exception", span, note: row.note });
    else get(row.cleanerId).extraAvailable.push(span);
  }
  return out;
}

export async function cleanerTime(ctx: Ctx, company: Doc<"companies">, cleanerId: Id<"cleaners">, from: number): Promise<TimeFacts & { timeOff: Doc<"timeOff">[]; exceptions: Doc<"availabilityExceptions">[] }> {
  const timeOff = await ctx.db
    .query("timeOff")
    .withIndex("by_company_cleaner_end", (q) => q.eq("companyId", company._id).eq("cleanerId", cleanerId).gt("endsAt", from))
    .take(200);
  const fromDay = localParts(from, company.timezone).day;
  const exceptions = await ctx.db
    .query("availabilityExceptions")
    .withIndex("by_company_cleaner_date", (q) => q.eq("companyId", company._id).eq("cleanerId", cleanerId).gte("date", fromDay))
    .take(200);
  return {
    timeOff,
    exceptions,
    absences: [
      ...timeOff.map((row) => ({ kind: "time_off" as const, span: { startsAt: row.startsAt, endsAt: row.endsAt }, note: row.note })),
      ...exceptions.filter((row) => row.kind === "unavailable").map((row) => ({ kind: "exception" as const, span: exceptionSpan(row, company.timezone), note: row.note })),
    ],
    extraAvailable: exceptions.filter((row) => row.kind === "available").map((row) => exceptionSpan(row, company.timezone)),
  };
}

/**
 * Booked and offered work in the next 60 days that clashes with this cleaner's time as it stands now, in
 * words for a task or a reply. A clash is reported, never resolved here: a person keeps or covers the job.
 */
export async function currentClashes(ctx: Ctx, company: Doc<"companies">, cleanerId: Id<"cleaners">, clientNames = true): Promise<string[]> {
  const tz = company.timezone;
  const now = Date.now();
  const today = startOfLocalDay(now, tz);
  const commitments = (await cleanerCommitments(ctx, company, cleanerId, today, addLocalDays(today, 60, tz), clientNames)).filter((row) => row.endsAt > now);
  if (commitments.length === 0) return [];
  const time = await cleanerTime(ctx, company, cleanerId, today);
  const windows = (
    await ctx.db
      .query("availabilityWindows")
      .withIndex("by_company_cleaner", (q) => q.eq("companyId", company._id).eq("cleanerId", cleanerId))
      .take(100)
  ).map((row) => ({ weekday: row.weekday, startMinute: row.startMinute, endMinute: row.endMinute }));
  return conflictsOf({ commitments, absences: time.absences, windows, extraAvailable: time.extraAvailable, timezone: tz }).map((row) => `${row.commitment.label} ${row.reason}`);
}
