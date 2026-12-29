/**
 * Capacity: can the company take this visit at this time, and holding it while a booking waits.
 *
 * A slot fits when enough ready cleaners are free for the whole visit after subtracting the crew already
 * promised in the same hours: visits still waiting for cleaners, other bookings' active holds, and the times
 * customers are holding on the booking page (lib/booking/capacity.ts, which counts the holds made here the same
 * way). The check and the hold are written in one Convex transaction, so two people booking the last crew at the
 * same moment cannot both get it: one transaction is retried, sees the other's hold, and is refused.
 *
 * A hold is a reservation of crew for a span, not an assignment: no cleaner is told or promised anything.
 * It lapses at `expiresAt`. A payment that arrives after a hold lapsed does not book the visit: the
 * booking checks capacity again and, if the slot is gone, goes back to staff as a conflict with the money
 * kept on the invoice (see convex/bookings.ts).
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { localParts } from "../availability";
import { freeAt, teamBetween } from "../cleaners/free";
import { dispatchSettings } from "../dispatch/settings";
import { BUSY_WARNING, calendarBusy, isBusy } from "../google/busy";
import { businessSettingsOf, normalizePostalCode } from "../settings/business";
import { addLocalDays, startOfLocalDay } from "../time";

export type CapacityAnswer = {
  state: "fits" | "tight" | "full" | "closed" | "unknown";
  /** Ready cleaners free for the whole span, before other promises. */
  freeCleaners: number;
  /** Crew already promised in overlapping hours: waiting visits and other bookings' holds. */
  promised: number;
  crew: number;
  /** Plain words for the person booking. */
  why: string;
  blockers: string[];
  /** Open only by keeping less than the company's time between visits: said to a person choosing it, never offered to anyone else. */
  close?: true;
  /**
   * The time overlaps a busy time on a Google calendar the Owner chose for availability. Not a blocker: a
   * person may still book it (with `calendarNote` shown); times Selestial offers on its own skip it.
   */
  calendarBusy: boolean;
  calendarNote: string | null;
};

const HOLD_MINUTES_DEFAULT = 60 * 24;
/** The holds and Jobber visits one read takes, of each kind: far past what one company has in a week. */
const NEAR_READ = 1000;
/** The visits one read takes: a week of a team of 200. Kept under what `commitmentsBetween` reads whole. */
const VISITS_READ = 3000;
const DAY = 24 * 3_600_000;

/**
 * The place a visit is for, when known: only cleaners Dispatch would ask for it count as free, the ones who work in
 * its ZIP code, have the skills its service needs, and have the time the company keeps between two jobs on both sides
 * of it (the same rules as lib/dispatch/eligibility.ts `assess`).
 */
export type CapacityPlace = {
  postalCode: string;
  skills: string[];
  /**
   * Someone at the company is choosing the time. The time kept between two visits is the company's own rule, so a person may
   * book closer than it, and is told so. A customer, and the Sales agent, are never given such a time.
   */
  byPerson?: boolean;
};

/** The property's ZIP code and the skills its priced service needs (what a booked visit carries, lib/sales/visits.ts). */
export async function placeOf(ctx: QueryCtx | MutationCtx, postalCode: string, priced: { versionId: Id<"serviceVersions"> } | null): Promise<CapacityPlace> {
  const version = priced ? await ctx.db.get(priced.versionId) : null;
  return { postalCode, skills: version?.spec.team.skills ?? [] };
}

type Ctx = QueryCtx | MutationCtx;
type Time = { startsAt: number; endsAt: number };
/** What the crew says about a time, before the Owner's own calendar. */
export type CrewAnswer = Omit<CapacityAnswer, "calendarBusy" | "calendarNote">;

export async function checkCapacity(ctx: Ctx, company: Doc<"companies">, span: Time, crew: number, ignoreBooking?: Id<"bookings">, place?: CapacityPlace): Promise<CapacityAnswer> {
  const answer = shutThen(company, span, crew) ?? (await crewBetween(ctx, company, span.startsAt, span.endsAt, ignoreBooking)).at(span, crew, place);
  const note = await calendarNote(ctx, company, span);
  return { ...answer, calendarBusy: note !== null, calendarNote: note };
}

/** What a person choosing this time is told when the Owner's Google Calendar is busy then. */
export async function calendarNote(ctx: Ctx, company: Doc<"companies">, span: Time): Promise<string | null> {
  return isBusy(await calendarBusy(ctx, company._id, span.startsAt, span.endsAt), span) ? BUSY_WARNING : null;
}

/** Whether Selestial may offer this time on its own: there is crew, and the Owner's Google Calendar isn't busy then. */
export async function mayOffer(ctx: Ctx, company: Doc<"companies">, span: Time, answer: CrewAnswer): Promise<boolean> {
  return (answer.state === "fits" || answer.state === "tight") && (await calendarNote(ctx, company, span)) === null;
}

/** Outside the company's hours, or already past: no crew needs to be looked at. */
function shutThen(company: Doc<"companies">, span: Time, crew: number): CrewAnswer | null {
  const tz = company.timezone;
  const settings = businessSettingsOf(company);
  const blockers: string[] = [];
  if (settings.hours.length) {
    const start = localParts(span.startsAt, tz);
    const end = localParts(span.endsAt, tz);
    const fits = start.day === end.day && settings.hours.some((w) => w.weekday === start.weekday && w.startMinute <= start.minute && end.minute <= w.endMinute);
    if (!fits) blockers.push("This time is outside the company's operating hours.");
  }
  if (span.startsAt < Date.now()) blockers.push("This time has already passed.");
  return blockers.length ? { state: "closed", freeCleaners: 0, promised: 0, crew, why: blockers[0]!, blockers } : null;
}

/** `through`: where a read of a very large company was cut short. No time reaching past it is answered as open. */
export type CrewBetween = { at: (span: Time, crew: number, place?: CapacityPlace) => CrewAnswer; through: number };

/**
 * The crew check for any time between two instants, from one read of the team, its visits and the times held. Looking through
 * two weeks for an open time asks it for each one: read again for each, a fully booked team of 30 was more than the backend
 * lets one call read, and the customer's quote and the lead's page wouldn't open.
 */
export async function crewBetween(ctx: Ctx, company: Doc<"companies">, from: number, to: number, ignoreBooking?: Id<"bookings">): Promise<CrewBetween> {
  const buffer = dispatchSettings(company).travelBufferMinutes;
  const near = { startsAt: from - buffer * 60_000, endsAt: to + buffer * 60_000 };
  let through = Number.POSITIVE_INFINITY;
  // Crew still owed to visits in overlapping hours that are not fully staffed. Only visits still ahead are read, so a
  // busy day's cancelled and finished ones never crowd one out.
  const jobs = await ctx.db
    .query("jobs")
    .withIndex("by_company_status_start", (q) => q.eq("companyId", company._id).eq("status", "scheduled").gte("startsAt", near.startsAt - DAY).lt("startsAt", near.endsAt))
    .take(VISITS_READ);
  if (jobs.length === VISITS_READ) through = jobs[jobs.length - 1]!.startsAt;
  const team = await teamBetween(ctx, company, near.startsAt, Math.min(near.endsAt, through), NEAR_READ);
  if (team.jobberCut) through = Math.min(through, team.jobber.at(-1)?.startsAt ?? near.startsAt);
  const cleaners = new Map(team.cleaners.map((row) => [row._id, row]));
  const staffed = new Map<string, number>();
  for (const list of team.commitments.values()) for (const row of list) staffed.set(row.jobId, (staffed.get(row.jobId) ?? 0) + 1);
  const short = jobs.map((job) => ({ startsAt: job.startsAt, endsAt: job.endsAt, crew: (job.requiredCrew ?? 1) - (staffed.get(job._id) ?? 0) })).filter((job) => job.crew > 0);
  const held = await heldBetween(ctx, company, near, ignoreBooking);
  through = Math.min(through, held.through);

  return { at: (span, crew, place) => shutThen(company, span, crew) ?? judge(span, crew, place, place ? buffer : 0), through };

  function judge(span: Time, crew: number, place: CapacityPlace | undefined, keepMinutes: number): CrewAnswer {
    const around = { startsAt: span.startsAt - keepMinutes * 60_000, endsAt: span.endsAt + keepMinutes * 60_000 };
    if (around.endsAt > through) return { state: "unknown", freeCleaners: 0, promised: 0, crew, why: "There are too many visits to check this far ahead at once.", blockers: ["There are too many visits to check this far ahead at once."] };
    const free = freeAt(team, company, span, keepMinutes);
    let open = free.filter((row) => row.available && row.ready);
    let elsewhere = false;
    if (place) {
      // The online booking counts crew the same way (lib/booking/capacity.ts): a cleaner with no area set works nowhere.
      const postal = normalizePostalCode(place.postalCode);
      const serving = open.filter((row) => {
        const cleaner = cleaners.get(row.cleanerId);
        return cleaner !== undefined && cleaner.serviceAreas.map(normalizePostalCode).includes(postal) && place.skills.every((skill) => cleaner.skills.includes(skill));
      });
      elsewhere = serving.length < open.length;
      open = serving;
    }
    const freeCleaners = open.length;
    const promised = [...short, ...held.holds].filter((row) => row.startsAt < around.endsAt && around.startsAt < row.endsAt).reduce((sum, row) => sum + row.crew, 0);

    if (free.length === 0) return { state: "unknown", freeCleaners: 0, promised, crew, why: "No cleaners have set their availability yet, so capacity can't be checked.", blockers: ["Cleaners' availability is not set up."] };
    const left = freeCleaners - promised;
    if (left >= crew + 1) return { state: "fits", freeCleaners, promised, crew, why: `${left} cleaner${left === 1 ? "" : "s"} free after other commitments; this visit needs ${crew}.`, blockers: [] };
    if (left >= crew) return { state: "tight", freeCleaners, promised, crew, why: `Exactly ${left} cleaner${left === 1 ? "" : "s"} free after other commitments; this visit needs ${crew}.`, blockers: [] };
    const why =
      freeCleaners === 0 && elsewhere
        ? `No cleaner free then works in ${normalizePostalCode(place!.postalCode)}${place!.skills.length ? " with the skills this service needs" : ""}.`
        : left <= 0
          ? `No cleaners are free for this time after other commitments${keepMinutes ? ` and the ${keepMinutes} minutes kept between visits` : ""}.`
          : `Only ${left} cleaner${left === 1 ? "" : "s"} free after other commitments; this visit needs ${crew}.`;
    if (place?.byPerson && keepMinutes) {
      const closer = judge(span, crew, place, 0);
      if (closer.state === "fits" || closer.state === "tight") return { ...closer, state: "tight", close: true, why: `This leaves less than the ${keepMinutes} minutes you keep between visits. Dispatch won't ask a cleaner for it by itself, so offer it from the visit.` };
    }
    return { state: "full", freeCleaners, promised, crew, why, blockers: [why] };
  }
}

/** Crew other bookings hold between two instants, taken by the office or Sales, or by a customer on the booking page. */
async function heldBetween(ctx: Ctx, company: Doc<"companies">, span: Time, ignoreBooking?: Id<"bookings">): Promise<{ holds: (Time & { crew: number })[]; through: number }> {
  const now = Date.now();
  // By when they start, not by the day: one that began before midnight can still be running.
  const from = span.startsAt - DAY;
  const office = await ctx.db
    .query("capacityHolds")
    .withIndex("by_company_status_start", (q) => q.eq("companyId", company._id).eq("status", "held").gte("startsAt", from).lt("startsAt", span.endsAt))
    .take(NEAR_READ);
  const online = await ctx.db
    .query("bookingHolds")
    .withIndex("by_company_status_start", (q) => q.eq("companyId", company._id).eq("status", "held").gte("startsAt", from).lt("startsAt", span.endsAt))
    .take(NEAR_READ);
  const through = Math.min(...[office, online].map((rows) => (rows.length === NEAR_READ ? rows[rows.length - 1]!.startsAt : Number.POSITIVE_INFINITY)));
  return { holds: [...office.filter((h) => h.bookingId !== ignoreBooking), ...online].filter((h) => h.expiresAt > now).map(({ startsAt, endsAt, crew }) => ({ startsAt, endsAt, crew })), through };
}

/**
 * Holds crew for a booking, after checking in the same transaction that it still fits. With the booking's place, only
 * cleaners who serve it count, as in the times offered for it: a time no one who works there can take is not held.
 */
export async function holdCapacity(
  ctx: MutationCtx,
  company: Doc<"companies">,
  input: { bookingId: Id<"bookings">; startsAt: number; endsAt: number; crew: number; holdMinutes?: number; place?: CapacityPlace },
): Promise<{ ok: true; holdId: Id<"capacityHolds">; expiresAt: number } | { ok: false; answer: CapacityAnswer }> {
  const answer = await checkCapacity(ctx, company, { startsAt: input.startsAt, endsAt: input.endsAt }, input.crew, input.bookingId, input.place);
  if (answer.state !== "fits" && answer.state !== "tight") return { ok: false, answer };
  await releaseHolds(ctx, company._id, input.bookingId, "released");
  const now = Date.now();
  // A hold never outlives the visit's own start.
  const expiresAt = Math.min(now + (input.holdMinutes ?? HOLD_MINUTES_DEFAULT) * 60_000, input.startsAt);
  const holdId = await ctx.db.insert("capacityHolds", {
    companyId: company._id,
    bookingId: input.bookingId,
    day: localParts(input.startsAt, company.timezone).day,
    startsAt: input.startsAt,
    endsAt: input.endsAt,
    crew: input.crew,
    crewMinutes: Math.round(((input.endsAt - input.startsAt) / 60_000) * input.crew),
    status: "held",
    expiresAt,
    createdAt: now,
  });
  return { ok: true, holdId, expiresAt };
}

export async function releaseHolds(ctx: MutationCtx, companyId: Id<"companies">, bookingId: Id<"bookings">, to: "released" | "consumed"): Promise<void> {
  const holds = await ctx.db
    .query("capacityHolds")
    .withIndex("by_company_booking", (q) => q.eq("companyId", companyId).eq("bookingId", bookingId))
    .take(20);
  for (const hold of holds) if (hold.status === "held") await ctx.db.patch(hold._id, { status: to });
}

/**
 * Keeps a confirmed booking's crew until its visit is on the schedule (bookings.ts handoff): between the two there is no
 * visit yet to count, and the time was sold to someone else.
 */
export async function keepHold(ctx: MutationCtx, companyId: Id<"companies">, bookingId: Id<"bookings">, startsAt: number): Promise<void> {
  const hold = await liveHold(ctx, companyId, bookingId);
  if (hold) await ctx.db.patch(hold._id, { expiresAt: Math.max(hold.expiresAt, Math.min(Date.now() + HOLD_MINUTES_DEFAULT * 60_000, startsAt)) });
}

/** A live hold for the booking, or null if it lapsed or was released. */
export async function liveHold(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, bookingId: Id<"bookings">): Promise<Doc<"capacityHolds"> | null> {
  const holds = await ctx.db
    .query("capacityHolds")
    .withIndex("by_company_booking", (q) => q.eq("companyId", companyId).eq("bookingId", bookingId))
    .take(20);
  return holds.find((h) => h.status === "held" && h.expiresAt > Date.now()) ?? null;
}

/** Marks lapsed holds expired. Called by the bookings sweep. */
export async function expireHolds(ctx: MutationCtx, now: number): Promise<Doc<"capacityHolds">[]> {
  const due = await ctx.db
    .query("capacityHolds")
    .withIndex("by_status_expires", (q) => q.eq("status", "held").lte("expiresAt", now))
    .take(200);
  for (const hold of due) await ctx.db.patch(hold._id, { status: "expired" });
  return due;
}

/** The next `days` days' capacity at one time of day, for "other dates to offer". */
export async function nearbyDays(ctx: QueryCtx, company: Doc<"companies">, startsAt: number, minutes: number, crew: number, days: number): Promise<{ startsAt: number; state: CapacityAnswer["state"] }[]> {
  const tz = company.timezone;
  const minuteOfDay = localParts(startsAt, tz).minute;
  const base = startOfLocalDay(startsAt, tz);
  const times = Array.from({ length: days }, (_, i) => addLocalDays(base, i + 1, tz) + minuteOfDay * 60_000);
  if (!times.length) return [];
  const team = await crewBetween(ctx, company, times[0]!, times[times.length - 1]! + minutes * 60_000);
  return times.map((at) => ({ startsAt: at, state: team.at({ startsAt: at, endsAt: at + minutes * 60_000 }, crew).state }));
}
