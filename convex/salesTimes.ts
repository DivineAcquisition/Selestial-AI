/**
 * Times to offer in the internal booking: for a day, each arrival time with whether a crew is really free
 * (ready cleaners' availability, less crew already promised to visits and other bookings' holds), and for
 * the next two weeks, how open each day is. Operating hours only decide which times are candidates; they
 * never make a time "available" on their own.
 *
 * Nothing here holds time. Requesting the booking checks the chosen time again and holds it in the same
 * transaction (convex/bookings.ts), so a time taken in between is refused there with the reason.
 */
import { v } from "convex/values";

import type { Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { owned } from "./lib/access";
import { companyQuery, type MemberAccess } from "./lib/builders";
import { userError } from "./lib/errors";
import { checkCapacity, placeOf, type CapacityPlace } from "./lib/sales/capacity";
import { addDays, localInstant } from "./lib/sales/cadence";
import type { DraftBody } from "./lib/sales/draft";
import { bookingDetails, priceBooking } from "./lib/sales/pricing";
import { candidates, DEFAULT_DAY, dayState, sampleTimes, type SlotState } from "./lib/sales/times";
import { businessSettingsOf } from "./lib/settings/business";

const DATE = /^\d{4}-\d{2}-\d{2}$/;

type Visit = { minutes: number; crew: number; place?: CapacityPlace };

/**
 * The visit's length and crew from its priced service, without its date (which these queries choose), and the place
 * it is for: a time is open only when a cleaner who works in the property's ZIP, with the service's skills, is free.
 */
async function visitOf(ctx: QueryCtx & MemberAccess, draftId: Id<"salesDrafts">): Promise<Visit | null> {
  const draft = await owned(ctx, draftId);
  const body: DraftBody = { ...(draft.body as DraftBody), schedule: undefined };
  const property = draft.propertyId ? await owned(ctx, draft.propertyId) : null;
  const pricing = await priceBooking(ctx, ctx.company, body, draft.bookingKind, property?.address.postalCode ?? null, bookingDetails(property, draft.body as DraftBody));
  if (pricing.durationMinutes === null || pricing.crew === null) return null;
  return { minutes: pricing.durationMinutes, crew: pricing.crew, ...(property ? { place: { ...(await placeOf(ctx, property.address.postalCode, pricing.first ?? pricing.visit)), byPerson: true } } : {}) };
}

export const day = companyQuery({
  args: { draftId: v.id("salesDrafts"), date: v.string() },
  handler: async (ctx, args) => {
    if (!DATE.test(args.date)) throw userError("Choose a date.");
    const visit = await visitOf(ctx, args.draftId);
    if (!visit) return { ready: false as const, why: "Choose a service first: its length and crew decide which times fit." };
    const settings = businessSettingsOf(ctx.company);
    const tz = ctx.company.timezone;
    const times = candidates(settings.hours, args.date, visit.minutes);
    const slots = [];
    for (const { minute } of times) {
      const startsAt = localInstant(args.date, minute, tz);
      const answer = await checkCapacity(ctx, ctx.company, { startsAt, endsAt: startsAt + visit.minutes * 60_000 }, visit.crew, undefined, visit.place);
      slots.push({ minute, startsAt, endsAt: startsAt + visit.minutes * 60_000, state: answer.state as SlotState, why: answer.why, calendarNote: answer.calendarNote });
    }
    return {
      ready: true as const,
      date: args.date,
      timezone: tz,
      minutes: visit.minutes,
      crew: visit.crew,
      hoursSet: settings.hours.length > 0,
      defaultHours: settings.hours.length ? null : DEFAULT_DAY,
      closed: times.length === 0,
      slots,
    };
  },
});

export const overview = companyQuery({
  args: { draftId: v.id("salesDrafts"), from: v.string(), days: v.optional(v.number()) },
  handler: async (ctx, args) => {
    if (!DATE.test(args.from)) throw userError("Choose a date.");
    const count = Math.max(1, Math.min(14, Math.round(args.days ?? 14)));
    const visit = await visitOf(ctx, args.draftId);
    if (!visit) return { ready: false as const, days: [] };
    const settings = businessSettingsOf(ctx.company);
    const tz = ctx.company.timezone;
    const out = [];
    for (let i = 0; i < count; i += 1) {
      const date = addDays(args.from, i);
      const sample = sampleTimes(candidates(settings.hours, date, visit.minutes));
      const states: SlotState[] = [];
      for (const { minute } of sample) {
        const startsAt = localInstant(date, minute, tz);
        states.push((await checkCapacity(ctx, ctx.company, { startsAt, endsAt: startsAt + visit.minutes * 60_000 }, visit.crew, undefined, visit.place)).state);
      }
      out.push({ date, state: dayState(states) });
    }
    return { ready: true as const, days: out };
  },
});
