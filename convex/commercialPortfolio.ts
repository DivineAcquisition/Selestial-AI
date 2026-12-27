/**
 * Every commercial site beside the others, for one month (docs/commercial/05-expand.md). For Expand, not released, and the
 * Owner's only: it holds prices, costs and margins.
 *
 * `sites` lists what there is and `site` works out one, from the same records and code as the contract's own page, so a
 * figure here can always be opened there. The screen adds them up with lib/commercial/portfolio.ts.
 */
import { v } from "convex/values";

import { renewalView } from "./commercialBilling";
import { owned } from "./lib/access";
import { entitledBuilders } from "./lib/builders";
import { OPEN_STATUSES } from "./lib/clientCare/requestStatus";
import { commercialVerdict } from "./lib/commercial/access";
import { siteMonth } from "./lib/commercial/actuals";
import { feeFor, feesOf, siteServices } from "./lib/commercial/feeDrafts";
import { daysCovered, firstDay, isMonth, lastDay, monthOf } from "./lib/commercial/fees";
import type { ContractRow, SiteFigures } from "./lib/commercial/portfolio";
import { userError } from "./lib/errors";
import { requireFinance } from "./lib/finance/authority";
import { isOwner } from "./lib/roles";
import { todayIn } from "./lib/sales/plans";

const { companyQuery, ownerQuery } = entitledBuilders({ feature: "commercial_portfolio" });
const MOST = 200;

/** Which of Expand's commercial pages this person has, so a link to one that isn't released is never drawn. */
export const pages = companyQuery({
  args: {},
  handler: async (ctx) => ({
    supplies: (await commercialVerdict(ctx, ctx.company, "commercial_supplies")).ok,
    portfolio: isOwner(ctx.role) && (await commercialVerdict(ctx, ctx.company, "commercial_portfolio")).ok,
  }),
});

export const sites = ownerQuery({
  args: { month: v.optional(v.string()) },
  handler: async (ctx, args) => {
    requireFinance(ctx, "read");
    const verdict = await commercialVerdict(ctx, ctx.company, "commercial_portfolio");
    if (!verdict.ok) return { allowed: false as const, unreleased: verdict.unreleased, why: verdict.words };
    const now = monthOf(todayIn(ctx.company.timezone));
    if (args.month !== undefined && !isMonth(args.month)) throw userError("Choose a month.");
    const month = args.month ?? now;
    const found = await ctx.db
      .query("serviceContracts")
      .withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId))
      .take(MOST + 1);
    const rows = [];
    const contracts: (ContractRow & { setupId: string })[] = [];
    let first = now;
    for (const contract of found.slice(0, MOST)) {
      const services = await siteServices(ctx, contract);
      for (const site of services) if (monthOf(site.service.from) < first) first = monthOf(site.service.from);
      const live = services.filter((site) => daysCovered(month, site.service));
      if (!live.length) continue;
      const customer = await ctx.db.get(contract.customerId);
      const client = customer?.name ?? "A client";
      const fee = feeFor(await feesOf(ctx, contract._id), month);
      const renewal = await renewalView(ctx, contract);
      contracts.push({ contractId: contract._id, setupId: contract.setupId, customerId: contract.customerId, client, undividedCents: fee && !fee.split ? fee.cents : null, renewal: renewal ? { daysLeft: renewal.daysLeft, decided: renewal.decision !== null } : null });
      for (const site of live) {
        const property = await ctx.db.get(site.propertyId);
        rows.push({ contractId: contract._id, setupId: contract.setupId, customerId: contract.customerId, client, siteKey: site.key, label: site.label, region: [property?.address.city, property?.address.region].filter(Boolean).join(", ") || "No city on record" });
      }
    }
    return { allowed: true as const, month, now, first, rows, contracts, more: found.length > MOST };
  },
});

export const site = ownerQuery({
  args: { contractId: v.id("serviceContracts"), siteKey: v.string(), month: v.string() },
  handler: async (ctx, args): Promise<SiteFigures | null> => {
    requireFinance(ctx, "read");
    const contract = await owned(ctx, args.contractId);
    if (!(await commercialVerdict(ctx, ctx.company, "commercial_portfolio")).ok || !isMonth(args.month)) return null;
    const service = (await siteServices(ctx, contract)).find((row) => row.key === args.siteKey);
    if (!service) return null;
    const figures = await siteMonth(ctx, ctx.company, contract, service, args.month);
    let inspected = 0;
    for (const visit of await ctx.db
      .query("planVisits")
      .withIndex("by_plan_date", (q) => q.eq("planId", service.planId).gte("date", firstDay(args.month)).lte("date", lastDay(args.month)))
      .take(120)) {
      if (!visit.jobId) continue;
      const inspection = await ctx.db
        .query("siteInspections")
        .withIndex("by_company_job", (q) => q.eq("companyId", ctx.companyId).eq("jobId", visit.jobId!))
        .first();
      if (inspection?.status === "complete" && (await ctx.db.get(visit.jobId))?.status === "completed") inspected += 1;
    }
    // What is still open now, whichever month it came from. A complaint Quality took on is counted once.
    const cases = (
      await ctx.db
        .query("qualityCases")
        .withIndex("by_company_property", (q) => q.eq("companyId", ctx.companyId).eq("propertyId", service.propertyId))
        .order("desc")
        .take(200)
    ).filter((row) => row.stage !== "closed");
    const open = new Set<string>(cases.map((row) => row._id));
    const asked = (
      await ctx.db
        .query("careRequests")
        .withIndex("by_company_customer", (q) => q.eq("companyId", ctx.companyId).eq("customerId", contract.customerId))
        .order("desc")
        .take(200)
    ).filter((row) => row.category === "complaint" && row.propertyId === service.propertyId && OPEN_STATUSES.includes(row.status) && !(row.qualityCaseId && open.has(row.qualityCaseId)));
    return {
      visits: { scheduled: figures.visits.scheduled, done: figures.visits.done },
      hours: { actual: figures.hours.actual, bid: figures.hours.bid },
      laborRateCents: figures.laborRateCents,
      inspected,
      openIssues: cases.length + asked.length,
      valueCents: figures.money.scheduledCents,
      earnedCents: figures.result ? figures.money.earnedCents : null,
      costCents: figures.result?.costCents ?? null,
      waiting: figures.waiting,
    };
  },
});
