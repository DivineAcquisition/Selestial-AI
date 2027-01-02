/**
 * Locating properties for the Live Jobs map (lib/field/geo.ts), in the background. The sweep looks at the
 * properties of visits in the coming week that have no location for their current address, and asks the
 * Census geocoder for a few at a time. A manager can also ask for specific ones ("Locate").
 *
 * A map that cannot show a property never blocks anything: every visit stays in the lists, and assignment,
 * submission, issues and Quality do not read a location.
 */
// The presenter demo's network firewall, installed for this function file too (convex/presenterFirewall.test.ts).
import "./lib/presenter/identity";
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type QueryCtx } from "./_generated/server";
import { addressKey, needsLookup } from "./lib/field/geo";
import { censusUrl, parseCensus } from "./lib/geocode";

const DAY = 24 * 60 * 60 * 1000;
/** At most this many lookups per run, so a large company is located over several runs. */
const PER_RUN = 25;

/**
 * Properties of visits from yesterday to a week ahead that have no location for their current address, from one page of
 * every company's visits. The first 1,000 used to be the only ones looked at: with that many visits a day across all
 * companies, nobody's coming visits were ever located.
 */
async function dueProperties(ctx: QueryCtx, now: number, cursor: string | null): Promise<{ ids: Id<"properties">[]; cursor: string | null }> {
  const page = await ctx.db
    .query("jobs")
    .withIndex("by_status_start", (q) => q.eq("status", "scheduled").gte("startsAt", now - DAY).lte("startsAt", now + 7 * DAY))
    .paginate({ cursor, numItems: 1000 });
  const jobs = page.page;
  const seen = new Set<string>();
  const out: Id<"properties">[] = [];
  for (const job of jobs) {
    if (seen.has(job.propertyId) || out.length >= PER_RUN) continue;
    seen.add(job.propertyId);
    const property = await ctx.db.get(job.propertyId);
    if (property && needsLookup(property, now)) out.push(property._id);
  }
  // A full answer is looked up first; the next run starts again from the soonest visit.
  return { ids: out, cursor: page.isDone || out.length >= PER_RUN ? null : page.continueCursor };
}

export const addressOf = internalQuery({
  args: { propertyId: v.id("properties") },
  handler: async (ctx, args) => {
    const property = await ctx.db.get(args.propertyId);
    if (!property || !needsLookup(property, Date.now())) return null;
    return { line1: property.address.line1, city: property.address.city, region: property.address.region, postalCode: property.address.postalCode, key: addressKey(property.address) };
  },
});

export const save = internalMutation({
  args: { propertyId: v.id("properties"), key: v.string(), found: v.union(v.null(), v.object({ lat: v.number(), lng: v.number(), matched: v.string() })), failed: v.boolean() },
  handler: async (ctx, args) => {
    const property = await ctx.db.get(args.propertyId);
    // The address changed while it was being looked up: this answer is for another address.
    if (!property || addressKey(property.address) !== args.key) return;
    const now = Date.now();
    if (args.found) await ctx.db.patch(property._id, { geo: { lat: args.found.lat, lng: args.found.lng, source: "census", forAddress: args.key, matched: args.found.matched.slice(0, 200) || undefined, at: now }, geoMiss: undefined });
    else await ctx.db.patch(property._id, { geoMiss: { forAddress: args.key, at: now, why: args.failed ? "unavailable" : "no_match" } });
  },
});

/** Looks up the given properties, one at a time. A lookup that fails is recorded and tried again later. */
export const locate = internalAction({
  args: { propertyIds: v.array(v.id("properties")) },
  handler: async (ctx, args) => {
    for (const propertyId of args.propertyIds.slice(0, PER_RUN)) {
      const address = await ctx.runQuery(internal.fieldGeo.addressOf, { propertyId });
      if (!address) continue;
      let found: { lat: number; lng: number; matched: string } | null = null;
      let failed = false;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      try {
        const response = await fetch(censusUrl(address), { signal: controller.signal, headers: { Accept: "application/json" } });
        if (!response.ok) failed = true;
        else found = parseCensus(await response.json());
      } catch {
        failed = true;
      } finally {
        clearTimeout(timer);
      }
      await ctx.runMutation(internal.fieldGeo.save, { propertyId, key: address.key, found, failed });
    }
  },
});

export const sweep = internalMutation({
  // `now` is the sweep's own moment, kept for its later steps so they read on through the same list.
  args: { cursor: v.optional(v.string()), now: v.optional(v.number()) },
  handler: async (ctx, args): Promise<number> => {
    const now = args.now ?? Date.now();
    const { ids, cursor } = await dueProperties(ctx, now, args.cursor ?? null);
    if (cursor) await ctx.scheduler.runAfter(0, internal.fieldGeo.sweep, { cursor, now });
    if (ids.length) await ctx.scheduler.runAfter(0, internal.fieldGeo.locate, { propertyIds: ids });
    return ids.length;
  },
});
