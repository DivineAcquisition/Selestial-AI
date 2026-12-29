/**
 * HQ › Sales › Revenue (docs/growth/00-architecture.md, "Revenue"; basis in convex/lib/growth/revenue.ts).
 *
 * Read only from billing records: billingAccounts for current recurring prices, revenueEvents for cash, the MRR
 * change ledger (growthMrrChanges, written by `mrrSweep` from billingAccounts) for movements, economicsMonthly for
 * known provider costs, growthSpend for acquisition spend. Production and sandbox are never mixed. Every read is
 * bounded and says when it was cut short. Needs growth.finance.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { internalMutation, type QueryCtx } from "./_generated/server";
import { isEnterpriseAutumnPlan } from "./lib/billing/enterprise";
import { staffMutation, staffQuery } from "./lib/builders";
import { userError } from "./lib/errors";
import { spendIn } from "./lib/growth/spend";
import { cac, classifyChange, recurringMonthlyCents, summarizeCash, summarizeMovements, type CashKind } from "./lib/growth/revenue";
import { audit } from "./lib/growth/records";

const DAY = 86_400_000;
const envArg = v.union(v.literal("production"), v.literal("sandbox"));

const inTrial = (account: Doc<"billingAccounts">, now: number) => (account.subscription.trialEndsAt ?? 0) > now;

/** What this company's subscription pays a month now. Null when it is on an Enterprise plan whose contract isn't on record. */
async function activeCents(ctx: Pick<QueryCtx, "db">, account: Doc<"billingAccounts">, now: number): Promise<number | null> {
  if (!account.plan) return 0;
  if (account.subscription.endsAt !== null && account.subscription.endsAt <= now) return 0;
  // A free trial isn't revenue until its first payment.
  if (inTrial(account, now)) return 0;
  if (!isEnterpriseAutumnPlan(account.autumnPlanId)) return recurringMonthlyCents(account.autumnPlanId ?? account.plan) ?? 0;
  const contracts = await ctx.db
    .query("enterpriseContracts")
    .withIndex("by_company_state", (q) => q.eq("companyId", account.companyId))
    .take(50);
  return contracts.find((contract) => contract.autumnPlanId === account.autumnPlanId)?.monthlyCents ?? null;
}

/**
 * Compares each company's recurring price now with the last ledger entry and records the change. The first time a
 * paying company is seen it is a baseline (it was acquired before the ledger began), unless its first payment is
 * recent, which makes it new.
 */
export const mrrSweep = internalMutation({
  args: { env: envArg, cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, args) => {
    const now = Date.now();
    const page = await ctx.db
      .query("billingAccounts")
      .withIndex("by_env_customer", (q) => q.eq("env", args.env))
      .paginate({ cursor: args.cursor ?? null, numItems: 200 });
    let written = 0;
    for (const account of page.page) {
      const to = await activeCents(ctx, account, now);
      // Its price can't be read: nothing is recorded, rather than a change that didn't happen.
      if (to === null) continue;
      const last = await ctx.db
        .query("growthMrrChanges")
        .withIndex("by_company", (q) => q.eq("companyId", account.companyId))
        .order("desc")
        .filter((q) => q.eq(q.field("env"), args.env))
        .first();
      const from = last?.toCents ?? 0;
      if (!last && to === 0) continue;
      const paidBefore = last
        ? (
            await ctx.db
              .query("growthMrrChanges")
              .withIndex("by_company", (q) => q.eq("companyId", account.companyId))
              .filter((q) => q.and(q.eq(q.field("env"), args.env), q.gt(q.field("toCents"), 0)))
              .first()
          ) !== null
        : false;
      const firstPayment = await ctx.db
        .query("revenueEvents")
        .withIndex("by_company", (q) => q.eq("companyId", account.companyId))
        .filter((q) => q.and(q.eq(q.field("env"), args.env), q.eq(q.field("kind"), "first_payment")))
        .first();
      // The ledger put right, not something a customer did: an Enterprise contract has its own plan, so the same plan never
      // changes price, and a trial it once counted as paying hasn't left.
      const putRight = from > 0 && from !== to && ((to > 0 && last?.autumnPlanId === account.autumnPlanId && isEnterpriseAutumnPlan(account.autumnPlanId)) || (to === 0 && inTrial(account, now)));
      const kind = putRight ? "baseline" : classifyChange(from, to, { paidBefore, firstObservation: !last, acquiredInWindow: firstPayment !== null && firstPayment.occurredAt > now - 35 * DAY });
      if (!kind) continue;
      await ctx.db.insert("growthMrrChanges", { env: args.env, companyId: account.companyId, fromCents: from, toCents: to, kind, at: kind === "new" && firstPayment ? firstPayment.occurredAt : now, ...(account.autumnPlanId ? { autumnPlanId: account.autumnPlanId } : {}) });
      written += 1;
    }
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.growthRevenue.mrrSweep, { env: args.env, cursor: page.continueCursor });
    return written;
  },
});

export const mrrSweepAll = internalMutation({
  args: {},
  handler: async (ctx) => {
    for (const env of ["production", "sandbox"] as const) await ctx.scheduler.runAfter(0, internal.growthRevenue.mrrSweep, { env });
  },
});

export const summary = staffQuery({
  capability: "growth.finance",
  args: { env: envArg, from: v.number(), to: v.number() },
  handler: async (ctx, args) => {
    if (args.to <= args.from) throw userError("Choose a window that ends after it starts.");
    const now = Date.now();
    const notes: string[] = [];

    // Current MRR from billing records.
    const accounts = await ctx.db
      .query("billingAccounts")
      .withIndex("by_env_customer", (q) => q.eq("env", args.env))
      .take(5001);
    if (accounts.length > 5000) notes.push("More than 5,000 billing accounts: current MRR reads the first 5,000 only.");
    let mrr = 0;
    let paying = 0;
    let pastDue = 0;
    let ending = 0;
    let unpriced = 0;
    let trials = 0;
    const byPlan: Record<string, { count: number; cents: number }> = {};
    for (const a of accounts.slice(0, 5000)) {
      if (a.plan && inTrial(a, now)) trials += 1;
      const cents = await activeCents(ctx, a, now);
      if (cents === null) unpriced += 1;
      if (!cents) continue;
      mrr += cents;
      paying += 1;
      if (a.subscription.pastDue) pastDue += 1;
      if (a.subscription.endsAt !== null) ending += 1;
      const key = isEnterpriseAutumnPlan(a.autumnPlanId) ? "enterprise" : (a.autumnPlanId ?? a.plan ?? "unknown");
      byPlan[key] = { count: (byPlan[key]?.count ?? 0) + 1, cents: (byPlan[key]?.cents ?? 0) + cents };
    }

    if (trials) notes.push(`${trials} ${trials === 1 ? "company is" : "companies are"} on a free trial and not counted in current MRR until the first payment.`);
    if (unpriced) notes.push(`${unpriced} Enterprise ${unpriced === 1 ? "company has" : "companies have"} no contract price on record, so current MRR leaves ${unpriced === 1 ? "it" : "them"} out.`);

    // Movements in the window, from the ledger.
    const changes = await ctx.db
      .query("growthMrrChanges")
      .withIndex("by_env_at", (q) => q.eq("env", args.env).gte("at", args.from).lte("at", args.to))
      .take(5001);
    if (changes.length > 5000) notes.push("More than 5,000 MRR changes in the window: movements are short.");
    const firstLedger = await ctx.db
      .query("growthMrrChanges")
      .withIndex("by_env_at", (q) => q.eq("env", args.env))
      .first();
    const movements = summarizeMovements(changes.slice(0, 5000).map((c) => ({ kind: c.kind, deltaCents: c.toCents - c.fromCents })));

    // Cash, from revenue events.
    const cashRows: { kind: CashKind; valueCents: number; currency: string }[] = [];
    let cashCapped = false;
    let newCustomers = 0;
    for (const kind of ["first_payment", "renewal", "upgrade", "plan_change", "credit_purchase", "messaging_purchase", "refund", "cancellation"] as const) {
      const rows = await ctx.db
        .query("revenueEvents")
        .withIndex("by_env_kind_time", (q) => q.eq("env", args.env).eq("kind", kind).gte("occurredAt", args.from).lte("occurredAt", args.to))
        .take(3001);
      if (rows.length > 3000) cashCapped = true;
      for (const r of rows.slice(0, 3000)) cashRows.push({ kind, valueCents: r.valueCents, currency: r.currency });
      if (kind === "first_payment") newCustomers = Math.min(rows.length, 3000);
    }
    if (cashCapped) notes.push("More than 3,000 events of one kind in the window: cash is short.");
    const cash = summarizeCash(cashRows);

    // Known provider costs: serving customers (economics) and Selestial's own acquisition (Growth messages and AI).
    const months: string[] = [];
    for (let d = new Date(args.from); d.getTime() <= args.to; d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))) months.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`);
    let servingAiMicros = 0;
    let servingMessagingUnits = 0;
    let economicsRows = 0;
    for (const month of months.slice(0, 24)) {
      const rows = await ctx.db
        .query("economicsMonthly")
        .withIndex("by_env_month", (q) => q.eq("env", args.env).eq("month", month))
        .take(5000);
      economicsRows += rows.length;
      for (const r of rows) {
        servingAiMicros += r.ai.total.actualMicros + r.ai.total.estimatedMicros;
        servingMessagingUnits += r.messaging.providerUnits;
      }
    }
    if (!economicsRows) notes.push("No monthly economics rows for this window yet: serving costs show as unavailable.");
    const growthMessages = await ctx.db
      .query("growthMessages")
      .withIndex("by_created", (q) => q.gte("createdAt", args.from).lte("createdAt", args.to))
      .take(10001);
    const growthMessagingUnits = growthMessages.slice(0, 10000).reduce((sum, m) => sum + (m.providerCost ?? 0), 0);
    const uncosted = growthMessages.slice(0, 10000).filter((m) => m.direction === "outbound" && (m.status === "sent" || m.status === "delivered") && m.providerCost === undefined).length;
    const aiRuns = await ctx.db
      .query("growthAiRuns")
      .withIndex("by_created", (q) => q.gte("createdAt", args.from).lte("createdAt", args.to))
      .take(10001);
    const growthAiUnits = aiRuns.slice(0, 10000).reduce((sum, r) => sum + (r.costMicros ?? 0), 0);

    // Spend and CAC.
    const reading = await spendIn(ctx, args.from, args.to + 1);
    const spendCents = reading.usdCents;
    notes.push(...reading.notes);

    const usdCollected = cash.collected.USD ?? 0;
    const usdRefunds = cash.refunds.USD ?? 0;
    const servingCents = economicsRows ? Math.round(servingAiMicros / 10_000) + Math.round(servingMessagingUnits / 100) : null;
    const growthCostCents = Math.round(growthMessagingUnits / 100) + Math.round(growthAiUnits / 100);
    return {
      env: args.env,
      window: { from: args.from, to: args.to },
      mrr: { cents: mrr, paying, pastDue, ending, byPlan, basis: "Recurring plan price of each active subscription (coupons not included), and each Enterprise company's own contract price. Monthly plans only." },
      movements: { ...movements, ledgerSince: firstLedger?.at ?? null },
      cash,
      newCustomers,
      costs: {
        servingCents,
        growthMessagingCents: Math.round(growthMessagingUnits / 100),
        growthAiCents: Math.round(growthAiUnits / 100),
        uncostedMessages: uncosted,
        contributionCents: servingCents === null ? null : usdCollected - usdRefunds - servingCents - growthCostCents,
        basis: "Known provider costs only: AI and messaging for serving customers (monthly economics) and Selestial's own Growth messages and AI. Payment processing, hosting and people are not included.",
      },
      /** Ad spend only. What Selestial spends on messages, AI, people and tools to win a customer is not in it. */
      spend: { cents: spendCents, entries: reading.entries, source: reading.source, conflict: reading.conflict, cac: cac(spendCents, newCustomers), basis: "Ad spend entered or read for the window, divided by new paying customers. Not a fully loaded cost." },
      notes,
      freshness: { computedAt: now },
    };
  },
});

export const addSpend = staffMutation({
  capability: "growth.finance",
  args: { campaignId: v.optional(v.id("growthCampaigns")), channel: v.string(), periodStart: v.number(), periodEnd: v.number(), amountCents: v.number(), currency: v.string(), note: v.optional(v.string()) },
  handler: async (ctx, args) => {
    if (!(args.amountCents > 0) || !Number.isInteger(args.amountCents)) throw userError("Enter the amount spent.");
    if (args.periodEnd < args.periodStart) throw userError("The period must end after it starts.");
    if (!/^[A-Za-z]{3}$/.test(args.currency)) throw userError("Use a three-letter currency code.");
    await ctx.db.insert("growthSpend", { channel: args.channel.slice(0, 40), periodStart: args.periodStart, periodEnd: args.periodEnd, amountCents: args.amountCents, currency: args.currency.toUpperCase(), source: "manual", enteredBy: ctx.staff._id, createdAt: Date.now(), ...(args.campaignId ? { campaignId: args.campaignId } : {}), ...(args.note?.trim() ? { note: args.note.trim().slice(0, 200) } : {}) });
    await audit(ctx, ctx.staff._id, "spend_added", `${args.channel}: ${(args.amountCents / 100).toFixed(2)} ${args.currency.toUpperCase()}`);
    return null;
  },
});

export const spend = staffQuery({
  capability: "growth.finance",
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("growthSpend").withIndex("by_period").order("desc").take(100);
    return Promise.all(rows.map(async (r) => ({ id: r._id, channel: r.channel, campaign: r.campaignId ? ((await ctx.db.get(r.campaignId))?.name ?? null) : null, periodStart: r.periodStart, periodEnd: r.periodEnd, amountCents: r.amountCents, currency: r.currency, source: r.source, note: r.note ?? null })));
  },
});
