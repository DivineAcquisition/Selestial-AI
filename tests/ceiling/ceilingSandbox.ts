/**
 * Helpers for tests/ceiling/contention.mjs. Copied into a throwaway backend's code when it is deployed for that test, and
 * never part of the product: this file isn't in convex/, so no real deployment can have it.
 */
import { v } from "convex/values";

import { internalMutation, internalQuery } from "../../convex/_generated/server";
import { monthOf } from "../../convex/lib/aiBudget/policy";

export const company = internalMutation({
  args: { name: v.string() },
  handler: (ctx, args) => ctx.db.insert("companies", { name: args.name, timezone: "America/Chicago", pausedAgents: [], createdAt: Date.now() }),
});

/** Opens a made-up company's month with this much already spent. */
export const spent = internalMutation({
  args: { companyId: v.id("companies"), micros: v.number() },
  handler: async (ctx, args) => {
    const now = Date.now();
    await ctx.db.insert("aiBudgetPeriods", { owner: `company:${args.companyId}`, companyId: args.companyId, month: monthOf(now), state: "open", settledMicros: args.micros, openMicros: 0, unresolvedMicros: 0, adjustmentMicros: 0, broughtMicros: args.micros, mirroredMicros: 0, refundedMicros: 0, byAgent: args.micros ? { sandbox: args.micros } : {}, byProvider: args.micros ? { sandbox: args.micros } : {}, byDay: {}, calls: 0, stage: 0, openedAt: now, updatedAt: now });
  },
});

export const month = internalQuery({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args) => ({
    period: (await ctx.db.query("aiBudgetPeriods").withIndex("by_owner_month", (q) => q.eq("owner", `company:${args.companyId}`).eq("month", monthOf(Date.now()))).unique())!,
    attempts: await ctx.db.query("aiSpendAttempts").withIndex("by_owner_at", (q) => q.eq("owner", `company:${args.companyId}`)).collect(),
  }),
});
