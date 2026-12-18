/**
 * How much more work the company can take, counted in cleaner-hours (docs/marketing/02-execution.md).
 *
 * A visit that needs two cleaners for two hours uses four cleaner-hours, not two. So 40 free cleaner-hours at that
 * size is 10 visits, not 20. Marketing reads this before it suggests more spend: there is no point paying for leads
 * the crews can't serve. The arithmetic is pure (`servicesThatFit`, `capacityPlan`); `freeCleanerHours` gathers it.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/** Whole visits of one size that fit in the free cleaner-hours. A visit's size is its crew times its hours. */
export function servicesThatFit(input: { freeCleanerHours: number; crewSize: number; hoursPerService: number }): number {
  const size = Math.max(1, input.crewSize) * input.hoursPerService;
  if (!(size > 0) || !(input.freeCleanerHours > 0)) return 0;
  return Math.floor(input.freeCleanerHours / size + 1e-9);
}

export type CapacityPlan = {
  freeCleanerHours: number;
  /** The visit size used: crew and hours. */
  crewSize: number;
  hoursPerService: number;
  services: number;
  /** Leads needed to fill it, at the booking rate seen. Null when the rate isn't known yet. */
  leadsToFill: number | null;
  /** What those leads would cost at the cost per lead seen. Null when either figure isn't known. */
  spendToFillCents: number | null;
  /** Free capacity is at most this share of what crews offered: a raise in spend is not suggested. */
  tight: boolean;
};

/** What capacity means for marketing: how many visits fit, and roughly what filling them takes. */
export function capacityPlan(input: { freeCleanerHours: number; offeredCleanerHours: number; crewSize: number; hoursPerService: number; leadToBooking: number | null; costPerLeadCents: number | null }): CapacityPlan {
  const services = servicesThatFit(input);
  const leadsToFill = input.leadToBooking && input.leadToBooking > 0 ? Math.ceil(services / input.leadToBooking) : null;
  return {
    freeCleanerHours: Math.max(0, Math.round(input.freeCleanerHours * 10) / 10),
    crewSize: Math.max(1, input.crewSize),
    hoursPerService: input.hoursPerService,
    services,
    leadsToFill,
    spendToFillCents: leadsToFill !== null && input.costPerLeadCents !== null ? leadsToFill * input.costPerLeadCents : null,
    tight: input.offeredCleanerHours <= 0 || input.freeCleanerHours / input.offeredCleanerHours < 0.15,
  };
}

/** Minutes two ranges share. */
const overlap = (a0: number, a1: number, b0: number, b1: number) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));

/**
 * The next `days` days on the company's clock: cleaner-hours offered (weekly availability, less time off) and
 * booked (each scheduled visit's length times its crew). A typical visit's size comes from the last 90 days of
 * completed visits, or two hours for one cleaner when there are none. Read-only.
 */
export async function freeCleanerHours(ctx: QueryCtx, company: Doc<"companies">, now: number, days = 14): Promise<{ offered: number; booked: number; free: number; crewSize: number; hoursPerService: number; cleaners: number }> {
  const end = now + days * DAY;
  const cleaners = (
    await ctx.db
      .query("cleaners")
      .withIndex("by_company_status", (q) => q.eq("companyId", company._id).eq("status", "ready"))
      .take(300)
  ).map((c) => c._id);
  let offeredMinutes = 0;
  const formatter = new Intl.DateTimeFormat("en-US", { timeZone: company.timezone, weekday: "short", hour: "numeric", minute: "numeric", hourCycle: "h23" });
  const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  for (const cleanerId of cleaners) {
    const windows = await ctx.db
      .query("availabilityWindows")
      .withIndex("by_company_cleaner", (q) => q.eq("companyId", company._id).eq("cleanerId", cleanerId as Id<"cleaners">))
      .take(50);
    if (!windows.length) continue;
    const off = await ctx.db
      .query("timeOff")
      .withIndex("by_company_cleaner_end", (q) => q.eq("companyId", company._id).eq("cleanerId", cleanerId as Id<"cleaners">).gte("endsAt", now))
      .take(50);
    for (let at = now; at < end; at += DAY) {
      const parts = Object.fromEntries(formatter.formatToParts(at).map((p) => [p.type, p.value]));
      const weekday = WEEKDAYS.indexOf(parts.weekday ?? "");
      const midnight = at - (Number(parts.hour) * 60 + Number(parts.minute)) * 60_000;
      for (const w of windows.filter((row) => row.weekday === weekday)) {
        const s = midnight + w.startMinute * 60_000;
        const e = midnight + w.endMinute * 60_000;
        const away = off.reduce((sum, t) => sum + overlap(s, e, t.startsAt, t.endsAt), 0);
        offeredMinutes += Math.max(0, (overlap(s, e, now, end) - away) / 60_000);
      }
    }
  }
  let bookedMinutes = 0;
  const upcoming = await ctx.db
    .query("jobs")
    .withIndex("by_company_start", (q) => q.eq("companyId", company._id).gte("startsAt", now).lt("startsAt", end))
    .take(2000);
  for (const job of upcoming) {
    if (job.status === "cancelled") continue;
    bookedMinutes += ((job.endsAt - job.startsAt) / 60_000) * Math.max(1, job.requiredCrew ?? 1);
  }
  const recent = await ctx.db
    .query("jobs")
    .withIndex("by_company_start", (q) => q.eq("companyId", company._id).gte("startsAt", now - 90 * DAY).lt("startsAt", now))
    .take(500);
  const done = recent.filter((job) => job.status === "completed" && job.endsAt > job.startsAt);
  const median = (values: number[]) => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted.length ? sorted[Math.floor(sorted.length / 2)] : null;
  };
  const crewSize = median(done.map((job) => Math.max(1, job.requiredCrew ?? 1))) ?? 1;
  const hoursPerService = Math.round(((median(done.map((job) => (job.endsAt - job.startsAt) / HOUR)) ?? 2) * 4)) / 4 || 2;
  const offered = offeredMinutes / 60;
  const booked = bookedMinutes / 60;
  return { offered, booked, free: Math.max(0, offered - booked), crewSize, hoursPerService, cleaners: cleaners.length };
}
