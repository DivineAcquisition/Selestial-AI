/**
 * Staff › Platform Economics (docs/economics/07-cost-governor.md): one admin-only read of Selestial's own economics.
 *
 *  - Plans: every offer's SIMULATED margin today and with every lever on (lib/economics/platformSimulator.ts), its status,
 *    and how many companies are on it now.
 *  - Measured: the cost record (aiUsage) for the last 30 days by agent, model, task and plan: known estimated cost, and
 *    the calls whose cost is unknown, never counted as zero.
 *  - Governor: this month's companies by threshold and the latest events (COST_GOVERNOR; observe by default, "off" turns it off).
 *  - Data quality: what the record is missing.
 *
 * Provider economics are internal: this is a staffQuery with an admin check on the server, and nothing here is returned
 * to a company. No company names leave this function except to admins, and none are written to docs.
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import { requireAdmin } from "./economics";
import { isInternalCompany } from "./intelligence/internal";
import { HARD_LIMIT_MICROS, OPERATING_LIMIT_MICROS, exposureOf, forecastExhaustion } from "./lib/aiBudget/policy";
import { limitFor } from "./lib/aiBudget/ledger";
import { accountFor, billingState } from "./lib/billing/access";
import { isNoChargeAutumnPlan } from "./lib/billing/catalog";
import { staffQuery } from "./lib/builders";
import { MONTH_RE, monthRange } from "./lib/economics/costs";
import { sharedUsd, supportUsd, USAGE_USD } from "./lib/economics/delivery";
import { companyFigures, customerCohorts, dearest, portfolioTotals, unitEconomics } from "./lib/economics/portfolio";
import { userError } from "./lib/errors";
import { cac, recurringMonthlyCents } from "./lib/growth/revenue";
import { spendIn } from "./lib/growth/spend";
import { governorMode } from "./lib/economics/governor";
import { bpsText, marginBps, marginStatus, TARGETS } from "./lib/economics/margin";
import { OFFERS } from "./lib/economics/offers";
import { bases, BASELINE_SCENARIO, month, PLATFORM_SIM_VERSION } from "./lib/economics/platformSimulator";
import { PRICES_VERSION } from "./lib/economics/providerPrices";
import { planRevenueCents, monthOf } from "./lib/economics/governorStore";

const DAY = 86_400_000;
/** The most cost-record rows one read takes; past it the measured figures say they are incomplete. */
const READ_LIMIT = 20_000;

type Bucket = { key: string; calls: number; knownCents: number; unknownCalls: number; failedCalls: number };
const add = (map: Map<string, Bucket>, key: string, row: Doc<"aiUsage">) => {
  const bucket = map.get(key) ?? { key, calls: 0, knownCents: 0, unknownCalls: 0, failedCalls: 0 };
  bucket.calls += 1;
  const micros = row.reconciledMicros ?? row.estimatedMicros;
  if (micros === null || micros === undefined) bucket.unknownCalls += 1;
  else bucket.knownCents += micros / 10_000;
  if (row.outcome === "error") bucket.failedCalls += 1;
  map.set(key, bucket);
};
const sorted = (map: Map<string, Bucket>) => [...map.values()].map((b) => ({ ...b, knownCents: Math.round(b.knownCents) })).sort((a, b) => b.knownCents - a.knownCents || b.calls - a.calls);

export const overview = staffQuery({
  args: { days: v.optional(v.number()) },
  handler: async (ctx, args) => {
    requireAdmin(ctx);
    const now = Date.now();
    const days = Math.min(90, Math.max(1, Math.floor(args.days ?? 30)));
    const since = now - days * DAY;

    // Companies by plan, for list-price revenue (ESTIMATED: discounts and early prices are not visible here).
    const companies = await ctx.db.query("companies").take(5_000);
    const planOf = new Map<Id<"companies">, string>();
    const byPlan = new Map<string, { plan: string; companies: number; listRevenueCents: number | null; aiKnownCents: number; aiUnknownCalls: number }>();
    for (const company of companies) {
      if (company.deletedAt !== undefined) continue;
      const plan = company.plan ?? "none";
      planOf.set(company._id, plan);
      const row = byPlan.get(plan) ?? { plan, companies: 0, listRevenueCents: plan === "none" ? null : 0, aiKnownCents: 0, aiUnknownCalls: 0 };
      row.companies += 1;
      const revenue = planRevenueCents(company);
      if (row.listRevenueCents !== null) row.listRevenueCents = revenue === null ? null : row.listRevenueCents + revenue;
      byPlan.set(plan, row);
    }

    // The cost record, newest first, back to the window's start.
    const byAgent = new Map<string, Bucket>();
    const byModel = new Map<string, Bucket>();
    const byTask = new Map<string, Bucket>();
    const byFeature = new Map<string, Bucket>();
    let read = 0;
    let untagged = 0;
    let noRateVersion = 0;
    let truncated = false;
    const totals = new Map<string, Bucket>();
    for await (const row of ctx.db.query("aiUsage").order("desc")) {
      if (row.at < since) break;
      if (read >= READ_LIMIT) {
        truncated = true;
        break;
      }
      read += 1;
      add(byAgent, row.agent ?? (row.feature === "chat" ? "chat" : "untagged"), row);
      add(byModel, `${row.provider}/${row.model}`, row);
      add(byTask, row.task ?? row.feature, row);
      add(byFeature, row.feature, row);
      add(totals, "all", row);
      if (!row.agent && row.feature !== "chat") untagged += 1;
      if (row.estimatedMicros !== null && !row.rateVersion && row.provider === "anthropic") noRateVersion += 1;
      const plan = byPlan.get(planOf.get(row.companyId) ?? "none");
      if (plan) {
        const micros = row.reconciledMicros ?? row.estimatedMicros;
        if (micros === null || micros === undefined) plan.aiUnknownCalls += 1;
        else plan.aiKnownCents += micros / 10_000;
      }
    }

    const total = totals.get("all") ?? { key: "all", calls: 0, knownCents: 0, unknownCalls: 0, failedCalls: 0 };

    // A window's list revenue: monthly list price × the window's share of a month.
    const share = days / 30;
    const plans = [...byPlan.values()].map((row) => {
      const revenue = row.listRevenueCents === null ? null : Math.round(row.listRevenueCents * share);
      const cost = Math.round(row.aiKnownCents);
      const bps = revenue === null ? null : marginBps(revenue, cost);
      return { ...row, aiKnownCents: cost, windowRevenueCents: revenue, aiMarginBps: bps, status: marginStatus(bps, { costKnown: row.aiUnknownCalls === 0 }).label };
    });

    // The simulator's view of every offer: SIMULATED, never a result.
    const [today, , optimized] = bases();
    const offers = OFFERS.filter((offer) => offer.kind !== "pack" && offer.kind !== "enterprise").map((offer) => {
      const days = offer.trialDays;
      const input = { offerId: offer.id, scenario: days ? "first_month" : offer.id === "recruiter_free" ? "normal" : BASELINE_SCENARIO, days, utilization: offer.id === "recruiter_free" ? 1 : undefined };
      const a = month({ ...input, basis: today });
      const b = month({ ...input, basis: optimized });
      return {
        id: offer.id,
        name: offer.name,
        kind: offer.kind,
        onSale: offer.onSale,
        revenueCents: a.revenueCents,
        today: { aiCents: a.aiCents, marginBps: a.grossMarginBps, inclSupportBps: a.inclSupportBps, status: a.status },
        optimized: { aiCents: b.aiCents, marginBps: b.grossMarginBps, inclSupportBps: b.inclSupportBps, status: b.status },
      };
    });

    // The cost governor's month.
    const thisMonth = monthOf(now);
    const governorRows = await ctx.db.query("costGovernorMonths").order("desc").take(2_000);
    const current = governorRows.filter((row) => row.month === thisMonth);
    const thresholds = [null, 5_000, 7_000, 8_500, 9_500, 10_000].map((threshold) => ({ thresholdBps: threshold, companies: current.filter((row) => row.highestThresholdBps === threshold).length }));
    const events = await ctx.db.query("costGovernorEvents").withIndex("by_at").order("desc").take(25);

    return {
      generatedAt: now,
      days,
      versions: { simulator: PLATFORM_SIM_VERSION, prices: PRICES_VERSION },
      targets: TARGETS,
      offers,
      plans,
      measured: { total: { ...total, knownCents: Math.round(total.knownCents) }, agents: sorted(byAgent), models: sorted(byModel), tasks: sorted(byTask).slice(0, 40), features: sorted(byFeature), truncated, rows: read },
      governor: { mode: governorMode(), month: thisMonth, thresholds, events: events.map((event) => ({ month: event.month, kind: event.kind, thresholdBps: event.thresholdBps, reason: event.reason, mode: event.mode, work: event.work ?? null, at: event.at })) },
      quality: {
        unknownCostCalls: total.unknownCalls,
        untaggedCalls: untagged,
        noRateVersionCalls: noRateVersion,
        notMeasured: [
          "Convex usage and plan (the access token was rejected)",
          "Clerk and Autumn bills",
          "Card fees (no live charges on the Stripe account yet)",
          "Per-image and per-second media rates",
          "Prospect briefs, Growth replies, support answers and Grok research from before the AI ledger began, which this record left out",
        ],
        note: `Plan revenue is each plan's list price for the window (${days} days), not money collected: Account economics has collected revenue. Simulated margins assume ${bpsText(TARGETS.targetLowBps)}–${bpsText(TARGETS.targetHighBps)} is the target.`,
      },
    };
  },
});

// ── Company by company, against the monthly AI ceiling ──────────────────────────────────────────

const COMPANY_CAP = 1_000;
const usdOf = (micros: number) => micros / 1_000_000;

/** The company whose room a workspace uses: someone's later workspaces count with their first (lib/aiBudget/ledger.ts). */
const rootOf = (company: Doc<"companies">): Id<"companies"> => company.budgetRootId ?? company._id;

/**
 * Every company's month: collected money, AI cost from the ledger, what is still open, credits, delivery and gross margin,
 * and what the figures rest on. A person's workspaces are one line, because they share one AI room.
 */
export const companies = staffQuery({
  args: { month: v.string() },
  handler: async (ctx, args) => {
    requireAdmin(ctx);
    if (!MONTH_RE.test(args.month)) throw userError("Choose a month.");
    const now = Date.now();
    const state = billingState();
    const env = state.connected ? state.env : null;
    const { from, to } = monthRange(args.month);
    const all = await ctx.db.query("companies").take(COMPANY_CAP + 1);
    const live = all.slice(0, COMPANY_CAP);

    const periods = new Map((await ctx.db.query("aiBudgetPeriods").withIndex("by_month", (q) => q.eq("month", args.month)).take(COMPANY_CAP * 2)).map((row) => [row.owner, row]));
    const monthly = new Map((env ? await ctx.db.query("economicsMonthly").withIndex("by_env_month", (q) => q.eq("env", env).eq("month", args.month)).take(COMPANY_CAP * 2) : []).map((row) => [row.companyId as string, row]));

    type Line = { id: Id<"companies">; name: string; plan: string | null; workspaces: Doc<"companies">[] };
    const lines = new Map<string, Line>();
    for (const company of live) {
      if (company.deletedAt !== undefined && !monthly.has(company._id)) continue;
      if (company._creationTime >= to) continue;
      const root = rootOf(company);
      const line = lines.get(root) ?? { id: root, name: company.name, plan: company.plan ?? null, workspaces: [] };
      if (company._id === root) Object.assign(line, { name: company.name, plan: company.plan ?? null });
      line.workspaces.push(company);
      lines.set(root, line);
    }

    // Shared bills: what staff entered in Account economics, or the planning total while nothing is entered.
    const rules = env ? await ctx.db.query("economicsAllocations").withIndex("by_env_from", (q) => q.eq("env", env).lt("effectiveFrom", to)).take(200) : [];
    const entered = rules.filter((row) => row.effectiveTo === undefined || row.effectiveTo === null || row.effectiveTo >= to).reduce((sum, row) => sum + row.monthlyCents / 100, 0);
    const paying = Math.max(1, [...lines.values()].filter((line) => line.workspaces.some((row) => { const month = monthly.get(row._id); return month?.revenue.available && month.revenue.totalCents > 0; })).length);
    const shared = entered || sharedUsd(paying);

    const rows = [];
    for (const line of lines.values()) {
      const internal = await isInternalCompany(ctx, line.id);
      let revenue: number | null = 0;
      let mrr: number | null = 0;
      let messaging = 0;
      let uncosted = 0;
      let recordAi = 0;
      const accounts: NonNullable<Doc<"billingAccounts">["credits"]>[] = [];
      let requests = 0;
      let trialing = false;
      let free = false;
      for (const company of line.workspaces) {
        const month = monthly.get(company._id);
        if (month) {
          if (!month.revenue.available) revenue = null;
          else if (revenue !== null) revenue += month.revenue.totalCents / 100;
          messaging += month.messaging.providerUnits / 10_000;
          uncosted += month.ai.total.missingCalls;
          recordAi += usdOf(month.ai.total.actualMicros + month.ai.total.estimatedMicros);
        } else if (env) revenue = null;
        const account = env ? await accountFor(ctx, company._id, env) : null;
        if (account) {
          const inTrial = (account.subscription.trialEndsAt ?? 0) > now;
          trialing ||= inTrial;
          free ||= isNoChargeAutumnPlan(account.autumnPlanId);
          const cents = inTrial || !account.plan ? 0 : recurringMonthlyCents(account.autumnPlanId);
          mrr = cents === null || mrr === null ? null : mrr + cents / 100;
          if (account.credits) accounts.push(account.credits);
        }
        requests += (await ctx.db.query("supportRequests").withIndex("by_company_created", (q) => q.eq("companyId", company._id).gte("createdAt", from).lt("createdAt", to)).take(200)).length;
      }
      const period = periods.get(`company:${line.id}`) ?? null;
      if (!period && !monthly.size && !line.plan) continue;
      const { micros: limit } = await limitFor(ctx, { owner: `company:${line.id}`, companyId: line.id, ...(line.plan ? { plan: line.plan } : {}), since: 0 });
      const exposure = period ? exposureOf(period) : 0;
      const offerId = line.plan === "recruiter" ? "recruiter" : line.plan === "essentials" ? "launch" : line.plan === "expand" ? "expand" : "operate";
      const figures = companyFigures({
        id: line.id,
        revenue: env ? revenue : null,
        mrr: env ? mrr : null,
        // Months from before the ledger only have the older record, which leaves some work out.
        aiSettled: period ? usdOf(period.settledMicros + period.adjustmentMicros) : recordAi,
        aiOutstanding: period ? usdOf(period.openMicros + period.unresolvedMicros) : 0,
        messaging,
        support: line.plan ? supportUsd(offerId).value : 0,
        usage: line.plan ? USAGE_USD : 0,
        shared: revenue ? shared / paying : 0,
        uncostedCalls: uncosted,
      });
      rows.push({
        ...figures,
        id: line.id,
        name: line.name,
        plan: line.plan,
        kind: internal ? ("internal" as const) : trialing ? ("trial" as const) : free ? ("free" as const) : line.plan ? ("paying" as const) : ("none" as const),
        workspaces: line.workspaces.length,
        cohort: monthOf(Math.min(...line.workspaces.map((row) => row._creationTime))),
        aiFrom: period ? ("ledger" as const) : ("older record" as const),
        state: period?.state ?? null,
        limit: usdOf(limit),
        remaining: usdOf(Math.max(0, limit - exposure)),
        runsOutAt: period && args.month === monthOf(now) ? forecastExhaustion(period.settledMicros, exposure, limit, now) : null,
        byAgent: period ? Object.fromEntries(Object.entries(period.byAgent).map(([key, micros]) => [key, usdOf(micros)])) : {},
        byProvider: period ? Object.fromEntries(Object.entries(period.byProvider).map(([key, micros]) => [key, usdOf(micros)])) : {},
        credits: accounts.length ? { included: accounts.reduce((sum, row) => sum + row.included.remaining, 0), purchased: accounts.reduce((sum, row) => sum + row.purchased.remaining, 0), used: accounts.reduce((sum, row) => sum + row.used, 0) } : null,
        supportRequests: requests,
        reconciledAt: period?.comparedAt ?? null,
      });
    }
    // Selestial's own test companies are shown and never counted: their work brings in nothing by design.
    const counted = rows.filter((row) => row.kind !== "internal");
    const top = dearest(counted);
    return {
      month: args.month,
      now,
      connected: env !== null,
      hardLimit: usdOf(HARD_LIMIT_MICROS),
      operatingLimit: usdOf(OPERATING_LIMIT_MICROS),
      totals: portfolioTotals(counted),
      rows: rows.map((row) => ({ ...row, dearest: top.has(row.id) })).sort((a, b) => b.aiSettled + b.aiOutstanding - (a.aiSettled + a.aiOutstanding)),
      shared: { total: shared, entered: entered > 0 },
      assumptions: [
        "Card and billing fees: 3.6% + $0.30 a payment. No fee is recorded yet.",
        "Support time: a planning figure for each plan. Requests are counted; the time they take isn't.",
        entered > 0 ? "Shared bills: as entered in Account economics, split between companies that paid." : "Shared bills: the $85.55 planning total, split between companies that paid. Enter the real ones in Account economics.",
      ],
      complete: all.length <= COMPANY_CAP,
    };
  },
});

/** What customers did over time: trials, first results, who stayed, and what winning one cost. Recorded facts, with goals beside them. */
export const customers = staffQuery({
  args: {},
  handler: async (ctx) => {
    requireAdmin(ctx);
    const now = Date.now();
    const state = billingState();
    if (!state.connected) return { connected: false as const };
    const env = state.env;
    const all = await ctx.db.query("companies").take(COMPANY_CAP + 1);
    const changes = await ctx.db.query("growthMrrChanges").withIndex("by_env_at", (q) => q.eq("env", env)).take(5_001);
    const outcomes = new Map<string, number>();
    const events = await ctx.db.query("growthEvents").withIndex("by_kind", (q) => q.eq("kind", "useful_output")).take(5_001);
    for (const row of events) if (row.companyId) outcomes.set(row.companyId, Math.min(row.at, outcomes.get(row.companyId) ?? Infinity));

    // Contribution so far, from the monthly records. Fees and support are planning figures, as on the company list.
    const contribution = new Map<string, number>();
    let short = false;
    for (let month = monthOf(now), i = 0; i < 12; i += 1, month = monthOf(monthRange(month).from - 1)) {
      const rows = await ctx.db.query("economicsMonthly").withIndex("by_env_month", (q) => q.eq("env", env).eq("month", month)).take(COMPANY_CAP + 1);
      if (rows.length > COMPANY_CAP) short = true;
      for (const row of rows) {
        const known = row.revenue.available ? companyFigures({ id: row.companyId, revenue: row.revenue.totalCents / 100, mrr: null, aiSettled: usdOf(row.ai.total.actualMicros + row.ai.total.estimatedMicros), aiOutstanding: 0, messaging: row.messaging.providerUnits / 10_000, support: 0, usage: 0, shared: 0, uncostedCalls: 0 }).contribution! : null;
        if (known !== null) contribution.set(row.companyId, (contribution.get(row.companyId) ?? 0) + known);
      }
    }
    const people = [];
    for (const company of all.slice(0, COMPANY_CAP)) {
      if (await isInternalCompany(ctx, company._id)) continue;
      const trial = await ctx.db.query("metaEvents").withIndex("by_event_id", (q) => q.eq("eventId", `trial_${company._id}`)).first();
      people.push({ companyId: company._id as string, signedUpAt: company._creationTime, trialAt: trial?.occurredAt ?? null, firstOutcomeAt: outcomes.get(company._id) ?? null, contribution: contribution.get(company._id) ?? null });
    }
    const wanted = new Set(people.map((row) => row.companyId));
    const result = customerCohorts(people, changes.filter((row) => wanted.has(row.companyId)).map((row) => ({ companyId: row.companyId, fromCents: row.fromCents, toCents: row.toCents, kind: row.kind, at: row.at })), now);
    const spend = await spendIn(ctx, now - 90 * DAY, now);
    const won = new Set(changes.filter((row) => row.kind === "new" && row.at >= now - 90 * DAY && wanted.has(row.companyId)).map((row) => row.companyId)).size;
    const cost = cac(spend.usdCents, won);
    const paying = people.filter((row) => row.contribution !== null && row.contribution > 0);
    const monthsPaid = paying.reduce((sum, row) => sum + Math.max(1, (now - row.signedUpAt) / (30 * DAY)), 0);
    const each = paying.length ? paying.reduce((sum, row) => sum + row.contribution!, 0) / monthsPaid : null;
    return {
      connected: true as const,
      now,
      ...result,
      acquisition: { won, spendUsd: spend.usdCents === null ? null : spend.usdCents / 100, cacUsd: cost.cents === null ? null : cost.cents / 100, why: cost.why, notes: spend.notes, contributionEachMonth: each, ...unitEconomics({ cacUsd: cost.cents === null ? null : cost.cents / 100, contributionEach: each, churn: result.last30.churn }) },
      recordedSince: changes[0]?.at ?? null,
      complete: !short && all.length <= COMPANY_CAP && changes.length <= 5_000 && events.length <= 5_000,
    };
  },
});
