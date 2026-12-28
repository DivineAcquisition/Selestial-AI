/**
 * A session's own time, kept true to what the session is now. Taking one and putting one back live here, so choosing a
 * time, changing the home, switching the service and an answer that turns the booking into a request all follow one
 * rule: a crew is reserved only for a booking that can be booked, for as long as that visit takes, by that service.
 */
import { internal } from "../../_generated/api";
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { acquireHold, holdLive, occupied, releaseHolds, type Need } from "./capacity";
import type { Loaded } from "./session";
import type { SessionQuote } from "./schema";

type Session = Doc<"bookingSessions">;

/** What the chosen service needs of a time. Null before there is one. */
export function needOf(L: Loaded, session: Pick<Session, "postalCode">, quote: SessionQuote | null): Need | null {
  const row = quote ? L.offered.find((r) => r.service.key === quote.serviceKey) : null;
  if (!quote || !row) return null;
  return { crew: quote.crew, skills: row.spec.team.skills, postalCode: session.postalCode ?? "", elapsedMinutes: quote.elapsedMinutes, windowMinutes: quote.windowMinutes };
}

/** Reserves a time for the session and writes it down. The time it held before is let go only when this one is taken. */
export async function holdTime(ctx: MutationCtx, session: Session, L: Loaded, quote: SessionQuote, need: Need, at: { date: string; startsAt: number; sameDay?: boolean }): Promise<{ ok: true } | { ok: false; why: string }> {
  const held = await acquireHold(ctx, { company: L.company, sessionId: session._id, startsAt: at.startsAt, need, holdMinutes: L.settings.scheduling.holdMinutes, hours: L.business.hours, openTeam: L.settings.scheduling.payForPreferred });
  if (!held.ok) return held;
  await ctx.db.patch(held.holdId, { serviceKey: quote.serviceKey });
  const schedule = { date: at.date, startsAt: at.startsAt, windowMinutes: need.windowMinutes, preferredOnly: false, holdId: held.holdId, ...(at.sameDay ? { sameDay: true } : {}) };
  await ctx.db.patch(session._id, { schedule, versionNotice: undefined });
  Object.assign(session, { schedule, versionNotice: undefined });
  const hold = (await ctx.db.get(held.holdId))!;
  await ctx.scheduler.runAt(hold.expiresAt, internal.bookingOps.expireHold, { holdId: held.holdId });
  return { ok: true };
}

const PICK_AGAIN = "Your choice changes how long the visit takes, and the time you had no longer fits. Please pick a time again.";
const GONE = "The time you had was taken while this booking was a request. Please pick a time again.";

/**
 * Called while a session is worked out again. `reason` is why it would be a request, or null when it can be booked.
 * Answers true when the time changed in any way, so the price is worked out again for what it is now.
 */
export async function settleTime(ctx: MutationCtx, session: Session, L: Loaded, quote: SessionQuote, reason: string | null): Promise<boolean> {
  const time = session.schedule;
  if (!time) return false;
  const hold = time.holdId ? await ctx.db.get(time.holdId) : null;
  const keep = async (schedule: Session["schedule"], notice?: string) => {
    await ctx.db.patch(session._id, { schedule, ...(notice ? { versionNotice: notice } : {}) });
    Object.assign(session, { schedule, ...(notice ? { versionNotice: notice } : {}) });
  };
  // A request reserves nobody. The time stays as what the customer would like, unless their address is only still being
  // looked up, which takes seconds and usually ends with the same booking.
  if (reason !== null) {
    if (time.preferredOnly || !holdLive(hold) || (reason === "area_check" && session.areaLookup?.state !== "not_found")) return false;
    await releaseHolds(ctx, session.companyId, session._id);
    await keep({ date: time.date, startsAt: time.startsAt, windowMinutes: time.windowMinutes, preferredOnly: true, wasHeld: true, ...(time.sameDay ? { sameDay: true } : {}) });
    return true;
  }
  // Today was chosen for another service, or the Owner stopped selling today for this one.
  if (time.sameDay && !L.settings.scheduling.sameDay?.serviceKeys.includes(quote.serviceKey)) {
    await releaseHolds(ctx, session.companyId, session._id);
    await keep(undefined, "This service can't be booked for today. Please choose another day.");
    return true;
  }
  const need = needOf(L, session, quote);
  if (!need) return false;
  const again = time.preferredOnly ? time.wasHeld === true : holdLive(hold) && (hold!.crew !== need.crew || hold!.endsAt !== occupied(time.startsAt, need).endsAt || (hold!.serviceKey !== undefined && hold!.serviceKey !== quote.serviceKey));
  if (!again) return false;
  // The same time, for the visit as it is now. Never another one, and never the old length (platform review P3-033).
  if ((await holdTime(ctx, session, L, quote, need, time)).ok) return true;
  await releaseHolds(ctx, session.companyId, session._id);
  await keep(undefined, time.preferredOnly ? GONE : PICK_AGAIN);
  return true;
}
