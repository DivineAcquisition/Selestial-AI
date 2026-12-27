/**
 * Prospector's calls and visits (docs/prospector/06-calls-and-visits.md): who is worth a call or a visit today, what
 * to know before it, and what came of it. A person calls and visits; Prospector only prepares. The rules are in
 * lib/prospector/touches.ts. Reading is every member's; recording an outcome is an Owner's or a manager's, like
 * every other decision about an account.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { entitledBuilders } from "./lib/builders";
import { byMember, recordEvent } from "./lib/events";
import { geocodeUS } from "./lib/geocode";
import { settingsOf } from "./lib/prospector/settings";
import { brief, callList, doneToday, planTripAs, recentTouches, recordTouchAs, touchKindValidator, touchOutcomeValidator, visitList } from "./lib/prospector/touches";

const { companyQuery, managerMutation } = entitledBuilders({ agent: "prospector" });

const organizationId = v.id("prospectorOrganizations");

/** Prospector's opening screen: how many can be emailed, called and visited now, and what came in. */
export const today = companyQuery({
  args: {},
  handler: async (ctx) => {
    const settings = await settingsOf(ctx, ctx.companyId);
    if (!settings) return { started: false as const };
    const now = Date.now();
    const [calls, visits, ready, replied, all] = await Promise.all([
      callList(ctx, ctx.company, settings, now),
      visitList(ctx, ctx.company, settings, now),
      ...(["ready", "replied"] as const).map((stage) =>
        ctx.db
          .query("prospectorOrganizations")
          .withIndex("by_company_stage", (q) => q.eq("companyId", ctx.companyId).eq("stage", stage))
          .take(500),
      ),
      ctx.db
        .query("prospectorOrganizations")
        .withIndex("by_company_updated", (q) => q.eq("companyId", ctx.companyId))
        .order("desc")
        .take(1000),
    ] as const);
    const first = calls.today[0] ?? null;
    return {
      started: true as const,
      email: { ready: ready!.filter((org) => org.owner === "prospector" && org.pausedAt === undefined).length, target: ready![0]?.target ?? null },
      call: { count: calls.today.length, first: first ? { id: first.id, name: first.name, target: first.target } : null, noNumber: calls.noNumber },
      visit: { count: visits.stops.length, planned: visits.planned, first: visits.stops[0] ? { id: visits.stops[0].id, name: visits.stops[0].name, target: visits.stops[0].target } : null, noStreet: visits.noStreet },
      replies: replied!.filter((org) => org.owner === "prospector").length,
      accounts: all!.length,
    };
  },
});

export const calls = companyQuery({
  args: {},
  handler: async (ctx) => {
    const settings = await settingsOf(ctx, ctx.companyId);
    if (!settings) return { started: false as const };
    const now = Date.now();
    const list = await callList(ctx, ctx.company, settings, now);
    const never = await ctx.db
      .query("prospectorOrganizations")
      .withIndex("by_company_stage", (q) => q.eq("companyId", ctx.companyId).eq("stage", "do_not_contact"))
      .order("desc")
      .take(100);
    return { started: true as const, ...list, done: await doneToday(ctx, ctx.company, "call", now), never: never.map((org) => ({ id: org._id, name: org.name, why: org.nextAction ?? null })), past: await recentTouches(ctx, ctx.companyId, "call"), canManage: ctx.role !== "office" };
  },
});

export const visits = companyQuery({
  args: {},
  handler: async (ctx) => {
    const settings = await settingsOf(ctx, ctx.companyId);
    if (!settings) return { started: false as const };
    const now = Date.now();
    return { started: true as const, ...(await visitList(ctx, ctx.company, settings, now)), done: await doneToday(ctx, ctx.company, "visit", now), past: await recentTouches(ctx, ctx.companyId, "visit"), canManage: ctx.role !== "office" };
  },
});

/** One business, ready to call or to walk into. Null for another company's. */
export const prepare = companyQuery({
  args: { kind: touchKindValidator, organizationId },
  handler: async (ctx, args) => brief(ctx, ctx, args.kind, args.organizationId, Date.now()),
});

/** What happened on a call or a visit, and the one thing that follows from it. */
export const record = managerMutation({
  args: {
    organizationId,
    kind: touchKindValidator,
    outcome: touchOutcomeValidator,
    note: v.optional(v.string()),
    callBackAt: v.optional(v.number()),
    noticed: v.optional(v.array(v.string())),
    person: v.optional(v.object({ name: v.optional(v.string()), email: v.optional(v.string()), phone: v.optional(v.string()), emailOk: v.optional(v.boolean()), when: v.optional(v.string()) })),
  },
  handler: (ctx, args) => recordTouchAs(ctx, args),
});

/** Keeps the stops a person chose. Ones with no place on the map yet are looked up from their address alone. */
export const planTrip = managerMutation({
  args: { organizationIds: v.array(organizationId) },
  handler: async (ctx, args) => {
    const { toLocate } = await planTripAs(ctx, args.organizationIds);
    for (const id of toLocate) await ctx.scheduler.runAfter(0, internal.prospectorTouches.locate, { organizationId: id });
    const settings = (await settingsOf(ctx, ctx.companyId))!;
    await recordEvent(ctx, { companyId: ctx.companyId, type: "prospector.trip_planned", actor: byMember(ctx), subject: { table: "prospectorSettings", id: settings._id }, data: { stops: args.organizationIds.length } });
    return null;
  },
});

// ── The map ────────────────────────────────────────────────────────────────────────────

export const addressOf = internalQuery({
  args: { organizationId },
  handler: async (ctx, args) => {
    const org = await ctx.db.get(args.organizationId);
    if (!org?.address?.line1 || org.address.lat !== undefined) return null;
    return { line1: org.address.line1, city: org.address.city ?? "", region: org.address.state ?? "", postalCode: org.address.postalCode ?? "" };
  },
});

/** Only the street address is sent, to the Census Bureau's public lookup (lib/geocode.ts). No match leaves it off the map. */
export const locate = internalAction({
  args: { organizationId },
  handler: async (ctx, args) => {
    const address = await ctx.runQuery(internal.prospectorTouches.addressOf, args);
    if (!address) return null;
    const found = await geocodeUS(address);
    if (found) await ctx.runMutation(internal.prospectorTouches.saveLocation, { organizationId: args.organizationId, line1: address.line1, lat: found.lat, lng: found.lng });
    return null;
  },
});

export const saveLocation = internalMutation({
  args: { organizationId, line1: v.string(), lat: v.number(), lng: v.number() },
  handler: async (ctx, args) => {
    const org = await ctx.db.get(args.organizationId);
    // The address changed while it was looked up: the answer is for another door.
    if (!org?.address || org.address.line1 !== args.line1 || org.address.lat !== undefined) return null;
    await ctx.db.patch(org._id, { address: { ...org.address, lat: args.lat, lng: args.lng } });
    return null;
  },
});
