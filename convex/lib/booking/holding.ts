/**
 * A session's own times, kept true to what the session is now. Taking one and putting one back live here, so choosing a
 * time, changing the home, switching the service and an answer that turns the booking into a request all follow one
 * rule: a crew is reserved only for a booking that can be booked, for as long as that visit takes, by that service.
 *
 * Two visits sold together have two times. They are taken and let go in one transaction, end at the same moment, and the
 * second only stands while it is inside the offer's days after the first (pairs.ts).
 */
import { internal } from "../../_generated/api";
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { acquireHolds, holdLive, occupied, releaseHolds, type Need, type Want } from "./capacity";
import { inWindow } from "./pairQuote";
import { daysWords } from "./pairs";
import { offeredRow, quotedRow, type Loaded } from "./session";
import type { ChosenTime, SessionQuote } from "./schema";

type Session = Doc<"bookingSessions">;

/** What a visit needs of a time, from the services as they are published now. Null before there is a price to read it from. */
export function needOf(L: Loaded, session: Pick<Session, "postalCode">, quote: SessionQuote | null, visit: 1 | 2 = 1): Need | null {
  const part = visit === 2 ? quote?.pair?.second : quote;
  const row = part ? offeredRow(L, part.serviceKey) : null;
  if (!part || !row) return null;
  return { crew: part.crew, skills: row.spec.team.skills, postalCode: session.postalCode ?? "", elapsedMinutes: part.elapsedMinutes, windowMinutes: part.windowMinutes };
}

/** Every time this booking needs kept, from the versions its price was made with, whatever Services published since. */
export async function wantsOf(ctx: QueryCtx, L: Loaded, session: Session, quote: SessionQuote): Promise<Want[]> {
  const out: Want[] = [];
  for (const visit of [1, 2] as const) {
    const time = visit === 1 ? session.schedule : quote.pair ? session.followUp : undefined;
    const part = visit === 1 ? quote : quote.pair?.second;
    if (!time || !part) continue;
    const row = await quotedRow(ctx, L, part);
    out.push({ visit, startsAt: time.startsAt, serviceKey: part.serviceKey, need: { crew: part.crew, skills: row?.spec.team.skills ?? [], postalCode: session.postalCode ?? "", elapsedMinutes: part.elapsedMinutes, windowMinutes: part.windowMinutes } });
  }
  return out;
}

const field = (visit: 1 | 2) => (visit === 2 ? "followUp" : "schedule");

type At = Pick<ChosenTime, "date" | "startsAt" | "sameDay">;

/** Reserves times for the session, all or none, and writes them down. What it held before is let go only when they are taken. */
export async function holdTimes(ctx: MutationCtx, session: Session, L: Loaded, times: { visit: 1 | 2; serviceKey: string; need: Need; at: At }[]): Promise<{ ok: true } | { ok: false; why: string; visit: 1 | 2 }> {
  const held = await acquireHolds(ctx, { company: L.company, sessionId: session._id, wants: times.map(({ visit, serviceKey, need, at }) => ({ visit, serviceKey, need, startsAt: at.startsAt })), holdMinutes: L.settings.scheduling.holdMinutes, openTeam: L.settings.scheduling.payForPreferred });
  if (!held.ok) return held;
  const patch: Partial<Session> = { versionNotice: undefined };
  for (const [i, { visit, need, at }] of times.entries()) patch[field(visit)] = { date: at.date, startsAt: at.startsAt, windowMinutes: need.windowMinutes, preferredOnly: false, holdId: held.holds[i]!, ...(at.sameDay ? { sameDay: true } : {}) };
  await ctx.db.patch(session._id, patch);
  Object.assign(session, patch);
  for (const holdId of held.holds) await ctx.scheduler.runAt((await ctx.db.get(holdId))!.expiresAt, internal.bookingOps.expireHold, { holdId });
  return { ok: true };
}

const PICK_AGAIN = "Your choice changes how long the visit takes, and the time you had no longer fits. Please pick a time again.";
const GONE = "The time you had was taken while this booking was a request. Please pick a time again.";
const SECOND_AGAIN = "The time for your second visit no longer fits. Please pick it again.";

/**
 * Called while a session is worked out again. `reason` is why it would be a request, or null when it can be booked.
 * Answers true when a time changed in any way, so the price is worked out again for what it is now.
 */
export async function settleTime(ctx: MutationCtx, session: Session, L: Loaded, quote: SessionQuote, reason: string | null): Promise<boolean> {
  const time = session.schedule;
  if (!time) return dropSecond(ctx, session);
  const keep = async (patch: Partial<Pick<Session, "schedule" | "followUp">>, notice?: string) => {
    const next = { ...patch, ...(notice ? { versionNotice: notice } : {}) };
    await ctx.db.patch(session._id, next);
    Object.assign(session, next);
  };
  const live = async (at: ChosenTime | undefined) => holdLive(at?.holdId ? await ctx.db.get(at.holdId) : null);
  // A request reserves nobody. The time stays as what the customer would like, unless their address is only still being
  // looked up, which takes seconds and usually ends with the same booking.
  if (reason !== null) {
    if (!quote.pair && (await dropSecond(ctx, session))) return true;
    if (time.preferredOnly || (!(await live(time)) && !(await live(session.followUp))) || (reason === "area_check" && session.areaLookup?.state !== "not_found")) return false;
    await releaseHolds(ctx, session.companyId, session._id);
    const wish = (at: ChosenTime): ChosenTime => ({ date: at.date, startsAt: at.startsAt, windowMinutes: at.windowMinutes, preferredOnly: true, wasHeld: true, ...(at.sameDay ? { sameDay: true } : {}) });
    await keep({ schedule: wish(time), ...(session.followUp ? { followUp: wish(session.followUp) } : {}) });
    return true;
  }
  // Today was chosen for another service, or the Owner stopped selling today for this one.
  if (time.sameDay && !L.settings.scheduling.sameDay?.serviceKeys.includes(quote.serviceKey)) {
    await releaseHolds(ctx, session.companyId, session._id);
    await keep({ schedule: undefined, followUp: undefined }, "This service can't be booked for today. Please choose another day.");
    return true;
  }
  // One visit was chosen instead of two, or the first moved so far that the second is outside the offer.
  const pair = quote.pair;
  let changed = false;
  if (session.followUp && (!pair || !inWindow(time.date, session.followUp.date, pair))) {
    changed = await dropSecond(ctx, session, pair ? `The second visit has to be ${daysWords(pair)} after the first, so please choose its time again.` : undefined);
  }
  const need = needOf(L, session, quote);
  if (!need) return changed;
  const stale = async (at: ChosenTime, wanted: Need, serviceKey: string): Promise<boolean> => {
    if (at.preferredOnly) return at.wasHeld === true;
    const hold = at.holdId ? await ctx.db.get(at.holdId) : null;
    return holdLive(hold) && (hold!.crew !== wanted.crew || hold!.endsAt !== occupied(at.startsAt, wanted).endsAt || (hold!.serviceKey !== undefined && hold!.serviceKey !== serviceKey));
  };
  // The same times, for the visits as they are now. Never another one, and never the old length (platform review P3-033).
  const again: Parameters<typeof holdTimes>[3] = [];
  if (await stale(time, need, quote.serviceKey)) again.push({ visit: 1, serviceKey: quote.serviceKey, need, at: time });
  const secondNeed = pair && session.followUp ? needOf(L, session, quote, 2) : null;
  if (secondNeed && (await stale(session.followUp!, secondNeed, pair!.second.serviceKey))) again.push({ visit: 2, serviceKey: pair!.second.serviceKey, need: secondNeed, at: session.followUp! });
  if (!again.length) return changed;
  const held = await holdTimes(ctx, session, L, again);
  if (held.ok) return true;
  // The first visit's time stands on its own; without it there is no second.
  if (held.visit === 2) {
    const first = again.filter((want) => want.visit === 1);
    if (!first.length || (await holdTimes(ctx, session, L, first)).ok) return dropSecond(ctx, session, SECOND_AGAIN);
  }
  await releaseHolds(ctx, session.companyId, session._id);
  await keep({ schedule: undefined, followUp: undefined }, time.preferredOnly ? GONE : PICK_AGAIN);
  return true;
}

/** Lets the second visit's time go, with why when there is something to say. */
async function dropSecond(ctx: MutationCtx, session: Session, notice?: string): Promise<boolean> {
  if (!session.followUp) return false;
  await releaseHolds(ctx, session.companyId, session._id, 2);
  const patch = { followUp: undefined, ...(notice ? { versionNotice: notice } : {}) };
  await ctx.db.patch(session._id, patch);
  Object.assign(session, patch);
  return true;
}


