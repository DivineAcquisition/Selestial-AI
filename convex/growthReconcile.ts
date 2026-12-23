/**
 * Staff › Growth › Settings › Bookings: whether Selestial's own booked calls agree everywhere (docs/sales/acquisition.md,
 * "Reconciliation"). One window, one definition of a booking (a run of reschedules, counted once at its first signed
 * confirmation), followed through each system, with every difference explained by a reason and none estimated.
 *
 *   overview   read-only: the counts, the gaps, and who owns each message
 *   apply      an admin files the bookings they chose. Quiet: no journey starts and nothing goes to GoHighLevel, so a
 *              correction of the past never messages anyone. A person sends a record to GoHighLevel from its own page.
 */
import { v } from "convex/values";

import type { Doc } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { staffMutation, staffQuery } from "./lib/builders";
import { chainConsent, firstVerifiedAt, providerOf, scheduleEventId } from "./lib/demo/chain";
import { sequenceSettings } from "./lib/demo/sequence/settings";
import { userError } from "./lib/errors";
import { ownershipMatrix } from "./lib/growth/ownership";
import { audit, growthSettings } from "./lib/growth/records";
import { CAL_REVIEW, fileCalBooking, standing, type CalStanding } from "./lib/prospects/cal";

const DAY = 86_400_000;
/** Bookings read at once: each is followed through its moves and into four other tables, and one query may make 4,096 reads. */
const CAP = 400;
const MAX_DAYS = 92;
/** The most bookings one approval files. */
export const MAX_APPLY = 25;

const WHY: Record<CalStanding, string> = {
  ready: "Confirmed by Cal.com, and not in the pipeline as it stands now.",
  filed: "In the pipeline.",
  not_cal: "Taken by another calendar.",
  unverified: "Cal.com hasn't confirmed it.",
  waiting_for_host: "Waiting for the host to approve the time.",
  never_confirmed: "Cancelled or declined before it was ever confirmed.",
  not_a_sales_call: "Its event type or host isn't one of the sales calls listed on the server.",
  own_test: "Booked with the host's own address.",
  erased: "They asked to be forgotten, so it is never filed.",
  no_email: CAL_REVIEW.no_email,
  other_person: CAL_REVIEW.other_person,
};

async function bookingsIn(ctx: QueryCtx, from: number, to: number) {
  // A booking is confirmed minutes after it is first seen; a month back covers a late confirmation and its earlier moves.
  const rows = await ctx.db
    .query("demoBookings")
    .withIndex("by_first_seen", (q) => q.gte("firstSeenAt", from - 31 * DAY).lt("firstSeenAt", to))
    .take(CAP + 1);
  const seen = new Set<string>();
  const out = [];
  for (const row of rows.slice(0, CAP)) {
    const found = await standing(ctx, row);
    const root = found.chain[0];
    if (seen.has(root._id)) continue;
    const at = firstVerifiedAt(found.chain);
    if (at === undefined || at < from || at >= to) continue;
    seen.add(root._id);
    out.push({ ...found, root, at });
  }
  return { list: out, capped: rows.length > CAP };
}

/** Why a confirmed booking has no Meta event, or its state when it has one. */
async function metaState(ctx: QueryCtx, chain: Doc<"demoBookings">[], current: Doc<"demoBookings">): Promise<string> {
  const event = await ctx.db
    .query("metaEvents")
    .withIndex("by_event_id", (q) => q.eq("eventId", scheduleEventId(chain[0].uid)))
    .first();
  if (event) return event.status;
  const consent = chainConsent(chain);
  if (!consent) return "no_choice_recorded";
  if (!consent.adsAllowed) return "consent_denied";
  return current.status === "cancelled" ? "cancelled_first" : "missing";
}

export const overview = staffQuery({
  capability: "growth.read",
  args: { from: v.number(), to: v.number() },
  handler: async (ctx, args) => {
    if (!(args.to > args.from) || args.to - args.from > MAX_DAYS * DAY) throw userError(`Choose a window of up to ${MAX_DAYS} days.`);
    const { list, capped } = await bookingsIn(ctx, args.from, args.to);
    const byCalendar = { cal: 0, iclosed: 0, ghl: 0 };
    const pipeline: Record<string, number> = {};
    const crm: Record<string, number> = {};
    const meta: Record<string, number> = {};
    const outcomes = { attended: 0, no_show: 0, host_absent: 0, not_recorded: 0, cancelled: 0, upcoming: 0 };
    const gaps = [];
    const now = Date.now();
    const bump = (into: Record<string, number>, key: string) => (into[key] = (into[key] ?? 0) + 1);
    for (const item of list) {
      byCalendar[providerOf(item.current)] += 1;
      bump(meta, await metaState(ctx, item.chain, item.current));
      if (item.current.status === "cancelled") outcomes.cancelled += 1;
      else if (item.current.attended === true) outcomes.attended += 1;
      else if (item.current.attended === false) outcomes[item.current.absence === "attendee" ? "no_show" : "host_absent"] += 1;
      else if ((item.current.startTime ?? now) > now) outcomes.upcoming += 1;
      else outcomes.not_recorded += 1;
      if (providerOf(item.current) !== "cal") {
        bump(pipeline, "other_calendar");
        continue;
      }
      bump(pipeline, item.standing);
      if (item.standing === "filed") bump(crm, item.prospect?.ghlOpportunityId ? "in_ghl" : (item.prospect?.syncState ?? "not_sent"));
      else gaps.push({ bookingId: item.current._id, at: item.at, startTime: item.current.startTime ?? null, name: item.current.attendeeName ?? null, email: item.current.attendeeEmail ?? null, status: item.current.status, moved: item.chain.length > 1, standing: item.standing, why: WHY[item.standing], canFile: item.standing === "ready", known: item.prospect !== null });
    }

    const growth = await growthSettings(ctx);
    const demo = await sequenceSettings(ctx);
    const journeys = await ctx.db.query("growthJourneys").take(50);
    const founder = Object.entries(demo.founder).filter(([, on]) => on).map(([step]) => step);
    const logistics = Object.entries(demo.owners).filter(([, owner]) => owner === "selestial").map(([step]) => step);
    return {
      window: { from: args.from, to: args.to },
      capped,
      confirmed: list.length,
      byCalendar,
      /** Setup counts the same bookings, without the cancelled ones; Growth holds the ones filed. */
      setup: list.length - outcomes.cancelled,
      pipeline,
      crm,
      meta,
      outcomes,
      gaps: gaps.sort((a, b) => b.at - a.at).slice(0, 100),
      ghl: growth.ghl === "retired" ? ("retired" as const) : ("on" as const),
      ownership: ownershipMatrix({
        ghlOn: growth.ghl !== "retired",
        demoLive: demo.mode === "live",
        demoSteps: [...founder, ...logistics],
        growthLive: growth.automation === "live" && !growth.stopped,
        liveTriggers: journeys.filter((j) => j.publishedVersion !== undefined && j.mode === "live").map((j) => j.trigger.kind),
      }),
    };
  },
});

/** Files the bookings an admin chose from the list. Each is checked again; one that changed meanwhile is left alone. */
export const apply = staffMutation({
  capability: "growth.publish",
  args: { bookingIds: v.array(v.id("demoBookings")), confirm: v.literal("FILE") },
  handler: async (ctx, args) => {
    if (!args.bookingIds.length || args.bookingIds.length > MAX_APPLY) throw userError(`Choose between 1 and ${MAX_APPLY} bookings.`);
    let filed = 0;
    let left = 0;
    for (const id of new Set(args.bookingIds)) {
      const row = await ctx.db.get(id);
      if (row && (await standing(ctx, row)).standing === "ready") {
        await fileCalBooking(ctx, row, { quiet: true });
        filed += 1;
      } else left += 1;
    }
    await audit(ctx, ctx.staff._id, "cal_bookings_filed", `${filed} filed into the pipeline, ${left} left alone. Nothing was sent.`);
    return { filed, left };
  },
});
