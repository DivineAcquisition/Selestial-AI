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
import { staffQuery } from "./lib/builders";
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
          "Prospect briefs and Growth replies, which do not write to the cost record yet",
        ],
        note: `Plan revenue is each plan's list price for the window (${days} days), not money collected: Account economics has collected revenue. Simulated margins assume ${bpsText(TARGETS.targetLowBps)}–${bpsText(TARGETS.targetHighBps)} is the target.`,
      },
    };
  },
});
