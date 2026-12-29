/**
 * Whether a recurring visit can be staffed, date by date: every occurrence is checked on its own with the same hard rules
 * an offer passes (eligibility.ts `assess`), so "every Friday for eight weeks" is eight answers and never one guess.
 *
 *   Dates      the cadence's own calendar dates at the site's clock time, daylight saving included
 *   Who        cleaners ready for work with their requirements met at that date, the skills, the area, their weekly hours
 *              and date changes, time away, the Calendar's and Jobber's time, and no visit within the travel time
 *   Taken      crew other visits still need at the same time, where one of these cleaners could go, and customers' live holds are
 *              taken away first
 *   Not known  a date whose records could not be read whole, or with nobody's hours on file, is "unverified", never "free"
 *
 * It is what the records say at one moment. Nothing is held, offered or booked, and a cleaner who is free has not accepted
 * anything: the caller says so. `fingerprint` changes when anything under the answer changes, so it can be checked again
 * before the answer is used.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { Check } from "../../agents/collab/schema";
import type { Span } from "../availability";
import { stableHash } from "../chat/fields";
import { companyFacts, readinessOf } from "../cleaners/records";
import { exceptionSpan } from "../cleaners/schedule";
import { closedOn, facilityOf, siteTimezone } from "../commercial/facilities";
import { cleanerJobberSpans, jobberVisitsAround } from "../jobber/busy";
import { cadenceDates, addDays, localInstant, weekdayOf } from "../sales/cadence";
import { businessSettingsOf, normalizePostalCode } from "../settings/business";
import { ACTIVE_ASSIGNMENT } from "../statuses";
import { clock, dayName } from "../time";
import { localParts, overlaps } from "../availability";
import { assess, DISPATCH_RULES, type CleanerFacts, type JobFacts } from "./eligibility";
import { calendarEventsAround, cleanerEvents } from "./facts";
import { forVisit } from "./residential";
import { dispatchSettings } from "./settings";

type Ctx = QueryCtx | MutationCtx;
export type CoverageAsk = Check["ask"];
export type CoverageOption = Check["options"][number];
export type CoverageDate = CoverageOption["dates"][number];

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** Occurrences times weekdays in one check, and ready cleaners read: both far inside what one transaction may read. */
export const MAX_VISITS = 16;
export const MAX_WEEKDAYS = 3;
const MAX_CLEANERS = 60;
/**
 * Visits read around one date, and in the whole check: a few hundred a day for a few dates, fewer when many dates are asked. A
 * date with more than that is said to be not confirmed. (At 60, a company with ninety visits a day never got an answer.)
 */
const VISITS_PER_DATE = 400;
const VISITS_PER_CHECK = 4000;
const LEAST_PER_DATE = 60;
const HOLDS_PER_DATE = 60;

export const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

/** Pay is worked out when an offer is made; who can come is asked here. */
const RULES = { ...DISPATCH_RULES, pay: false };

type Around = { held: Map<string, Span[]>; promised: number; cut: boolean };

/**
 * The visits and holds near one occurrence: who is on them, and the crew they still need. `mayGo`: whether anyone who could do
 * the visit asked about could also do this one. If nobody could, whoever goes there is not taken from here.
 */
async function around(ctx: Ctx, company: Doc<"companies">, span: Span, bufferMinutes: number, now: number, most: number, mayGo: (postalCode: string, skills: readonly string[]) => boolean): Promise<Around> {
  const buffer = bufferMinutes * MINUTE;
  const padded = { startsAt: span.startsAt - buffer, endsAt: span.endsAt + buffer };
  const held = new Map<string, Span[]>();
  let promised = 0;
  let cut = false;
  for (const status of ["scheduled", "in_progress"] as const) {
    // A visit is at most a day long, so one that is still going began within the day before.
    const rows = await ctx.db
      .query("jobs")
      .withIndex("by_company_status_start", (q) => q.eq("companyId", company._id).eq("status", status).gte("startsAt", span.startsAt - DAY).lt("startsAt", padded.endsAt))
      .order("desc")
      .take(most);
    if (rows.length === most) cut = true;
    for (const job of rows) {
      const own = { startsAt: job.startsAt, endsAt: job.endsAt };
      if (!overlaps(own, padded)) continue;
      const assignments = await ctx.db
        .query("assignments")
        .withIndex("by_company_job", (q) => q.eq("companyId", company._id).eq("jobId", job._id))
        .take(30);
      const active = assignments.filter((row) => ACTIVE_ASSIGNMENT.includes(row.status));
      for (const row of active) held.set(row.cleanerId, [...(held.get(row.cleanerId) ?? []), own]);
      const missing = Math.max(0, (job.requiredCrew ?? 1) - active.length);
      if (!missing) continue;
      const property = await ctx.db.get(job.propertyId);
      if (!property || mayGo(normalizePostalCode(property.address.postalCode), job.requiredSkills)) promised += missing;
    }
  }
  const online = await ctx.db
    .query("bookingHolds")
    .withIndex("by_company_status_start", (q) => q.eq("companyId", company._id).eq("status", "held").gte("startsAt", span.startsAt - DAY).lt("startsAt", padded.endsAt))
    .take(HOLDS_PER_DATE);
  const sales = await ctx.db
    .query("capacityHolds")
    .withIndex("by_company_day_status", (q) => q.eq("companyId", company._id).eq("day", localParts(span.startsAt, company.timezone).day).eq("status", "held"))
    .take(HOLDS_PER_DATE);
  if (online.length === HOLDS_PER_DATE || sales.length === HOLDS_PER_DATE) cut = true;
  for (const hold of [...online, ...sales]) if (hold.expiresAt > now && overlaps(hold, padded)) promised += hold.crew;
  return { held, promised, cut };
}

/** The occurrences asked about, one list per weekday, on the site's clock. */
export function occurrences(ask: Pick<CoverageAsk, "startDate" | "weekdays" | "visits" | "minute" | "durationMinutes" | "timezone">): { weekday: number; dates: { date: string; span: Span }[] }[] {
  return ask.weekdays.slice(0, MAX_WEEKDAYS).map((weekday) => ({
    weekday,
    dates: cadenceDates({ kind: "weekly", weekdays: [weekday] }, ask.startDate, ask.startDate, addDays(ask.startDate, 7 * (ask.visits + 1)), Math.min(ask.visits, MAX_VISITS)).map((date) => {
      const startsAt = localInstant(date, ask.minute, ask.timezone);
      return { date, span: { startsAt, endsAt: startsAt + ask.durationMinutes * MINUTE } };
    }),
  }));
}

export async function recurringCoverage(ctx: Ctx, company: Doc<"companies">, ask: CoverageAsk, now = Date.now()): Promise<Check> {
  const byDay = occurrences(ask);
  const all = byDay.flatMap((row) => row.dates.map((date) => date.span));
  const empty: Check = { kind: "recurring_coverage", ask, options: [], fingerprint: stableHash([]), checkedAt: now };
  if (!all.length) return empty;
  const from = Math.min(...all.map((span) => span.startsAt));
  const to = Math.max(...all.map((span) => span.endsAt));

  const facts = await companyFacts(ctx, company);
  const ready = await ctx.db
    .query("cleaners")
    .withIndex("by_company_status", (q) => q.eq("companyId", company._id).eq("status", "ready"))
    .take(MAX_CLEANERS * 5);
  const postal = normalizePostalCode(ask.postalCode);
  // Only the people who could ever do this visit are read further: the rest fail the same fixed rule on every date.
  const able = ready.filter((row) => ask.skills.every((skill) => row.skills.includes(skill)) && row.serviceAreas.map(normalizePostalCode).includes(postal));
  const cleaners = able.slice(0, MAX_CLEANERS);
  const events = await calendarEventsAround(ctx, { companyId: company._id, startsAt: from, endsAt: to });
  const jobber = await jobberVisitsAround(ctx, company._id, from, to);
  const avoided = new Set(
    ask.customerId
      ? (
          await ctx.db
            .query("approvalRules")
            .withIndex("by_company_customer", (q) => q.eq("companyId", company._id).eq("customerId", ask.customerId!))
            .take(200)
        )
          .filter((row) => row.kind === "avoid_cleaner_for_customer")
          .map((row) => row.cleanerId as string)
      : [],
  );
  const base = new Map<string, Omit<CleanerFacts, "held" | "blockers">>();
  for (const cleaner of cleaners) {
    const timeOff = await ctx.db
      .query("timeOff")
      .withIndex("by_company_cleaner_end", (q) => q.eq("companyId", company._id).eq("cleanerId", cleaner._id).gt("endsAt", from))
      .take(100);
    const exceptions = await ctx.db
      .query("availabilityExceptions")
      .withIndex("by_company_cleaner_date", (q) => q.eq("companyId", company._id).eq("cleanerId", cleaner._id).gte("date", localParts(from, company.timezone).day).lte("date", localParts(to, company.timezone).day))
      .take(100);
    base.set(cleaner._id, {
      id: cleaner._id,
      name: cleaner.name,
      status: cleaner.status,
      skills: cleaner.skills,
      serviceAreas: [postal],
      windows: (facts.windows.get(cleaner._id) ?? []).map((row) => ({ weekday: row.weekday, startMinute: row.startMinute, endMinute: row.endMinute })),
      timeOff: timeOff.map((row) => ({ startsAt: row.startsAt, endsAt: row.endsAt })),
      events: [...cleanerEvents(events, cleaner._id), ...cleanerJobberSpans(jobber.visits, cleaner._id)],
      exceptionsOff: exceptions.filter((row) => row.kind === "unavailable").map((row) => exceptionSpan(row, company.timezone)),
      extraAvailable: exceptions.filter((row) => row.kind === "available").map((row) => exceptionSpan(row, company.timezone)),
      endedForJob: null,
      avoidedForCustomer: avoided.has(cleaner._id),
      priorVisitsForCustomer: 0,
      pay: { ok: false, code: "no_pay_set", reason: "" },
    });
  }

  const settings = businessSettingsOf(company);
  // The rules this visit would be offered under: a home may have its own (residential.ts), with its own travel time.
  const buffer = dispatchSettings(ask.propertyId ? await forVisit(ctx, company, { propertyId: ask.propertyId }) : company).travelBufferMinutes;
  const facility = ask.propertyId ? await facilityOf(ctx, company._id, ask.propertyId) : null;
  const preferred = new Set((ask.preferredCleanerIds ?? []).map(String));
  const nobodySaid = !cleaners.some((row) => (facts.windows.get(row._id) ?? []).length > 0);
  // Someone the team read left out could be free, so a short date there is not known to be short.
  const teamCut = able.length > cleaners.length || ready.length === MAX_CLEANERS * 5;

  const areas = able.map((row) => ({ skills: row.skills, areas: new Set(row.serviceAreas.map(normalizePostalCode)) }));
  const mayGo = (postalCode: string, skills: readonly string[]) => areas.some((row) => row.areas.has(postalCode) && skills.every((skill) => row.skills.includes(skill)));
  const perDate = Math.min(VISITS_PER_DATE, Math.max(LEAST_PER_DATE, Math.floor(VISITS_PER_CHECK / all.length)));

  const options: CoverageOption[] = [];
  for (const { weekday, dates } of byDay) {
    const out: CoverageDate[] = [];
    const freeOn = new Map<string, number>();
    for (const { date, span } of dates) {
      const row = (state: CoverageDate["state"], why: string, extra: Partial<CoverageDate> = {}): CoverageDate => ({ date, startsAt: span.startsAt, state, free: [], promised: 0, short: state === "covered" ? 0 : ask.crew, why, conflicts: [], ...extra });
      const closure = closedOn(facility, date);
      if (closure) {
        out.push(row("closed", `The site is closed: ${closure.reason}.`));
        continue;
      }
      if (settings.hours.length) {
        const start = localParts(span.startsAt, company.timezone);
        const end = localParts(span.endsAt, company.timezone);
        if (!(start.day === end.day && settings.hours.some((window) => window.weekday === start.weekday && window.startMinute <= start.minute && end.minute <= window.endMinute))) {
          out.push(row("closed", "Outside the company's operating hours."));
          continue;
        }
      }
      if (span.startsAt < now) {
        out.push(row("closed", "This time has already passed."));
        continue;
      }
      const near = await around(ctx, company, span, buffer, now, perDate, mayGo);
      const job: JobFacts = { span, requiredSkills: ask.skills, postalCode: postal, timezone: company.timezone, travelBufferMinutes: buffer };
      const free: { id: string; name: string }[] = [];
      const conflicts: { name: string; reason: string }[] = [];
      for (const cleaner of cleaners) {
        const readiness = readinessOf(cleaner, facts, company, span.startsAt, { name: ask.service ?? "", skills: ask.skills });
        const excluded = assess({ ...base.get(cleaner._id)!, held: near.held.get(cleaner._id) ?? [], blockers: readiness.blockers.map((view) => view.label), notTakingWork: readiness.state === "not_active" && cleaner.subcontractorId ? "works through a company that no longer works with you" : null }, job, RULES);
        if (excluded) conflicts.push({ name: cleaner.name, reason: excluded.reason });
        else free.push({ id: cleaner._id, name: cleaner.name });
      }
      free.sort((a, b) => Number(preferred.has(b.id)) - Number(preferred.has(a.id)) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
      for (const person of free) freeOn.set(person.id, (freeOn.get(person.id) ?? 0) + 1);
      const left = Math.max(0, free.length - near.promised);
      const covered = left >= ask.crew;
      const unknown = near.cut || jobber.limited || nobodySaid || (!covered && teamCut);
      out.push({
        date,
        startsAt: span.startsAt,
        state: unknown ? "unverified" : covered ? "covered" : "short",
        free,
        promised: near.promised,
        short: Math.max(0, ask.crew - left),
        why: unknown
          ? nobodySaid
            ? "No cleaner who could do this has said when they work, so it can't be checked."
            : "There was more on the schedule than one check reads, so this date isn't confirmed."
          : covered
            ? `${left} free${near.promised ? ` after ${near.promised} already needed elsewhere` : ""}; ${ask.crew} needed.`
            : `${left} free${near.promised ? ` after ${near.promised} already needed elsewhere` : ""}; ${ask.crew} needed, ${ask.crew - left} short.`,
        conflicts: conflicts.slice(0, 12),
      });
    }
    const sameLead = cleaners
      .filter((row) => dates.length > 0 && freeOn.get(row._id) === dates.length)
      .map((row) => ({ id: row._id as string, name: row.name }))
      .sort((a, b) => Number(preferred.has(b.id)) - Number(preferred.has(a.id)) || a.name.localeCompare(b.name));
    options.push({
      weekday,
      label: `${WEEKDAY_NAMES[weekday]}s at ${clock(dates[0]?.span.startsAt ?? now, ask.timezone)}`,
      covered: out.filter((row) => row.state === "covered").length,
      outOf: out.length,
      unverified: out.filter((row) => row.state === "unverified").length,
      sameLead,
      dates: out,
    });
  }
  return { kind: "recurring_coverage", ask, options, fingerprint: fingerprintOf(options), checkedAt: now };
}

function fingerprintOf(options: readonly CoverageOption[]): string {
  return stableHash(options.map((option) => [option.weekday, option.dates.map((row) => [row.date, row.state, row.promised, row.free.map((person) => person.id).sort()])]));
}

/** The same question asked again now. Past dates of the first answer stay past. */
export const recheckCoverage = (ctx: Ctx, company: Doc<"companies">, ask: CoverageAsk, now: number) => recurringCoverage(ctx, company, ask, now);

/** Whether two answers agree on what matters to the person: how many dates are covered, and whether one lead can take them all. */
export function sameCoverage(before: readonly CoverageOption[], after: readonly CoverageOption[]): boolean {
  return before.length === after.length && before.every((option, index) => option.weekday === after[index]!.weekday && option.covered === after[index]!.covered && option.unverified === after[index]!.unverified && option.sameLead.length > 0 === after[index]!.sameLead.length > 0);
}

/**
 * Which day the records favour: the most dates covered, then the fewest unknown, then one lead free for all of them, then
 * the order they were asked in, so the person's own first choice wins a tie. Null when no day has a covered date.
 */
export function strongest(options: readonly CoverageOption[]): CoverageOption | null {
  const ranked = options
    .map((option, index) => ({ option, index }))
    .sort((a, b) => b.option.covered - a.option.covered || a.option.unverified - b.option.unverified || Number(b.option.sameLead.length > 0) - Number(a.option.sameLead.length > 0) || a.index - b.index);
  return ranked[0] && ranked[0].option.covered > 0 ? ranked[0].option : null;
}

/** The answer in words, one line a day, with each date that isn't covered named. */
export function coverageLines(check: Pick<Check, "options" | "ask">): string[] {
  return check.options.map((option) => {
    const gaps = option.dates.filter((row) => row.state !== "covered").map((row) => `${dayName(row.startsAt, check.ask.timezone)} (${row.state === "short" ? `${row.short} short` : row.state === "closed" ? row.why.replace(/\.$/, "") : "not confirmed"})`);
    return `${option.label}: full crew of ${check.ask.crew} free on ${option.covered} of ${option.outOf} dates${gaps.length ? `; not on ${gaps.join(", ")}` : ""}. ${option.sameLead.length ? `Free for every date: ${option.sameLead.slice(0, 4).map((person) => person.name).join(", ")}.` : "Nobody is free for every date."}`;
  });
}

/** The site's own clock, else the company's. */
export async function askTimezone(ctx: Ctx, company: Doc<"companies">, propertyId: Id<"properties"> | undefined): Promise<string> {
  const property = propertyId ? await ctx.db.get(propertyId) : null;
  return siteTimezone(property && property.companyId === company._id ? property : null, company);
}

/** The next date on or after today that falls on one of the weekdays, on the site's clock. */
export function firstDate(weekdays: readonly number[], timezone: string, now: number): string {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(now));
  for (let i = 1; i <= 7; i += 1) if (weekdays.includes(weekdayOf(addDays(today, i)))) return addDays(today, i);
  return addDays(today, 1);
}
