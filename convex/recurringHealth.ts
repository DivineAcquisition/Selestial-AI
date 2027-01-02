/**
 * Recurring across every company, for Selestial's own staff (/staff/recurring, docs/recurring/09-runbook.md): what has fallen
 * behind or can't be explained, each with the point it matters at, who acts and what they do. Counts and company names only:
 * no client, address, amount or card. Trying again runs the same steps the schedule does, which never bill twice, charge or
 * message anyone.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { type QueryCtx } from "./_generated/server";
import { staffMutation, staffQuery } from "./lib/builders";
import { userError } from "./lib/errors";
import { recurringOn } from "./lib/recurring/controls";
import { startCheck } from "./recurringMoney";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const CAP = 500;

export type Signal = { id: string; name: string; count: number; more: boolean; oldestAt: number | null; limit: string; state: "ok" | "watch" | "act"; who: string; act: string; runbook: string; companies: { id: Id<"companies">; name: string; count: number }[] };

async function spread(ctx: QueryCtx, rows: { companyId: Id<"companies"> }[]): Promise<Signal["companies"]> {
  const by = new Map<Id<"companies">, number>();
  for (const row of rows) by.set(row.companyId, (by.get(row.companyId) ?? 0) + 1);
  return Promise.all([...by].sort((a, b) => b[1] - a[1]).slice(0, 8).map(async ([id, count]) => ({ id, name: (await ctx.db.get(id))?.name ?? "A company", count })));
}

export const overview = staffQuery({
  args: {},
  handler: async (ctx) => {
    if (!recurringOn()) return { on: false as const };
    const now = Date.now();
    const issues = (code: Doc<"recurringIssues">["code"], before: number) =>
      ctx.db
        .query("recurringIssues")
        .withIndex("by_status_code", (q) => q.eq("status", "open").eq("code", code).lt("firstSeenAt", before))
        .take(CAP);
    const signal = async (input: Omit<Signal, "count" | "more" | "oldestAt" | "companies" | "state">, rows: { companyId: Id<"companies"> }[], oldest: number | null, stop = false): Promise<Signal> => ({ ...input, count: rows.length, more: rows.length === CAP, oldestAt: oldest, state: !rows.length ? "ok" : stop ? "act" : "watch", companies: await spread(ctx, rows) });
    const first = (rows: { firstSeenAt: number }[]) => (rows.length ? Math.min(...rows.map((row) => row.firstSeenAt)) : null);

    const behind = await ctx.db.query("recurringDirty").withIndex("by_at", (q) => q.lt("at", now - 10 * MINUTE)).take(CAP);
    const due = await ctx.db.query("recurringPlanIndex").withIndex("by_check", (q) => q.lt("checkAt", now - 2 * HOUR)).take(CAP);
    const booking = await issues("booking_behind", now);
    const uncovered = await issues("no_next_visit", now - 12 * HOUR);
    const unknown = await issues("payment_unknown", now - HOUR);
    const failed = await issues("payment_failed", now - 3 * DAY);
    const differences = await ctx.db.query("moneyDifferences").withIndex("by_status", (q) => q.eq("status", "open")).take(CAP);
    const stuckChecks = await ctx.db.query("moneyChecks").withIndex("by_state_updated", (q) => q.eq("state", "running").lt("updatedAt", now - 30 * MINUTE)).take(CAP);
    const stuckWork = await ctx.db.query("recurringOperations").withIndex("by_state_updated", (q) => q.eq("state", "running").lt("updatedAt", now - 30 * MINUTE)).take(CAP);
    const compares = await ctx.db.query("recurringOperations").withIndex("by_state_updated", (q) => q.eq("state", "done").gt("updatedAt", now - 30 * DAY)).order("desc").take(CAP);
    const newest = new Map<Id<"companies">, Doc<"recurringOperations">>();
    for (const op of compares) if (op.kind === "bank_compare" && !newest.has(op.companyId)) newest.set(op.companyId, op);
    const atBank = [...newest.values()].flatMap((op) => (JSON.parse(op.result ?? "[]") as unknown[]).map(() => ({ companyId: op.companyId })));
    const yesterday = new Date(now - 2 * DAY).toISOString().slice(0, 10);
    const members = await ctx.db.query("memberships").withIndex("by_next_period", (q) => q.eq("state", "active").gt("nextPeriodOn", "").lt("nextPeriodOn", yesterday)).take(CAP);
    const book = "docs/recurring/09-runbook.md";
    return {
      on: true as const,
      at: now,
      signals: [
        await signal({ id: "unknown", name: "Charges the bank hasn't confirmed", limit: "Any for an hour", who: "On-call engineer", act: "Nothing else can take that money meanwhile. Ask the provider about each one, and stop charging for the company if more appear.", runbook: `${book}#a-charge-nobody-can-confirm` }, unknown, first(unknown), true),
        await signal({ id: "differences", name: "Bills that don't agree with their payments", limit: "Any", who: "On-call engineer, then the company's Owner", act: "Switch off charging for the company, then work out each bill on its own.", runbook: `${book}#a-bill-that-doesnt-agree` }, differences, first(differences), true),
        await signal({ id: "unmatched", name: "Payments at the bank with nothing recorded here", limit: "Any, after a restore", who: "On-call engineer, with the company's Owner", act: "Charging stays off for the company. Record each one on its bill, then compare again.", runbook: `${book}#after-a-restore` }, atBank, null, true),
        await signal({ id: "uncovered", name: "Running plans with nothing booked", limit: "Any for 12 hours", who: "Support", act: "Run booking again for the company. If a plan still books nothing, its own task says why.", runbook: `${book}#nothing-is-booked` }, uncovered, first(uncovered)),
        await signal({ id: "booking", name: "Plans booked less far ahead than they should be", limit: "More than 3 days behind", who: "On-call engineer", act: "See whether the daily booking step ran, then run it again.", runbook: `${book}#booking-is-behind` }, booking, first(booking)),
        await signal({ id: "failed", name: "Refused charges nobody has settled", limit: "Any for 3 days", who: "Support", act: "Remind the Owner. Selestial never tries a refused card again by itself.", runbook: `${book}#a-refused-charge` }, failed, first(failed)),
        await signal({ id: "members", name: "Memberships whose month wasn't given", limit: "More than a day late", who: "On-call engineer", act: "Run the daily membership step again. Each month is given once however often it runs.", runbook: `${book}#a-month-wasnt-given` }, members, null),
        await signal({ id: "list", name: "Plans whose line in the list is out of date", limit: "Waiting for 10 minutes", who: "On-call engineer", act: "Try again. The list is made from the plans, so nothing about a plan is wrong.", runbook: `${book}#the-list-is-out-of-date` }, [...behind, ...due].slice(0, CAP), behind.length ? Math.min(...behind.map((row) => row.at)) : null),
        await signal({ id: "stuck", name: "Work that stopped part way", limit: "No progress for 30 minutes", who: "On-call engineer", act: "Try again. It goes on from where it stopped.", runbook: `${book}#work-stopped-part-way` }, [...stuckChecks, ...stuckWork].slice(0, CAP), null),
      ],
    };
  },
});

/** Runs one of the schedule's own steps now. Each can run any number of times: none of them makes a second visit, bill or month. */
export const tryAgain = staffMutation({
  args: { signal: v.union(v.literal("list"), v.literal("stuck"), v.literal("booking"), v.literal("uncovered"), v.literal("members"), v.literal("differences")), companyId: v.optional(v.id("companies")) },
  capability: "agents.recover",
  handler: async (ctx, args) => {
    if (!recurringOn()) throw userError("Recurring is off on this backend.");
    if (args.signal === "list" || args.signal === "stuck") {
      await ctx.scheduler.runAfter(0, internal.recurringSweep.sweep, {});
      await ctx.scheduler.runAfter(0, internal.recurringSweep.resume, {});
    } else if (args.signal === "members") await ctx.scheduler.runAfter(0, internal.memberships.sweep, {});
    else if (args.signal === "differences") {
      if (!args.companyId || !(await ctx.db.get(args.companyId))) throw userError("Choose a company.");
      await startCheck(ctx, args.companyId, "recovery");
    } else {
      await ctx.scheduler.runAfter(0, internal.servicePlans.bookAll, {});
      await ctx.scheduler.runAfter(0, internal.plans.sweep, {});
    }
    return { asked: true };
  },
});
