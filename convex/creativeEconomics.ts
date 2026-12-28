/**
 * Staff › Creative economics: what creative sets cost to make, what they earned, and what a rate for each kind of ad would
 * have to be (docs/marketing/09-creative-sets.md, "Margin"). Staff admins only, checked on the server. Nothing here is
 * returned to a company, and no company screen reads it.
 *
 * Observed figures come from the cost record and the jobs themselves. Simulated ones are worked out from numbers a person
 * types in, are returned apart and are labelled. A rate shown here is a recommendation to read: publishing one is a new
 * rate card, approved by the owner. Nothing on this page can turn one on.
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { requireAdmin } from "./economics";
import { billingState } from "./lib/billing/access";
import { staffMutation, staffQuery } from "./lib/builders";
import { resolveCost } from "./lib/creative/production";
import { FORMAT_WORDS, FORMATS, type Format } from "./lib/creative/spec";
import { AD_CEILINGS } from "./lib/economics/creativeCeilings";
import { allAdvice, COMPONENT_COSTS, fundingSources, MIN_DELIVERED, SIMULATED_COMPANIES, simulateRates, type Cost } from "./lib/economics/creativePricing";
import { feeCents, TARGETS } from "./lib/economics/margin";
import { PAYMENT_FEES } from "./lib/economics/providerPrices";
import { companyRevenue } from "./lib/economics/revenue";
import { MONTH_RE, monthRange } from "./lib/economics/costs";
import { notFound, userError } from "./lib/errors";
import { higgsfieldConfigured, higgsfieldSwitch } from "./lib/ai/premium";
import { renderWorker } from "./lib/ai/renderWorker";

const READ = 5_000;
/** An open cost older than this needs a person: the provider should have answered long ago. */
const STUCK_MS = 24 * 60 * 60_000;

type Job = Doc<"mediaJobs">;
type Tally = { jobs: number; finished: number; failed: number; knownMicros: number; unresolvedMicros: number; unknown: number; errorMicros: number; priced: number };
const tally = (): Tally => ({ jobs: 0, finished: 0, failed: 0, knownMicros: 0, unresolvedMicros: 0, unknown: 0, errorMicros: 0, priced: 0 });
/** One job's cost, in the one bucket it belongs in: known, still open, or not known at all. */
function count(into: Tally, job: Job, share = 1) {
  into.jobs += 1;
  if (job.state === "completed") into.finished += 1;
  if (job.state === "failed" || job.state === "uncertain") into.failed += 1;
  const cost = job.cost;
  if (!cost || cost.state === "none") {
    if (job.state === "completed" && (cost?.micros ?? null) === null) into.unknown += 1;
    return;
  }
  if (cost.state === "unresolved") {
    if (cost.estimateMicros === null) into.unknown += 1;
    else into.unresolvedMicros += cost.estimateMicros * share;
    return;
  }
  if (cost.micros === null || cost.micros === undefined) into.unknown += 1;
  else into.knownMicros += cost.micros * share;
  if (cost.state === "measured" && cost.estimateMicros !== null && cost.micros !== null && cost.micros !== undefined) {
    into.errorMicros += cost.micros - cost.estimateMicros;
    into.priced += cost.estimateMicros;
  }
}
const cents = (micros: number) => Math.round(micros / 10_000);
const show = (row: Tally) => ({ jobs: row.jobs, finished: row.finished, failed: row.failed, knownCents: cents(row.knownMicros), unresolvedCents: cents(row.unresolvedMicros), unknown: row.unknown, estimateErrorBps: row.priced > 0 ? Math.round((row.errorMicros * 10_000) / row.priced) : null });

async function jobsIn(ctx: QueryCtx, from: number, to: number): Promise<{ jobs: Job[]; truncated: boolean }> {
  const out: Job[] = [];
  let read = 0;
  for await (const job of ctx.db.query("mediaJobs").order("desc")) {
    if (job.createdAt >= to) continue;
    if (job.createdAt < from) break;
    read += 1;
    if (read > READ) return { jobs: out, truncated: true };
    if (job.set) out.push(job);
  }
  return { jobs: out, truncated: false };
}

const billingEnv = () => {
  const state = billingState();
  return state.connected ? state.env : null;
};

export const overview = staffQuery({
  args: { month: v.string() },
  handler: async (ctx, args) => {
    requireAdmin(ctx);
    if (!MONTH_RE.test(args.month)) throw userError("Choose a month.");
    const now = Date.now();
    const { from, to } = monthRange(args.month);
    const { jobs, truncated } = await jobsIn(ctx, from, to);

    const items = new Map<Id<"creativeItems">, Doc<"creativeItems">>();
    for (const id of new Set(jobs.flatMap((job) => job.set!.itemIds))) {
      const item = await ctx.db.get(id);
      if (item) items.set(id, item);
    }
    const all = tally();
    const byFormat = new Map<Format, Tally>();
    const byModel = new Map<string, Tally>();
    const byPlan = new Map<string, Tally>();
    const byCompany = new Map<Id<"companies">, Tally>();
    const plans = new Map<Id<"companies">, { name: string; plan: string }>();
    const into = <K,>(map: Map<K, Tally>, key: K) => map.get(key) ?? map.set(key, tally()).get(key)!;
    for (const job of jobs) {
      count(all, job);
      count(into(byModel, `${job.provider}/${job.model}`), job);
      count(into(byCompany, job.companyId), job);
      if (!plans.has(job.companyId)) {
        const company = await ctx.db.get(job.companyId);
        plans.set(job.companyId, { name: company?.name ?? "Deleted company", plan: company?.plan ?? "none" });
      }
      count(into(byPlan, plans.get(job.companyId)!.plan), job);
      // A picture two ads share is split between them, so the formats add up to the total.
      const share = 1 / job.set!.itemIds.length;
      for (const id of job.set!.itemIds) {
        const item = items.get(id);
        if (item) count(into(byFormat, item.format), job, share);
      }
    }

    // Finished and failed ads, and what each approval charged, from the quotes the jobs belong to.
    const quotes = (await Promise.all([...new Set(jobs.map((job) => job.set!.quoteId))].map((id) => ctx.db.get(id)))).filter((row): row is Doc<"creativeQuotes"> => row !== null);
    let chargedCredits = 0;
    let heldCredits = 0;
    const made = new Map<Format, { delivered: number; failed: number; renderFailures: number }>();
    for (const quote of quotes) {
      for (const line of quote.lines) {
        const item = line.itemId ? await ctx.db.get(line.itemId) : null;
        if (!item || line.status !== "ready") continue;
        const render = jobs.filter((job) => job.kind === "ad_render" && job.set!.quoteId === quote._id && job.set!.itemIds[0] === item._id);
        const row = made.get(item.format) ?? made.set(item.format, { delivered: 0, failed: 0, renderFailures: 0 }).get(item.format)!;
        if (render.some((job) => job.state === "completed")) row.delivered += 1;
        else if (quote.state === "authorized" && item.quoteId === quote._id && item.state === "failed") row.failed += 1;
        row.renderFailures += render.filter((job) => job.state === "failed").length;
        const execution = await ctx.db.query("aiExecutions").withIndex("by_company_key", (q) => q.eq("companyId", quote.companyId).eq("key", `creative:${quote._id}:${item._id}`)).first();
        if (execution?.state === "completed" && execution.settlement !== "unbilled") chargedCredits += execution.charged ?? 0;
        if (execution && ["pending", "reserving", "reserved"].includes(execution.state)) heldCredits += execution.credits;
      }
    }

    const companies = [];
    for (const [companyId, row] of byCompany) {
      const revenue = await companyRevenue(ctx, companyId, args.month, now);
      const known = cents(row.knownMicros) + cents(row.unresolvedMicros);
      const fees = revenue.cents ? feeCents(revenue.cents, PAYMENT_FEES) : 0;
      companies.push({ companyId, ...plans.get(companyId)!, revenueCents: revenue.cents, revenueLabel: revenue.label, revenueBasis: revenue.basis, feesCents: fees, creative: show(row), creativeShareOfRevenueBps: revenue.cents ? Math.round((known * 10_000) / revenue.cents) : null });
    }

    const formats = FORMATS.map((format) => {
      const row = byFormat.get(format) ?? tally();
      const done = made.get(format) ?? { delivered: 0, failed: 0, renderFailures: 0 };
      const tried = done.delivered + done.failed;
      const costKnown = row.unknown === 0;
      const perDelivered = done.delivered ? Math.ceil((row.knownMicros + row.unresolvedMicros) / done.delivered) : null;
      return { format, label: FORMAT_WORDS[format].label, ...show(row), ...done, successBps: tried ? Math.round((done.delivered * 10_000) / tried) : null, costPerDeliveredCents: perDelivered === null ? null : Math.round(perDelivered / 100) / 100, costPerDeliveredMicros: perDelivered, costKnown };
    });

    const open = await ctx.db.query("mediaJobs").withIndex("by_cost_state", (q) => q.eq("cost.state", "unresolved")).order("desc").take(200);
    const measured = Object.fromEntries(formats.map((row) => [row.format, row.costPerDeliveredMicros !== null ? { delivered: row.delivered, costPerDelivered: { micros: row.costKnown ? row.costPerDeliveredMicros : null, label: "MEASURED", source: "Finished ads this month" } as Cost } : null]));
    const advice = FORMATS.map((format) => allAdvice({ measured: measured[format] }).find((row) => row.format === format)!);

    return {
      month: args.month,
      env: billingEnv(),
      truncated,
      switches: { sets: setsOpenTo(), worker: renderWorker() !== null, premiumPictures: higgsfieldSwitch("image"), premiumClips: higgsfieldSwitch("video"), premiumKey: higgsfieldConfigured() },
      targets: TARGETS,
      observed: {
        total: show(all),
        chargedCredits,
        heldCredits,
        formats,
        models: [...byModel].map(([key, row]) => ({ key, ...show(row) })).sort((a, b) => b.knownCents - a.knownCents),
        plans: [...byPlan].map(([key, row]) => ({ key, ...show(row) })),
        companies: companies.sort((a, b) => b.creative.knownCents - a.creative.knownCents),
        open: open.slice(0, 50).map((job) => ({ jobId: job._id, company: job.companyId, kind: job.kind, model: job.model, estimateCents: job.cost?.estimateMicros == null ? null : cents(job.cost.estimateMicros), at: job.createdAt, stuck: now - job.createdAt > STUCK_MS, requestId: job.providerRef ?? null, correlationId: job.request?.correlationId ?? null })),
      },
      rates: advice.map((row) => ({ format: row.format, label: FORMAT_WORDS[row.format].label, costCents: row.cost.micros === null ? null : row.cost.micros / 10_000, costLabel: row.cost.label, costSource: row.cost.source, plannedCents: row.plannedMicros === null ? null : row.plannedMicros / 10_000, recommendedCredits: row.recommendedCredits, floorCredits: row.floorCredits, limitedBy: fundingSources().find((source) => source.id === row.limitedBy)?.name ?? null, expectedMarginBps: row.expectedMarginBps, stressMarginBps: row.stressMarginBps, status: row.status, releasable: row.releasable, blockers: row.blockers, unresolved: row.unresolved })),
      flags: flagsFor(formats, open, now),
      missing: ["Payment fees are assumed at 2.9% + 30¢ until billing reports the real ones.", ...(process.env.RENDER_MICROS_PER_SECOND ? [] : ["The ad renderer's cost for each second isn't set (RENDER_MICROS_PER_SECOND), so renders count as unknown."]), "The price of a standard picture and a standard clip isn't known: their providers' rates were never verified.", ...(all.unknown ? [`${all.unknown} pieces this month have no known cost. Every margin below leaves them out and is that much too high.`] : [])],
      ceilings: Object.keys(AD_CEILINGS),
    };
  },
});

/** Who sets are open to: everyone, a named few (how many) or nobody. */
function setsOpenTo(value = process.env.CREATIVE_SETS?.trim() ?? ""): boolean | number {
  if (value.toLowerCase() === "on") return true;
  return /^only:/i.test(value) ? value.slice(5).split(",").filter((id) => id.trim()).length || false : false;
}

/** What needs attention, each with the smallest thing that would fix it. */
export function flagsFor(formats: { format: Format; label: string; delivered: number; failed: number; renderFailures: number; successBps: number | null; estimateErrorBps: number | null; jobs: number }[], open: Pick<Job, "createdAt" | "cost">[], now: number): { level: "warning" | "info"; words: string; action: string }[] {
  const out: { level: "warning" | "info"; words: string; action: string }[] = [];
  for (const row of formats) {
    if (!row.jobs) continue;
    if (row.delivered < MIN_DELIVERED) out.push({ level: "info", words: `${row.label}: ${row.delivered} finished. Too few to trust its cost.`, action: `Wait for ${MIN_DELIVERED} before setting a rate from it.` });
    if (row.successBps !== null && row.successBps < 9_000 && row.delivered + row.failed >= 5) out.push({ level: "warning", words: `${row.label}: only ${(row.successBps / 100).toFixed(0)}% finish.`, action: "Read the newest failures. Each one may have cost a provider charge." });
    if (row.renderFailures >= 3) out.push({ level: "warning", words: `${row.label}: ${row.renderFailures} failed while being put together, after their pieces were paid for.`, action: "Check the ad renderer before approving more." });
    if (row.estimateErrorBps !== null && Math.abs(row.estimateErrorBps) > 1_000) out.push({ level: "warning", words: `${row.label}: costs are ${(row.estimateErrorBps / 100).toFixed(0)}% off their estimates.`, action: "Estimate again and compare the request with what was billed." });
  }
  const stuck = open.filter((job) => now - job.createdAt > STUCK_MS).length;
  if (stuck) out.push({ level: "warning", words: `${stuck} ${stuck === 1 ? "charge is" : "charges are"} still open after a day.`, action: "Look each up in Higgsfield's console by its request id, then settle it below." });
  return out;
}

/** The rate simulator: made-up companies and typed-in numbers. Worked out here so no cost reaches the page's code. */
export const simulate = staffQuery({
  args: { operate: v.number(), operateEarly: v.number(), expand: v.number(), usageBps: v.number(), creativeShareBps: v.number(), creativeMicrosPerCredit: v.number(), otherMicrosPerCredit: v.number(), retryBps: v.number(), overheadCents: v.number() },
  handler: async (ctx, args) => {
    requireAdmin(ctx);
    const whole = (value: number, most: number) => {
      if (!Number.isFinite(value) || value < 0 || value > most) throw userError("One of those numbers is out of range.");
      return Math.round(value);
    };
    const mix = { operate: whole(args.operate, 10_000), operate_early: whole(args.operateEarly, 10_000), expand: whole(args.expand, 10_000) };
    if (!(mix.operate + mix.operate_early + mix.expand)) throw userError("Give at least one plan a share.");
    return { label: "SIMULATED" as const, companies: SIMULATED_COMPANIES, rows: simulateRates({ mix, usageBps: whole(args.usageBps, 10_000), creativeShareBps: whole(args.creativeShareBps, 10_000), creativeMicrosPerCredit: whole(args.creativeMicrosPerCredit, 1_000_000), otherMicrosPerCredit: whole(args.otherMicrosPerCredit, 1_000_000), retryBps: whole(args.retryBps, 50_000), overheadCents: whole(args.overheadCents, 1_000_000_000) }), components: Object.entries(COMPONENT_COSTS).map(([key, cost]) => ({ key, ...cost })) };
  },
});

/** One approval from end to end: its quote, holds, pieces, files, what the customer paid and what it cost. */
export const trace = staffQuery({
  args: { quoteId: v.string() },
  handler: async (ctx, args) => {
    requireAdmin(ctx);
    const id = ctx.db.normalizeId("creativeQuotes", args.quoteId);
    const quote = id ? await ctx.db.get(id) : null;
    if (!quote) return null;
    const alone = quote.jobId ? await ctx.db.get(quote.jobId) : null;
    const jobs = alone ? [alone] : await ctx.db.query("mediaJobs").withIndex("by_quote", (q) => q.eq("set.quoteId", quote._id)).take(500);
    const lines = [];
    let charged = 0;
    for (const line of quote.lines) {
      const execution = line.itemId ? await ctx.db.query("aiExecutions").withIndex("by_company_key", (q) => q.eq("companyId", quote.companyId).eq("key", `creative:${quote._id}:${line.itemId}`)).first() : alone?.executionId ? await ctx.db.get(alone.executionId) : null;
      charged += execution?.state === "completed" ? (execution.charged ?? 0) : 0;
      const mine = jobs.filter((job) => (line.itemId ? job.set?.itemIds.includes(line.itemId) : job === alone));
      lines.push({ title: line.title, made: line.status === "ready", itemId: line.itemId ?? null, task: line.task, approvedCredits: line.credits, hold: execution ? { state: execution.state, lockId: execution.lockId ?? null, settlement: execution.settlement, charged: execution.charged ?? 0, history: execution.history ?? [] } : null, pieces: mine.map((job) => ({ jobId: job._id, kind: job.kind, provider: job.provider, model: job.model, state: job.state, requestId: job.kind === "ad_render" ? null : (job.providerRef ?? null), cost: job.cost ?? null, sharedWith: (job.set?.itemIds.length ?? 1) - 1, assets: job.outputs })) });
    }
    const sum = tally();
    for (const job of jobs) count(sum, job);
    return { quoteId: quote._id, number: quote.number, state: quote.state, rateCard: quote.rateCard, approvedCredits: quote.credits, chargedCredits: charged, returnedCredits: quote.credits - charged, lines, cost: show(sum) };
  },
});

/** Settles a cost by hand from the provider's own record, with a note of where the figure came from. */
export const settleCost = staffMutation({
  args: { jobId: v.id("mediaJobs"), micros: v.number(), note: v.string() },
  adminOnly: true,
  handler: async (ctx, args) => {
    const job = await ctx.db.get(args.jobId);
    if (!job?.set || !job.cost) notFound();
    if (!Number.isInteger(args.micros) || args.micros < 0 || args.micros > 1_000_000_000) throw userError("Enter the charge in millionths of a dollar.");
    const note = args.note.trim().slice(0, 300);
    if (note.length < 5) throw userError("Say where this figure came from.");
    await resolveCost(ctx as MutationCtx, job, args.micros === 0 ? "refunded" : "measured", args.micros, note);
    return null;
  },
});
