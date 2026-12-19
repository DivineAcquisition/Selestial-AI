/**
 * Walkthrough hours and the times a prospect may book (docs/prospector/05-campaigns.md §6).
 *
 * Sales owns walkthroughs: an assessment saved on Calendar with a time, for the member who goes. This adds the hours
 * a prospect may choose from on their own, set by the Owner or a manager: who goes, how long a walkthrough takes, the
 * buffer between two, the weekly hours on the company's clock, days off, how soon and how far ahead.
 *
 * A time is offered only when it is inside those hours and that member has nothing overlapping it (with the buffer):
 * no scheduled walkthrough, no request already holding a time, and no Calendar event on their time (time off,
 * meetings, training). Booking checks the same thing again in the transaction that saves it, so two people choosing
 * the same time can't both have it: Convex runs conflicting transactions one after the other, and the second sees
 * the first.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { userError } from "../errors";
import { addDays, localInstant, weekdayOf } from "./cadence";

type Ctx = QueryCtx | MutationCtx;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Candidate start times are offered on this grid. */
const STEP_MINUTES = 30;

export type WalkthroughSchedule = Doc<"walkthroughSchedules">;
export type Slot = { startsAt: number; endsAt: number };

export const DEFAULT_SCHEDULE = { durationMinutes: 45, bufferMinutes: 15, minNoticeHours: 24, horizonDays: 14 } as const;

export async function scheduleOf(ctx: Ctx, companyId: Id<"companies">): Promise<WalkthroughSchedule | null> {
  return ctx.db
    .query("walkthroughSchedules")
    .withIndex("by_company", (q) => q.eq("companyId", companyId))
    .first();
}

/** Whether walkthroughs can be booked from a link now, and if not, why, in words an Owner acts on. */
export async function scheduleReadiness(ctx: Ctx, company: Doc<"companies">): Promise<{ ok: true; schedule: WalkthroughSchedule } | { ok: false; why: string }> {
  const schedule = await scheduleOf(ctx, company._id);
  if (!schedule) return { ok: false, why: "Walkthrough hours aren't set, so a link can only take a walkthrough request." };
  if (!schedule.enabled) return { ok: false, why: "Booking walkthroughs online is turned off, so a link can only take a request." };
  if (!schedule.hours.length) return { ok: false, why: "No walkthrough hours are set for any day." };
  const member = await ctx.db.get(schedule.memberId);
  if (!member || member.companyId !== company._id || member.status !== "active") return { ok: false, why: "The person who goes to walkthroughs is no longer on the team. Choose someone else." };
  return { ok: true, schedule };
}

const dateIn = (at: number, timezone: string) => new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at));

/** Everything that takes the member's time in [from, to): walkthroughs, held requests and Calendar events. */
async function busyOf(ctx: Ctx, company: Doc<"companies">, memberId: Id<"members">, from: number, to: number, ignore?: { requestId?: Id<"prospectorRequests">; assessmentId?: Id<"assessments"> }): Promise<Slot[]> {
  const busy: Slot[] = [];
  const assessments = await ctx.db
    .query("assessments")
    .withIndex("by_company_scheduled", (q) => q.eq("companyId", company._id).gte("scheduledAt", from - DAY).lt("scheduledAt", to))
    .take(500);
  for (const row of assessments) {
    if (row.status !== "scheduled" || row.scheduledAt === undefined || row._id === ignore?.assessmentId) continue;
    // A walkthrough nobody was assigned to still takes the only assessor's time when it's the scheduled member's.
    if (row.assessorMemberId !== undefined && row.assessorMemberId !== memberId) continue;
    busy.push({ startsAt: row.scheduledAt, endsAt: row.scheduledAt + row.durationMinutes * MINUTE });
  }
  const held = await ctx.db
    .query("prospectorRequests")
    .withIndex("by_company_walkthrough", (q) => q.eq("companyId", company._id).gte("walkthrough.startsAt", from - DAY).lt("walkthrough.startsAt", to))
    .take(500);
  for (const row of held) {
    if (row._id === ignore?.requestId || row.state === "cancelled" || !row.walkthrough || row.walkthrough.memberId !== memberId) continue;
    // Once saved, the assessment above already counts it.
    if (row.walkthrough.assessmentId) continue;
    busy.push({ startsAt: row.walkthrough.startsAt, endsAt: row.walkthrough.endsAt });
  }
  const events = await ctx.db
    .query("calendarEvents")
    .withIndex("by_company_start", (q) => q.eq("companyId", company._id).gte("startsAt", from - 2 * DAY).lt("startsAt", to))
    .take(1000);
  for (const event of events) {
    if (event.status !== "scheduled" || !event.memberIds.includes(memberId)) continue;
    busy.push({ startsAt: event.startsAt, endsAt: event.endsAt });
  }
  return busy;
}

const overlaps = (a: Slot, b: Slot, buffer: number) => a.startsAt < b.endsAt + buffer && b.startsAt < a.endsAt + buffer;

/** The times a prospect may choose, from now, inside the hours, with nothing in the way. */
export async function openSlots(ctx: Ctx, company: Doc<"companies">, schedule: WalkthroughSchedule, now: number, options: { days?: number; ignore?: { requestId?: Id<"prospectorRequests">; assessmentId?: Id<"assessments"> } } = {}): Promise<Slot[]> {
  const tz = company.timezone;
  const earliest = now + schedule.minNoticeHours * HOUR;
  const horizon = Math.min(schedule.horizonDays, options.days ?? schedule.horizonDays, 60);
  const today = dateIn(now, tz);
  const last = now + horizon * DAY;
  const busy = await busyOf(ctx, company, schedule.memberId, now, last + DAY, options.ignore);
  const buffer = schedule.bufferMinutes * MINUTE;
  const out: Slot[] = [];
  for (let i = 0; i <= horizon; i += 1) {
    const date = addDays(today, i);
    if (schedule.exceptions.includes(date)) continue;
    const weekday = weekdayOf(date);
    for (const window of schedule.hours.filter((h) => h.weekday === weekday)) {
      for (let minute = window.start; minute + schedule.durationMinutes <= window.end; minute += STEP_MINUTES) {
        const startsAt = localInstant(date, minute, tz);
        const slot = { startsAt, endsAt: startsAt + schedule.durationMinutes * MINUTE };
        if (startsAt < earliest || startsAt > last) continue;
        if (busy.some((b) => overlaps(slot, b, buffer))) continue;
        out.push(slot);
      }
    }
    if (out.length >= 120) break;
  }
  return out;
}

/** Checks one chosen time again, in the transaction that books it. Throws the reason when it's gone. */
export async function requireOpen(ctx: MutationCtx, company: Doc<"companies">, schedule: WalkthroughSchedule, startsAt: number, now: number, ignore?: { requestId?: Id<"prospectorRequests">; assessmentId?: Id<"assessments"> }): Promise<Slot> {
  const open = await openSlots(ctx, company, schedule, now, { ignore });
  const slot = open.find((s) => s.startsAt === startsAt);
  if (!slot) throw userError("That time was just taken or is no longer available. Please choose another.", "conflict");
  return slot;
}

export type ScheduleInput = {
  enabled: boolean;
  memberId: Id<"members">;
  durationMinutes: number;
  bufferMinutes: number;
  hours: { weekday: number; start: number; end: number }[];
  exceptions: string[];
  minNoticeHours: number;
  horizonDays: number;
};

/** Cleans hours as a person typed them: whole quarter hours, inside the day, a start before its end, at most three windows a day. */
export function cleanSchedule(input: ScheduleInput): ScheduleInput {
  const duration = Math.round(input.durationMinutes);
  if (!Number.isFinite(duration) || duration < 15 || duration > 240) throw userError("A walkthrough lasts between 15 minutes and 4 hours.");
  const buffer = Math.round(input.bufferMinutes);
  if (!Number.isFinite(buffer) || buffer < 0 || buffer > 120) throw userError("Keep the buffer between 0 and 120 minutes.");
  const hours = input.hours
    .map((h) => ({ weekday: Math.floor(h.weekday), start: Math.round(h.start / 15) * 15, end: Math.round(h.end / 15) * 15 }))
    .filter((h) => h.weekday >= 0 && h.weekday <= 6);
  for (const h of hours) {
    if (h.start < 0 || h.end > 24 * 60 || h.end <= h.start) throw userError("Each day's walkthrough hours need a start before their end.");
    if (h.end - h.start < duration) throw userError("Each window must be at least as long as one walkthrough.");
  }
  for (let d = 0; d < 7; d += 1) if (hours.filter((h) => h.weekday === d).length > 3) throw userError("At most three windows a day.");
  const exceptions = [...new Set(input.exceptions.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)))].sort().slice(0, 120);
  const minNoticeHours = Math.max(1, Math.min(168, Math.round(input.minNoticeHours)));
  const horizonDays = Math.max(3, Math.min(60, Math.round(input.horizonDays)));
  return { enabled: input.enabled, memberId: input.memberId, durationMinutes: duration, bufferMinutes: buffer, hours, exceptions, minNoticeHours, horizonDays };
}
