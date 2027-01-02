/**
 * Synthetic data for the capacity run (tests/backend/capacity.mjs). Internal only (admin key), and refused on
 * production by name: it writes fictional customers, properties, cleaners and visits into one company on a
 * throwaway backend so reads can be timed at the size of a larger, multi-location company.
 *
 * Every name is fictional and every address is a made-up street in a reserved test ZIP area; nothing here can
 * reach a person (the backend has no provider keys and is not production).
 */
import { v } from "convex/values";

import { internalMutation } from "./_generated/server";
import { environment } from "./lib/environment";

function refuseProduction() {
  if (environment() === "production") throw new Error("Synthetic data is never written to production.");
}

const SKILLS = ["standard", "deep", "move_out", "windows", "pets"];

/** Adds `count` customers, each with one property, starting at `offset`. Run in batches. */
export const customers = internalMutation({
  args: { companyId: v.id("companies"), offset: v.number(), count: v.number() },
  handler: async (ctx, args) => {
    refuseProduction();
    const now = Date.now();
    const ids: { customerId: string; propertyId: string }[] = [];
    for (let i = args.offset; i < args.offset + Math.min(args.count, 500); i++) {
      const customerId = await ctx.db.insert("customers", { companyId: args.companyId, name: `Synthetic Customer ${i}`, kind: i % 10 === 0 ? "short_term_rental" : "home", status: "active", createdAt: now });
      const propertyId = await ctx.db.insert("properties", { companyId: args.companyId, customerId, address: { line1: `${100 + i} Test Street`, city: "Testville", region: "TX", postalCode: `7870${i % 10}` }, kind: "home", status: "active", createdAt: now });
      ids.push({ customerId, propertyId });
    }
    return ids;
  },
});

export const cleaners = internalMutation({
  args: { companyId: v.id("companies"), offset: v.number(), count: v.number() },
  handler: async (ctx, args) => {
    refuseProduction();
    const now = Date.now();
    for (let i = args.offset; i < args.offset + Math.min(args.count, 500); i++) {
      await ctx.db.insert("cleaners", { companyId: args.companyId, name: `Synthetic Cleaner ${i}`, engagement: "contractor", status: i % 8 === 0 ? "onboarding" : "ready", skills: [SKILLS[i % SKILLS.length], "standard"], serviceAreas: [`7870${i % 10}`], createdAt: now });
    }
    return null;
  },
});

/** Visits spread over `days` days from `from`, for the given properties. `held` gives every one of them a cleaner. */
export const jobs = internalMutation({
  args: { companyId: v.id("companies"), places: v.array(v.object({ customerId: v.id("customers"), propertyId: v.id("properties") })), offset: v.number(), count: v.number(), from: v.number(), days: v.number(), held: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    refuseProduction();
    const now = Date.now();
    // Nine in ten visits held by a cleaner (accepted), the rest unassigned, so reads see real held work. Visits on
    // one day share a start hour here, so each goes to a different cleaner: nobody is double-booked.
    const team = await ctx.db.query("cleaners").withIndex("by_company_status", (q) => q.eq("companyId", args.companyId)).take(500);
    for (let i = args.offset; i < args.offset + Math.min(args.count, 500); i++) {
      const place = args.places[i % args.places.length];
      const startsAt = args.from + (i % args.days) * 86_400_000 + (8 + (i % 9)) * 3_600_000;
      const jobId = await ctx.db.insert("jobs", { companyId: args.companyId, customerId: place.customerId, propertyId: place.propertyId, serviceType: "standard", scope: "Synthetic visit", requiredSkills: ["standard"], startsAt, endsAt: startsAt + 2 * 3_600_000, status: startsAt < now ? "completed" : "scheduled", createdAt: now });
      if (team.length > 0 && (args.held || i % 10 !== 0)) {
        await ctx.db.insert("assignments", { companyId: args.companyId, jobId, cleanerId: team[Math.floor(i / args.days) % team.length]._id, status: "accepted", scope: "Synthetic visit", payCents: 6000, offeredAt: now, respondBy: now, respondedAt: now, jobStartsAt: startsAt });
      }
    }
    return null;
  },
});
