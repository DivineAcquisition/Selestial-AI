/**
 * Which start times can be offered, and holding one while the customer finishes.
 *
 * Capacity is counted the way Dispatch staffs a visit (convex/lib/dispatch/eligibility.ts): a cleaner
 * counts for a time when they are ready for work, have the service's skills, work in the postal code,
 * said they can work then, are not off, are not on something else on the Calendar or in Jobber, and hold no
 * offer or job within the travel buffer of it. From
 * those cleaners, the crew still needed by other visits and by other customers' holds at the same time,
 * or within the travel buffer of it, is taken away: the holds taken here, and the ones the office and the Sales
 * agent take for their bookings (lib/sales/capacity.ts). A time is offered only when the service's whole crew
 * is left.
 *
 * Kept apart on purpose: the customer's preferred date, a time that is available, a time this session
 * holds, a booking confirmed against it, and a cleaner accepting it (which only Dispatch records).
 *
 * A hold is acquired and released inside one mutation each. Convex runs mutations as serializable
 * transactions, so two customers racing for the last crew both read the same holds: one commits and the
 * other is retried, sees the new hold, and is refused. An expired hold stops counting at once, even
 * before the scheduler marks it.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { coversParts, dayParts, localParts, overlaps, type DayPart, type Span, type WeeklyWindow } from "../availability";
import { calendarEventsAround, cleanerEvents } from "../dispatch/facts";
import { dispatchSettings } from "../dispatch/settings";
import { cleanerJobberSpans, jobberVisitsAround } from "../jobber/busy";
import { normalizePostalCode } from "../settings/business";
import { ACTIVE_ASSIGNMENT } from "../statuses";
import { addLocalDays, atLocalMinute, clock, startOfLocalDay } from "../time";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** How many live visits, and how many holds, one read takes by default, nearest first (platform review P3-066). */
export const VISIT_READ = 1000;
/**
 * The booking calendar's read across its whole horizon: 2,000 visits (about 65 a day over 30 days), each with its own
 * read of who accepted it, stays well inside a query's 4,096 reads next to the cleaners' own (three each, at most 300).
 */
export const CALENDAR_VISIT_READ = 2000;

/** Booking hours when the company has set none: offered times stay inside a normal working day. */
export const FALLBACK_HOURS: WeeklyWindow[] = [1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startMinute: 8 * 60, endMinute: 18 * 60 }));

export type CleanerSupply = { id: Id<"cleaners">; skills: string[]; areas: string[]; windows: WeeklyWindow[]; off: Span[]; busy: Span[] };
export type Demand = { span: Span; crew: number; holdId?: Id<"bookingHolds"> | Id<"capacityHolds"> };

/** `through`, when a read was cut short: where what was read ends. Nothing reaching past it is offered. */
export type Supply = { cleaners: CleanerSupply[]; demand: Demand[]; bufferMinutes: number; timezone: string; through?: number;
  /** No ready cleaner who fits, and the Owner takes bookings anyway: every visit already made, so one more is offered only where there is none. */
  openTeam?: Span[] };

/**
 * Everything capacity needs for times between two instants, read once, with the visits and holds within the travel
 * buffer either side: a visit that may still be running a little before `from`, or starts a little after `to`, keeps
 * its cleaner just the same (platform review P2-086). Only live visits and holds are read, nearest first, up to
 * `visits` of each; when a read is cut short, `through` says where it stopped (platform review P3-066).
 */
export async function loadSupply(ctx: QueryCtx, company: Doc<"companies">, from: number, to: number, options: { visits?: number; openTeam?: boolean; need?: Need | null } = {}): Promise<Supply> {
  const tz = company.timezone;
  const bufferMinutes = dispatchSettings(company).travelBufferMinutes;
  const buffer = bufferMinutes * MINUTE;
  const limit = options.visits ?? VISIT_READ;
  let through = Number.POSITIVE_INFINITY;
  const ready = await ctx.db
    .query("cleaners")
    .withIndex("by_company_status", (q) => q.eq("companyId", company._id).eq("status", "ready"))
    .take(300);
  // Cancelled and finished visits never crowd a live one out of the read (platform review P3-066).
  const live: Doc<"jobs">[] = [];
  for (const status of ["scheduled", "in_progress"] as const) {
    const rows = await ctx.db
      .query("jobs")
      .withIndex("by_company_status_start", (q) => q.eq("companyId", company._id).eq("status", status).gte("startsAt", from - DAY).lt("startsAt", to + buffer))
      .take(limit);
    if (rows.length === limit) through = Math.min(through, rows[rows.length - 1]!.startsAt);
    live.push(...rows);
  }
  const busyByCleaner = new Map<string, Span[]>();
  const demand: Demand[] = [];
  const visits: Span[] = [];
  const spanOf = (job: Doc<"jobs">): Span => ({ startsAt: job.startsAt, endsAt: job.endsAt + (job.arrivalWindowMinutes ?? 0) * MINUTE });
  // Judged by when the cleaner may still be there (the arrival window included) plus the travel buffer. The visit's
  // end alone, against `from`, left out a visit that runs until the time asked for (platform review P2-086).
  const around = live.filter((job) => spanOf(job).endsAt + buffer > from);
  // Read together, here and for the cleaners below: one after another, a large company's calendar took most of a second, and
  // the longer choosing a time takes, the more often another customer's choice makes it start again.
  const crews = await Promise.all(
    around.map((job) =>
      ctx.db
        .query("assignments")
        .withIndex("by_company_job", (q) => q.eq("companyId", company._id).eq("jobId", job._id))
        .take(30),
    ),
  );
  for (const [i, job] of around.entries()) {
    const span = spanOf(job);
    visits.push(span);
    const assignments = crews[i]!;
    const active = assignments.filter((a) => ACTIVE_ASSIGNMENT.includes(a.status));
    for (const a of active) busyByCleaner.set(a.cleanerId, [...(busyByCleaner.get(a.cleanerId) ?? []), span]);
    const open = Math.max(0, (job.requiredCrew ?? 1) - active.length);
    if (open > 0) demand.push({ span, crew: open });
  }
  // Only holds still holding: released and expired rows pile up as customers change their minds, and must
  // never crowd a live one out of the read.
  const holds = await ctx.db
    .query("bookingHolds")
    .withIndex("by_company_status_start", (q) => q.eq("companyId", company._id).eq("status", "held").gte("startsAt", from - DAY).lt("startsAt", to + buffer))
    .take(limit);
  if (holds.length === limit) through = Math.min(through, holds[holds.length - 1]!.startsAt);
  const now = Date.now();
  for (const hold of holds) {
    if (hold.status === "held" && hold.expiresAt > now) demand.push({ span: { startsAt: hold.startsAt, endsAt: hold.endsAt }, crew: hold.crew, holdId: hold._id });
  }
  // The times the office and the Sales agent hold for bookings that still wait for a payment or a signature.
  const office = await ctx.db
    .query("capacityHolds")
    .withIndex("by_company_status_start", (q) => q.eq("companyId", company._id).eq("status", "held").gte("startsAt", from - DAY).lt("startsAt", to + buffer))
    .take(limit);
  if (office.length === limit) through = Math.min(through, office[office.length - 1]!.startsAt);
  for (const hold of office) if (hold.expiresAt > now) demand.push({ span: { startsAt: hold.startsAt, endsAt: hold.endsAt }, crew: hold.crew, holdId: hold._id });
  // Training, inspections and Jobber's own visits take a cleaner's time as Dispatch counts it (platform review P2-041).
  const events = await calendarEventsAround(ctx, { companyId: company._id, startsAt: from, endsAt: to });
  const jobber = await jobberVisitsAround(ctx, company._id, from, to, limit);
  if (jobber.limited) through = Math.min(through, jobber.visits.at(-1)?.startsAt ?? from);
  const cleaners: CleanerSupply[] = [];
  const today = localParts(from, tz).day;
  const said = await Promise.all(
    ready.map((cleaner) =>
      Promise.all([
        ctx.db
          .query("availabilityWindows")
          .withIndex("by_company_cleaner", (q) => q.eq("companyId", company._id).eq("cleanerId", cleaner._id))
          .take(28),
        ctx.db
          .query("timeOff")
          .withIndex("by_company_cleaner_end", (q) => q.eq("companyId", company._id).eq("cleanerId", cleaner._id).gte("endsAt", from))
          .take(50),
        ctx.db
          .query("availabilityExceptions")
          .withIndex("by_company_cleaner_date", (q) => q.eq("companyId", company._id).eq("cleanerId", cleaner._id).gte("date", today))
          .take(60),
      ]),
    ),
  );
  for (const [i, cleaner] of ready.entries()) {
    const [windows, timeOff, exceptions] = said[i]!;
    if (!windows.length) continue;
    const off: Span[] = timeOff.filter((row) => row.startsAt < to).map((row) => ({ startsAt: row.startsAt, endsAt: row.endsAt }));
    for (const ex of exceptions) {
      if (ex.kind !== "unavailable") continue;
      const day = dayStartOf(ex.date, tz);
      if (day === null) continue;
      // On the company's clock, also on a day the clocks change (platform review P3-060).
      off.push({ startsAt: atLocalMinute(day, ex.startMinute ?? 0, tz), endsAt: ex.endMinute !== undefined ? atLocalMinute(day, ex.endMinute, tz) : addLocalDays(day, 1, tz) });
    }
    off.push(...[...cleanerEvents(events, cleaner._id), ...cleanerJobberSpans(jobber.visits, cleaner._id)].map(({ startsAt, endsAt }) => ({ startsAt, endsAt })));
    cleaners.push({ id: cleaner._id, skills: cleaner.skills, areas: cleaner.serviceAreas.map(normalizePostalCode), windows: windows.map((w) => ({ weekday: w.weekday, startMinute: w.startMinute, endMinute: w.endMinute })), off, busy: busyByCleaner.get(cleaner._id) ?? [] });
  }
  // A visit this team could never do, on any day, is the same as having nobody: offered as such, not as a full calendar.
  const staffed = options.need && !canStaff(cleaners, options.need) ? [] : cleaners;
  return { cleaners: staffed, demand, bufferMinutes, timezone: tz, ...(Number.isFinite(through) ? { through } : {}), ...(options.openTeam && !staffed.length ? { openTeam: visits } : {}) };
}

/**
 * Whether enough ready cleaners fit this visit at all, before looking at any day: the service's skills, the postal code,
 * and a working window long enough. When too few do, every day would read as full for good.
 */
export function canStaff(cleaners: readonly Pick<CleanerSupply, "skills" | "areas" | "windows">[], need: Need): boolean {
  const postal = normalizePostalCode(need.postalCode);
  const minutes = need.windowMinutes + need.elapsedMinutes;
  return cleaners.filter((c) => need.skills.every((skill) => c.skills.includes(skill)) && c.areas.includes(postal) && c.windows.some((w) => w.endMinute - w.startMinute >= minutes)).length >= need.crew;
}

/** The local midnight a YYYY-MM-DD names, on the company's clock. */
export function dayStartOf(date: string, timezone: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return null;
  const noon = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12);
  if (Number.isNaN(noon)) return null;
  let start = startOfLocalDay(noon, timezone);
  for (let i = 0; i < 2 && localParts(start, timezone).day !== date; i += 1) start = addLocalDays(start, localParts(start, timezone).day < date ? 1 : -1, timezone);
  return localParts(start, timezone).day === date ? start : null;
}

export type Need = { crew: number; skills: string[]; postalCode: string; elapsedMinutes: number; windowMinutes: number };

/** The span a booked time occupies for capacity: its whole arrival window, then the time on site. */
export function occupied(startsAt: number, need: Pick<Need, "elapsedMinutes" | "windowMinutes">): Span {
  return { startsAt, endsAt: startsAt + (need.windowMinutes + need.elapsedMinutes) * MINUTE };
}

/** How many cleaners are left for this span once other visits and holds take theirs. `except` leaves this session's own holds out. */
export function spareCrew(supply: Supply, span: Span, need: Need, except?: Id<"bookingHolds"> | readonly Id<"bookingHolds">[]): number {
  const own = new Set<string>(except === undefined ? [] : typeof except === "string" ? [except] : except);
  const buffer = supply.bufferMinutes * MINUTE;
  const padded = { startsAt: span.startsAt - buffer, endsAt: span.endsAt + buffer };
  // Past where a read was cut short, what is booked is unknown: a full day was shown as open there (platform review P3-066).
  if (supply.through !== undefined && padded.endsAt > supply.through) return 0;
  if (supply.openTeam) {
    const taken = [...supply.openTeam, ...supply.demand.filter((d) => d.holdId !== undefined && !own.has(d.holdId)).map((d) => d.span)];
    return taken.some((other) => overlaps(other, padded)) ? 0 : need.crew;
  }
  const postal = normalizePostalCode(need.postalCode);
  let free = 0;
  // The same for everybody, and slow to work out: once, when the first cleaner who fits is compared with it.
  let parts: DayPart[] | null | undefined;
  for (const c of supply.cleaners) {
    if (need.skills.some((skill) => !c.skills.includes(skill))) continue;
    if (!c.areas.includes(postal)) continue;
    if (parts === undefined) parts = dayParts(span, supply.timezone);
    if (!coversParts(c.windows, parts)) continue;
    if (c.off.some((off) => overlaps(off, span))) continue;
    if (c.busy.some((busy) => overlaps(busy, padded))) continue;
    free += 1;
  }
  // A visit has no hold id; only this session's own holds are left out.
  // A visit no one has accepted yet, or another customer's hold, needs a cleaner with the same travel buffer as an
  // accepted visit: one ending or starting within it takes a cleaner from this time too (platform review P2-085).
  const taken = supply.demand.filter((d) => (d.holdId === undefined || !own.has(d.holdId)) && overlaps(d.span, padded)).reduce((sum, d) => sum + d.crew, 0);
  return free - taken;
}

/** True when times can be held: ready cleaners who fit the visit have said when they work, or the Owner takes bookings without them. */
export function hasSupply(supply: Supply): boolean {
  return supply.cleaners.length > 0 || supply.openTeam !== undefined;
}

/**
 * What hasSupply answers for this visit, from the team alone. No visit or hold is read, so another customer's choice that day
 * doesn't make the one who asks start again.
 */
export async function hasTeam(ctx: QueryCtx, companyId: Id<"companies">, need: Need, openTeam: boolean): Promise<boolean> {
  return openTeam || canStaff(await readyTeam(ctx, companyId), need);
}

/** Ready cleaners who have said when they work, with what decides whether they fit a visit at all (canStaff). No calendar is read. */
export async function readyTeam(ctx: QueryCtx, companyId: Id<"companies">): Promise<Pick<CleanerSupply, "skills" | "areas" | "windows">[]> {
  const ready = await ctx.db
    .query("cleaners")
    .withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", "ready"))
    .take(300);
  const team = await Promise.all(
    ready.map(async (cleaner) => ({
      skills: cleaner.skills,
      areas: cleaner.serviceAreas.map(normalizePostalCode),
      windows: await ctx.db
        .query("availabilityWindows")
        .withIndex("by_company_cleaner", (q) => q.eq("companyId", companyId).eq("cleanerId", cleaner._id))
        .take(50),
    })),
  );
  return team.filter((cleaner) => cleaner.windows.length > 0);
}

export type Slot = { startsAt: number; label: string; windowLabel: string; period: "morning" | "afternoon" | "evening"; available: boolean };

/**
 * The start times for one local date: inside the company's booking hours (the visit's time on site must
 * finish inside the same window), after the notice period, every `slotMinutes`.
 */
export function slotsFor(input: { date: string; hours: WeeklyWindow[]; slotMinutes: number; earliest: number; need: Need; supply: Supply | null; except?: Id<"bookingHolds"> }): Slot[] {
  const tz = input.supply?.timezone;
  if (!tz) return [];
  return candidateStarts({ ...input, timezone: tz }).map((startsAt) => {
    const available = input.supply ? spareCrew(input.supply, occupied(startsAt, input.need), input.need, input.except) >= input.need.crew : true;
    return slotOf(startsAt, input.need.windowMinutes, tz, available);
  });
}

export function candidateStarts(input: { date: string; hours: WeeklyWindow[]; slotMinutes: number; earliest: number; need: Pick<Need, "elapsedMinutes">; timezone: string }): number[] {
  const day = dayStartOf(input.date, input.timezone);
  if (day === null) return [];
  const weekday = localParts(day + 12 * 60 * MINUTE, input.timezone).weekday;
  const hours = input.hours.length ? input.hours : FALLBACK_HOURS;
  const out: number[] = [];
  for (const window of hours.filter((w) => w.weekday === weekday)) {
    for (let minute = window.startMinute; minute + input.need.elapsedMinutes <= window.endMinute; minute += input.slotMinutes) {
      // The instant the company's clock reads this minute. Midnight plus minutes is an hour off after the clocks change,
      // so every start on that day was dropped and the day offered no times (platform review P3-060). A local time
      // that does not exist that day (skipped when the clocks go forward) is still left out.
      const startsAt = atLocalMinute(day, minute, input.timezone);
      if (localParts(startsAt, input.timezone).minute !== minute) continue;
      if (startsAt >= input.earliest) out.push(startsAt);
    }
  }
  return out.sort((a, b) => a - b);
}

export function slotOf(startsAt: number, windowMinutes: number, timezone: string, available: boolean): Slot {
  const minute = localParts(startsAt, timezone).minute;
  const period = minute < 12 * 60 ? "morning" : minute < 16 * 60 ? "afternoon" : "evening";
  const windowLabel = windowMinutes > 0 ? `Arrives ${clock(startsAt, timezone)}–${clock(startsAt + windowMinutes * MINUTE, timezone)}` : `Starts at ${clock(startsAt, timezone)}`;
  return { startsAt, label: clock(startsAt, timezone), windowLabel, period, available };
}

/** One of the times a session wants kept. `visit` is 2 for the second of two visits sold together. */
export type Want = { visit?: 1 | 2; startsAt: number; need: Need; serviceKey?: string };

const partOf = (hold: Pick<Doc<"bookingHolds">, "visit">) => hold.visit ?? 1;

async function sessionHolds(ctx: QueryCtx, companyId: Id<"companies">, sessionId: Id<"bookingSessions">): Promise<Doc<"bookingHolds">[]> {
  // Newest first: a customer who changed their mind many times leaves released rows behind.
  const rows = await ctx.db
    .query("bookingHolds")
    .withIndex("by_company_session", (q) => q.eq("companyId", companyId).eq("sessionId", sessionId))
    .order("desc")
    .take(40);
  return rows.filter((hold) => hold.status === "held");
}

/**
 * Holds every time asked for, or none of them, after checking each again inside this transaction. A hold the session had
 * for the same visit is let go only once all of them are free. Every time a session holds ends at the same moment, so one
 * of two visits is never still kept after the other has gone.
 */
export async function acquireHolds(
  ctx: MutationCtx,
  input: { company: Doc<"companies">; sessionId: Id<"bookingSessions">; wants: Want[]; holdMinutes: number; openTeam?: boolean },
): Promise<{ ok: true; holds: Id<"bookingHolds">[] } | { ok: false; why: string; visit: 1 | 2 }> {
  const now = Date.now();
  const held = await sessionHolds(ctx, input.company._id, input.sessionId);
  const replaced = held.filter((hold) => input.wants.some((want) => (want.visit ?? 1) === partOf(hold)));
  const spans = input.wants.map((want) => occupied(want.startsAt, want.need));
  for (const [i, want] of input.wants.entries()) {
    const span = spans[i]!;
    const supply = await loadSupply(ctx, input.company, span.startsAt - MINUTE, span.endsAt + MINUTE, { openTeam: input.openTeam, need: want.need });
    // The other time in this same request needs its own crew, though it has no hold yet.
    supply.demand.push(...input.wants.flatMap((other, k) => (k === i ? [] : [{ span: spans[k]!, crew: other.need.crew, holdId: `want-${k}` as Id<"bookingHolds"> }])));
    if (spareCrew(supply, span, want.need, replaced.map((hold) => hold._id)) < want.need.crew) return { ok: false, visit: want.visit ?? 1, why: "That time was just taken. Please choose another." };
  }
  const expiresAt = now + input.holdMinutes * MINUTE;
  for (const hold of held) await ctx.db.patch(hold._id, replaced.includes(hold) ? { status: "released", updatedAt: now } : hold.expiresAt > now ? { expiresAt, updatedAt: now } : { status: "expired", updatedAt: now });
  const holds: Id<"bookingHolds">[] = [];
  for (const [i, want] of input.wants.entries()) {
    holds.push(
      await ctx.db.insert("bookingHolds", { companyId: input.company._id, sessionId: input.sessionId, startsAt: spans[i]!.startsAt, endsAt: spans[i]!.endsAt, crew: want.need.crew, ...(want.serviceKey ? { serviceKey: want.serviceKey } : {}), ...(want.visit === 2 ? { visit: 2 } : {}), status: "held", expiresAt, createdAt: now, updatedAt: now }),
    );
  }
  return { ok: true, holds };
}

/** Lets go of whatever the session holds, or of one of its two visits' times. */
export async function releaseHolds(ctx: MutationCtx, companyId: Id<"companies">, sessionId: Id<"bookingSessions">, visit?: 1 | 2): Promise<void> {
  const now = Date.now();
  for (const hold of await sessionHolds(ctx, companyId, sessionId)) if (visit === undefined || partOf(hold) === visit) await ctx.db.patch(hold._id, { status: "released", updatedAt: now });
}

/** Keeps every time the session holds at least until then, all to the same moment. `within`: never more than this long after the last was taken. */
export async function extendHolds(ctx: MutationCtx, companyId: Id<"companies">, sessionId: Id<"bookingSessions">, until: number, within = Number.POSITIVE_INFINITY): Promise<void> {
  const now = Date.now();
  const live = (await sessionHolds(ctx, companyId, sessionId)).filter((hold) => hold.expiresAt > now);
  const ceiling = Math.max(0, ...live.map((hold) => hold.createdAt)) + within;
  for (const hold of live) await ctx.db.patch(hold._id, { expiresAt: Math.max(hold.expiresAt, Math.min(ceiling, until)), updatedAt: now });
}

/** True while the hold still reserves its time. */
export function holdLive(hold: Doc<"bookingHolds"> | null, now = Date.now()): boolean {
  return Boolean(hold && hold.status === "held" && hold.expiresAt > now);
}
