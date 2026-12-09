/**
 * The shared rate-limit table's own upkeep, and the one limit the web server asks for directly.
 *
 * Counters are kept in convex/lib/rateLimit.ts. A counter row is written once per key and window, and a key
 * that names a visitor, an email or a phone number is used for a while and then never again, so without
 * pruning the table only grows.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import { internalMutation } from "./_generated/server";
import { serverMutation } from "./lib/builders";
import { allow, allowShared, STALE_AFTER_MS } from "./lib/rateLimit";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const BATCH = 500;

/** Run on a schedule: deletes counters whose window ended long ago, a batch at a time until none are left. */
export const prune = internalMutation({
  args: {},
  handler: async (ctx): Promise<number> => {
    const stale = await ctx.db
      .query("rateLimits")
      .withIndex("by_window", (q) => q.lt("windowStart", Date.now() - STALE_AFTER_MS))
      .take(BATCH);
    for (const row of stale) await ctx.db.delete(row._id);
    if (stale.length === BATCH) await ctx.scheduler.runAfter(0, internal.rateLimits.prune, {});
    return stale.length;
  },
});

/**
 * Address search (src/app/api/address/route.ts) pays Google for every question, with the server's Places
 * key. Its limits are kept here, not in the web server's memory: Vercel runs many copies of the server and
 * starts new ones at will, and a count held in one copy's memory limits nothing.
 *
 *   one visitor   ADDRESS_LIMITS.perVisitorMinute a minute (a person typing makes a few a second at most)
 *   everyone      ADDRESS_LIMITS.allPerDay a day: a ceiling on what the key can cost, whoever is asking
 */
export const ADDRESS_LIMITS = { perVisitorMinute: 90, allPerDay: 20_000 } as const;

export type AddressAllowance = { ok: true } | { ok: false; reason: "visitor" | "everyone" };

export const allowAddressSearch = serverMutation({
  /** A hash of the visitor's address, made by the web server; never the address itself. */
  args: { visitorKey: v.string() },
  handler: async (ctx, args): Promise<AddressAllowance> => {
    const visitorKey = args.visitorKey.trim().slice(0, 64) || "unknown";
    // Answered, not thrown, so the counts are kept.
    if (!(await allow(ctx, `address:visitor:${visitorKey}`, ADDRESS_LIMITS.perVisitorMinute, MINUTE))) return { ok: false, reason: "visitor" };
    if (!(await allowShared(ctx, "address:all", allDayLimit(), DAY))) return { ok: false, reason: "everyone" };
    return { ok: true };
  },
});

/** ADDRESS_SEARCHES_PER_DAY on the deployment overrides the default ceiling. */
function allDayLimit(): number {
  const value = Number(process.env.ADDRESS_SEARCHES_PER_DAY);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : ADDRESS_LIMITS.allPerDay;
}
