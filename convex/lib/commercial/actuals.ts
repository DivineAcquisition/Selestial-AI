/**
 * One site's month as it went, beside what was bid. Read from the records other screens use: the plan's visits, the crew's
 * recorded time, their earnings, recorded expenses and invoices. Owner only, because it holds pay and margins.
 *
 * Scheduled, earned, invoiced and collected are four different amounts and are never added together. What isn't recorded
 * is unknown: no margin is worked out from part of the costs.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { summarize } from "../field/time";
import { categoryById } from "../finance/categories";
import { settingsOf, settingsRow } from "../finance/settings";
import { localParts } from "../availability";
import { todayIn } from "../sales/plans";
import { compareActual, computeBid, type BidInput } from "./bid";
import { siteStockCosts } from "./supplies";
import { amountFor, daysCovered, firstDay, lastDay } from "./fees";
import { feeFor, feesOf, type SiteService } from "./feeDrafts";
import type { ProposalContent } from "../sales/proposalContent";

/** The bid the accepted price came from. Versions saved before the bid was named are matched by the price it gave. */
export async function acceptedBid(ctx: QueryCtx, contract: Doc<"serviceContracts">, siteKey: string): Promise<Doc<"bidEstimates"> | null> {
  const version = await ctx.db
    .query("proposalVersions")
    .withIndex("by_proposal_version", (q) => q.eq("proposalId", contract.proposalId).eq("version", contract.proposalVersion))
    .unique();
  const site = (version?.content as ProposalContent | undefined)?.sites.find((s) => s.key === siteKey);
  if (!site) return null;
  const named = site.internal.bidId ? ctx.db.normalizeId("bidEstimates", site.internal.bidId) : null;
  if (named) return ctx.db.get(named);
  const proposal = await ctx.db.get(contract.proposalId);
  if (!proposal?.draftId) return null;
  const bids = await ctx.db
    .query("bidEstimates")
    .withIndex("by_company_draft", (q) => q.eq("companyId", contract.companyId).eq("draftId", proposal.draftId!).eq("siteKey", siteKey))
    .take(100);
  return bids.filter((bid) => bid.decision && bid.decision.perVisitCents === site.priceCents).at(-1) ?? null;
}

export type SiteMonth = Awaited<ReturnType<typeof siteMonth>>;

export type MonthRecords = { expenses: Doc<"expenses">[]; invoices: Doc<"invoices">[] };

/** What every site of a contract reads alike for a month, read once however many sites it has. */
export async function monthRecords(ctx: QueryCtx, contract: Pick<Doc<"serviceContracts">, "companyId" | "customerId">, month: string): Promise<MonthRecords> {
  const expenses = await ctx.db
    .query("expenses")
    .withIndex("by_company_status_spent", (q) => q.eq("companyId", contract.companyId).eq("status", "recorded").gte("spentOn", firstDay(month)).lte("spentOn", lastDay(month)))
    .take(2_000);
  const invoices = await ctx.db
    .query("invoices")
    .withIndex("by_company_customer", (q) => q.eq("companyId", contract.companyId).eq("customerId", contract.customerId))
    .order("desc")
    .take(400);
  return { expenses, invoices };
}

export async function siteMonth(ctx: QueryCtx, company: Doc<"companies">, contract: Doc<"serviceContracts">, site: SiteService, month: string, shared?: MonthRecords) {
  const records = shared ?? (await monthRecords(ctx, contract, month));
  const plan = (await ctx.db.get(site.planId))!;
  const today = todayIn(plan.timezone);
  const over = today > lastDay(month);
  const visits = await ctx.db
    .query("planVisits")
    .withIndex("by_plan_date", (q) => q.eq("planId", site.planId).gte("date", firstDay(month)).lte("date", lastDay(month)))
    .take(120);
  const jobs: Doc<"jobs">[] = [];
  for (const visit of visits) {
    const job = visit.jobId ? await ctx.db.get(visit.jobId) : null;
    if (job && job.status !== "cancelled") jobs.push(job);
  }
  const done = jobs.filter((job) => job.status === "completed");

  // Hours: the crew's own record. A visit with none, or one still open, leaves the total unknown, never zero.
  let netMinutes = 0;
  let withoutTime = 0;
  let payCents = 0;
  let payUnknown = 0;
  for (const job of done) {
    const crew = (
      await ctx.db
        .query("assignments")
        .withIndex("by_company_job", (q) => q.eq("companyId", company._id).eq("jobId", job._id))
        .take(30)
    ).filter((row) => row.status === "accepted");
    if (!crew.length) withoutTime += 1;
    for (const row of crew) {
      const time = summarize(
        await ctx.db
          .query("timeEntries")
          .withIndex("by_company_assignment", (q) => q.eq("companyId", company._id).eq("assignmentId", row._id))
          .take(50),
      );
      if (time.complete) netMinutes += time.netMinutes;
      else withoutTime += 1;
    }
    const earnings = (
      await ctx.db
        .query("earnings")
        .withIndex("by_company_job", (q) => q.eq("companyId", company._id).eq("jobId", job._id))
        .take(30)
    ).filter((row) => row.status !== "void");
    if (!earnings.length) payUnknown += 1;
    for (const row of earnings) {
      if (row.totalCents === null) payUnknown += 1;
      // A tip is the client's to the crew: it is not a cost of the contract.
      else payCents += row.totalCents - row.tipCents;
    }
  }

  // Costs filed against the site or one of its visits this month.
  const settings = settingsOf(await settingsRow(ctx, company._id));
  const jobIds = new Set<string>(jobs.map((job) => job._id));
  const expenses = records.expenses.filter((row) => (row.jobId && jobIds.has(row.jobId)) || (row.link?.kind === "property" && row.link.propertyId === site.propertyId));
  let suppliesCents = 0;
  let otherCents = 0;
  for (const row of expenses) {
    if (categoryById(settings.expenseCategories, row.categoryId)?.costKey === "supplies") suppliesCents += row.amountCents ?? 0;
    else otherCents += row.amountCents ?? 0;
  }
  // Supplies the storeroom sent: bought once, as an expense that isn't filed against this site.
  const stock = await siteStockCosts(ctx, company._id, site.propertyId, firstDay(month), lastDay(month));
  suppliesCents += stock.cents;
  const said = await ctx.db
    .query("siteMonths")
    .withIndex("by_site_month", (q) => q.eq("contractId", contract._id).eq("siteKey", site.key).eq("month", month))
    .unique();

  // Money, each kept to itself.
  const fee = plan.billing === "fixed_monthly" ? feeFor(await feesOf(ctx, contract._id), month) : null;
  const share = fee?.split?.find((row) => row.siteKey === site.key) ?? null;
  const pending = plan.billing === "fixed_monthly" && (!fee || !share);
  const feeCents = fee && share ? (amountFor(share.cents, fee.partMonth, month, site.service)?.cents ?? 0) : null;
  const priced = (rows: Doc<"jobs">[]) => (rows.some((job) => job.priceCents === undefined) ? null : rows.reduce((sum, job) => sum + job.priceCents!, 0));
  const scheduledCents = plan.billing === "fixed_monthly" ? feeCents : priced(jobs);
  // A fixed fee pays for the whole month, so it is earned once the month is over. Until then it is only scheduled.
  const earnedCents = plan.billing === "fixed_monthly" ? (pending ? null : over ? feeCents : 0) : priced(done);
  const money = billed(records.invoices, contract, site, month, jobs);

  const bid = await acceptedBid(ctx, contract, site.key);
  const result = bid ? safeBid(bid.input as BidInput) : null;
  const personHours = done.length && withoutTime === 0 ? Math.round((netMinutes / 60) * 100) / 100 : done.length ? null : 0;
  const bidHours = result ? Math.round(result.personHoursPerVisit * done.length * 100) / 100 : null;
  // Costs the bid said would be nothing need no saying again.
  // The bid's costs are for a whole month. A site that started or ended in this one is held to its part of it.
  const covered = daysCovered(month, site.service);
  const part = (cents: number | null) => (cents === null || !covered ? cents : Math.round((cents * covered.days) / covered.of));
  const costs = bid ? { supplies: part(bid.input.costs.suppliesCents), equipment: part(bid.input.costs.equipmentCents), travel: part(bid.input.costs.travelCents), subcontract: part(bid.input.costs.subcontractCents) } : null;
  const bidOther = costs ? [costs.supplies, costs.equipment, costs.travel, costs.subcontract] : [];
  const costsKnown = expenses.length > 0 || stock.moved || said !== null || (bid !== null && bidOther.every((cents) => cents === 0));
  const waiting = [
    ...(pending ? ["The fee covers more than one site and hasn't been divided."] : []),
    ...(!over ? ["The month isn't over."] : []),
    ...(withoutTime ? [`${withoutTime} ${withoutTime === 1 ? "record of a cleaner's time is" : "records of cleaners' time are"} missing or still open.`] : []),
    ...(!costsKnown ? ["No supplies or other costs are recorded for this site this month."] : []),
    ...(stock.unpriced ? [`${stock.unpriced} ${stock.unpriced === 1 ? "transfer of supplies has" : "transfers of supplies have"} no unit cost.`] : []),
    ...(stock.unmatched && said === null ? [`${stock.unmatched} ${stock.unmatched === 1 ? "delivery isn't" : "deliveries aren't"} matched to a purchase in Finance.`] : []),
    ...(!result ? ["No bid was saved for this site's price."] : result.loadedHourlyCents === null ? ["The bid doesn't say what an hour of cleaning costs."] : []),
  ];
  const compared =
    !waiting.length && result?.directCents != null && earnedCents !== null
      ? compareActual({ directCents: Math.round((result.laborCents! / result.visitsPerMonth) * done.length) + bidOther.reduce<number>((sum, cents) => sum + (cents ?? 0), 0), personHours: bidHours! }, { personHours, hourlyCents: result.loadedHourlyCents, otherDirectCents: suppliesCents + otherCents, earnedCents })
      : null;
  return {
    siteKey: site.key,
    label: site.label,
    propertyId: site.propertyId,
    planId: site.planId,
    billing: plan.billing,
    paused: site.paused,
    over,
    visits: { scheduled: jobs.length, done: done.length, without: visits.filter((row) => row.state === "exception" || row.state === "skipped").length },
    hours: { actual: personHours, recorded: Math.round((netMinutes / 60) * 100) / 100, missing: withoutTime, bid: bidHours },
    pay: { cents: payUnknown && !payCents ? null : payCents, unknown: payUnknown },
    supplies: { cents: costsKnown && !stock.unpriced ? suppliesCents : null, bidCents: costs?.supplies ?? null },
    other: { cents: costsKnown ? otherCents : null, bidCents: costs ? sum(costs.equipment, costs.travel, costs.subcontract) : null },
    costsConfirmed: said !== null,
    laborRateCents: result?.loadedHourlyCents ?? null,
    money: { pending, scheduledCents, earnedCents, ...money },
    bid: bid && result ? { name: bid.name, monthlyCents: bid.decision?.monthlyCents ?? null, marginPercent: bid.decision && result.directCents !== null ? Math.round(((bid.decision.monthlyCents - result.directCents) / bid.decision.monthlyCents) * 1000) / 10 : null } : null,
    result: compared,
    waiting,
  };
}

const sum = (...values: (number | null)[]) => (values.includes(null) ? null : values.reduce<number>((total, value) => total + value!, 0));
function safeBid(input: BidInput) {
  try {
    return computeBid(input);
  } catch {
    return null;
  }
}

/** What invoices ask for this site and month, and what was paid on them. A draft has asked nobody for anything. */
function billed(invoices: readonly Doc<"invoices">[], contract: Doc<"serviceContracts">, site: SiteService, month: string, jobs: Doc<"jobs">[]) {
  const ids = new Set<string>(jobs.map((job) => job._id));
  let draftedCents = 0;
  let invoicedCents = 0;
  let collectedCents: number | null = 0;
  let undivided = false;
  for (const invoice of invoices) {
    if (invoice.status === "void") continue;
    let part = 0;
    if (invoice.contractFee?.contractId === contract._id && invoice.contractFee.period === month) {
      const lines = invoice.contractFee.lines;
      if (lines.some((line) => !line.siteKey)) undivided = true;
      const mine = new Set(lines.filter((line) => line.siteKey === site.key).map((line) => line.lineId));
      part = invoice.lines.filter((line) => mine.has(line.id)).reduce((total, line) => total + line.amountCents, 0);
    } else if (invoice.jobId && ids.has(invoice.jobId)) part = invoice.lines.reduce((total, line) => total + line.amountCents, 0);
    else if (invoice.coveredLines?.some((row) => ids.has(row.jobId))) {
      const mine = new Set(invoice.coveredLines.filter((row) => ids.has(row.jobId)).map((row) => row.lineId));
      part = invoice.lines.filter((line) => mine.has(line.id)).reduce((total, line) => total + line.amountCents, 0);
    }
    if (!part) continue;
    if (invoice.status === "draft") {
      draftedCents += part;
      continue;
    }
    invoicedCents += part;
    // A payment is for the invoice. Only an invoice that is all this site's, or fully paid, says what this site collected.
    const t = invoice.totals;
    const whole = part === t.subtotalCents - t.discountCents;
    const received = t.paidCents - t.refundedCents;
    if (whole) collectedCents = collectedCents === null ? null : collectedCents + Math.min(received, part);
    else if (invoice.status === "paid" && t.creditedCents === 0 && t.refundedCents === 0) collectedCents = collectedCents === null ? null : collectedCents + part;
    else if (received > 0) collectedCents = null;
  }
  return { draftedCents: undivided ? null : draftedCents, invoicedCents: undivided ? null : invoicedCents, collectedCents: undivided ? null : collectedCents };
}

/** The contract's own totals for a month: an undivided fee is known here though no site's part of it is. */
export async function contractMonth(ctx: QueryCtx, contract: Doc<"serviceContracts">, month: string) {
  const row = await ctx.db
    .query("feePeriods")
    .withIndex("by_period", (q) => q.eq("contractId", contract._id).eq("period", month).eq("purpose", "monthly_fee"))
    .unique();
  const invoice = row ? await ctx.db.get(row.invoiceId) : null;
  return invoice ? { invoiceId: invoice._id, number: invoice.number ?? null, status: invoice.status, totalCents: invoice.totals.totalCents, paidCents: invoice.totals.paidCents - invoice.totals.refundedCents, dueAt: invoice.dueAt ?? null } : null;
}

export const dateIn = (at: number, timezone: string) => localParts(at, timezone).day;
export type { Id };
