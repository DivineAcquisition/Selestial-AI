/**
 * "Continue this bid in Selestial": the public bid calculator's numbers, carried to a proposal draft.
 *
 * The calculator sends nothing until its visitor asks for this. Then only the ten numbers are kept, under a hash of a
 * random key that is in the link, for a day or until they are used. No name, address or company is kept with them, and the
 * numbers are never in an address. Someone signed in chooses to add them to their company; the price is worked out
 * again here from the numbers, never taken from the page.
 */
import { v } from "convex/values";

import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalMutation } from "./_generated/server";
import { entitledBuilders, serverMutation } from "./lib/builders";
import { commercialVerdict } from "./lib/commercial/access";
import { bidProblems, computeBid, type BidInput } from "./lib/commercial/bid";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { allow, allowShared } from "./lib/rateLimit";

const { managerMutation, managerQuery } = entitledBuilders({ feature: "commercial_estimating" });

const HOUR = 3_600_000;
export const HANDOFF_MS = 24 * HOUR;
const KEY = /^[A-Za-z0-9_-]{24,64}$/;

/** The calculator's boxes, in its own units (src/lib/resources/bid.ts). */
const numbers = v.object({ people: v.number(), hours: v.number(), visits: v.number(), area: v.union(v.number(), v.null()), pay: v.number(), payroll: v.number(), supplies: v.number(), other: v.number(), overhead: v.number(), margin: v.number() });

async function hashed(key: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

function inputOf(n: typeof numbers.type): BidInput {
  return {
    labor: { mode: "quick", people: n.people, hoursPerVisit: n.hours },
    visitsPerWeek: n.visits,
    rate: { kind: "wage", hourlyCents: n.pay, payrollPercent: n.payroll },
    // The calculator asks for driving and equipment together, so they arrive as one amount. It has no subcontracted work.
    costs: { suppliesCents: n.supplies, equipmentCents: n.other, travelCents: 0, subcontractCents: 0, overheadCents: n.overhead },
    targetMarginPercent: n.margin,
    roundToCents: 500,
  };
}

const usable = (n: typeof numbers.type) => {
  if (bidProblems(inputOf(n)).length) return false;
  try {
    computeBid(inputOf(n));
    return true;
  } catch {
    return false;
  }
};

/** Called by Selestial's own site, when the visitor presses the button. */
export const start = serverMutation({
  args: { key: v.string(), numbers, visitorKey: v.string() },
  handler: async (ctx, args): Promise<{ status: "started" | "invalid" | "limited" }> => {
    if (!KEY.test(args.key) || !usable(args.numbers)) return { status: "invalid" };
    const visitor = args.visitorKey.trim().slice(0, 128) || "unknown";
    if (!(await allow(ctx, `bid-handoff:visitor:${visitor}`, 10, HOUR))) return { status: "limited" };
    if (!(await allowShared(ctx, "bid-handoff:all", 500, HOUR))) return { status: "limited" };
    const keyHash = await hashed(args.key);
    if (await find(ctx, keyHash)) return { status: "started" };
    await ctx.db.insert("bidHandoffs", { keyHash, numbers: args.numbers, expiresAt: Date.now() + HANDOFF_MS });
    return { status: "started" };
  },
});

const find = (ctx: QueryCtx | MutationCtx, keyHash: string) =>
  ctx.db
    .query("bidHandoffs")
    .withIndex("by_key", (q) => q.eq("keyHash", keyHash))
    .unique();

async function live(ctx: QueryCtx | MutationCtx, key: string) {
  const row = KEY.test(key) ? await find(ctx, await hashed(key)) : null;
  return row && row.expiresAt > Date.now() ? row : null;
}

/** What is waiting to be added, worked out again. Null when it was used, expired or never existed. */
export const waiting = managerQuery({
  args: { key: v.string() },
  handler: async (ctx, args) => {
    const row = await live(ctx, args.key);
    if (!row) return null;
    const verdict = await commercialVerdict(ctx, ctx.company, "commercial_estimating");
    const result = computeBid(inputOf(row.numbers));
    return { company: ctx.company.name, allowed: verdict.ok, why: verdict.ok ? null : verdict.words, people: row.numbers.people, hours: row.numbers.hours, visitsPerWeek: row.numbers.visits, direct: result.onDirect, covering: result.coveringOverhead };
  },
});

/** Adds the bid to a new proposal draft in this company, once, and deletes the numbers kept for it. */
export const claim = managerMutation({
  fullPlan: true,
  args: { key: v.string() },
  handler: async (ctx, args) => {
    const row = await live(ctx, args.key);
    if (!row) throw userError("This bid was already added, or its day is up. Enter the numbers again under Options & pricing.");
    const now = Date.now();
    const siteKey = "s1";
    const draftId = await ctx.db.insert("salesDrafts", {
      companyId: ctx.companyId,
      mode: "proposal",
      segment: "office",
      bookingKind: "recurring",
      entry: { from: "bid-calculator" },
      body: { proposal: { sites: [{ key: siteKey, label: "", ...(row.numbers.area ? { details: { measuredArea: row.numbers.area } } : {}) }], terms: { invoiceFrequency: "monthly", expiresInDays: 30 } } },
      revision: 1,
      status: "open",
      createdBy: ctx.member._id,
      updatedBy: ctx.member._id,
      createdAt: now,
      updatedAt: now,
    });
    await ctx.db.insert("bidEstimates", { companyId: ctx.companyId, draftId, siteKey, name: "From the bid calculator", revision: 1, input: inputOf(row.numbers), rateSource: "Entered in the public bid calculator", createdBy: ctx.member._id, createdAt: now });
    await ctx.db.delete(row._id);
    await recordEvent(ctx, { companyId: ctx.companyId, type: "bid.continued", actor: byMember(ctx), subject: { table: "salesDrafts", id: draftId } });
    return draftId;
  },
});

/** Deletes numbers nobody came back for. */
export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db
      .query("bidHandoffs")
      .withIndex("by_expires", (q) => q.lt("expiresAt", Date.now()))
      .take(500);
    for (const row of rows) await ctx.db.delete(row._id);
    return rows.length;
  },
});
