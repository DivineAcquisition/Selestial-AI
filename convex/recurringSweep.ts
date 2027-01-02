/**
 * Recurring's own steps, in the background: working a changed plan out again, looking again when time has passed, and making
 * the whole list afresh. Each is small, can be run twice and goes on where it stopped. None of them books, bills, charges or
 * writes to anyone (docs/recurring/00-architecture.md).
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx } from "./_generated/server";
import { recurringOn } from "./lib/recurring/controls";
import { markInvoice, markJob, refreshPlan } from "./lib/recurring/project";
import { salesRef, serviceRef } from "./lib/recurring/sources";

const PAGE = 50;

/** One plan that changed. The row that asked for it goes first, so a change made while this runs asks again. */
export const refresh = internalMutation({
  args: { ref: v.string() },
  handler: async (ctx, args) => {
    if (!recurringOn()) return null;
    for (const row of await ctx.db
      .query("recurringDirty")
      .withIndex("by_ref", (q) => q.eq("ref", args.ref))
      .take(20))
      await ctx.db.delete(row._id);
    return refreshPlan(ctx, args.ref);
  },
});

/** Every few minutes: plans whose own step was lost, and plans where time alone changed something. */
export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    if (!recurringOn()) return { asked: 0 };
    const now = Date.now();
    const lost = await ctx.db
      .query("recurringDirty")
      .withIndex("by_at", (q) => q.lt("at", now - 2 * 60_000))
      .take(PAGE);
    const due = await ctx.db
      .query("recurringPlanIndex")
      .withIndex("by_check", (q) => q.lte("checkAt", now))
      .take(PAGE * 4);
    for (const row of due) {
      // Claimed here, so the next sweep takes the plans after these even if one of them can't be worked out.
      await ctx.db.patch(row._id, { checkAt: now + 60 * 60_000 });
      await ctx.scheduler.runAfter(0, internal.recurringSweep.refresh, { ref: row.ref });
    }
    for (const row of lost) {
      await ctx.db.patch(row._id, { at: now });
      await ctx.scheduler.runAfter(0, internal.recurringSweep.refresh, { ref: row.ref });
    }
    if (due.length === PAGE * 4 || lost.length === PAGE) await ctx.scheduler.runAfter(1_000, internal.recurringSweep.sweep, {});
    return { asked: due.length + lost.length };
  },
});

const STAGES = ["service", "sales", "jobs", "invoices", "gone"] as const;
type Stage = (typeof STAGES)[number];

/**
 * Makes a company's list afresh from its plans, a page at a time: what turning Recurring on does once, and how a list that
 * went wrong is put right. Run again it writes the same rows, and it never touches a plan, an amount or a date.
 */
export const rebuild = internalMutation({
  args: { operationId: v.id("recurringOperations") },
  handler: async (ctx, args) => {
    const op = await ctx.db.get(args.operationId);
    if (!op || op.state !== "running" || op.kind !== "rebuild") return null;
    const stage = op.stage as Stage;
    const cursor = op.cursor ?? null;
    const page = await pageOf(ctx, op.companyId, stage, cursor);
    for (const ref of page.refs) await ctx.scheduler.runAfter(0, internal.recurringSweep.refresh, { ref });
    const next = page.isDone ? STAGES[STAGES.indexOf(stage) + 1] : stage;
    const now = Date.now();
    await ctx.db.patch(op._id, { done: op.done + page.count, stage: next ?? "gone", cursor: page.isDone ? undefined : page.cursor, updatedAt: now, ...(next ? {} : { state: "done" as const }) });
    if (next) await ctx.scheduler.runAfter(0, internal.recurringSweep.rebuild, { operationId: op._id });
    return null;
  },
});

async function pageOf(ctx: MutationCtx, companyId: Id<"companies">, stage: Stage, cursor: string | null): Promise<{ refs: string[]; count: number; isDone: boolean; cursor: string }> {
  const opts = { cursor, numItems: PAGE };
  if (stage === "service") {
    const page = await ctx.db.query("servicePlans").withIndex("by_company_customer", (q) => q.eq("companyId", companyId)).paginate(opts);
    return { refs: page.page.map((row) => serviceRef(row._id)), count: page.page.length, isDone: page.isDone, cursor: page.continueCursor };
  }
  if (stage === "sales") {
    const page = await ctx.db.query("recurringPlans").withIndex("by_company_customer", (q) => q.eq("companyId", companyId)).paginate(opts);
    return { refs: page.page.map((row) => salesRef(row._id)), count: page.page.length, isDone: page.isDone, cursor: page.continueCursor };
  }
  if (stage === "jobs") {
    // Old visits are found through their plan. The ones from last month on are named, so a day's list has them.
    const page = await ctx.db.query("jobs").withIndex("by_company_start", (q) => q.eq("companyId", companyId).gte("startsAt", Date.now() - 31 * 86_400_000)).paginate(opts);
    for (const row of page.page) if (!row.recurring) await markJob(ctx, row._id);
    return { refs: [], count: page.page.length, isDone: page.isDone, cursor: page.continueCursor };
  }
  if (stage === "invoices") {
    const page = await ctx.db.query("invoices").withIndex("by_company_created", (q) => q.eq("companyId", companyId)).order("desc").paginate({ cursor, numItems: 25 });
    for (const row of page.page) if (!row.recurring) await markInvoice(ctx, row._id);
    return { refs: [], count: page.page.length, isDone: page.isDone, cursor: page.continueCursor };
  }
  // Rows whose plan is gone.
  const page = await ctx.db.query("recurringPlanIndex").withIndex("by_company_name", (q) => q.eq("companyId", companyId)).paginate(opts);
  const refs: string[] = [];
  for (const row of page.page) if (!(row.servicePlanId ? await ctx.db.get(row.servicePlanId) : row.salesPlanId ? await ctx.db.get(row.salesPlanId) : null)) refs.push(row.ref);
  return { refs, count: 0, isDone: page.isDone, cursor: page.continueCursor };
}

/** A rebuild or a check that stopped part way goes on from where it was. */
export const resume = internalMutation({
  args: {},
  handler: async (ctx) => {
    if (!recurringOn()) return null;
    const stuck = await ctx.db
      .query("recurringOperations")
      .withIndex("by_state_updated", (q) => q.eq("state", "running").lt("updatedAt", Date.now() - 10 * 60_000))
      .take(20);
    for (const op of stuck) {
      await ctx.db.patch(op._id, { updatedAt: Date.now() });
      if (op.kind === "rebuild") await ctx.scheduler.runAfter(0, internal.recurringSweep.rebuild, { operationId: op._id });
    }
    return null;
  },
});
