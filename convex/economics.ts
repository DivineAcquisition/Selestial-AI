/**
 * Staff › Account Economics: Selestial's revenue, actual and estimated provider costs, allocated shared costs and
 * contribution margins, per company and month (lib/economics/costs.ts for the basis). Staff admins only: every
 * read and write here checks it on the server. Nothing here is ever returned by a company-facing function, and
 * no company-facing function reads these tables.
 *
 * Each company's month is rolled up in full and replaced, so reruns are idempotent. The rollup reads a page at a
 * time: `rollupCompany` adds up the month's AI calls, `rollupCharges` its messaging charges when they need more than
 * one page, and the month is written once the last page is read. What was read so far travels with the next
 * page's call, so no transaction reads more than about two pages, and a small company's month is done in one.
 * A cron keeps the current and previous month fresh, and an admin can recompute any month (a resumable backfill).
 */
import { v, type Infer } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { accountFor, billingState } from "./lib/billing/access";
import { staffMutation, staffQuery } from "./lib/builders";
import { notAllowed, userError } from "./lib/errors";
import { allocate, emptyBucket, margins, MONTH_RE, monthOf, monthRange, previousMonth, summarizeAi, summarizeMessaging, unitsToCents, type AiSummary, type AllocationRule, type CompanyShare, type CostBucket, type MessagingSummary } from "./lib/economics/costs";
import { reconcile } from "./lib/impact/spending";

/** Rows of one source (AI calls, messaging charges) read in one transaction. */
const ROLLUP_PAGE = 2000;
/** A month with more rows than this of one source stops reading it there, and is marked short. */
const ROLLUP_MAX_ROWS = 500_000;
const ROWS_CAP = 2000;
const DAY = 86_400_000;

type Env = "sandbox" | "production";

function envNow(): Env | null {
  const state = billingState();
  return state.connected ? state.env : null;
}

// ── Rollups ───────────────────────────────────────────────────────────────────────────────────────────

/** Every company, a page at a time, for one month. */
export const kick = internalMutation({
  args: { month: v.optional(v.string()), cursor: v.optional(v.union(v.string(), v.null())), both: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const env = envNow();
    if (!env) return;
    const month = args.month ?? monthOf(Date.now());
    const page = await ctx.db.query("companies").paginate({ cursor: args.cursor ?? null, numItems: 25 });
    page.page.forEach((company, i) => void ctx.scheduler.runAfter(i * 300, internal.economics.rollupCompany, { companyId: company._id, month }));
    if (!page.isDone) await ctx.scheduler.runAfter(10_000, internal.economics.kick, { month, cursor: page.continueCursor });
    // The cron also refreshes last month, which late provider costs and refunds still change.
    else if (args.both) await ctx.scheduler.runAfter(10_000, internal.economics.kick, { month: previousMonth(month) });
  },
});

const bucketValidator = v.object({ calls: v.number(), actualMicros: v.number(), estimatedMicros: v.number(), missingCalls: v.number(), failedCalls: v.number() });
const channelValidator = v.object({ captured: v.number(), providerUnits: v.number(), missing: v.number() });
/** What the pages read so far add up to, carried from one page's transaction to the next. */
const runningValidator = v.object({
  env: v.union(v.literal("sandbox"), v.literal("production")),
  ai: v.object({ total: bucketValidator, byAgent: v.record(v.string(), bucketValidator), byProvider: v.record(v.string(), bucketValidator), byTask: v.record(v.string(), bucketValidator), agentMetered: v.number() }),
  messaging: v.object({ captured: v.number(), providerUnits: v.number(), missing: v.number(), byChannel: v.record(v.string(), channelValidator) }),
  /** Messaging used in the month, as the Owner's report counts it (lib/impact/spending.ts), in units of $0.0001. */
  usedUnits: v.number(),
  rows: v.object({ ai: v.number(), charges: v.number() }),
  truncated: v.array(v.string()),
});
type Running = Infer<typeof runningValidator>;

const emptyRunning = (env: Env): Running => ({ env, ai: { total: emptyBucket(), byAgent: {}, byProvider: {}, byTask: {}, agentMetered: 0 }, messaging: { captured: 0, providerUnits: 0, missing: 0, byChannel: {} }, usedUnits: 0, rows: { ai: 0, charges: 0 }, truncated: [] });

function addBucket(into: CostBucket, more: CostBucket) {
  into.calls += more.calls;
  into.actualMicros += more.actualMicros;
  into.estimatedMicros += more.estimatedMicros;
  into.missingCalls += more.missingCalls;
  into.failedCalls += more.failedCalls;
}

function addBuckets(into: Record<string, CostBucket>, more: Record<string, CostBucket>) {
  for (const [key, bucket] of Object.entries(more)) addBucket((into[key] ??= emptyBucket()), bucket);
}

/** Adds one page's AI summary to the running one: every figure is a count or a sum, so pages add exactly. */
function addAi(into: AiSummary, more: AiSummary) {
  addBucket(into.total, more.total);
  addBuckets(into.byAgent, more.byAgent);
  addBuckets(into.byProvider, more.byProvider);
  addBuckets(into.byTask, more.byTask);
  into.agentMetered += more.agentMetered;
}

function addMessaging(into: MessagingSummary, more: MessagingSummary) {
  into.captured += more.captured;
  into.providerUnits += more.providerUnits;
  into.missing += more.missing;
  for (const [key, bucket] of Object.entries(more.byChannel)) {
    const row = (into.byChannel[key] ??= { captured: 0, providerUnits: 0, missing: 0 });
    row.captured += bucket.captured;
    row.providerUnits += bucket.providerUnits;
    row.missing += bucket.missing;
  }
}

/** Adds one page of messaging charges (read from a day before the month, by creation) to the running totals. */
function addCharges(running: Running, rows: readonly Doc<"messagingCharges">[], from: number, to: number) {
  const charges = rows.filter((row) => row.env === running.env);
  addMessaging(running.messaging, summarizeMessaging(charges.map((row) => ({ env: row.env, kind: row.kind, channel: row.channel, state: row.state, providerCost: row.providerCost, capturedAt: row.capturedAt, createdAt: row.createdAt, agent: row.agent })), running.env, from, to));
  // Messaging used in the month, by the rule reconcile (lib/impact/spending.ts) applies to each charge row.
  for (const row of charges) {
    const at = row.capturedAt ?? row.createdAt;
    if (at < from || at >= to) continue;
    if (row.state === "captured" || row.state === "refunded" || row.kind === "refund" || row.kind === "adjustment") running.usedUnits += row.amount;
  }
}

const chargesInMonth = (ctx: QueryCtx, companyId: Id<"companies">, from: number, to: number) =>
  ctx.db.query("messagingCharges").withIndex("by_company_created", (q) => q.eq("companyId", companyId).gte("createdAt", from - DAY).lt("createdAt", to));

const pageArgs = {
  companyId: v.id("companies"),
  month: v.string(),
  /** Where the previous page stopped. */
  cursor: v.optional(v.union(v.string(), v.null())),
  /** What the pages before this one added up to. Absent on the first page. */
  running: v.optional(runningValidator),
  /** Rows per page, at most ROLLUP_PAGE. Tests make it small. */
  pageSize: v.optional(v.number()),
};

/** One company's month: its AI calls a page at a time, then its messaging charges (here when they fit one page). */
export const rollupCompany = internalMutation({
  args: pageArgs,
  handler: async (ctx, args) => {
    const env = envNow();
    if (!env || !MONTH_RE.test(args.month)) return;
    // Billing switched environment between pages: what was read is dropped, and the next run starts the month again.
    if (args.running && args.running.env !== env) return;
    const { from, to } = monthRange(args.month);
    const numItems = Math.min(Math.max(Math.round(args.pageSize ?? ROLLUP_PAGE), 1), ROLLUP_PAGE);
    const running = args.running ?? emptyRunning(env);
    const more = { companyId: args.companyId, month: args.month, ...(args.pageSize !== undefined ? { pageSize: args.pageSize } : {}) };

    // AI provider costs: every recorded model call in the month.
    const page = await ctx.db
      .query("aiUsage")
      .withIndex("by_company_at", (q) => q.eq("companyId", args.companyId).gte("at", from).lt("at", to))
      .paginate({ cursor: args.cursor ?? null, numItems });
    addAi(running.ai, summarizeAi(page.page, env));
    running.rows.ai += page.page.length;
    if (!page.isDone) {
      if (running.rows.ai < ROLLUP_MAX_ROWS) {
        await ctx.scheduler.runAfter(0, internal.economics.rollupCompany, { ...more, cursor: page.continueCursor, running });
        return;
      }
      running.truncated.push("AI usage");
    }

    // Messaging charges: most months fit one read, and the month is written now; a bigger one is paged on its own.
    const charges = await chargesInMonth(ctx, args.companyId, from, to).take(numItems + 1);
    if (charges.length > numItems) {
      await ctx.scheduler.runAfter(0, internal.economics.rollupCharges, { ...more, cursor: null, running });
      return;
    }
    addCharges(running, charges, from, to);
    running.rows.charges += charges.length;
    await writeMonth(ctx, args.companyId, args.month, running);
  },
});

/** One company's month, continued: its messaging charges a page at a time, then the month is written. */
export const rollupCharges = internalMutation({
  args: pageArgs,
  handler: async (ctx, args) => {
    const env = envNow();
    if (!env || !MONTH_RE.test(args.month) || !args.running || args.running.env !== env) return;
    const { from, to } = monthRange(args.month);
    const numItems = Math.min(Math.max(Math.round(args.pageSize ?? ROLLUP_PAGE), 1), ROLLUP_PAGE);
    const running = args.running;
    const page = await chargesInMonth(ctx, args.companyId, from, to).paginate({ cursor: args.cursor ?? null, numItems });
    addCharges(running, page.page, from, to);
    running.rows.charges += page.page.length;
    if (!page.isDone) {
      if (running.rows.charges < ROLLUP_MAX_ROWS) {
        await ctx.scheduler.runAfter(0, internal.economics.rollupCharges, { companyId: args.companyId, month: args.month, cursor: page.continueCursor, running, ...(args.pageSize !== undefined ? { pageSize: args.pageSize } : {}) });
        return;
      }
      running.truncated.push("messaging charges");
    }
    await writeMonth(ctx, args.companyId, args.month, running);
  },
});

/** Revenue for the month, with the AI and messaging totals the pages added up: the month's row, replaced whole. */
async function writeMonth(ctx: MutationCtx, companyId: Id<"companies">, month: string, running: Running) {
  const { env, truncated } = running;
  const { from, to } = monthRange(month);

  // Revenue: Selestial's billing records for the month (the same reconciliation the Owner's report uses).
  const account = await accountFor(ctx, companyId, env);
  const topUps = (
    await ctx.db
      .query("messagingTopUps")
      .withIndex("by_company_created", (q) => q.eq("companyId", companyId))
      .order("desc")
      .take(500)
  ).filter((row) => row.env === env);
  const offers = (
    await ctx.db
      .query("retentionOffers")
      .withIndex("by_company_accepted", (q) => q.eq("companyId", companyId))
      .order("desc")
      .take(50)
  ).filter((row) => row.env === env);
  const spending = reconcile({
    connected: true,
    account,
    topUps: topUps.map((row) => ({ invoiceId: row.invoiceId, cents: row.cents, amount: row.amount, status: row.status, clawedBack: row.clawedBack, updatedAt: row.updatedAt })),
    // The month's messaging use, added up page by page (addCharges): one line standing for every charge read.
    charges: [{ kind: "usage", state: "captured", amount: running.usedUnits, createdAt: from }],
    chargesTruncated: truncated.includes("messaging charges"),
    retention: offers.flatMap((row) => row.invoices.map((invoice) => ({ invoiceId: invoice.invoiceId, discountCents: invoice.discountCents, refundedCents: invoice.refundedCents, at: invoice.at }))),
    from,
    to,
  });
  const disputesCents = topUps.filter((row) => row.status === "disputed" && row.updatedAt >= from && row.updatedAt < to).reduce((sum, row) => sum + row.cents, 0);
  const revenue: Doc<"economicsMonthly">["revenue"] = spending.available
    ? {
        available: true,
        planCents: spending.payments.planCents,
        creditTopUpCents: spending.payments.creditTopUpCents,
        messagingTopUpCents: spending.payments.messagingTopUpCents,
        otherCents: spending.payments.otherCents,
        refundsCents: spending.payments.refundsCents,
        discountsCents: spending.discountsCents,
        disputesCents,
        totalCents: spending.payments.totalCents,
        attributedCents: spending.attributed.totalCents,
        gaps: spending.attributed.missing.filter((line) => line.startsWith("Invoices")),
      }
    : { available: false, why: spending.why };

  const doc = { companyId, env, month, revenue, ai: running.ai, messaging: running.messaging, truncated, billingSyncedAt: account?.syncedAt, computedAt: Date.now() };
  const existing = await ctx.db
    .query("economicsMonthly")
    .withIndex("by_company_env_month", (q) => q.eq("companyId", companyId).eq("env", env).eq("month", month))
    .unique();
  if (existing) await ctx.db.replace(existing._id, doc);
  else await ctx.db.insert("economicsMonthly", doc);
}

// ── Reading ───────────────────────────────────────────────────────────────────────────────────────────

function requireAdmin(ctx: { staff: { role: string } }) {
  if (ctx.staff.role !== "admin") notAllowed();
}

async function rulesFor(ctx: QueryCtx, env: Env, to: number): Promise<(AllocationRule & { note: string | null; createdAt: number })[]> {
  const rows = await ctx.db
    .query("economicsAllocations")
    .withIndex("by_env_from", (q) => q.eq("env", env).lt("effectiveFrom", to))
    .take(200);
  return rows.map((row) => ({ id: row._id, category: row.category, monthlyCents: row.monthlyCents, method: row.method, effectiveFrom: row.effectiveFrom, effectiveTo: row.effectiveTo, note: row.note ?? null, createdAt: row.createdAt }));
}

const aiCents = (row: Doc<"economicsMonthly">) => (row.ai.total.actualMicros + row.ai.total.estimatedMicros) / 10_000;
const shareOf = (row: Doc<"economicsMonthly">): CompanyShare => ({
  companyId: row.companyId,
  active: (row.revenue.available && row.revenue.totalCents > 0) || row.ai.total.calls > 0 || row.messaging.captured > 0,
  aiCents: aiCents(row),
  messagingCents: unitsToCents(row.messaging.providerUnits),
});

function summarize(row: Doc<"economicsMonthly">, allocated: number) {
  const revenueCents = row.revenue.available ? row.revenue.totalCents : null;
  const gaps = row.revenue.available ? [...row.revenue.gaps] : [row.revenue.why];
  for (const what of row.truncated) gaps.push(`More ${what} than one rollup reads`);
  const m = margins({ revenueCents, ai: row.ai.total, messaging: row.messaging, allocated, revenueGaps: gaps });
  return {
    revenue: row.revenue,
    ai: { actualCents: row.ai.total.actualMicros / 10_000, estimatedCents: row.ai.total.estimatedMicros / 10_000, calls: row.ai.total.calls, missingCalls: row.ai.total.missingCalls, failedCalls: row.ai.total.failedCalls, agentMetered: row.ai.agentMetered },
    messaging: { actualCents: unitsToCents(row.messaging.providerUnits), captured: row.messaging.captured, missing: row.messaging.missing },
    ...m,
    computedAt: row.computedAt,
    billingSyncedAt: row.billingSyncedAt ?? null,
  };
}

const BASIS = "Cash month: money collected from the company in the UTC calendar month (paid invoices less refunds), against provider costs incurred in that month. Disputes are shown, not subtracted. Attributed cost is shown for reference and is not used in any margin.";
const NOT_RECORDED = ["Payment processing fees (Stripe, Autumn)", "Hosting and database (Vercel, Convex)", "Web search fees on services research", "Email delivery costs, where the provider doesn't report a per-message cost", "Prompt-cache write charges, which have no published rate here"];

/** All companies for one month: totals, per-company margins, allocations, and how fresh and complete it is. */
export const overview = staffQuery({
  args: { month: v.string() },
  handler: async (ctx, args) => {
    requireAdmin(ctx);
    if (!MONTH_RE.test(args.month)) throw userError("Choose a month.");
    const env = envNow();
    if (!env) return { available: false as const, why: "Billing isn't connected on this deployment, so there is no revenue to measure against." };
    const { from, to } = monthRange(args.month);
    const rows = await ctx.db
      .query("economicsMonthly")
      .withIndex("by_env_month", (q) => q.eq("env", env).eq("month", args.month))
      .take(ROWS_CAP + 1);
    const truncated = rows.length > ROWS_CAP;
    const kept = rows.slice(0, ROWS_CAP);
    const rules = await rulesFor(ctx, env, to);
    const { byCompany, unallocated } = allocate(rules, kept.map(shareOf), from, to);
    const companies = await Promise.all(kept.map((row) => ctx.db.get(row.companyId)));
    const list = kept.map((row, i) => {
      const lines = byCompany.get(row.companyId) ?? [];
      return { companyId: row.companyId, name: companies[i]?.name ?? "Deleted company", plan: companies[i]?.plan ?? null, ...summarize(row, lines.reduce((sum, line) => sum + line.cents, 0)) };
    });
    const sum = (pick: (row: (typeof list)[number]) => number | null) => list.reduce((acc, row) => acc + (pick(row) ?? 0), 0);
    const revenueKnown = list.filter((row) => row.revenueCents !== null).length;
    return {
      available: true as const,
      env,
      month: args.month,
      basis: BASIS,
      notRecorded: NOT_RECORDED,
      totals: {
        companies: list.length,
        revenueCents: sum((row) => row.revenueCents),
        revenueUnknown: list.length - revenueKnown,
        aiActualCents: sum((row) => row.ai.actualCents),
        aiEstimatedCents: sum((row) => row.ai.estimatedCents),
        aiMissingCalls: sum((row) => row.ai.missingCalls),
        messagingCents: sum((row) => row.messaging.actualCents),
        messagingMissing: sum((row) => row.messaging.missing),
        allocatedCents: sum((row) => row.allocatedCents),
        unallocatedCents: unallocated.reduce((acc, row) => acc + row.cents, 0),
        directMarginCents: sum((row) => row.directMarginCents),
        marginAfterAllocationsCents: sum((row) => row.marginAfterAllocationsCents),
      },
      unallocated,
      rows: list.sort((a, b) => (a.directMarginCents ?? Number.NEGATIVE_INFINITY) - (b.directMarginCents ?? Number.NEGATIVE_INFINITY)),
      truncated,
      freshness: { oldestComputedAt: kept.length ? Math.min(...kept.map((row) => row.computedAt)) : null, newestComputedAt: kept.length ? Math.max(...kept.map((row) => row.computedAt)) : null },
      allocations: rules.map((rule) => ({ ...rule, id: rule.id as Id<"economicsAllocations"> })),
    };
  },
});

/** One company: the last 12 months, and for one month its costs by agent, provider and task, and its allocation lines. */
export const company = staffQuery({
  args: { companyId: v.id("companies"), month: v.string() },
  handler: async (ctx, args) => {
    requireAdmin(ctx);
    if (!MONTH_RE.test(args.month)) throw userError("Choose a month.");
    const env = envNow();
    const company = await ctx.db.get(args.companyId);
    if (!company) throw userError("That company doesn't exist.");
    if (!env) return { available: false as const, name: company.name, why: "Billing isn't connected on this deployment." };
    const months = await ctx.db
      .query("economicsMonthly")
      .withIndex("by_company_env_month", (q) => q.eq("companyId", args.companyId).eq("env", env))
      .order("desc")
      .take(12);
    const row = months.find((m) => m.month === args.month) ?? null;
    let lines: { category: string; method: string; cents: number }[] = [];
    let allocatedCents = 0;
    if (row) {
      // A company's share depends on every company's month: read them, as the overview does.
      const { from, to } = monthRange(args.month);
      const all = await ctx.db
        .query("economicsMonthly")
        .withIndex("by_env_month", (q) => q.eq("env", env).eq("month", args.month))
        .take(ROWS_CAP);
      const { byCompany } = allocate(await rulesFor(ctx, env, to), all.map(shareOf), from, to);
      lines = byCompany.get(args.companyId) ?? [];
      allocatedCents = lines.reduce((sum, line) => sum + line.cents, 0);
    }
    const buckets = (record: Record<string, Doc<"economicsMonthly">["ai"]["total"]>) =>
      Object.entries(record)
        .map(([key, b]) => ({ key, calls: b.calls, actualCents: b.actualMicros / 10_000, estimatedCents: b.estimatedMicros / 10_000, missingCalls: b.missingCalls, failedCalls: b.failedCalls }))
        .sort((a, b) => b.actualCents + b.estimatedCents - (a.actualCents + a.estimatedCents));
    return {
      available: true as const,
      env,
      name: company.name,
      plan: company.plan ?? null,
      month: args.month,
      basis: BASIS,
      notRecorded: NOT_RECORDED,
      current: row ? { ...summarize(row, allocatedCents), lines, byAgent: buckets(row.ai.byAgent), byProvider: buckets(row.ai.byProvider), byTask: buckets(row.ai.byTask), byChannel: Object.entries(row.messaging.byChannel).map(([key, b]) => ({ key, captured: b.captured, actualCents: unitsToCents(b.providerUnits), missing: b.missing })), truncated: row.truncated } : null,
      trend: months.map((m) => ({ month: m.month, ...summarize(m, 0) })),
    };
  },
});

// ── Writes (admins) ───────────────────────────────────────────────────────────────────────────────────

/** Recomputes one month for every company, or for one company. Safe to run again: each month is replaced whole. */
export const recompute = staffMutation({
  args: { month: v.string(), companyId: v.optional(v.id("companies")) },
  adminOnly: true,
  handler: async (ctx, args) => {
    if (!MONTH_RE.test(args.month) || args.month > monthOf(Date.now())) throw userError("Choose a month that has started.");
    if (args.companyId) await ctx.scheduler.runAfter(0, internal.economics.rollupCompany, { companyId: args.companyId, month: args.month });
    else await ctx.scheduler.runAfter(0, internal.economics.kick, { month: args.month });
    return null;
  },
});

const METHODS = ["equal_per_active_company", "by_ai_cost_share", "by_message_share"] as const;

/** Adds a shared cost to allocate. Rules are never edited: one is ended and a new one added, so past months stay as they were. */
export const addAllocation = staffMutation({
  args: { category: v.string(), monthlyCents: v.number(), method: v.union(...METHODS.map((m) => v.literal(m))), effectiveMonth: v.string(), note: v.optional(v.string()) },
  adminOnly: true,
  handler: async (ctx, args) => {
    const env = envNow();
    if (!env) throw userError("Billing isn't connected on this deployment.");
    const category = args.category.trim().slice(0, 80);
    if (!category) throw userError("Name the shared cost.");
    if (!Number.isInteger(args.monthlyCents) || args.monthlyCents <= 0 || args.monthlyCents > 100_000_000) throw userError("Enter a monthly amount from $0.01 to $1,000,000.");
    if (!MONTH_RE.test(args.effectiveMonth)) throw userError("Choose the month it starts.");
    await ctx.db.insert("economicsAllocations", { env, category, monthlyCents: args.monthlyCents, method: args.method, effectiveFrom: monthRange(args.effectiveMonth).from, note: args.note?.trim().slice(0, 300) || undefined, createdBy: ctx.staff._id, createdAt: Date.now() });
    return null;
  },
});

export const endAllocation = staffMutation({
  args: { allocationId: v.id("economicsAllocations"), endMonth: v.string() },
  adminOnly: true,
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.allocationId);
    if (!row) throw userError("That allocation doesn't exist.");
    if (!MONTH_RE.test(args.endMonth)) throw userError("Choose the last month it applies to.");
    const effectiveTo = monthRange(args.endMonth).to;
    if (effectiveTo <= row.effectiveFrom) throw userError("It can't end before it starts.");
    await ctx.db.patch(row._id, { effectiveTo });
    return null;
  },
});
