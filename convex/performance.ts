/**
 * The owner's Performance dashboard (src/components/app/performance). Read-only: viewing, filtering, refreshing,
 * exporting and opening detail change no record, contact nobody and move no money. Saving a layout or a goal writes
 * only the person's own preferences or the Owner's goals.
 *
 * One query per section, not per tile: a section degrades on its own when its source fails, and each stays inside a
 * query's read limits. Every section checks the person's access in Convex before reading: Finance figures need the
 * Owner's Finance capability and the Revenue area, recruiting figures the Recruiting area. A restricted figure is
 * returned as "restricted" with no value and no underlying rows.
 *
 * The calculations are in convex/lib/metrics, shared with Home's weekly measures (convex/overview.ts week).
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { forecastAreas, forecastCapacity, forecastSkills } from "./intelligence/capacity";
import { loadAreaDemand } from "./intelligence/situations";
import { memberMayUse } from "./lib/areas";
import { areaBuilders, type MemberAccess } from "./lib/builders";
import { loadSupply } from "./lib/booking/capacity";
import { userError } from "./lib/errors";
import { holds } from "./lib/finance/authority";
import { keptCents } from "./lib/finance/invoiceState";
import { localDateKey } from "./lib/finance/settings";
import { maySee } from "./lib/quality/cases";
import { isManager } from "./lib/roles";
import { businessSettingsOf } from "./lib/settings/business";
import { SOURCES } from "./lib/sales/agentSchema";
import { computeChange, type Side } from "./lib/metrics/change";
import { DEFAULT_HEADLINES, DEFINITION_BY_ID, definitionOf, FILTER_LABELS, FILTERS, HEADLINE_CHOICES, MAX_HEADLINES, type Audience, type Filter } from "./lib/metrics/contract";
import { cohortOf, cumulativeConversion, INQUIRY_EXCLUSION_WORDS, judgeInquiries, MANUAL_SOURCES, MATURITY_DAYS, observation } from "./lib/metrics/conversion";
import { attributedOutcomes, campaignEconomics, capacityTotals, laborTime } from "./lib/metrics/operations";
import { comparisonWindow, daysOf, resolvePeriod, shiftDay, windowLabel, COMPARISONS, PRESETS } from "./lib/metrics/periods";
import { filterRevenue, inquiriesIn, PlaceCache, planHistories, READ_CAP, revenueRows, salesPlanVisitJobs, visitsIn, type InquiryRow } from "./lib/metrics/read";
import { withoutValue, type MetricResult, type Window } from "./lib/metrics/result";
import { aging, breakdown, cashBetween, dailyRevenue, EXCLUSION_WORDS, exclusionOf, explainRevenue, SEGMENT_LABELS, SEGMENTS, summarizeRevenue, type RevenueJob } from "./lib/metrics/revenue";
import { cohortCurve, retentionBetween } from "./lib/metrics/retention";
import { BREAKDOWNS, CHARTS, filtersValidator, GOAL_METRICS, GOAL_PERIODS, LANDINGS, savedViewValidator } from "./lib/metrics/schema";
import { dayWords, hours, percent, plural, usd } from "./lib/metrics/words";
import { literals } from "./lib/statuses";
import { addLocalDays, startOfLocalDay } from "./lib/time";
import { isUnstaffed, visitsBetween } from "./overview";

const { companyQuery, companyMutation, ownerMutation } = areaBuilders("reporting");

type Ctx = QueryCtx & MemberAccess;
const DAY = 86_400_000;

// ── Scope ───────────────────────────────────────────────────────────────────────────────────────────

const scopeArgs = {
  asOf: v.number(),
  preset: literals(PRESETS),
  from: v.optional(v.string()),
  to: v.optional(v.string()),
  comparison: literals(COMPARISONS),
  filters: filtersValidator,
};
type ScopeArgs = { asOf: number; preset: (typeof PRESETS)[number]; from?: string; to?: string; comparison: (typeof COMPARISONS)[number]; filters: Partial<Record<Filter, string>> };

export type Period = Window & { label: string };
const period = (w: Window): Period => ({ ...w, label: windowLabel(w) });

function scopeOf(ctx: Ctx, args: ScopeArgs) {
  const tz = ctx.company.timezone;
  let window: Window;
  try {
    window = resolvePeriod({ preset: args.preset, from: args.from, to: args.to }, args.asOf, tz);
  } catch (caught) {
    throw userError(caught instanceof Error ? caught.message : "Choose a valid period.");
  }
  const previous = comparisonWindow(window, args.comparison, args.preset, tz, args.asOf);
  const filters = Object.fromEntries(FILTERS.filter((f) => args.filters[f]).map((f) => [f, args.filters[f]!])) as Partial<Record<Filter, string>>;
  return { tz, window, previous, asOf: args.asOf, filters };
}

/** Whether this person may see a measure's value. Checked before anything is read. */
export function audienceAllows(ctx: Pick<MemberAccess, "role" | "member">, audience: Audience): boolean {
  switch (audience) {
    case "everyone":
      return true;
    case "manager":
      return isManager(ctx.role);
    case "finance":
      return holds(ctx, "read");
    case "recruiting":
      return isManager(ctx.role) && memberMayUse(ctx.member, ctx.role, "recruiting");
    case "owner":
      return ctx.role === "owner";
  }
}

const RESTRICTED_WORDS = "Your access doesn't include this figure. Ask the Owner if you need it.";

/** A gate in front of a measure: restricted, or a filter it cannot apply. Null when it may be calculated. */
function gate(ctx: Ctx, id: string, filters: Partial<Record<Filter, string>>): MetricResult | null {
  const def = definitionOf(id);
  if (!audienceAllows(ctx, def.audience)) return withoutValue({ id, version: def.version, unit: def.unit, state: "restricted", detail: "Restricted", note: RESTRICTED_WORDS });
  const unsupported = (Object.keys(filters) as Filter[]).filter((f) => !def.filters.includes(f));
  if (unsupported.length) {
    const names = unsupported.map((f) => FILTER_LABELS[f]).join(" and ");
    return withoutValue({ id, version: def.version, unit: def.unit, state: "unsupported_filter", detail: `Not split by ${names.toLowerCase()}`, note: `${def.label} can't be split by ${names.toLowerCase()}. Clear that filter to see it; the company total is never shown in its place.` });
  }
  return null;
}

/** incomplete: the current figure itself was cut short. previousCut: only the comparison was, so the figure stands and the change is withheld. */
type Opts = { detail: string; note?: string | null; extras?: Record<string, number>; withheld?: string; incomplete?: string | null; previousCut?: string | null; remedy?: MetricResult["remedy"]; soFar?: boolean };

function result(id: string, current: Side, previous: Side | null, o: Opts): MetricResult {
  const def = definitionOf(id);
  const change = computeChange(def.unit, def.direction, current, previous, o.incomplete ? "Comparison withheld: the figure is incomplete." : (o.previousCut ?? o.withheld));
  return {
    id,
    version: def.version,
    state: o.incomplete ? "incomplete" : "measured",
    unit: def.unit,
    value: current.value,
    numerator: current.numerator,
    denominator: current.denominator,
    previous,
    change,
    detail: o.detail,
    note: o.incomplete ?? o.note ?? null,
    remedy: o.remedy ?? null,
    ...(o.soFar ? { soFar: true } : {}),
    ...(o.extras ? { extras: o.extras } : {}),
  };
}

const val = (value: number): Side => ({ value, numerator: null, denominator: null });
const ratio = (numerator: number, denominator: number): Side => ({ value: null, numerator, denominator });
const cutWords = (what: string) => `More than ${READ_CAP.toLocaleString("en-US")} ${what} in the period: this is the first ${READ_CAP.toLocaleString("en-US")}, not a total.`;

// ── Revenue ─────────────────────────────────────────────────────────────────────────────────────────

async function revenueData(ctx: Ctx, s: ReturnType<typeof scopeOf>) {
  const places = new PlaceCache(ctx, ctx.companyId);
  const earliest = s.previous && s.previous.fromDay < s.window.fromDay ? s.previous.fromDay : s.window.fromDay;
  const planJobs = await salesPlanVisitJobs(ctx, ctx.companyId, earliest, s.window.lastDay);
  const curRead = await visitsIn(ctx, ctx.companyId, "completed", s.window.from, s.window.to);
  const prevRead = s.previous ? await visitsIn(ctx, ctx.companyId, "completed", s.previous.from, s.previous.to) : null;
  const curAll = await revenueRows(curRead.rows, places, planJobs);
  const prevAll = prevRead ? await revenueRows(prevRead.rows, places, planJobs) : null;
  const rf = { area: s.filters.area, service: s.filters.service, segment: s.filters.segment };
  return { curAll, prevAll, cur: filterRevenue(curAll, rf), prev: prevAll ? filterRevenue(prevAll, rf) : null, curComplete: curRead.complete, prevComplete: prevRead?.complete ?? true, places, planJobs };
}

export const revenue = companyQuery({
  args: scopeArgs,
  handler: async (ctx, args) => {
    const s = scopeOf(ctx, args);
    const base = { period: period(s.window), previous: s.previous ? period(s.previous) : null, timezone: s.tz, checkedAt: args.asOf };
    const blocked = gate(ctx, "completed_revenue", s.filters);
    if (blocked) {
      const ids = ["completed_revenue", "completed_visits", "average_visit_value", "booked_future_value", "cancelled_visits"];
      return { ...base, metrics: Object.fromEntries(ids.map((id) => [id, gate(ctx, id, s.filters) ?? blocked])), series: null, breakdown: null, explain: null, options: null };
    }
    const d = await revenueData(ctx, s);
    const sc = summarizeRevenue(d.cur);
    const sp = d.prev ? summarizeRevenue(d.prev) : null;
    const incomplete = !d.curComplete ? cutWords("completed visits") : null;
    const previousCut = !d.prevComplete ? `The comparison period has more than ${READ_CAP.toLocaleString("en-US")} completed visits, so it is not compared.` : null;
    const average = sc.pricedVisits > 0 ? sc.revenueCents / sc.pricedVisits : null;
    const prevAverage = sp && sp.pricedVisits > 0 ? sp.revenueCents / sp.pricedVisits : null;
    const left: string[] = [];
    if (sc.unpricedVisits) left.push(`${plural(sc.unpricedVisits, "completed visit")} without a price ${sc.unpricedVisits === 1 ? "is" : "are"} left out`);
    if (sc.correctionVisits) left.push(`${plural(sc.correctionVisits, "correction visit")} (${usd(sc.correctionPayBasisCents)} pay basis) ${sc.correctionVisits === 1 ? "is" : "are"} not revenue`);
    if (sc.heldImports) left.push(`${plural(sc.heldImports, "imported visit")} still held by a migration`);
    const remedy = sc.unpricedVisits ? { label: "Review unpriced visits", href: "?records=completed_revenue&set=excluded" } : null;

    // Booked future service: live, the next 30 days from now.
    const futureTo = addLocalDays(startOfLocalDay(args.asOf, s.tz), 31, s.tz);
    const futureRead = await visitsIn(ctx, ctx.companyId, "scheduled", args.asOf, futureTo);
    const future = filterRevenue(await revenueRows(futureRead.rows, d.places, await salesPlanVisitJobs(ctx, ctx.companyId, s.window.lastDay, shiftDay(s.window.lastDay, { days: 31 }))), s.filters);
    const fs = summarizeRevenue(future);
    const recurringCents = future.filter((j) => exclusionOf(j) === null && j.recurring).reduce((sum, j) => sum + j.priceCents!, 0);

    // Cancelled visits by original service day (skips counted apart).
    const cancelledRead = await visitsIn(ctx, ctx.companyId, "cancelled", s.window.from, s.window.to);
    const cancelledPrevRead = s.previous ? await visitsIn(ctx, ctx.companyId, "cancelled", s.previous.from, s.previous.to) : null;
    const cancelled = filterRevenue(await revenueRows(cancelledRead.rows, d.places, d.planJobs), s.filters);
    const skippedIds = new Set(cancelledRead.rows.filter((j) => j.skipped).map((j) => j._id as string));
    const cancelledPrev = cancelledPrevRead ? filterRevenue(await revenueRows(cancelledPrevRead.rows, d.places, d.planJobs), s.filters) : null;
    const skippedPrev = new Set((cancelledPrevRead?.rows ?? []).filter((j) => j.skipped).map((j) => j._id as string));
    const cancelledCount = cancelled.filter((j) => !skippedIds.has(j.id as string)).length;

    const metrics: Record<string, MetricResult> = {
      completed_revenue: result("completed_revenue", val(sc.revenueCents), sp ? val(sp.revenueCents) : null, {
        detail: `${plural(sc.pricedVisits, "priced visit")}${average !== null ? ` · ${usd(Math.round(average))} average` : ""}`,
        note: left.length ? `${left.join("; ")}.` : null,
        incomplete,
        previousCut,
        remedy,
        extras: { pricedVisits: sc.pricedVisits, completedVisits: sc.completedVisits, unpricedVisits: sc.unpricedVisits, correctionVisits: sc.correctionVisits, heldImports: sc.heldImports },
      }),
      completed_visits: result("completed_visits", val(sc.completedVisits), sp ? val(sp.completedVisits) : null, { detail: `${sc.pricedVisits} priced, ${sc.unpricedVisits} unpriced, ${plural(sc.correctionVisits, "correction")}`, incomplete, previousCut }),
      average_visit_value: result("average_visit_value", average === null ? { value: null, numerator: 0, denominator: 0 } : { value: Math.round(average), numerator: sc.revenueCents, denominator: sc.pricedVisits }, prevAverage === null ? null : { value: Math.round(prevAverage), numerator: sp!.revenueCents, denominator: sp!.pricedVisits }, {
        detail: average === null ? "No priced visits in the period" : `${usd(sc.revenueCents)} over ${plural(sc.pricedVisits, "priced visit")}`,
        incomplete,
        previousCut,
      }),
      booked_future_value: result("booked_future_value", val(fs.revenueCents), null, {
        detail: `${plural(fs.pricedVisits, "confirmed visit")} · ${usd(recurringCents)} repeating, ${usd(fs.revenueCents - recurringCents)} one-time`,
        note: [fs.unpricedVisits ? `${plural(fs.unpricedVisits, "scheduled visit")} without a price.` : "", "Unsigned quotes and plan visits not yet booked are not included."].filter(Boolean).join(" "),
        incomplete: futureRead.complete ? null : cutWords("scheduled visits"),
        withheld: "A forward-looking figure has no historical twin.",
        extras: { recurringCents, oneTimeCents: fs.revenueCents - recurringCents, unpricedVisits: fs.unpricedVisits, visits: fs.completedVisits },
      }),
      cancelled_visits: result("cancelled_visits", val(cancelledCount), cancelledPrev ? val(cancelledPrev.filter((j) => !skippedPrev.has(j.id as string)).length) : null, {
        detail: `By original service day · ${plural(cancelled.length - cancelledCount, "skipped plan visit")} counted apart`,
        incomplete: cancelledRead.complete ? null : cutWords("cancelled visits"),
      }),
    };

    const days = daysOf(s.window, s.tz);
    const prevDays = s.previous ? daysOf(s.previous, s.tz) : [];
    const settings = businessSettingsOf(ctx.company);
    return {
      ...base,
      metrics,
      series: { current: dailyRevenue(d.cur, days), previous: d.prev ? dailyRevenue(d.prev, prevDays) : null },
      breakdown: { service: breakdown(d.cur, "service"), segment: breakdown(d.cur, "segment"), area: breakdown(d.cur, "area") },
      explain: incomplete || previousCut ? { available: false as const, reason: "The figures are incomplete, so the change is not explained." } : explainRevenue(sc, sp),
      options: {
        services: [...new Set([...d.curAll, ...(d.prevAll ?? [])].map((j) => j.service).filter(Boolean))].sort(),
        areas: [...new Set([...settings.serviceAreas, ...d.curAll.map((j) => j.area).filter((a): a is string => Boolean(a))])].sort(),
        segments: SEGMENTS.filter((x) => x !== "unclassified").map((key) => ({ key, label: SEGMENT_LABELS[key] })),
        sources: SOURCES.filter((x) => !MANUAL_SOURCES.includes(x)),
      },
    };
  },
});

// ── Cash (Finance) ──────────────────────────────────────────────────────────────────────────────────

/**
 * What became of the quotes sent in this period: quoted, then said yes to, then paid. One set of quotes followed through,
 * so each step is part of the one before it, and the drawing of it narrows honestly. Each customer request counts once, at
 * its newest quote's first visit: a revised quote replaces the one before it, and a recurring plan isn't counted as months
 * of money nobody has agreed to pay yet. Finance's figures, for whoever may see cash: null for anyone else, and zeros for a
 * period in which no quote went out.
 */
export const quoteFlow = companyQuery({
  args: scopeArgs,
  handler: async (ctx, args) => {
    const s = scopeOf(ctx, args);
    if (gate(ctx, "net_collections", s.filters)) return null;
    const rows = await ctx.db
      .query("salesQuotes")
      .withIndex("by_company_created", (q) => q.eq("companyId", ctx.companyId).gte("createdAt", s.window.from).lt("createdAt", s.window.to))
      .take(READ_CAP + 1);
    const newest = new Map<string, Doc<"salesQuotes">>();
    for (const row of rows.slice(0, READ_CAP)) {
      if (row.sentAt === undefined || row.status === "superseded" || row.status === "withdrawn") continue;
      const key = row.opportunityId ?? row.draftId;
      const before = newest.get(key);
      if (!before || before.createdAt < row.createdAt) newest.set(key, row);
    }
    const quotes = [...newest.values()];
    const bookings = new Map<string, Doc<"bookings">>();
    for (const customerId of new Set(quotes.filter((row) => row.status === "accepted").map((row) => row.customerId))) {
      for (const booking of await ctx.db.query("bookings").withIndex("by_company_customer", (q) => q.eq("companyId", ctx.companyId).eq("customerId", customerId)).order("desc").take(20)) {
        if (booking.quoteId && booking.status !== "cancelled" && !bookings.has(booking.quoteId)) bookings.set(booking.quoteId, booking);
      }
    }
    const cents = (row: Doc<"salesQuotes">) => (row.first ?? row.visit).totalCents;
    const step = { quoted: { cents: 0, count: 0 }, booked: { cents: 0, count: 0 }, paid: { cents: 0, count: 0 }, waiting: { cents: 0, count: 0 } };
    const add = (to: keyof typeof step, amount: number) => {
      step[to].cents += amount;
      step[to].count += 1;
    };
    for (const row of quotes) {
      add("quoted", cents(row));
      if (row.status === "sent" && row.expiresAt > args.asOf) add("waiting", cents(row));
      if (row.status !== "accepted") continue;
      add("booked", cents(row));
      const booking = bookings.get(row._id);
      const invoice = booking?.invoiceId
        ? await ctx.db.get(booking.invoiceId)
        : booking?.jobId
          ? (await ctx.db.query("invoices").withIndex("by_company_job", (q) => q.eq("companyId", ctx.companyId).eq("jobId", booking.jobId)).take(5)).find((item) => item.status !== "void") ?? null
          : null;
      if (invoice && invoice.companyId === ctx.companyId && invoice.status === "paid") add("paid", cents(row));
    }
    return { ...step, period: period(s.window), complete: rows.length <= READ_CAP };
  },
});

export const cash = companyQuery({
  args: scopeArgs,
  handler: async (ctx, args) => {
    const s = scopeOf(ctx, args);
    const blocked = gate(ctx, "net_collections", s.filters);
    if (blocked) return { metrics: { net_collections: blocked, outstanding_balance: gate(ctx, "outstanding_balance", s.filters) ?? blocked }, aging: null, detail: null };
    const read = async (w: Window) => {
      const payments = await ctx.db.query("payments").withIndex("by_company_succeeded", (q) => q.eq("companyId", ctx.companyId).gte("succeededAt", w.from).lt("succeededAt", w.to)).take(READ_CAP + 1);
      const refunds = await ctx.db.query("refunds").withIndex("by_company_settled", (q) => q.eq("companyId", ctx.companyId).gte("settledAt", w.from).lt("settledAt", w.to)).take(READ_CAP + 1);
      const complete = payments.length <= READ_CAP && refunds.length <= READ_CAP;
      return { complete, cash: cashBetween(payments.slice(0, READ_CAP).map((p) => ({ id: p._id, amountCents: keptCents(p), status: p.status, succeededAt: p.succeededAt ?? null })), refunds.slice(0, READ_CAP).map((r) => ({ id: r._id, amountCents: r.amountCents, status: r.status, settledAt: r.settledAt ?? null })), w.from, w.to) };
    };
    const cur = await read(s.window);
    const prev = s.previous ? await read(s.previous) : null;
    // Ready when a processor is connected or the Owner has recorded a payment by hand: manual entries are valid on their own.
    const stripe = await ctx.db.query("stripeAccounts").withIndex("by_company", (q) => q.eq("companyId", ctx.companyId)).first();
    const square = await ctx.db.query("squareConnections").withIndex("by_company", (q) => q.eq("companyId", ctx.companyId)).first();
    const anyPayment = await ctx.db.query("payments").withIndex("by_company_succeeded", (q) => q.eq("companyId", ctx.companyId).gt("succeededAt", 0)).first();
    const ready = Boolean(stripe?.accountId) || square?.status === "ready" || anyPayment !== null;
    const pending = await ctx.db.query("payments").withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", "processing")).take(500);
    const open = await ctx.db.query("invoices").withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", "open")).take(READ_CAP + 1);
    const balances = open.slice(0, READ_CAP).map((i) => ({ balanceCents: i.totals.balanceCents, dueAt: i.dueAt ?? null }));
    const outstandingCents = balances.reduce((sum, b) => sum + Math.max(0, b.balanceCents), 0);
    const ages = aging(balances, args.asOf);
    const overdueCents = ages.d1_30 + ages.d31_60 + ages.d61_90 + ages.d90_plus;
    const net = ready
      ? result("net_collections", val(cur.cash.netCents), prev ? val(prev.cash.netCents) : null, {
          detail: `${usd(cur.cash.grossCents)} received · ${usd(cur.cash.refundCents)} refunded`,
          note: pending.length ? `${plural(pending.length, "payment")} still processing (${usd(pending.reduce((sum, p) => sum + p.amountCents, 0))}) ${pending.length === 1 ? "is" : "are"} not counted until settled.` : null,
          incomplete: cur.complete ? null : cutWords("payments or refunds"),
          previousCut: prev && !prev.complete ? "The comparison period has too many payments or refunds to total, so it is not compared." : null,
          extras: { grossCents: cur.cash.grossCents, refundCents: cur.cash.refundCents, payments: cur.cash.payments, refunds: cur.cash.refunds },
        })
      : withoutValue({ id: "net_collections", version: definitionOf("net_collections").version, unit: "cents", state: "not_set_up", detail: "No payments recorded", note: "No payment processor is connected and no payment has been recorded. A payment recorded by hand counts on its own.", remedy: { label: "Open Finance", href: "/app/finance" } });
    return {
      metrics: {
        net_collections: net,
        outstanding_balance: result("outstanding_balance", val(outstandingCents), null, {
          detail: `${usd(overdueCents)} overdue · ${plural(balances.filter((b) => b.balanceCents > 0).length, "open invoice")}`,
          withheld: "No archived balances exist to compare with.",
          incomplete: open.length > READ_CAP ? cutWords("open invoices") : null,
          extras: { overdueCents },
        }),
      },
      aging: ages,
      detail: { invoicesOpen: balances.length },
    };
  },
});

// ── Sales ───────────────────────────────────────────────────────────────────────────────────────────

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export const sales = companyQuery({
  args: scopeArgs,
  handler: async (ctx, args) => {
    const s = scopeOf(ctx, args);
    const base = { period: period(s.window), previous: s.previous ? period(s.previous) : null, timezone: s.tz, checkedAt: args.asOf };
    const blocked = gate(ctx, "inquiry_conversion", s.filters);
    if (blocked) return { ...base, metrics: { inquiry_conversion: blocked }, cohort: null, series: null, sources: null, response: null, quotes: null, pipeline: null };
    const bySource = (rows: InquiryRow[]) => (s.filters.source ? rows.filter((r) => r.source === s.filters.source) : rows);
    const curRead = await inquiriesIn(ctx, ctx.companyId, s.window);
    const prevRead = s.previous ? await inquiriesIn(ctx, ctx.companyId, s.previous) : null;
    const cur = bySource(curRead.rows);
    const prev = prevRead ? bySource(prevRead.rows) : null;
    const obs = observation(s.window, args.asOf);
    // The comparison cohort is observed for the same time after its own end.
    const prevCutoff = s.previous ? s.previous.to + obs.observedMs : 0;
    const c = cohortOf(cur, args.asOf);
    const p = prev ? cohortOf(prev, prevCutoff) : null;
    const incomplete = curRead.complete ? null : cutWords("inquiries");
    const previousCut = prevRead && !prevRead.complete ? `The comparison period has more than ${READ_CAP.toLocaleString("en-US")} inquiries, so it is not compared.` : null;
    const withheld = obs.mature ? undefined : `These inquiries are still converting. The comparison opens ${dayWords(localDateKey(obs.comparableFrom, s.tz))}, ${MATURITY_DAYS} days after the period ends.`;
    const conversion = result("inquiry_conversion", ratio(c.booked, c.eligible), p ? ratio(p.booked, p.eligible) : null, {
      detail: c.eligible ? `${c.booked} booked of ${plural(c.eligible, "eligible inquiry", "eligible inquiries")}` : "No eligible inquiries in the period",
      note: [c.open ? `${plural(c.open, "inquiry", "inquiries")} still open${obs.mature ? "" : " (so far)"}.` : "", c.cancelled ? `${plural(c.cancelled, "booking")} cancelled after confirming, still counted as an initial conversion.` : "", c.eligible === 0 ? "No denominator: the rate is shown as a dash." : ""].filter(Boolean).join(" ") || null,
      withheld,
      soFar: !obs.mature,
      incomplete,
      previousCut,
      extras: { eligible: c.eligible, booked: c.booked, stillBooked: c.stillBooked, cancelled: c.cancelled, open: c.open, manual: c.excluded.manual, spam: c.excluded.spam, duplicate: c.excluded.duplicate },
    });

    const verdicts = judgeInquiries(cur, args.asOf);
    const sources = new Map<string, { source: string; eligible: number; booked: number }>();
    const responses: number[] = [];
    let unanswered = 0;
    for (const row of cur) {
      const verdict = verdicts.get(row.id)!;
      if (!verdict.eligible) continue;
      const bucket = sources.get(row.source) ?? { source: row.source, eligible: 0, booked: 0 };
      bucket.eligible += 1;
      if (verdict.booked) bucket.booked += 1;
      sources.set(row.source, bucket);
      if (row.firstResponseAt !== null) responses.push((row.firstResponseAt - row.receivedAt) / 60_000);
      else if (row.open) unanswered += 1;
    }

    // Quotes issued in the period, one family per draft: a revised quote is the same family, accepted once.
    const quotes = await ctx.db.query("salesQuotes").withIndex("by_company_created", (q) => q.eq("companyId", ctx.companyId).gte("createdAt", s.window.from).lt("createdAt", s.window.to)).take(READ_CAP + 1);
    const families = new Map<string, Set<string>>();
    for (const quote of quotes.slice(0, READ_CAP)) {
      if (quote.sentAt === undefined && quote.status !== "accepted") continue;
      const set = families.get(quote.draftId) ?? new Set<string>();
      set.add(quote.status);
      families.set(quote.draftId, set);
    }
    const famList = [...families.values()];
    const accepted = famList.filter((f) => f.has("accepted")).length;

    // The open pipeline, as of now.
    const pipeline: { stage: string; count: number; estimateCents: number; unpriced: number }[] = [];
    for (const stage of ["new", "qualifying", "quoting"] as const) {
      const rows = await ctx.db.query("salesOpportunities").withIndex("by_company_stage", (q) => q.eq("companyId", ctx.companyId).eq("stage", stage)).take(READ_CAP);
      pipeline.push({ stage, count: rows.length, estimateCents: rows.reduce((sum, r) => sum + (r.estimateCents ?? 0), 0), unpriced: rows.filter((r) => r.estimateCents === undefined).length });
    }
    const manualCreated = cur.filter((r) => MANUAL_SOURCES.includes(r.source)).length;
    return {
      ...base,
      metrics: { inquiry_conversion: conversion },
      cohort: { ...c, observedDays: Math.floor(obs.observedMs / DAY), matchedCutoff: prevCutoff || null },
      series: { current: cumulativeConversion(cur, args.asOf, daysOf(s.window, s.tz)), previous: prev && s.previous ? cumulativeConversion(prev, prevCutoff, daysOf(s.previous, s.tz)) : null },
      sources: [...sources.values()].sort((a, b) => b.eligible - a.eligible),
      response: { medianMinutes: median(responses), answered: responses.length, unanswered, note: "First response is the first reply recorded on the inquiry; an automatic receipt and a person's reply are not yet told apart." },
      quotes: { families: famList.length, accepted, declined: famList.filter((f) => f.has("declined") && !f.has("accepted")).length, expired: famList.filter((f) => f.has("expired") && !f.has("accepted")).length, acceptance: famList.length ? accepted / famList.length : null, complete: quotes.length <= READ_CAP },
      pipeline: { stages: pipeline, manualCreated },
    };
  },
});

// ── Retention ───────────────────────────────────────────────────────────────────────────────────────

export const retention = companyQuery({
  args: scopeArgs,
  handler: async (ctx, args) => {
    const s = scopeOf(ctx, args);
    const base = { period: period(s.window), previous: s.previous ? period(s.previous) : null, timezone: s.tz, checkedAt: args.asOf };
    const blocked = gate(ctx, "client_retention", s.filters);
    if (blocked) return { ...base, metrics: { client_retention: blocked, cancellation_churn: gate(ctx, "cancellation_churn", s.filters) ?? blocked, open_recovery_cases: gate(ctx, "open_recovery_cases", {}) ?? blocked }, detail: null, curve: null };
    const plans = await planHistories(ctx, ctx.companyId);
    const incomplete = plans.complete ? null : cutWords("recurring plans");
    const cur = retentionBetween(plans.rows, s.window.fromDay, s.window.lastDay);
    const prev = s.previous ? retentionBetween(plans.rows, s.previous.fromDay, s.previous.lastDay) : null;
    const unresolved = cur.unknown + cur.unresolvedAtOpening;
    const note = [
      cur.paused ? `${plural(cur.paused, "client")} paused.` : "",
      unresolved ? `${plural(unresolved, "client")} with an end that has no recorded date: neither retained nor churned.` : "",
      cur.cohort === 0 ? "No clients had an active recurring plan on the first day: no denominator." : "",
    ].filter(Boolean).join(" ") || null;
    const metrics = {
      client_retention: result("client_retention", ratio(cur.retained, cur.cohort), prev ? ratio(prev.retained, prev.cohort) : null, {
        detail: cur.cohort ? `${cur.retained} of ${plural(cur.cohort, "client")} retained` : "No recurring clients at the start",
        note,
        incomplete,
        extras: { cohort: cur.cohort, retained: cur.retained, paused: cur.paused, ended: cur.ended, unknown: unresolved, newClients: cur.newClients, returning: cur.returning, activeAtEnd: cur.activeAtEnd, activePlansAtEnd: cur.activePlansAtEnd },
      }),
      cancellation_churn: result("cancellation_churn", ratio(cur.ended, cur.cohort), prev ? ratio(prev.ended, prev.cohort) : null, { detail: cur.cohort ? `${cur.ended} of ${plural(cur.cohort, "client")} ended every plan` : "No denominator", incomplete }),
    } as Record<string, MetricResult>;
    // Open recovery cases, as of now: live, beside the period.
    let open = 0;
    let aged = 0;
    for (const status of ["needs_context", "needs_attention", "action_underway", "waiting_on_customer", "monitoring"] as const) {
      const rows = await ctx.db.query("retentionCases").withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", status)).take(READ_CAP);
      for (const row of rows) {
        if (row.kind !== "recovery") continue;
        open += 1;
        if (args.asOf - row.createdAt > 2 * DAY) aged += 1;
      }
    }
    metrics.open_recovery_cases = result("open_recovery_cases", val(open), null, { detail: `${aged} open over 48 hours`, withheld: "A count of cases open now has no stored history to compare with.", extras: { aged } });
    const allDays = daysOf(s.window, s.tz).map((d) => d.day);
    const step = Math.max(1, Math.ceil(allDays.length / 31));
    const sample = allDays.filter((_, i) => i % step === 0 || i === allDays.length - 1);
    return {
      ...base,
      metrics,
      detail: { ...cur, members: undefined, lostMonthlyCents: cur.lostMonthlyCents, lostMonthlyKnown: cur.lostMonthlyKnown, assumption: "Monthly value assumes 52 weeks a year: weekly 4.33, every two weeks 2.17, every four weeks 1.08 visits a month." },
      curve: { current: cohortCurve(plans.rows, s.window.fromDay, sample), previous: s.previous ? cohortCurve(plans.rows, s.previous.fromDay, daysOf(s.previous, s.tz).map((d) => d.day).filter((_, i, all) => i % step === 0 || i === all.length - 1)) : null },
    };
  },
});

// ── Capacity: the next seven days, never the selected period ─────────────────────────────────────────

export const capacity = companyQuery({
  args: { asOf: v.number() },
  handler: async (ctx, args) => {
    const tz = ctx.company.timezone;
    const today = startOfLocalDay(args.asOf, tz);
    const end = addLocalDays(today, 7, tz);
    const supply = await loadSupply(ctx, ctx.company, args.asOf, end);
    const forecast = forecastCapacity(supply, args.asOf, 7);
    const totals = capacityTotals(forecast.days);
    const areaRead = await loadAreaDemand(ctx, ctx.companyId, args.asOf, end);
    const areas = forecastAreas(supply, areaRead.demand, args.asOf, 7).filter((a) => a.shortMinutes > 0);
    const skills = forecastSkills(supply, areaRead.demand, args.asOf, 7).filter((g) => g.shortMinutes > 0);
    const holds = supply.demand.filter((d) => d.holdId !== undefined).length;
    const def = definitionOf("capacity_committed");
    const window = { fromDay: forecast.days[0]?.day ?? "", lastDay: forecast.days.at(-1)?.day ?? "" };
    const metric: MetricResult =
      forecast.cleaners === 0
        ? withoutValue({ id: def.id, version: def.version, unit: "rate", state: "not_set_up", detail: "No ready cleaner has said when they work", note: "Capacity is counted from ready cleaners' weekly availability. Add availability to see it.", remedy: { label: "Open Cleaners", href: "/app/cleaners" } })
        : result("capacity_committed", ratio(totals.committedMinutes, totals.availableMinutes), null, {
            detail: `${hours(totals.committedMinutes)} assigned of ${hours(totals.availableMinutes)} available`,
            note: `Demand load ${percent(totals.demandShare, 0)} with ${hours(totals.openMinutes)} still open${totals.shortDays.length ? `; short on ${totals.shortDays.map(dayWords).join(", ")}` : ""}.`,
            withheld: "A forecast is never compared with past utilization.",
            incomplete: supply.through !== undefined ? "Too many visits ahead to read them all: days after the last one read are not counted." : null,
            extras: { availableMinutes: totals.availableMinutes, committedMinutes: totals.committedMinutes, openMinutes: totals.openMinutes, aggregateBalanceMinutes: totals.aggregateBalanceMinutes, spareMinutes: totals.spareMinutes, shortMinutes: totals.shortMinutes, openVisits: totals.openVisits, holds, cleaners: forecast.cleaners },
          });
    return {
      label: "Next 7 days",
      window: { ...window, label: window.fromDay ? windowLabel(window) : "" },
      timezone: tz,
      checkedAt: args.asOf,
      metric,
      days: totals.days,
      areas: areas.slice(0, 6),
      skills: skills.slice(0, 6),
      areasCut: areaRead.cut,
    };
  },
});

// ── Needs attention: at most three current exceptions, each from a server rule over identifiable records ──

export type AttentionItem = {
  key: string;
  agent: "dispatch" | "sales" | "retention" | "quality";
  observation: string;
  count: number;
  amountCents: number | null;
  window: string;
  rule: string;
  href: string;
  linkLabel: string;
  rank: number;
};

export const attention = companyQuery({
  args: { asOf: v.number() },
  handler: async (ctx, args) => {
    const tz = ctx.company.timezone;
    const today = startOfLocalDay(args.asOf, tz);
    const items: AttentionItem[] = [];
    const feeds: string[] = [];

    // Dispatch: visits in the next 48 hours short of accepted crew. Service impact first.
    const soon = await visitsBetween(ctx, args.asOf, addLocalDays(today, 2, tz));
    const short = soon.filter((visit) => isUnstaffed(visit.state));
    if (short.length) {
      const minutes = short.reduce((sum, visit) => sum + (visit.requiredCrew - visit.acceptedCrew) * Math.round((visit.endsAt - visit.startsAt) / 60_000), 0);
      items.push({
        key: "dispatch_short",
        agent: "dispatch",
        observation: `${plural(short.length, "visit")} in the next 48 hours ${short.length === 1 ? "needs" : "need"} ${hours(minutes)} of cleaner coverage.`,
        count: short.length,
        amountCents: null,
        window: `Now to ${dayWords(localDateKey(addLocalDays(today, 2, tz) - 1, tz))}`,
        rule: "A scheduled visit starting within 48 hours with fewer accepted cleaners than it needs.",
        href: "/app/agents/dispatch/schedule",
        linkLabel: "Review schedule",
        rank: 300 + short.length,
      });
    }

    // Retention: recovery cases open more than 48 hours.
    let openCases = 0;
    let agedCases = 0;
    const customers = new Set<string>();
    for (const status of ["needs_context", "needs_attention", "action_underway", "waiting_on_customer", "monitoring"] as const) {
      const rows = await ctx.db.query("retentionCases").withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", status)).take(500);
      for (const row of rows) {
        if (row.kind !== "recovery") continue;
        openCases += 1;
        customers.add(row.customerId);
        if (args.asOf - row.createdAt > 2 * DAY) agedCases += 1;
      }
    }
    if (agedCases > 0) {
      items.push({
        key: "retention_aged",
        agent: "retention",
        observation: `${plural(customers.size, "client")} ${customers.size === 1 ? "has" : "have"} an unresolved service issue. ${plural(agedCases, "case")} ${agedCases === 1 ? "is" : "are"} over 48 hours old.`,
        count: openCases,
        amountCents: null,
        window: `As of ${dayWords(localDateKey(args.asOf, tz))}`,
        rule: "An open recovery case created more than 48 hours ago.",
        href: "/app/agents/retention",
        linkLabel: "Review cases",
        rank: 200 + agedCases,
      });
    }

    // Sales: open quotes whose follow-up is due.
    const quoting = await ctx.db.query("salesOpportunities").withIndex("by_company_stage", (q) => q.eq("companyId", ctx.companyId).eq("stage", "quoting")).take(READ_CAP);
    const due = quoting.filter((row) => row.nextActionAt !== undefined && row.nextActionAt <= args.asOf && row.followUps !== "stopped");
    if (due.length) {
      const value = due.reduce((sum, row) => sum + (row.estimateCents ?? 0), 0);
      const unpriced = due.filter((row) => row.estimateCents === undefined).length;
      items.push({
        key: "sales_follow_up",
        agent: "sales",
        observation: `${plural(due.length, "open quote")}${value ? ` worth ${usd(value)}` : ""} ${due.length === 1 ? "is" : "are"} due for follow-up.${unpriced ? ` ${unpriced} without an estimate.` : ""}`,
        count: due.length,
        amountCents: value || null,
        window: `Due by ${dayWords(localDateKey(args.asOf, tz))}`,
        rule: "A deal in quoting whose next follow-up date has passed and whose follow-ups are not stopped.",
        href: "/app/agents/sales/pipeline",
        linkLabel: "Review quotes",
        rank: 100 + due.length,
      });
    }

    // Quality: cases waiting on a decision the person may see.
    const deciding = (await ctx.db.query("qualityCases").withIndex("by_company_stage", (q) => q.eq("companyId", ctx.companyId).eq("stage", "needs_decision")).take(200)).filter((row) => maySee(row, { role: ctx.role, memberId: ctx.member._id }));
    if (deciding.length) {
      const late = deciding.filter((row) => row.dueAt < args.asOf).length;
      items.push({
        key: "quality_decision",
        agent: "quality",
        observation: `${plural(deciding.length, "quality case")} ${deciding.length === 1 ? "waits" : "wait"} on a decision${late ? `; ${late} past due` : ""}.`,
        count: deciding.length,
        amountCents: null,
        window: `As of ${dayWords(localDateKey(args.asOf, tz))}`,
        rule: "A quality case at the decision stage.",
        href: "/app/agents/quality/cases",
        linkLabel: "Review cases",
        rank: 50 + late * 10,
      });
    }
    if (soon.length === 300) feeds.push("More than 300 visits in the next two days: only the first 300 were checked.");
    return { items: items.sort((a, b) => b.rank - a.rank).slice(0, 3), more: Math.max(0, items.length - 3), checkedAt: args.asOf, timezone: tz, feeds };
  },
});

// ── Secondary views ─────────────────────────────────────────────────────────────────────────────────

/** Team: who is ready, who worked, how offers were answered and whether arrival was recorded. Hiring for Recruiting access. */
export const team = companyQuery({
  args: scopeArgs,
  handler: async (ctx, args) => {
    const s = scopeOf(ctx, args);
    const ready = await ctx.db.query("cleaners").withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", "ready")).take(500);
    let withAvailability = 0;
    for (const cleaner of ready) if (await ctx.db.query("availabilityWindows").withIndex("by_company_cleaner", (q) => q.eq("companyId", ctx.companyId).eq("cleanerId", cleaner._id)).first()) withAvailability += 1;
    const answered = { accepted: 0, declined: 0, expired: 0 };
    const active = new Set<string>();
    const intervals: { person: string; startsAt: number; endsAt: number }[] = [];
    let checkedIn = 0;
    let pastAccepted = 0;
    let complete = true;
    for (const status of ["accepted", "declined", "expired"] as const) {
      const rows = await ctx.db.query("assignments").withIndex("by_company_status_start", (q) => q.eq("companyId", ctx.companyId).eq("status", status).gte("jobStartsAt", s.window.from).lt("jobStartsAt", s.window.to)).take(READ_CAP + 1);
      if (rows.length > READ_CAP) complete = false;
      answered[status] = Math.min(rows.length, READ_CAP);
      if (status !== "accepted") continue;
      for (const row of rows.slice(0, READ_CAP)) {
        if ((row.jobStartsAt ?? 0) > args.asOf) continue;
        pastAccepted += 1;
        active.add(row.cleanerId);
        if (row.checkIn) {
          checkedIn += 1;
          if (row.completion) intervals.push({ person: row.cleanerId, startsAt: row.checkIn.at, endsAt: row.completion.submittedAt });
        }
      }
    }
    const labor = laborTime(intervals);
    const answeredAll = answered.accepted + answered.declined + answered.expired;
    let hiring = null;
    if (audienceAllows(ctx, "recruiting")) {
      const applicants = await ctx.db.query("applicants").withIndex("by_company_created", (q) => q.eq("companyId", ctx.companyId).gte("createdAt", s.window.from).lt("createdAt", s.window.to)).take(READ_CAP + 1);
      const stages = new Map<string, number>();
      for (const applicant of applicants.slice(0, 1000)) {
        const apps = await ctx.db.query("applications").withIndex("by_company_applicant", (q) => q.eq("companyId", ctx.companyId).eq("applicantId", applicant._id)).take(10);
        for (const stage of new Set(apps.map((a) => a.stage as string))) stages.set(stage, (stages.get(stage) ?? 0) + 1);
      }
      hiring = { applicants: Math.min(applicants.length, READ_CAP), stages: [...stages].map(([stage, count]) => ({ stage, count })).sort((a, b) => b.count - a.count), complete: applicants.length <= 1000 };
    }
    return {
      period: period(s.window),
      readyCleaners: ready.length,
      availabilityCoverage: ready.length ? withAvailability / ready.length : null,
      withAvailability,
      activeCleaners: active.size,
      offers: { ...answered, acceptance: answeredAll ? answered.accepted / answeredAll : null },
      attendance: { accepted: pastAccepted, checkedIn, coverage: pastAccepted ? checkedIn / pastAccepted : null },
      labor: { ...labor, coveredAssignments: intervals.length, note: "Cleaner-minutes from check-in to completion report, per person, overlaps merged. Assignments without both times are not counted." },
      hiring,
      complete,
    };
  },
});

/** Marketing: spend and outcomes per campaign in the period, provider reports and Selestial's own records kept apart. */
export const marketing = companyQuery({
  args: scopeArgs,
  handler: async (ctx, args) => {
    const s = scopeOf(ctx, args);
    if (!audienceAllows(ctx, "manager")) return { restricted: true as const, campaigns: [], totals: null, period: period(s.window) };
    const campaigns = await ctx.db.query("marketingCampaigns").withIndex("by_company_updated", (q) => q.eq("companyId", ctx.companyId)).order("desc").take(50);
    const rows = [];
    let spend = 0;
    let leads = 0;
    let bookings = 0;
    let providerLeads = 0;
    for (const campaign of campaigns) {
      const results = await ctx.db.query("marketingResults").withIndex("by_campaign_day", (q) => q.eq("companyId", ctx.companyId).eq("campaignId", campaign._id).gte("day", s.window.fromDay).lte("day", s.window.lastDay)).take(500);
      const byDay = new Map<string, (typeof results)[number]>();
      const PRIORITY: Record<string, number> = { google: 3, meta: 3, import: 2, manual: 1 };
      for (const r of results) if (!byDay.has(r.day) || PRIORITY[r.source]! > PRIORITY[byDay.get(r.day)!.source]!) byDay.set(r.day, r);
      const spent = [...byDay.values()].reduce((sum, r) => sum + r.spendCents, 0);
      const reported = [...byDay.values()].reduce((sum, r) => sum + r.platformLeads, 0);
      const touches = await ctx.db.query("marketingTouches").withIndex("by_campaign", (q) => q.eq("companyId", ctx.companyId).eq("campaignId", campaign._id).gte("at", s.window.from).lt("at", s.window.to)).take(1000);
      const outcomes = [];
      let booked = 0;
      for (const touch of touches) {
        if (touch.kind !== "inquiry") continue;
        const opp = await ctx.db.get(touch.recordId as Id<"salesOpportunities">);
        if (!opp || opp.companyId !== ctx.companyId) continue;
        outcomes.push({ key: `inquiry:${opp._id}`, customerKey: opp.customerId ? `customer:${opp.customerId}` : null, origin: "selestial" as const });
        if (opp.bookingId) {
          const booking = await ctx.db.get(opp.bookingId);
          if (booking?.confirmedAt) booked += 1;
        }
      }
      const matched = attributedOutcomes(outcomes);
      if (spent === 0 && matched.confirmed === 0 && reported === 0) continue;
      const econ = campaignEconomics({ spendCents: spent, leads: matched.confirmed, bookings: booked });
      rows.push({ id: campaign._id, name: campaign.name, spendCents: spent, leads: matched.confirmed, bookings: booked, providerLeads: reported, days: byDay.size, sources: [...new Set([...byDay.values()].map((r) => r.source))], ...econ });
      spend += spent;
      leads += matched.confirmed;
      bookings += booked;
      providerLeads += reported;
    }
    return {
      restricted: false as const,
      period: period(s.window),
      campaigns: rows,
      totals: { spendCents: spend, leads, bookings, providerLeads, ...campaignEconomics({ spendCents: spend, leads, bookings }) },
      method: "Single credit: an inquiry counts for the campaign whose tracking code it arrived with, once per client. Provider-reported leads are shown apart and never added. Realized return and full acquisition cost need completed revenue and non-media costs matched to the campaign, which are not captured yet.",
    };
  },
});

/** Quality: reviews of completed visits, cases opened, corrections by original visit. */
export const quality = companyQuery({
  args: scopeArgs,
  handler: async (ctx, args) => {
    const s = scopeOf(ctx, args);
    const completed = await visitsIn(ctx, ctx.companyId, "completed", s.window.from, s.window.to, 1000);
    let reviewed = 0;
    let assessed = 0;
    let passed = 0;
    for (const job of completed.rows) {
      const reviews = await ctx.db.query("qualityReviews").withIndex("by_company_job", (q) => q.eq("companyId", ctx.companyId).eq("jobId", job._id)).take(5);
      if (!reviews.length) continue;
      reviewed += 1;
      const decided = reviews.filter((r) => r.decision !== undefined).at(-1);
      if (decided) {
        assessed += 1;
        if (decided.decision!.outcome === "approved") passed += 1;
      }
    }
    const cases = (await ctx.db.query("qualityCases").withIndex("by_company_created", (q) => q.eq("companyId", ctx.companyId).gte("createdAt", s.window.from).lt("createdAt", s.window.to)).take(READ_CAP)).filter((row) => maySee(row, { role: ctx.role, memberId: ctx.member._id }));
    const resolved = cases.filter((c) => c.closedAt !== undefined).map((c) => (c.closedAt! - c.createdAt) / 3_600_000);
    const corrections = completed.rows.filter((j) => j.recovery !== undefined);
    return {
      period: period(s.window),
      completedVisits: completed.rows.length,
      reviewed,
      inspectionCoverage: completed.rows.length ? reviewed / completed.rows.length : null,
      assessed,
      passed,
      passRate: assessed ? passed / assessed : null,
      casesOpened: cases.length,
      visitsWithCases: new Set(cases.map((c) => c.jobId).filter(Boolean)).size,
      casesUnresolved: cases.filter((c) => c.stage !== "closed").length,
      medianResolutionHours: median(resolved),
      corrections: corrections.length,
      correctedOriginals: new Set(corrections.map((j) => j.recovery!.originalJobId).filter(Boolean)).size,
      complete: completed.complete,
      note: "No complaints on file does not establish satisfaction. A case closed by staff is not a customer's confirmation.",
    };
  },
});

/** Agent outcomes: work completed, outcome windows and how they closed. Never a single combined score, never provider costs. */
export const agents = companyQuery({
  args: scopeArgs,
  handler: async (ctx, args) => {
    const s = scopeOf(ctx, args);
    if (!audienceAllows(ctx, "manager")) return { restricted: true as const, period: period(s.window), agents: [], workflows: [] };
    const work = await ctx.db.query("impactWork").withIndex("by_company_completed", (q) => q.eq("companyId", ctx.companyId).gte("completedAt", s.window.from).lt("completedAt", s.window.to)).take(READ_CAP + 1);
    const byAgent = new Map<string, number>();
    for (const row of work.slice(0, READ_CAP)) if (row.voidedAt === undefined) byAgent.set(row.agent, (byAgent.get(row.agent) ?? 0) + row.quantity);
    const outcomes = await ctx.db.query("outcomeRecords").withIndex("by_company_updated", (q) => q.eq("companyId", ctx.companyId).gte("updatedAt", s.window.from)).take(READ_CAP);
    const workflows = new Map<string, { workflow: string; opened: number; open: number; verified: number; associated: number; notAchieved: number; unverifiable: number }>();
    for (const row of outcomes) {
      if (row.createdAt >= s.window.to) continue;
      const w = workflows.get(row.workflow) ?? { workflow: row.workflow, opened: 0, open: 0, verified: 0, associated: 0, notAchieved: 0, unverifiable: 0 };
      if (row.createdAt >= s.window.from) w.opened += 1;
      if (row.open) w.open += 1;
      const closedIn = row.closedAt !== undefined && row.closedAt >= s.window.from && row.closedAt < s.window.to;
      if (closedIn && row.state === "verified") {
        if (row.outcome?.attribution === "associated") w.associated += 1;
        else w.verified += 1;
      }
      if (closedIn && row.state === "not_achieved") w.notAchieved += 1;
      if (closedIn && row.state === "unverifiable") w.unverifiable += 1;
      workflows.set(row.workflow, w);
    }
    return {
      restricted: false as const,
      period: period(s.window),
      agents: [...byAgent].map(([agent, completed]) => ({ agent, completed })).sort((a, b) => b.completed - a.completed),
      workflows: [...workflows.values()],
      complete: work.length <= READ_CAP,
      method: "Work completed is counted once per business record when it was actually done (delivered, confirmed), never when queued. An outcome is verified only on its own evidence inside its window; an associated outcome happened afterwards and is never counted as caused.",
    };
  },
});

// ── Evidence drawer and export ──────────────────────────────────────────────────────────────────────

const RECORD_METRICS = ["completed_revenue", "completed_visits", "average_visit_value", "inquiry_conversion", "client_retention", "cancellation_churn", "capacity_committed", "net_collections", "cancelled_visits", "booked_future_value"] as const;
const SETS = ["included", "excluded", "all"] as const;

export type RecordRow = { id: string; kind: "job" | "inquiry" | "client" | "payment" | "refund" | "day"; date: string; title: string; detail: string; amountCents: number | null; reason: string | null; href: string | null };

export const records = companyQuery({
  args: {
    ...scopeArgs,
    metric: literals(RECORD_METRICS),
    set: literals(SETS),
    segment: v.optional(v.object({ by: v.union(v.literal("service"), v.literal("segment"), v.literal("area"), v.literal("day"), v.literal("source"), v.literal("state")), key: v.string() })),
    offset: v.number(),
    limit: v.number(),
  },
  handler: async (ctx, args) => {
    const s = scopeOf(ctx, args);
    const blocked = gate(ctx, args.metric, s.filters);
    if (blocked) return { state: blocked.state, note: blocked.note, rows: [] as RecordRow[], total: 0, counts: null, period: period(s.window) };
    const limit = Math.max(1, Math.min(args.limit, READ_CAP));
    const day = (at: number) => new Intl.DateTimeFormat("en-CA", { timeZone: s.tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at));
    const all: (RecordRow & { sort: number; customerId?: string })[] = [];
    let counts: Record<string, number> = {};

    if (args.metric === "completed_revenue" || args.metric === "completed_visits" || args.metric === "average_visit_value" || args.metric === "cancelled_visits" || args.metric === "booked_future_value") {
      const status = args.metric === "cancelled_visits" ? "cancelled" : args.metric === "booked_future_value" ? "scheduled" : "completed";
      const from = args.metric === "booked_future_value" ? args.asOf : s.window.from;
      const to = args.metric === "booked_future_value" ? addLocalDays(startOfLocalDay(args.asOf, s.tz), 31, s.tz) : s.window.to;
      const read = await visitsIn(ctx, ctx.companyId, status, from, to);
      const places = new PlaceCache(ctx, ctx.companyId);
      const planJobs = await salesPlanVisitJobs(ctx, ctx.companyId, day(from), day(to - 1));
      const rows = filterRevenue(await revenueRows(read.rows, places, planJobs), s.filters);
      const jobs = new Map(read.rows.map((j) => [j._id as string, j]));
      let included = 0;
      let excluded = 0;
      for (const row of rows) {
        const why = exclusionOf(row);
        const counted = args.metric === "completed_visits" || args.metric === "cancelled_visits" ? why !== "import_held" : why === null;
        if (counted) included += 1;
        else excluded += 1;
        if (args.set === "included" && !counted) continue;
        if (args.set === "excluded" && counted) continue;
        if (args.segment && args.segment.by !== "state" && !matchesSegment(row, args.segment, day)) continue;
        all.push({ id: row.id as string, kind: "job", date: day(row.startsAt), title: row.service || "Visit", detail: [SEGMENT_LABELS[row.segment], row.area ?? "No area"].join(" · "), amountCents: row.priceCents, reason: why ? EXCLUSION_WORDS[why] : null, href: null, sort: row.startsAt, customerId: jobs.get(row.id as string)?.customerId });
      }
      counts = { included, excluded };
    } else if (args.metric === "inquiry_conversion") {
      const read = await inquiriesIn(ctx, ctx.companyId, s.window);
      const rows = s.filters.source ? read.rows.filter((r) => r.source === s.filters.source) : read.rows;
      const verdicts = judgeInquiries(rows, args.asOf);
      let booked = 0;
      let eligible = 0;
      for (const row of rows) {
        const verdict = verdicts.get(row.id)!;
        const isBooked = verdict.eligible && verdict.booked;
        if (verdict.eligible) eligible += 1;
        if (isBooked) booked += 1;
        // included: booked; all: every eligible inquiry; excluded: what the cohort left out, with why.
        if (args.set === "included" && !isBooked) continue;
        if (args.set === "all" && !verdict.eligible) continue;
        if (args.set === "excluded" && verdict.eligible) continue;
        if (args.segment?.by === "source" && row.source !== args.segment.key) continue;
        if (args.segment?.by === "day" && day(row.createdAt) !== args.segment.key) continue;
        const state = !verdict.eligible ? "Excluded" : isBooked ? (verdict.stillBooked ? "Booked" : "Booked, then cancelled") : row.open ? "Open" : "Closed without a booking";
        all.push({ id: row.id, kind: "inquiry", date: day(row.createdAt), title: `Inquiry by ${row.source.replace("_", " ")}`, detail: state, amountCents: null, reason: verdict.eligible ? null : INQUIRY_EXCLUSION_WORDS[verdict.reason], href: `/app/agents/sales/pipeline?opportunity=${row.id}`, sort: row.createdAt, customerId: row.customerId ?? undefined });
      }
      counts = { booked, eligible, excluded: rows.length - eligible };
    } else if (args.metric === "client_retention" || args.metric === "cancellation_churn") {
      const plans = await planHistories(ctx, ctx.companyId);
      const r = retentionBetween(plans.rows, s.window.fromDay, s.window.lastDay);
      const groups: [keyof typeof r.members, string][] = [["retained", "Retained"], ["ended", "Ended every plan"], ["paused", "Paused"], ["unknown", "Ended, date not recorded"], ["newClients", "New this period"], ["returning", "Returned this period"]];
      for (const [key, words] of groups) {
        const inSet = args.set === "all" || (args.set === "included" ? (args.metric === "client_retention" ? key === "retained" : key === "ended") : key === "newClients" || key === "returning" || key === "unknown");
        if (!inSet) continue;
        if (args.segment?.by === "state" && args.segment.key !== key) continue;
        for (const id of r.members[key]) all.push({ id, kind: "client", date: s.window.lastDay, title: "Client", detail: words, amountCents: null, reason: key === "newClients" || key === "returning" ? "Not in the opening cohort" : key === "unknown" ? "Unresolved history" : null, href: `/app/clients/${id}`, sort: 0, customerId: id });
      }
      counts = { cohort: r.cohort, retained: r.retained, ended: r.ended, paused: r.paused, unknown: r.unknown, newClients: r.newClients, returning: r.returning };
    } else if (args.metric === "capacity_committed") {
      const tz = s.tz;
      const today = startOfLocalDay(args.asOf, tz);
      const supply = await loadSupply(ctx, ctx.company, args.asOf, addLocalDays(today, 7, tz));
      const totals = capacityTotals(forecastCapacity(supply, args.asOf, 7).days);
      for (const d of totals.days) all.push({ id: d.day, kind: "day", date: d.day, title: dayWords(d.day), detail: `${hours(d.committedMinutes)} assigned · ${hours(d.openMinutes)} open · ${hours(d.availableMinutes)} available`, amountCents: null, reason: d.balanceMinutes < 0 ? `Short ${hours(-d.balanceMinutes)}` : null, href: `/app/agents/dispatch/schedule?day=${d.day}`, sort: 0 });
      counts = { days: totals.days.length, shortDays: totals.shortDays.length };
    } else if (args.metric === "net_collections") {
      const payments = await ctx.db.query("payments").withIndex("by_company_succeeded", (q) => q.eq("companyId", ctx.companyId).gte("succeededAt", s.window.from).lt("succeededAt", s.window.to)).take(READ_CAP);
      const refunds = await ctx.db.query("refunds").withIndex("by_company_settled", (q) => q.eq("companyId", ctx.companyId).gte("settledAt", s.window.from).lt("settledAt", s.window.to)).take(READ_CAP);
      for (const p of payments) if (p.status === "succeeded") all.push({ id: p._id, kind: "payment", date: day(p.succeededAt!), title: `Payment · ${p.method.replace("_", " ")}`, detail: p.source === "manual" ? "Recorded by hand" : `Through ${p.source}`, amountCents: p.amountCents, reason: null, href: `/app/finance?invoice=${p.invoiceId}`, sort: p.succeededAt!, customerId: p.customerId });
      for (const r of refunds) if (r.status === "succeeded" || r.status === "recorded") all.push({ id: r._id, kind: "refund", date: day(r.settledAt!), title: "Refund", detail: r.status === "recorded" ? "Recorded by hand" : "Through the provider", amountCents: -r.amountCents, reason: null, href: `/app/finance?invoice=${r.invoiceId}`, sort: r.settledAt!, customerId: r.customerId });
      counts = { payments: payments.filter((p) => p.status === "succeeded").length, refunds: refunds.filter((r) => r.status === "succeeded" || r.status === "recorded").length };
    }

    all.sort((a, b) => b.sort - a.sort || a.id.localeCompare(b.id));
    const page = all.slice(args.offset, args.offset + limit);
    // Names only for the rows on this page, read now: never stored with an aggregate.
    const out: RecordRow[] = [];
    for (const row of page) {
      let title = row.title;
      if (row.customerId) {
        const customer = await ctx.db.get(row.customerId as Id<"customers">);
        if (customer && customer.companyId === ctx.companyId) title = row.kind === "client" ? customer.name : `${customer.name} · ${row.title}`;
      }
      out.push({ id: row.id, kind: row.kind, date: row.date, title, detail: row.detail, amountCents: row.amountCents, reason: row.reason, href: row.kind === "job" ? null : row.href });
    }
    return { state: "measured" as const, note: null, rows: out, total: all.length, counts, period: period(s.window) };
  },
});

function matchesSegment(row: RevenueJob, segment: { by: string; key: string }, day: (at: number) => string): boolean {
  if (segment.by === "service") return (row.service.trim() || "unclassified") === segment.key;
  if (segment.by === "segment") return row.segment === segment.key;
  if (segment.by === "area") return (row.area ?? "unclassified") === segment.key;
  if (segment.by === "day") return day(row.startsAt) === segment.key;
  return true;
}

// ── Preferences: each person's own, never another's ─────────────────────────────────────────────────

const DEFAULT_VIEW = { landing: "today" as const, headlines: [...DEFAULT_HEADLINES] as string[], chart: "cumulative" as const, breakdownBy: "service" as const, panels: { attention: true, breakdown: true, capacity: true }, saved: [] as Doc<"performanceViews">["saved"] };

/** Headlines this person may see, from what they saved: access may have changed since. */
function allowedHeadlines(ctx: Ctx, ids: readonly string[]): string[] {
  const out = ids.filter((id) => (HEADLINE_CHOICES as readonly string[]).includes(id) && audienceAllows(ctx, DEFINITION_BY_ID[id]!.audience));
  return [...new Set(out)].slice(0, MAX_HEADLINES);
}

export const view = companyQuery({
  args: {},
  whileLocked: true,
  handler: async (ctx) => {
    const row = await ctx.db.query("performanceViews").withIndex("by_company_member", (q) => q.eq("companyId", ctx.companyId).eq("memberId", ctx.member._id)).unique();
    const stored = row ?? DEFAULT_VIEW;
    const headlines = allowedHeadlines(ctx, stored.headlines);
    return {
      landing: stored.landing,
      headlines: headlines.length ? headlines : allowedHeadlines(ctx, DEFAULT_HEADLINES),
      chart: stored.chart,
      breakdownBy: stored.breakdownBy,
      panels: stored.panels,
      saved: stored.saved.map((saved) => ({ ...saved, headlines: allowedHeadlines(ctx, saved.headlines) })),
      choices: HEADLINE_CHOICES.filter((id) => audienceAllows(ctx, DEFINITION_BY_ID[id]!.audience)).map((id) => ({ id, label: DEFINITION_BY_ID[id]!.label })),
      isDefault: row === null,
    };
  },
});

export const saveView = companyMutation({
  args: {
    landing: literals(LANDINGS),
    headlines: v.array(v.string()),
    chart: literals(CHARTS),
    breakdownBy: literals(BREAKDOWNS),
    panels: v.object({ attention: v.boolean(), breakdown: v.boolean(), capacity: v.boolean() }),
    saved: v.array(savedViewValidator),
  },
  handler: async (ctx, args) => {
    if (args.headlines.length > MAX_HEADLINES) throw userError(`Choose up to ${MAX_HEADLINES} headline measures.`);
    const headlines = allowedHeadlines(ctx, args.headlines);
    if (headlines.length !== new Set(args.headlines).size) throw userError("One of those measures isn't available to you.");
    if (args.saved.length > 12) throw userError("Keep up to 12 saved views.");
    const saved = args.saved.map((one) => {
      const name = one.name.trim().slice(0, 60);
      if (!name) throw userError("Name each saved view.");
      return { ...one, name, headlines: allowedHeadlines(ctx, one.headlines) };
    });
    const row = { landing: args.landing, headlines, chart: args.chart, breakdownBy: args.breakdownBy, panels: args.panels, saved, updatedAt: Date.now() };
    const existing = await ctx.db.query("performanceViews").withIndex("by_company_member", (q) => q.eq("companyId", ctx.companyId).eq("memberId", ctx.member._id)).unique();
    if (existing) await ctx.db.patch(existing._id, row);
    else await ctx.db.insert("performanceViews", { companyId: ctx.companyId, memberId: ctx.member._id, ...row });
    return null;
  },
});

export const resetView = companyMutation({
  args: {},
  handler: async (ctx) => {
    const existing = await ctx.db.query("performanceViews").withIndex("by_company_member", (q) => q.eq("companyId", ctx.companyId).eq("memberId", ctx.member._id)).unique();
    if (existing) await ctx.db.delete(existing._id);
    return null;
  },
});

// ── Goals: the Owner's, versioned, never a default benchmark ────────────────────────────────────────

export const goals = companyQuery({
  args: {},
  handler: async (ctx) => {
    const out = [];
    for (const metric of GOAL_METRICS) {
      if (!audienceAllows(ctx, DEFINITION_BY_ID[metric]!.audience)) continue;
      const rows = await ctx.db.query("performanceGoals").withIndex("by_company_metric", (q) => q.eq("companyId", ctx.companyId).eq("metric", metric)).order("desc").take(20);
      const current = rows.find((row) => row.endedAt === undefined) ?? null;
      out.push({ metric, current: current ? { period: current.period, direction: current.direction, target: current.target, targetHigh: current.targetHigh ?? null, effectiveFrom: current.effectiveFrom, version: current.version, area: current.area ?? null } : null, versions: rows.length });
    }
    return { goals: out, canEdit: ctx.role === "owner" };
  },
});

export const setGoal = ownerMutation({
  args: {
    metric: literals(GOAL_METRICS),
    period: literals(GOAL_PERIODS),
    direction: v.union(v.literal("at_least"), v.literal("at_most"), v.literal("band")),
    target: v.number(),
    targetHigh: v.optional(v.number()),
    effectiveFrom: v.string(),
    area: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const rate = args.metric !== "completed_revenue";
    if (!Number.isInteger(args.target) || args.target < 0 || (rate && args.target > 20_000)) throw userError(rate ? "Enter the goal as a share between 0% and 200%." : "Enter the goal in whole cents.");
    if (args.direction === "band" && (args.metric !== "capacity_committed" || args.targetHigh === undefined || args.targetHigh <= args.target)) throw userError("A band needs a lower and a higher share, for capacity only.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(args.effectiveFrom)) throw userError("Choose the first day the goal applies.");
    const rows = await ctx.db.query("performanceGoals").withIndex("by_company_metric", (q) => q.eq("companyId", ctx.companyId).eq("metric", args.metric)).order("desc").take(1);
    const now = Date.now();
    for (const row of rows) if (row.endedAt === undefined) await ctx.db.patch(row._id, { endedAt: now });
    await ctx.db.insert("performanceGoals", { companyId: ctx.companyId, metric: args.metric, period: args.period, direction: args.direction, target: args.target, ...(args.targetHigh !== undefined ? { targetHigh: args.targetHigh } : {}), effectiveFrom: args.effectiveFrom, ...(args.area ? { area: args.area } : {}), version: (rows[0]?.version ?? 0) + 1, setBy: ctx.member._id, createdAt: now });
    return null;
  },
});

export const removeGoal = ownerMutation({
  args: { metric: literals(GOAL_METRICS) },
  handler: async (ctx, args) => {
    const rows = await ctx.db.query("performanceGoals").withIndex("by_company_metric", (q) => q.eq("companyId", ctx.companyId).eq("metric", args.metric)).order("desc").take(1);
    for (const row of rows) if (row.endedAt === undefined) await ctx.db.patch(row._id, { endedAt: Date.now() });
    return null;
  },
});

/** The definitions the browser may read: every field of the contract, and no data. */
export const definitions = companyQuery({
  args: {},
  whileLocked: true,
  handler: async (ctx) => Object.values(DEFINITION_BY_ID).map((def) => ({ ...def, visible: audienceAllows(ctx, def.audience) })),
});
