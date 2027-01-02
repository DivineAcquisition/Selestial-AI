/**
 * Recurring's own steps, in the background: working a changed plan out again, looking again when time has passed, and making
 * the whole list afresh. Each is small, can be run twice and goes on where it stopped. None of them books, bills, charges or
 * writes to anyone (docs/recurring/00-architecture.md).
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx } from "./_generated/server";
import { recordEvent } from "./lib/events";
import { recurringOn } from "./lib/recurring/controls";
import { markInvoice, markJob, refreshPlan } from "./lib/recurring/project";
import { publishedSpec } from "./lib/services/store";
import { loadAny, salesRef, serviceRef, termsOf, type PlanRef } from "./lib/recurring/sources";

const PAGE = 50;
/** Plans worked out in one step of a rebuild: each reads its visits, bills and property, and a step may only read so much. */
const PLANS = 8;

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

/** Visits and bills are named first, so each plan is worked out once and not again for every one of them. */
const STAGES = ["jobs", "invoices", "service", "sales", "gone"] as const;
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
    const page = await pageOf(ctx, op.companyId, stage, cursor, op.startedAt, PLANS);
    // Worked out here, a few plans to a step. One step for each plan took a fifth of a second of waiting for every one of them.
    for (const ref of page.refs) await refreshPlan(ctx, ref as PlanRef);
    const next = page.isDone ? STAGES[STAGES.indexOf(stage) + 1] : stage;
    const now = Date.now();
    await ctx.db.patch(op._id, { done: op.done + (stage === "service" || stage === "sales" ? page.count : 0), stage: next ?? "gone", cursor: page.isDone ? undefined : page.cursor, updatedAt: now, ...(next ? {} : { state: "done" as const }) });
    if (next) await ctx.scheduler.runAfter(0, internal.recurringSweep.rebuild, { operationId: op._id });
    return null;
  },
});

/** `now` is when the work began, so every page of it reads the same range. */
async function pageOf(ctx: MutationCtx, companyId: Id<"companies">, stage: Stage, cursor: string | null, now: number, plans = PAGE): Promise<{ refs: string[]; count: number; isDone: boolean; cursor: string }> {
  const opts = { cursor, numItems: stage === "service" || stage === "sales" ? plans : stage === "jobs" ? 120 : PAGE };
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
    const page = await ctx.db.query("jobs").withIndex("by_company_start", (q) => q.eq("companyId", companyId).gte("startsAt", now - 31 * 86_400_000)).paginate(opts);
    for (const row of page.page) if (!row.recurring) await markJob(ctx, row._id, false);
    return { refs: [], count: page.page.length, isDone: page.isDone, cursor: page.continueCursor };
  }
  if (stage === "invoices") {
    const page = await ctx.db.query("invoices").withIndex("by_company_created", (q) => q.eq("companyId", companyId)).order("desc").paginate(opts);
    for (const row of page.page) if (!row.recurring) await markInvoice(ctx, row._id, false);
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
      if (op.kind === "dry_run") await ctx.scheduler.runAfter(0, internal.recurringSweep.dryRun, { operationId: op._id });
    }
    // A look at the money that stopped would say "looking" for good on the Owner's page.
    const checks = await ctx.db
      .query("moneyChecks")
      .withIndex("by_state_updated", (q) => q.eq("state", "running").lt("updatedAt", Date.now() - 10 * 60_000))
      .take(20);
    for (const row of checks) {
      await ctx.db.patch(row._id, { updatedAt: Date.now() });
      await ctx.scheduler.runAfter(0, internal.recurringMoney.check, { checkId: row._id });
    }
    return null;
  },
});

/**
 * What a company already has, before anything is turned on for it (docs/recurring/03-controls-and-rollback.md, "Before you turn
 * it on"): plans by source and state, records that are missing, plans that may be doubles, ones brought in and not started,
 * monthly prices nobody agreed to bill monthly, and cards with no permission behind them. Plans are named by their own ids,
 * never by client or address. It writes its own report and nothing else: no list, no visit, no bill, no permission.
 */
export type Report = {
  plans: Record<string, number>;
  basis: Record<string, number>;
  held: string[];
  missing: { ref: string; what: string }[];
  doubles: string[][];
  monthlyRisk: string[];
  noPermission: string[];
  noVisitAhead: string[];
  overlapScan: "whole" | "part";
};
const EMPTY: Report = { plans: {}, basis: {}, held: [], missing: [], doubles: [], monthlyRisk: [], noPermission: [], noVisitAhead: [], overlapScan: "whole" };
const NAMED = 200;

export const startDryRun = internalMutation({
  args: { companyId: v.id("companies"), key: v.string() },
  handler: async (ctx, args) => {
    const before = (
      await ctx.db
        .query("recurringOperations")
        .withIndex("by_company_kind", (q) => q.eq("companyId", args.companyId).eq("kind", "dry_run"))
        .order("desc")
        .take(50)
    ).find((op) => op.key === args.key);
    if (before) return { operationId: before._id, already: true };
    const now = Date.now();
    const operationId = await ctx.db.insert("recurringOperations", { companyId: args.companyId, key: args.key, kind: "dry_run", state: "running", stage: "service", done: 0, problems: [], result: JSON.stringify(EMPTY), by: { kind: "system" }, startedAt: now, updatedAt: now });
    await ctx.scheduler.runAfter(0, internal.recurringSweep.dryRun, { operationId });
    return { operationId, already: false };
  },
});

export const dryRun = internalMutation({
  args: { operationId: v.id("recurringOperations") },
  handler: async (ctx, args) => {
    const op = await ctx.db.get(args.operationId);
    const company = op ? await ctx.db.get(op.companyId) : null;
    if (!op || !company || op.state !== "running" || op.kind !== "dry_run") return null;
    const out = JSON.parse(op.result ?? "null") as Report;
    const page = await pageOf(ctx, op.companyId, op.stage as Stage, op.cursor ?? null, op.startedAt);
    const add = (list: string[], ref: string) => void (list.length < NAMED && list.push(ref));
    for (const ref of page.refs) {
      const found = (await loadAny(ctx, ref))!;
      const terms = await termsOf(ctx, found, company);
      const count = `${terms.source}:${terms.held ? "held" : terms.state}`;
      out.plans[count] = (out.plans[count] ?? 0) + 1;
      out.basis[terms.basis] = (out.basis[terms.basis] ?? 0) + 1;
      if (terms.held) add(out.held, ref);
      const gone = (what: string) => void (out.missing.length < NAMED && out.missing.push({ ref, what }));
      const [customer, property] = [await ctx.db.get(terms.customerId), await ctx.db.get(terms.propertyId)];
      if (!customer || customer.companyId !== op.companyId) gone("client");
      if (!property || property.companyId !== op.companyId || property.customerId !== terms.customerId) gone("property");
      if (terms.agreementId && !(await ctx.db.get(terms.agreementId))) gone("agreement");
      if (terms.state === "ended") continue;
      if (found.source === "service") {
        const service = await ctx.db.get(found.plan.serviceId);
        if (!service) gone("service");
        const live = service ? await publishedSpec(ctx, service) : null;
        // The service is sold by the month, and this plan has no agreement to bill it that way. It stays billed by hand.
        if (live?.spec.pricing.method === "recurring_package" && terms.basis === "by_hand") add(out.monthlyRisk, ref);
        if (terms.collect === "card" && !(await ctx.db.query("paymentAuthorizations").withIndex("by_company_plan", (q) => q.eq("companyId", op.companyId).eq("scope.planId", found.plan._id)).take(20)).some((row) => row.status === "active" && row.customerId === terms.customerId)) add(out.noPermission, ref);
      } else if (terms.basis === "contract_fee" && terms.cents === null) add(out.monthlyRisk, ref);
      if (terms.state === "running" && !terms.held && !(await ctx.db.query("jobs").withIndex("by_company_property_start", (q) => q.eq("companyId", op.companyId).eq("propertyId", terms.propertyId).gte("startsAt", Date.now())).first())) add(out.noVisitAhead, ref);
      // Another live plan at the same address, whatever its service: maybe one agreement entered twice.
      const others = [
        ...(await ctx.db.query("servicePlans").withIndex("by_company_customer", (q) => q.eq("companyId", op.companyId).eq("customerId", terms.customerId)).take(50)).filter((row) => row.propertyId === terms.propertyId && row.state !== "ended").map((row) => serviceRef(row._id) as string),
        ...(await ctx.db.query("recurringPlans").withIndex("by_company_customer", (q) => q.eq("companyId", op.companyId).eq("customerId", terms.customerId)).take(50)).filter((row) => row.propertyId === terms.propertyId && row.status !== "ended").map((row) => salesRef(row._id) as string),
      ].sort();
      if (others.length === 100) out.overlapScan = "part";
      // Named once, by the first of them.
      if (others.length > 1 && others[0] === ref && out.doubles.length < NAMED) out.doubles.push(others);
    }
    const next = !page.isDone ? op.stage : op.stage === "service" ? "sales" : "done";
    await ctx.db.patch(op._id, { done: op.done + page.count, stage: next, cursor: page.isDone ? undefined : page.cursor, result: JSON.stringify(out), updatedAt: Date.now(), ...(next === "done" ? { state: "done" as const } : {}) });
    if (next !== "done") await ctx.scheduler.runAfter(0, internal.recurringSweep.dryRun, { operationId: op._id });
    return null;
  },
});

/** Makes one company's list again from its plans, for staff (docs/recurring/09-runbook.md). One at a time. */
export const startRebuild = internalMutation({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args) => {
    const last = await ctx.db
      .query("recurringOperations")
      .withIndex("by_company_kind", (q) => q.eq("companyId", args.companyId).eq("kind", "rebuild"))
      .order("desc")
      .first();
    if (last?.state === "running") return { operationId: last._id, already: true };
    const now = Date.now();
    const operationId = await ctx.db.insert("recurringOperations", { companyId: args.companyId, key: `rebuild:${now}`, kind: "rebuild", state: "running", stage: STAGES[0], done: 0, problems: [], by: { kind: "system" }, startedAt: now, updatedAt: now });
    await ctx.scheduler.runAfter(0, internal.recurringSweep.rebuild, { operationId });
    return { operationId, already: false };
  },
});

/**
 * Opens Recurring for one company, or closes it, where `RECURRING_WORKSPACE` is "chosen" (docs/recurring/13-rollout.md). Nothing is
 * kept or shown for a company it isn't open for. Opening it books, bills and charges nothing.
 */
export const open = internalMutation({
  args: { companyId: v.id("companies"), on: v.boolean(), reason: v.string() },
  handler: async (ctx, args) => {
    if (!(await ctx.db.get(args.companyId))) return { changed: false };
    const last = (await ctx.db.query("recurringControls").withIndex("by_company_control", (q) => q.eq("companyId", args.companyId).eq("control", "visible")).order("desc").take(50)).find((row) => row.by.kind === "system");
    if ((last?.on ?? false) === args.on) return { changed: false };
    await ctx.db.insert("recurringControls", { companyId: args.companyId, control: "visible", on: args.on, reason: args.reason.slice(0, 300), by: { kind: "system" }, at: Date.now() });
    await recordEvent(ctx, { companyId: args.companyId, type: "recurring.control_changed", actor: { kind: "system" }, subject: { table: "companies", id: args.companyId }, data: { control: "visible", on: args.on, reason: args.reason.slice(0, 300) } });
    return { changed: true };
  },
});
