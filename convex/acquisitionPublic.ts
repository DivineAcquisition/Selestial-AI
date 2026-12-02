/**
 * What the public acquisition pages may ask the backend (docs/sales/acquisition.md).
 *
 *   calendar   which calendar new booking sessions use, and when the scheduled switch happens. The same for every
 *              visitor; never a prospect, a staff name or the override's reason.
 *   noteVisit  the pre-call page, through Selestial's web server (PUBLIC_FORM_SECRET): the visitor's own consent
 *              and campaign record for the booking named by iClosed's invitee id. It proves nothing by itself: it is
 *              applied only to a booking already verified with iClosed's API, and it never reveals whether one exists
 *              beyond returning an opaque event id for de-duplicating the browser's Schedule event.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import { journeyArg, checkedJourney } from "./lib/acquisition/journey";
import { publicQuery, serverMutation } from "./lib/builders";
import { allow } from "./lib/rateLimit";
import { decideCalendar, parseLaunchAt } from "./lib/prospects/calendar";
import { applyVisit, settingsOf } from "./lib/prospects/records";

export const calendar = publicQuery({
  args: {},
  handler: async (ctx) => {
    const settings = await settingsOf(ctx);
    const decision = decideCalendar({ launchAt: parseLaunchAt(process.env.ACQUISITION_ICLOSED_LAUNCH_AT), override: settings?.override ? { ...settings.override, setBy: "staff" } : null, now: Date.now() });
    return { provider: decision.provider, switchAt: decision.switchAt };
  },
});

const UUID = /^[A-Za-z0-9-]{8,80}$/;

export const noteVisit = serverMutation({
  args: { inviteeUuid: v.string(), journey: v.optional(journeyArg), visitorKey: v.string() },
  handler: async (ctx, args): Promise<{ scheduleEventId: string | null }> => {
    const uuid = args.inviteeUuid.trim();
    if (!UUID.test(uuid)) return { scheduleEventId: null };
    if (!(await allow(ctx, `prospect-visit:${args.visitorKey.slice(0, 64)}`, 20, 3_600_000))) return { scheduleEventId: null };
    const now = Date.now();
    const facts = checkedJourney(args.journey, now);
    const existing = await ctx.db
      .query("prospectVisits")
      .withIndex("by_invitee", (q) => q.eq("inviteeUuid", uuid))
      .first();
    if (!existing) {
      await ctx.db.insert("prospectVisits", {
        inviteeUuid: uuid,
        adsAllowed: facts.adsAllowed,
        ...(facts.consentAt !== undefined ? { consentAt: facts.consentAt } : {}),
        ...(facts.fbp ? { fbp: facts.fbp } : {}),
        ...(facts.fbc ? { fbc: facts.fbc } : {}),
        ...(facts.attribution?.first ? { first: facts.attribution.first } : {}),
        ...(facts.attribution?.last ? { last: facts.attribution.last } : {}),
        createdAt: now,
      });
    }
    // Already verified? Apply now; otherwise it is applied when the booking is read back from iClosed.
    const appointment = await ctx.db
      .query("prospectAppointments")
      .withIndex("by_invitee", (q) => q.eq("inviteeUuid", uuid))
      .first();
    if (!appointment) return { scheduleEventId: null };
    await applyVisit(ctx, appointment.prospectId, uuid);
    const prospect = await ctx.db.get(appointment.prospectId);
    if (!prospect?.adsAllowed) return { scheduleEventId: null };
    // The server copy exists (queued when the booking was verified, under the consent known then); the browser may
    // send its copy with the same id so Meta keeps one.
    const eventId = `schedule_${appointment._id}`;
    const row = await ctx.db
      .query("metaEvents")
      .withIndex("by_event_id", (q) => q.eq("eventId", eventId))
      .first();
    if (row?.status === "suppressed_consent") {
      await ctx.db.patch(row._id, { status: "pending", updatedAt: now, browserIdIssuedAt: now });
      await ctx.scheduler.runAfter(0, internal.metaConversions.deliver, { id: row._id });
    }
    else if (row) await ctx.db.patch(row._id, { browserIdIssuedAt: now });
    return { scheduleEventId: row ? eventId : null };
  },
});
