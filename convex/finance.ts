/**
 * Company → Finance: invoices, payments, credits and refunds, and the overview that reads them
 * (docs/finance/00-plan.md). The Owner, and for the few functions on booksQuery and booksMutation anyone the Owner gave
 * Revenue to. Each call also names the finance capability it uses (convex/lib/finance/authority.ts).
 *
 * Stripe calls happen in convex/financeStripe.ts; this file only records what a person decided and
 * schedules the call, so a page always shows the true state of the call while it runs.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { owned } from "./lib/access";
import { areaBuilders, booksMutation, booksQuery, type MemberAccess } from "./lib/builders";
import { readOnce } from "./lib/readOnce";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { holds, requireFinance } from "./lib/finance/authority";
import { stepOfNow } from "./lib/finance/collections";
import { bindsTo, requireSame } from "./lib/finance/confirm";
import { findings, type FindingInput } from "./lib/finance/findings";
import { capabilityOn } from "./lib/booking/capabilities";
import { settingsRow as bookingSettingsRow } from "./lib/booking/settings";
import { holdForInvoice, holdsReady, look } from "./lib/finance/holds";
import { HOLD_HISTORY, invoiceHold } from "./lib/finance/holdStaff";
import { amountRequested, depositOutstanding, disputeState, disputeStopsRefund, inDepositStage, invoiceState, keptCents, STATE_WORDS } from "./lib/finance/invoiceState";
import { releaseForInvoice } from "./lib/booking/credit";
import { sharesOf } from "./lib/booking/purchase";
import { savedCardView } from "./lib/finance/savedCard";
import { cancelStartedPayments, closeOversizedPayments, emptyTotals, invoiceRows, liveInvoiceForJob, paidByFee, recompute, REFUND_COUNTS, REFUND_IN_FLIGHT } from "./lib/finance/ledger";
import { cleanLines, dollars, LIMITS, linesTotal, percentLabel } from "./lib/finance/money";
import { newPublicId, payLinksConfigured, payToken, payUrl } from "./lib/finance/payLinks";
import { invoiceLineValidator, MANUAL_METHODS, paymentMethodValidator, type InvoiceLine, type PaymentMethod } from "./lib/finance/schema";
import { companyServices } from "./lib/finance/services";
import { dueAfterDays, endOfLocalDate, invoiceNumber, localDateKey, periodRange, periodValidator, settingsOf, settingsRow, termsDaysFor } from "./lib/finance/settings";
import { stripeConfig } from "./lib/finance/stripe";
import { stripeState } from "./lib/finance/stripeState";
import { squareState } from "./lib/finance/squareState";
import { secretsConfigured } from "./lib/recruiter/secrets";
import { paidSince, paymentsGoing } from "./lib/finance/teamPay";
import { addLocalDays, startOfLocalDay } from "./lib/time";

export { cancelStartedPayments, closeOversizedPayments };

/** Finance area (convex/lib/areas.ts): every company function here is refused to a member whose areas leave it out. */
const { ownerMutation, ownerQuery } = areaBuilders("finance");

type Ctx = (QueryCtx | MutationCtx) & MemberAccess;

const DAY = 86_400_000;

const METHOD_WORDS: Record<PaymentMethod, string> = {
  card: "Card",
  bank_debit: "Bank debit",
  cash: "Cash",
  check: "Check",
  bank_transfer: "Bank transfer",
  zelle: "Zelle",
  venmo: "Venmo",
  other: "Other",
};

const PAYMENT_WORDS: Record<Doc<"payments">["status"], string> = {
  awaiting_customer: "Started by customer",
  processing: "Processing",
  succeeded: "Received",
  failed: "Failed",
  canceled: "Canceled",
  checking: "Checking with Stripe",
  voided: "Voided",
};

const REFUND_WORDS: Record<Doc<"refunds">["status"], string> = {
  sending: "Sending to Stripe",
  pending: "Pending at the bank",
  succeeded: "Refunded",
  failed: "Failed",
  canceled: "Canceled",
  checking: "Checking with Stripe",
  recorded: "Recorded by you",
};

// ── Reading ──────────────────────────────────────────────────────────────────────────────────────

async function namesFor(ctx: QueryCtx, ids: Iterable<Id<"customers">>): Promise<Map<Id<"customers">, string>> {
  const names = new Map<Id<"customers">, string>();
  for (const id of new Set(ids)) {
    const row = await ctx.db.get(id);
    names.set(id, row?.name ?? "Customer");
  }
  return names;
}

function jobLabel(job: Doc<"jobs">, timezone: string): string {
  const day = new Intl.DateTimeFormat("en-US", { timeZone: timezone, month: "short", day: "numeric" }).format(new Date(job.startsAt));
  return `${job.serviceSnapshot?.name ?? job.serviceType} · ${day}`;
}

function invoiceRow(invoice: Doc<"invoices">, customer: string, now: number) {
  const state = invoiceState(invoice, now);
  return {
    id: invoice._id,
    number: invoice.number ?? null,
    customerId: invoice.customerId,
    customer,
    jobId: invoice.jobId ?? null,
    state,
    stateWords: STATE_WORDS[state],
    totalCents: invoice.totals.totalCents,
    balanceCents: invoice.totals.balanceCents,
    processingCents: invoice.totals.processingCents,
    requestedCents: amountRequested(invoice),
    dueAt: invoice.dueAt ?? null,
    issuedAt: invoice.issuedAt ?? null,
    createdAt: invoice.createdAt,
    hasDeposit: (invoice.depositCents ?? 0) > 0,
  };
}

/**
 * The newest invoices, and every one still open or still a draft however old it is, newest first. Read by age alone, an
 * unpaid invoice left what is owed, what is overdue and every list as soon as enough newer ones existed.
 */
async function companyInvoices(ctx: QueryCtx, companyId: Id<"companies">, limit = 500): Promise<Doc<"invoices">[]> {
  const unfinished = (status: "open" | "draft", most: number) =>
    ctx.db
      .query("invoices")
      .withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", status))
      .order("desc")
      .take(most);
  const newest = await ctx.db
    .query("invoices")
    .withIndex("by_company_created", (q) => q.eq("companyId", companyId))
    .order("desc")
    .take(limit);
  if (newest.length < limit) return newest;
  const rows = new Map([...newest, ...(await unfinished("open", 2000)), ...(await unfinished("draft", 300))].map((invoice) => [invoice._id, invoice]));
  return [...rows.values()].sort((a, b) => b.createdAt - a.createdAt);
}

/**
 * Team pay as the Overview needs it: what is waiting on the Owner (for the findings) and the period's
 * figures. Amounts are the recorded earnings and payments; nothing is estimated.
 */
async function teamPayWaiting(ctx: QueryCtx & { companyId: Id<"companies">; company: Doc<"companies"> }, now: number, range: { from: number; to: number }) {
  const tz = ctx.company.timezone;
  const byStatus = async (status: Doc<"earnings">["status"]) =>
    ctx.db
      .query("earnings")
      .withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", status))
      .order("desc")
      .take(1500);
  const review = [...(await byStatus("calculated")), ...(await byStatus("needs_review"))];
  const approved = await byStatus("approved");
  const started = await paymentsGoing(ctx, ctx.companyId);
  const { payments: paid, complete: paidComplete } = await paidSince(ctx, ctx.companyId, range.from);
  const paidInPeriod = paid.filter((p) => p.provider?.state !== "returned" && p.paidAt! <= range.to);
  const everPaid = paid.length > 0 || (await ctx.db.query("teamPayments").withIndex("by_company_status_paid", (q) => q.eq("companyId", ctx.companyId).eq("status", "paid")).first()) !== null;
  const cleaners = new Map<string, Doc<"cleaners"> | null>();
  const cleanerRow = async (id: Id<"cleaners">) => {
    if (!cleaners.has(id)) cleaners.set(id, await ctx.db.get(id));
    return cleaners.get(id)!;
  };
  const cleanerName = async (id: Id<"cleaners">) => (await cleanerRow(id))?.name ?? "Cleaner";
  const describe = async (earning: Doc<"earnings">) => {
    const job = await ctx.db.get(earning.jobId);
    return { earning, cleaner: await cleanerName(earning.cleanerId), job: job ? jobLabel(job, tz) : "Job" };
  };
  const unpaid = approved.filter((e) => e.approved && now - e.approved.at > 2 * DAY);
  const noPay = new Map<Id<"cleaners">, number>();
  // A worker supplied by a subcontractor company has no pay terms of their own; that isn't "no pay set".
  for (const e of review) if (e.method === "none" && (await cleanerRow(e.cleanerId))?.engagement !== "subcontractor") noPay.set(e.cleanerId, (noPay.get(e.cleanerId) ?? 0) + 1);
  const reviewRows = [];
  for (const e of review.slice(0, 50)) reviewRows.push(await describe(e));
  // As for the review list: the total is of everything unpaid, though only the first ones are described.
  const unpaidRows = [];
  for (const e of unpaid.slice(0, 50)) unpaidRows.push(await describe(e));
  for (const earning of unpaid.slice(50)) unpaidRows.push({ earning, cleaner: "Cleaner", job: "Job" });
  const startedRows = [];
  for (const p of started.filter((p) => now - p.startedAt > 3 * DAY)) startedRows.push({ payment: p, cleaner: await cleanerName(p.cleanerId) });
  const noPayRows = [];
  for (const [cleanerId, jobs] of noPay) noPayRows.push({ cleanerId, cleaner: await cleanerName(cleanerId), jobs });
  return {
    // The review list is complete for the counts even when only the first 50 are described.
    findings: { review: review.length > 50 ? [...reviewRows, ...review.slice(50).map((earning) => ({ earning, cleaner: "Cleaner", job: "Job" }))] : reviewRows, unpaid: unpaidRows, started: startedRows, noPay: noPayRows },
    metric: {
      reviewCents: review.reduce((s, e) => s + (e.totalCents ?? 0), 0),
      reviewCount: review.length,
      reviewMissing: review.filter((e) => e.totalCents === null).length,
      approvedUnpaidCents: approved.reduce((s, e) => s + (e.totalCents ?? 0), 0),
      approvedCount: approved.length,
      startedCents: started.reduce((s, p) => s + p.amountCents, 0),
      paidInPeriodCents: paidInPeriod.reduce((s, p) => s + p.amountCents, 0),
      paidInPeriodCount: paidInPeriod.length,
      /** False when the period holds more payments than one page adds up, so the newest are what is counted. */
      paidInPeriodComplete: paidComplete,
      any: review.length + approved.length + started.length > 0 || everPaid,
    },
  };
}

const NO_TEAM_PAY: Awaited<ReturnType<typeof teamPayWaiting>> = {
  findings: { review: [], unpaid: [], started: [], noPay: [] },
  metric: { reviewCents: 0, reviewCount: 0, reviewMissing: 0, approvedUnpaidCents: 0, approvedCount: 0, startedCents: 0, paidInPeriodCents: 0, paidInPeriodCount: 0, paidInPeriodComplete: true, any: false },
};
/** What the Overview finds that someone who keeps the books can finish themselves. */
const BOOKS_FINDINGS = new Set(["uninvoiced", "expense_repeats", "expenses_review"]);

/** Expenses as the Overview needs them: the period's recorded spending, and what waits on the Owner. */
async function expensesSummary(ctx: QueryCtx & { companyId: Id<"companies">; company: Doc<"companies"> }, now: number, range: { from: number; to: number }) {
  const tz = ctx.company.timezone;
  const waiting = await ctx.db
    .query("expenses")
    .withIndex("by_company_status_spent", (q) => q.eq("companyId", ctx.companyId).eq("status", "to_review"))
    .take(500);
  const inPeriod = await ctx.db
    .query("expenses")
    .withIndex("by_company_status_spent", (q) => q.eq("companyId", ctx.companyId).eq("status", "recorded").gte("spentOn", localDateKey(range.from, tz)).lte("spentOn", localDateKey(range.to, tz)))
    .take(3000);
  const personal = (
    await ctx.db
      .query("expenses")
      .withIndex("by_company_status_spent", (q) => q.eq("companyId", ctx.companyId).eq("status", "recorded"))
      .order("desc")
      .take(3000)
  ).filter((e) => e.paidWith === "personal" && !e.repaid);
  return {
    findings: { review: waiting, repeats: waiting.filter((e) => e.duplicateOf && !e.duplicateCleared), owedBack: personal.filter((e) => (e.recordedAt ?? e.createdAt) < now - 14 * DAY) },
    metric: {
      spentCents: inPeriod.reduce((s, e) => s + (e.amountCents ?? 0), 0),
      spentCount: inPeriod.length,
      reviewCount: waiting.length,
      owedBackCents: personal.reduce((s, e) => s + (e.amountCents ?? 0), 0),
      any: waiting.length + inPeriod.length + personal.length > 0,
    },
  };
}

/**
 * Completed visits of the last 60 days with a price that have no invoice yet (or only void ones), most recent first.
 * `known`: invoices already read, so a visit they bill is passed over without looking for its invoice again. The 200
 * counted are visits still to invoice: ones already billed used to fill those places and hide the rest.
 */
async function uninvoicedJobs(ctx: QueryCtx, companyId: Id<"companies">, now: number, known: readonly Doc<"invoices">[]) {
  const billed = new Set(known.filter((invoice) => invoice.status !== "void").flatMap((invoice) => [...(invoice.jobId ? [invoice.jobId] : []), ...(invoice.coveredJobIds ?? [])]));
  const jobs = await ctx.db
    .query("jobs")
    .withIndex("by_company_status_start", (q) => q.eq("companyId", companyId).eq("status", "completed").gte("startsAt", now - 60 * DAY))
    .order("desc")
    .take(1500);
  const out: Doc<"jobs">[] = [];
  // The same few contracts cover most of what is left, and one call may only look so many things up.
  const once = readOnce(ctx);
  let looked = 0;
  for (const job of jobs) {
    if (out.length >= 200 || looked >= 600) break;
    if (job.priceCents === undefined || billed.has(job._id)) continue;
    // A correction visit is at no charge to the customer: its price is only the basis the crew is paid from.
    if (job.recovery) continue;
    // Its own invoice, or a monthly plan invoice that lists it: either way it is already billed.
    looked += 1;
    if (await paidByFee(once, job)) continue;
    if (!(await liveInvoiceForJob(once, job))) out.push(job);
  }
  return out;
}

/** The most payments and invoices one page adds up. A company with more in the period is told so (`complete`). */
const PAYMENTS_ADDED_UP = 5000;
const INVOICES_ADDED_UP = 3000;

/** The overview: where the money stands, what changed in the period and what needs the Owner. */
export const overview = booksQuery({
  args: { period: periodValidator },
  handler: async (ctx, args) => {
    requireFinance(ctx, "read");
    const now = Date.now();
    const tz = ctx.company.timezone;
    const range = periodRange(args.period, now, tz);

    const invoices = await companyInvoices(ctx, ctx.companyId);
    const open = invoices.filter((invoice) => invoice.status === "open");

    // Eight weeks, Monday to Sunday on the company's clock, ending with this week.
    const todayStart = startOfLocalDay(now, tz);
    const weekday = (new Date(todayStart + 12 * 3_600_000).getUTCDay() + 6) % 7;
    const thisWeek = addLocalDays(todayStart, -weekday, tz);
    const weeks = Array.from({ length: 8 }, (_, i) => {
      const from = addLocalDays(thisWeek, (i - 7) * 7, tz);
      return { from, to: addLocalDays(from, 7, tz) - 1 };
    });
    // The period and the eight weeks are read together, newest first. Read from the oldest, a busy company's year stopped
    // growing at its first two thousand payments, and nothing said so.
    const since = Math.min(range.from, weeks[0].from);
    const during = (at: number | undefined) => at !== undefined && at >= range.from && at <= range.to;

    // Money in during the period: payments that succeeded, by the day they arrived.
    const arrived = await ctx.db
      .query("payments")
      .withIndex("by_company_succeeded", (q) => q.eq("companyId", ctx.companyId).gte("succeededAt", since))
      .order("desc")
      .take(PAYMENTS_ADDED_UP);
    const received = arrived.filter((p) => during(p.succeededAt));
    const counted = received.filter((p) => p.status === "succeeded");
    const refundRows = await ctx.db
      .query("refunds")
      .withIndex("by_company_settled", (q) => q.eq("companyId", ctx.companyId).gte("settledAt", range.from).lte("settledAt", range.to))
      .take(2000);
    const refunded = refundRows.filter((r) => REFUND_COUNTS.includes(r.status));
    const issued = await ctx.db
      .query("invoices")
      .withIndex("by_company_issued", (q) => q.eq("companyId", ctx.companyId).gte("issuedAt", since))
      .order("desc")
      .take(INVOICES_ADDED_UP);
    const invoicedRows = issued.filter((invoice) => during(invoice.issuedAt) && invoice.status !== "void" && invoice.status !== "draft");

    const outstanding = open.filter((invoice) => invoice.totals.balanceCents > 0);
    const overdue = open.filter((invoice) => invoiceState(invoice, now) === "overdue");
    // Fees are known only from the provider's own record; a fee it hasn't reported is counted as missing, never as zero.
    const feeKnown = counted.filter((p) => p.source === "stripe" || p.source === "square");
    const feeOf = (p: Doc<"payments">) => p.stripe?.feeCents ?? p.square?.feeCents;

    const trend = weeks.map((week) => ({
      from: week.from,
      label: new Intl.DateTimeFormat("en-US", { timeZone: tz, month: "short", day: "numeric" }).format(new Date(week.from)),
      collectedCents: arrived.filter((p) => p.status === "succeeded" && p.succeededAt! >= week.from && p.succeededAt! <= week.to).reduce((s, p) => s + keptCents(p), 0),
      invoicedCents: issued.filter((invoice) => invoice.status !== "void" && invoice.issuedAt! >= week.from && invoice.issuedAt! <= week.to).reduce((s, invoice) => s + invoice.totals.totalCents, 0),
    }));

    const upcoming = open
      .filter((invoice) => invoice.dueAt !== undefined && invoice.dueAt >= now && invoice.dueAt <= now + 14 * DAY && amountRequested(invoice) > 0)
      .sort((a, b) => a.dueAt! - b.dueAt!)
      .slice(0, 6);

    const recent = (
      await Promise.all(
        (["failed", "checking"] as const).map((status) =>
          ctx.db
            .query("payments")
            .withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", status).gte("updatedAt", now - 30 * DAY))
            .order("desc")
            .take(300),
        ),
      )
    ).flat();
    // A dispute has a deadline, so it is asked for by itself and for as long as it is open. Looked for among the month's
    // received payments, it was past the first 300 at a busy company and nobody was told.
    const disputes = await ctx.db
      .query("payments")
      .withIndex("by_company_dispute", (q) => q.eq("companyId", ctx.companyId).gte("dispute.status", ""))
      .order("desc")
      .take(1000);
    const troubled = [
      ...recent.filter((p) => p.status !== "failed" || open.some((invoice) => invoice._id === p.invoiceId)),
      ...disputes.filter((p) => p.status === "succeeded" && disputeState(p) === "open"),
      // A lost one until its invoice is paid another way, credited or voided.
      ...disputes.filter((p) => p.status === "succeeded" && disputeState(p) === "lost" && open.some((invoice) => invoice._id === p.invoiceId)),
      ...arrived.filter((p) => p.status === "succeeded" && p.source === "square" && Boolean(p.problem) && !p.dispute && p.succeededAt! >= now - 30 * DAY),
    ];
    // A failed attempt that was followed by a successful one is not a problem any more.
    const failedStill = troubled.filter((p) => p.status !== "failed" || !received.some((r) => r.invoiceId === p.invoiceId && r.createdAt > p.createdAt));

    const jobs = await uninvoicedJobs(ctx, ctx.companyId, now, [...invoices, ...issued]);
    const jobNames = await namesFor(ctx, jobs.map((job) => job.customerId));
    const stripe = await stripeState(ctx, ctx.companyId);
    const square = await squareState(ctx, ctx.companyId, await secretsConfigured());
    const provider = settingsOf(await settingsRow(ctx, ctx.companyId)).paymentProvider;
    const approvedMessages = await ctx.db
      .query("financeMessages")
      .withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", "approved"))
      .order("desc")
      .take(2000);
    const sentByMessage = new Set<string>();
    const scheduleDone = new Set<string>();
    const dueNow = new Map(invoices.map((invoice) => [invoice._id, invoice]));
    for (const row of approvedMessages) {
      if (row.kind === "invoice") sentByMessage.add(row.invoiceId);
      const about = dueNow.get(row.invoiceId);
      if (row.stage === "overdue_14" && about && stepOfNow(row, about)) scheduleDone.add(row.invoiceId);
    }
    // Cleaner pay, and what waits for a decision only the Owner can make, are left out for someone who keeps the books.
    const full = ctx.role === "owner";
    const teamPay = full ? await teamPayWaiting(ctx, now, range) : NO_TEAM_PAY;
    const expenses = await expensesSummary(ctx, now, range);
    // Where the visit of each paid deposit stands. One call may look up only so many: past those, nothing is said about them.
    const visitOf = new Map<string, "ahead" | "cancelled" | "unread">();
    for (const [i, invoice] of invoices.filter((row) => invoiceState(row, now) === "deposit_paid").entries()) {
      const jobIds = invoice.coveredJobIds ?? (invoice.jobId ? [invoice.jobId] : []);
      const states = i < 300 ? await Promise.all(jobIds.map(async (jobId) => (await ctx.db.get(jobId))?.status)) : [];
      if (i >= 300) visitOf.set(invoice._id, "unread");
      else if (states.some((state) => state && state !== "completed" && state !== "cancelled")) visitOf.set(invoice._id, "ahead");
      else if (states.length && states.every((state) => state === "cancelled")) visitOf.set(invoice._id, "cancelled");
    }
    const input = (customerName: FindingInput["customerName"]): FindingInput => ({
      visitOf,
      expenses: expenses.findings,
      sentByMessage,
      scheduleDone,
      teamPay: teamPay.findings,
      now,
      invoices,
      customerName,
      uninvoicedJobs: jobs.map((job) => ({ job, customer: jobNames.get(job.customerId) ?? "Customer", label: jobLabel(job, tz) })),
      troubledPayments: failedStill.filter((p) => !(p.status === "succeeded" && p.source === "square" && !p.dispute)),
      squareExceptions: failedStill.filter((p) => p.status === "succeeded" && p.source === "square" && Boolean(p.problem)),
      stripe: { state: stripe.state, problem: stripe.problem },
      provider,
      square: { state: square.state, problem: square.problem, locationProblem: square.locationProblem, openLinksAtLoss: square.openLinksAtLoss },
      money: dollars,
    });
    // Only the customers the page names are read: one call may look up only so many, and a busy company has thousands.
    const named = new Set(upcoming.map((invoice) => invoice.customerId));
    findings(input((id) => (named.add(id), "")));
    const names = await namesFor(ctx, named);
    const name = (id: Id<"customers">) => names.get(id) ?? "Customer";
    const found = findings(input(name)).filter((row) => full || BOOKS_FINDINGS.has(row.id));

    const events = await ctx.db
      .query("events")
      .withIndex("by_company_at", (q) => q.eq("companyId", ctx.companyId))
      .order("desc")
      .take(400);
    const activity = events.filter((event) => FINANCE_EVENT.test(event.type) && (full || !event.type.startsWith("team_payment."))).slice(0, 12);
    const activityRows = [];
    for (const event of activity) activityRows.push(await activityRow(ctx, event));

    return {
      period: { id: args.period, label: range.label, from: range.from, to: range.to },
      metrics: {
        collected: { cents: counted.reduce((s, p) => s + keptCents(p), 0), count: counted.length, feesCents: feeKnown.reduce((s, p) => s + (feeOf(p) ?? 0), 0), feesMissing: feeKnown.filter((p) => feeOf(p) === undefined).length, complete: arrived.length < PAYMENTS_ADDED_UP || arrived[arrived.length - 1]!.succeededAt! < range.from },
        refunded: { cents: refunded.reduce((s, r) => s + r.amountCents, 0), count: refunded.length },
        invoiced: { cents: invoicedRows.reduce((s, invoice) => s + invoice.totals.totalCents, 0), count: invoicedRows.length, complete: issued.length < INVOICES_ADDED_UP || issued[issued.length - 1]!.issuedAt! < range.from },
        outstanding: { cents: outstanding.reduce((s, invoice) => s + invoice.totals.balanceCents, 0), count: outstanding.length, processingCents: open.reduce((s, invoice) => s + invoice.totals.processingCents, 0) },
        overdue: { cents: overdue.reduce((s, invoice) => s + amountRequested(invoice), 0), count: overdue.length },
      },
      trend,
      upcoming: upcoming.map((invoice) => invoiceRow(invoice, name(invoice.customerId), now)),
      teamPay: teamPay.metric,
      expenses: expenses.metric,
      findings: found,
      activity: activityRows,
      stripe,
      checkedAt: now,
      hasInvoices: invoices.length > 0,
    };
  },
});

const FINANCE_EVENT = /^(?:(?:invoice|payment|payment_hold|refund|credit|stripe|square|finance_settings|collection|team_payment|tip)\.|expense\.(?:recorded|filed_by_rule|edited|voided|repaid|imported)$)/;

const EVENT_WORDS: Record<string, string> = {
  ...Object.fromEntries(Object.entries(HOLD_HISTORY).map(([name, words]) => [`payment_hold.${name}`, words])),
  "invoice.created": "Draft invoice created",
  "invoice.issued": "Invoice issued",
  "invoice.shared": "Pay link shared",
  "invoice.balance_requested": "Balance requested",
  "invoice.voided": "Invoice voided",
  "invoice.discarded": "Draft discarded",
  "invoice.paid": "Invoice paid in full",
  "payment.recorded": "Payment recorded",
  "payment.started": "Customer started a card payment",
  "payment.processing": "Payment processing",
  "payment.succeeded": "Payment received",
  "payment.failed": "Payment failed",
  "payment.checking": "Checking a payment with Stripe",
  "payment.voided": "Recorded payment voided",
  "payment.disputed": "Payment disputed",
  "refund.requested": "Refund requested",
  "refund.succeeded": "Refund completed",
  "refund.failed": "Refund failed",
  "refund.recorded": "Refund recorded",
  "credit.added": "Credit added",
  "credit.reversed": "Credit reversed",
  "stripe.connect_started": "Stripe setup started",
  "stripe.connected": "Stripe connected",
  "stripe.updated": "Stripe account updated",
  "stripe.connect_refused": "Stripe account refused: connected to another business",
  "payment.recheck_requested": "Asked the provider about payments in flight",
  "square.connect_started": "Square authorization started",
  "square.connected": "Square connected",
  "square.reconnected": "Square reconnected",
  "square.connect_refused": "Square account refused: connected to another business",
  "square.location_chosen": "Square location chosen",
  "square.updated": "Square connection changed",
  "square.disconnected": "Square disconnected",
  "finance_settings.provider": "Payment provider changed",
  "refund.found_in_square": "Refund made in Square",
  "payment.canceled": "Unfinished payment closed",
  "finance_settings.saved": "Invoice settings changed",
  "team_payment.started": "Team payment started",
  "team_payment.paid": "Team payment recorded as paid",
  "team_payment.canceled": "Team payment canceled",
  "team_payment.failed": "Team payment not sent",
  "team_payment.returned": "Team payment came back",
  "team_payment.ach_requested": "Bank transfer requested from Stripe",
  "team_payment.ach_checked": "Bank transfer status updated",
  "team_payment.ach_link_requested": "Asked Selestial to match a Stripe payout",
  "team_payment.ach_stop_requested": "Asked Stripe to stop a failed transfer",
  "team_payment.ach_released": "Transfer with no answer released after Stripe confirmed it",
  "tip.received": "Tip received on the pay page",
  "tip.recorded": "Tip recorded",
  "expense.recorded": "Expense recorded",
  "expense.filed_by_rule": "Expense filed by your rule",
  "expense.edited": "Expense changed",
  "expense.voided": "Expense voided",
  "expense.repaid": "Paid back for a personal expense",
  "expense.imported": "Statement imported",
  "collection.drafted": "Selestial prepared a message",
  "collection.approved": "Message approved and sent",
  "collection.skipped": "Prepared message skipped",
};

/** Who did it, in a word: the person, Stripe (what its notices changed) or Selestial (its schedule and checks). */
async function whoDid(ctx: QueryCtx & Pick<MemberAccess, "member">, event: Doc<"events">): Promise<string> {
  if (event.actor.kind === "member") return event.actor.memberId === ctx.member._id ? "You" : ((await ctx.db.get(event.actor.memberId))?.name ?? "A team member");
  if (event.type === "payment.started") return "Customer";
  if (event.actor.kind === "system" && /^square\./.test(event.type)) return "Square";
  if (event.actor.kind === "system" && /^(payment|refund|invoice\.paid)/.test(event.type) && (event.data as { provider?: string } | undefined)?.provider === "square") return "Square";
  if (event.actor.kind === "system" && /^(payment|refund|invoice\.paid|stripe)/.test(event.type)) return "Stripe";
  return "Selestial";
}

async function activityRow(ctx: QueryCtx & Pick<MemberAccess, "member">, event: Doc<"events">) {
  let invoiceId: Id<"invoices"> | null = null;
  if (event.subject.table === "invoices") invoiceId = event.subject.id;
  if (event.subject.table === "payments" || event.subject.table === "refunds" || event.subject.table === "invoiceCredits" || event.subject.table === "financeMessages" || event.subject.table === "tips") {
    const row = (await ctx.db.get(event.subject.id)) as { invoiceId?: Id<"invoices"> } | null;
    invoiceId = row?.invoiceId ?? null;
  }
  let cleaner: string | null = null;
  if (event.subject.table === "expenses") {
    const expense = await ctx.db.get(event.subject.id as Id<"expenses">);
    cleaner = expense?.vendor ?? null;
  }
  if (event.subject.table === "teamPayments") {
    const payment = await ctx.db.get(event.subject.id as Id<"teamPayments">);
    cleaner = payment ? ((await ctx.db.get(payment.cleanerId))?.name ?? null) : null;
  }
  const invoice = invoiceId ? await ctx.db.get(invoiceId) : null;
  const customer = invoice ? await ctx.db.get(invoice.customerId) : null;
  const amount = typeof event.data?.amountCents === "number" ? event.data.amountCents : null;
  const by = await whoDid(ctx, event);
  return { id: event._id, at: event.at, title: EVENT_WORDS[event.type] ?? "Revenue updated", invoiceId, invoiceNumber: invoice?.number ?? null, customer: customer?.name ?? cleaner, amountCents: amount, by };
}

/** The invoice list, with the filters the Invoices & Payments tab offers. */
export const invoices = booksQuery({
  args: { filter: v.union(v.literal("all"), v.literal("outstanding"), v.literal("overdue"), v.literal("drafts"), v.literal("paid"), v.literal("void")) },
  handler: async (ctx, args) => {
    requireFinance(ctx, "read");
    const now = Date.now();
    const all = await companyInvoices(ctx, ctx.companyId, 1000);
    const names = await namesFor(ctx, all.map((invoice) => invoice.customerId));
    const rows = all.map((invoice) => invoiceRow(invoice, names.get(invoice.customerId) ?? "Customer", now));
    const keep: Record<typeof args.filter, (row: (typeof rows)[number]) => boolean> = {
      all: (row) => row.state !== "void",
      outstanding: (row) => !["draft", "void", "paid"].includes(row.state),
      overdue: (row) => row.state === "overdue",
      drafts: (row) => row.state === "draft",
      paid: (row) => row.state === "paid" || row.state === "overpaid",
      void: (row) => row.state === "void",
    };
    const counts = {
      all: rows.filter(keep.all).length,
      outstanding: rows.filter(keep.outstanding).length,
      overdue: rows.filter(keep.overdue).length,
      drafts: rows.filter(keep.drafts).length,
      paid: rows.filter(keep.paid).length,
      void: rows.filter(keep.void).length,
    };
    return { rows: rows.filter(keep[args.filter]), counts, stripe: await stripeState(ctx, ctx.companyId) };
  },
});

function paymentView(payment: Doc<"payments">, timezone: string) {
  const refundable = payment.status === "succeeded" ? payment.amountCents - payment.refundedCents : 0;
  return {
    id: payment._id,
    amountCents: payment.amountCents,
    status: payment.status,
    statusWords: PAYMENT_WORDS[payment.status],
    method: payment.method,
    methodWords: payment.stripe?.methodLabel ?? payment.square?.methodLabel ?? METHOD_WORDS[payment.method],
    source: payment.source,
    receivedOn: payment.manual?.receivedOn ?? (payment.succeededAt ? localDateKey(payment.succeededAt, timezone) : null),
    reference: payment.manual?.reference ?? null,
    note: payment.manual?.note ?? null,
    feeCents: payment.stripe?.feeCents ?? payment.square?.feeCents ?? null,
    /** The provider's receipt, when it gave one. */
    receiptUrl: payment.square?.receiptUrl ?? null,
    /** For support: the provider's own references. Shown under details, never as the main words. */
    references: payment.square
      ? { provider: "Square", ids: [payment.square.paymentId && `Payment ${payment.square.paymentId}`, payment.square.orderId && `Order ${payment.square.orderId}`, payment.square.linkId && `Checkout link ${payment.square.linkId}`, `Location ${payment.square.locationId}`, ...(payment.square.extraPaymentIds ?? []).map((id) => `Other payment on the same checkout ${id}`)].filter(Boolean) as string[] }
      : payment.stripe?.paymentIntentId
        ? { provider: "Stripe", ids: [`Payment intent ${payment.stripe.paymentIntentId}`, `Account ${payment.stripe.accountId}`] }
        : null,
    problem: payment.problem ?? null,
    refundedCents: payment.refundedCents,
    refundableCents: Math.max(0, refundable),
    dispute: payment.dispute ?? null,
    /** "open", or how it ended: "kept" (won, or closed without a chargeback) or "lost". */
    disputeState: disputeState(payment),
    voided: payment.voided ? { at: payment.voided.at, reason: payment.voided.reason } : null,
    createdAt: payment.createdAt,
    succeededAt: payment.succeededAt ?? null,
    livemode: payment.stripe?.livemode ?? (payment.square ? payment.square.environment === "production" : null),
  };
}

async function unfinishedBooking(ctx: Ctx, invoice: Doc<"invoices">) {
  const session = invoice.bookingSessionId && !invoice.jobId && invoice.status === "open" ? await ctx.db.get(invoice.bookingSessionId) : null;
  if (!session || session.status !== "active" || !session.schedule) return null;
  const times = [session.schedule, ...(session.quote?.pair && session.followUp ? [session.followUp] : [])].map((time) => time.startsAt);
  return { neededCents: amountRequested(invoice), times, detailsMissing: session.answersState !== "complete" };
}

/** One invoice with everything that happened to it, for the invoice drawer. */
export const invoice = booksQuery({
  args: { invoiceId: v.id("invoices") },
  handler: async (ctx, args) => {
    requireFinance(ctx, "read");
    const invoice = await owned(ctx, args.invoiceId);
    const now = Date.now();
    const tz = ctx.company.timezone;
    const customer = await owned(ctx, invoice.customerId);
    const property = invoice.propertyId ? await ctx.db.get(invoice.propertyId) : null;
    const job = invoice.jobId ? await ctx.db.get(invoice.jobId) : null;
    const rows = await invoiceRows(ctx, invoice);
    const settings = settingsOf(await settingsRow(ctx, ctx.companyId));
    // The link is what a customer is sent, so only someone who may send has it.
    const token = holds(ctx, "send") && invoice.status !== "draft" && invoice.status !== "void" ? await payToken(invoice) : null;
    const history = await ctx.db
      .query("events")
      .withIndex("by_company_subject_at", (q) => q.eq("companyId", ctx.companyId).eq("subjectId", invoice._id))
      .order("desc")
      .take(50);
    const drafts = await ctx.db
      .query("financeMessages")
      .withIndex("by_company_invoice", (q) => q.eq("companyId", ctx.companyId).eq("invoiceId", invoice._id))
      .take(100);
    const childIds = new Set<string>([...rows.payments.map((p) => p._id), ...rows.refunds.map((r) => r._id), ...rows.credits.map((c) => c._id), ...drafts.map((d) => d._id)]);
    const childEvents = [];
    for (const id of childIds) {
      childEvents.push(
        ...(await ctx.db
          .query("events")
          .withIndex("by_company_subject_at", (q) => q.eq("companyId", ctx.companyId).eq("subjectId", id))
          .take(20)),
      );
    }
    const timeline = await Promise.all([...history, ...childEvents]
      .sort((a, b) => b.at - a.at)
      .slice(0, 40)
      .map(async (event) => ({ id: event._id, at: event.at, title: EVENT_WORDS[event.type] ?? "Updated", amountCents: typeof event.data?.amountCents === "number" ? event.data.amountCents : null, by: await whoDid(ctx, event) })));
    const state = invoiceState(invoice, now);
    const stripe = await stripeState(ctx, ctx.companyId);
    const square = await squareState(ctx, ctx.companyId, await secretsConfigured());
    const provider = settings.paymentProvider;
    const onlineReady = provider === "square" ? square.canPay : stripe.state === "active";
    return {
      id: invoice._id,
      number: invoice.number ?? null,
      status: invoice.status,
      state,
      stateWords: STATE_WORDS[state],
      revision: invoice.revision,
      customer: { id: customer._id, name: customer.name, email: customer.email ?? null, phone: customer.phone ?? null },
      property: property ? { id: property._id, label: property.label ?? null, address: `${property.address.line1}, ${property.address.city}` } : null,
      job: job ? { id: job._id, label: jobLabel(job, tz), status: job.status, priceCents: job.priceCents ?? null } : null,
      lines: invoice.lines,
      taxRateBps: invoice.taxRateBps,
      taxLabel: invoice.taxLabel ?? "Sales tax",
      taxRateWords: percentLabel(invoice.taxRateBps),
      totals: invoice.totals,
      depositCents: invoice.depositCents ?? null,
      depositOutstandingCents: depositOutstanding(invoice),
      inDepositStage: inDepositStage(invoice),
      balanceRequestedAt: invoice.balanceRequestedAt ?? null,
      requestedCents: amountRequested(invoice),
      dueAt: invoice.dueAt ?? null,
      dueDate: invoice.dueAt ? localDateKey(invoice.dueAt, tz) : null,
      memo: invoice.memo ?? null,
      issuedAt: invoice.issuedAt ?? null,
      shared: invoice.shared ? { how: invoice.shared.how, at: invoice.shared.at } : null,
      voided: invoice.voided ? { at: invoice.voided.at, reason: invoice.voided.reason } : null,
      paidAt: invoice.paidAt ?? null,
      createdAt: invoice.createdAt,
      payLink: token ? payUrl(token) : null,
      payLinksConfigured: payLinksConfigured(),
      payments: rows.payments.filter((p) => p.status !== "awaiting_customer" && p.status !== "canceled").sort((a, b) => b.createdAt - a.createdAt).map((p) => paymentView(p, tz)),
      refunds: rows.refunds.sort((a, b) => b.createdAt - a.createdAt).map((r) => ({ id: r._id, paymentId: r.paymentId, amountCents: r.amountCents, reason: r.reason, status: r.status, statusWords: REFUND_WORDS[r.status], problem: r.problem ?? null, createdAt: r.createdAt, settledAt: r.settledAt ?? null, inFlight: REFUND_IN_FLIGHT.includes(r.status), madeInStripe: r.origin === "stripe_dashboard", madeInSquare: r.origin === "square_dashboard" })),
      credits: rows.credits.sort((a, b) => b.at - a.at).map((c) => ({ id: c._id, amountCents: c.amountCents, reason: c.reason, at: c.at, reversed: c.reversed ? { at: c.reversed.at, reason: c.reversed.reason } : null, fromRefund: c.refundId !== undefined })),
      timeline,
      taxSettings: { rateBps: settings.taxRateBps, label: settings.taxLabel },
      termsDueDate: localDateKey(dueAfterDays(now, await termsDaysFor(ctx, invoice, settings), tz), tz),
      /** The customer agreed to have the rest charged to the card they paid with (lib/finance/savedCard.ts). */
      savedCard: await savedCardView(ctx, invoice, rows.payments),
      /** The hold on the customer's card for this visit, with what may be done about it (lib/finance/holds.ts). */
      hold: await invoiceHold(ctx, invoice),
      /** The customer can be asked for a hold on a private page: one visit still to come, and the company can place one now. */
      canProtect: invoice.status === "open" && job?.status === "scheduled" && job.startsAt > now && (invoice.coveredJobIds?.length ?? 1) < 2 && invoice.totals.balanceCents > 0 && capabilityOn(await bookingSettingsRow(ctx, ctx.companyId), "holds") && (await holdsReady(ctx, ctx.company, settings.paymentProvider)).ready,
      /** An online booking the customer left at its payment. Recording that much finishes it: its visits are made and confirmed to them. */
      unfinishedBooking: await unfinishedBooking(ctx, invoice),
      /** Several visits bought together: each one's share of this invoice, tax included. Empty for one visit. */
      visits:
        invoice.bookingSessionId && (invoice.coveredJobIds?.length ?? 0) > 1
          ? await Promise.all(sharesOf(invoice).map(async (share) => {
              const visit = await ctx.db.get(share.jobId);
              return { id: share.jobId, label: visit ? jobLabel(visit, tz) : "A visit", status: visit?.status ?? "cancelled", totalCents: share.totalCents };
            }))
          : [],
      taxableServiceIds: settings.taxableServiceIds,
      cardPayments: onlineReady,
      /** Who takes the customer's next online payment on this invoice, and whether they can now. */
      online: { provider, name: provider === "square" ? "Square" : "Stripe", ready: onlineReady, where: provider === "square" ? (square.location?.name ?? null) : null },
      stripe,
      today: localDateKey(now, tz),
    };
  },
});

/** Everything a customer was charged, paid, refunded and credited, with the running balance. */
export const statement = booksQuery({
  args: { customerId: v.id("customers") },
  handler: async (ctx, args) => {
    requireFinance(ctx, "read");
    const customer = await owned(ctx, args.customerId);
    const tz = ctx.company.timezone;
    const invoices = (
      await ctx.db
        .query("invoices")
        .withIndex("by_company_customer", (q) => q.eq("companyId", ctx.companyId).eq("customerId", customer._id))
        .take(500)
    ).filter((invoice) => invoice.status !== "draft");
    type Entry = { at: number; kind: "charge" | "payment" | "refund" | "dispute" | "credit" | "void"; label: string; invoiceId: Id<"invoices">; chargeCents: number; paidCents: number; pending: boolean };
    const entries: Entry[] = [];
    for (const invoice of invoices) {
      const number = invoice.number ?? "Invoice";
      const charged = linesTotal(invoice.lines, invoice.taxRateBps).totalCents;
      entries.push({ at: invoice.issuedAt ?? invoice.createdAt, kind: "charge", label: `${number} issued`, invoiceId: invoice._id, chargeCents: charged, paidCents: 0, pending: false });
      const rows = await invoiceRows(ctx, invoice);
      // A void writes off what was still charged: the total less the credits that stand (platform review P3-024: the
      // whole total was reversed while the credits still counted, so the customer was shown as owed money).
      const credited = rows.credits.filter((c) => !c.reversed).reduce((sum, c) => sum + c.amountCents, 0);
      if (invoice.voided) entries.push({ at: invoice.voided.at, kind: "void", label: `${number} voided`, invoiceId: invoice._id, chargeCents: -(charged - credited), paidCents: 0, pending: false });
      for (const p of rows.payments) {
        if (p.status === "succeeded") entries.push({ at: p.succeededAt ?? p.createdAt, kind: "payment", label: `Payment · ${p.stripe?.methodLabel ?? p.square?.methodLabel ?? METHOD_WORDS[p.method]} · ${number}`, invoiceId: invoice._id, chargeCents: 0, paidCents: p.amountCents, pending: false });
        if (p.status === "succeeded" && disputeState(p) === "lost") entries.push({ at: p.dispute!.at, kind: "dispute", label: `Dispute lost, taken back by the bank · ${number}`, invoiceId: invoice._id, chargeCents: 0, paidCents: keptCents(p) - p.amountCents, pending: false });
        if (p.status === "processing") entries.push({ at: p.createdAt, kind: "payment", label: `Payment processing · ${number}`, invoiceId: invoice._id, chargeCents: 0, paidCents: 0, pending: true });
      }
      for (const r of rows.refunds) {
        if (REFUND_COUNTS.includes(r.status)) entries.push({ at: r.settledAt ?? r.createdAt, kind: "refund", label: `Refund · ${number}`, invoiceId: invoice._id, chargeCents: 0, paidCents: -r.amountCents, pending: false });
      }
      for (const c of rows.credits) {
        entries.push({ at: c.at, kind: "credit", label: `Credit · ${number}`, invoiceId: invoice._id, chargeCents: -c.amountCents, paidCents: 0, pending: false });
        if (c.reversed) entries.push({ at: c.reversed.at, kind: "credit", label: `Credit reversed · ${number}`, invoiceId: invoice._id, chargeCents: c.amountCents, paidCents: 0, pending: false });
      }
    }
    // Oldest first; on the same moment a charge comes before what paid it.
    const order = { charge: 0, payment: 1, credit: 2, refund: 3, dispute: 4, void: 5 } as const;
    entries.sort((a, b) => a.at - b.at || order[a.kind] - order[b.kind]);
    let balance = 0;
    const lines = entries.map((entry) => {
      balance += entry.chargeCents - entry.paidCents;
      return { ...entry, date: localDateKey(entry.at, tz), balanceCents: balance };
    });
    const open = invoices.filter((invoice) => invoice.status === "open");
    return {
      customer: { id: customer._id, name: customer.name, email: customer.email ?? null },
      company: ctx.company.name,
      lines: lines.reverse(),
      balanceCents: balance,
      openCount: open.length,
      processingCents: open.reduce((s, invoice) => s + invoice.totals.processingCents, 0),
      asOf: localDateKey(Date.now(), tz),
    };
  },
});

/** What the Owner picks from when starting an invoice: customers with properties, and visits not invoiced yet. */
export const invoiceSources = booksQuery({
  args: {},
  handler: async (ctx) => {
    requireFinance(ctx, "read");
    const now = Date.now();
    const customers = await ctx.db
      .query("customers")
      .withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", "active"))
      .take(500);
    const jobs = await uninvoicedJobs(ctx, ctx.companyId, now, await companyInvoices(ctx, ctx.companyId, 1500));
    const names = await namesFor(ctx, jobs.map((job) => job.customerId));
    return {
      customers: customers.map((c) => ({ id: c._id, name: c.name })).sort((a, b) => a.name.localeCompare(b.name)),
      jobs: jobs.map((job) => ({ id: job._id, customerId: job.customerId, customer: names.get(job.customerId) ?? "Customer", label: jobLabel(job, ctx.company.timezone), priceCents: job.priceCents ?? null, startsAt: job.startsAt })),
    };
  },
});

export const settings = booksQuery({
  args: {},
  handler: async (ctx) => {
    requireFinance(ctx, "read");
    const services = await companyServices(ctx);
    const cleaners = await ctx.db
      .query("cleaners")
      .withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", "ready"))
      .take(500);
    // What cleaners are paid is the Owner's.
    const tiers = (ctx.role === "owner" ? (ctx.company.payTiers ?? []) : []).filter((t) => !t.archived).map((t) => ({ ...t, cleaners: cleaners.filter((c) => c.pay?.kind === "tier" && c.pay.tierId === t.id).length }));
    return { settings: settingsOf(await settingsRow(ctx, ctx.companyId)), services, tiers, stripe: await stripeState(ctx, ctx.companyId), square: await squareState(ctx, ctx.companyId, await secretsConfigured()), payLinksConfigured: payLinksConfigured(), cardsConfigured: stripeConfig() !== null };
  },
});

// ── Settings ─────────────────────────────────────────────────────────────────────────────────────

/** Payments that stop or block a provider switch: still being confirmed (block), or unfinished checkouts (closed by the switch). */
async function switchFacts(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">) {
  const of = (status: Doc<"payments">["status"]) =>
    ctx.db
      .query("payments")
      .withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", status))
      .take(1000);
  const inFlight = [...(await of("processing")), ...(await of("checking"))].filter((p) => p.source !== "manual");
  const unfinished = (await of("awaiting_customer")).filter((p) => p.source !== "manual");
  return { inFlight, unfinished };
}

/**
 * What choosing another provider for new payment requests does, before the Owner confirms. Existing
 * payments, refunds and links to them never change provider. A payment still being confirmed blocks the
 * switch; unfinished checkouts are closed, so no invoice has two ways to collect the same money.
 */
export const providerPreview = ownerQuery({
  args: { provider: v.union(v.literal("stripe"), v.literal("square")) },
  handler: async (ctx, args) => {
    requireFinance(ctx, "edit");
    const current = settingsOf(await settingsRow(ctx, ctx.companyId)).paymentProvider;
    const stripe = await stripeState(ctx, ctx.companyId);
    const square = await squareState(ctx, ctx.companyId, await secretsConfigured());
    const name = args.provider === "square" ? "Square" : "Stripe";
    const ready = args.provider === "square" ? square.canPay : stripe.canPayByCard;
    const facts = await switchFacts(ctx, ctx.companyId);
    const blocked =
      current === args.provider
        ? `${name} already takes new payment requests.`
        : !ready
          ? args.provider === "square"
            ? square.state === "needs_location"
              ? "Choose a location for payments in Square first."
              : "Connect Square first."
            : "Finish connecting Stripe first."
          : facts.inFlight.length
            ? `${facts.inFlight.length} online payment${facts.inFlight.length === 1 ? " is" : "s are"} still being confirmed. Switch once ${facts.inFlight.length === 1 ? "it settles" : "they settle"}, so nothing is collected twice.`
            : null;
    return {
      blocked,
      lines: [
        `New payment requests, and the pay links customers already have, take payments through ${name}${args.provider === "square" && square.location ? ` at ${square.location.name}` : ""}.`,
        facts.unfinished.length ? `${facts.unfinished.length} unfinished checkout${facts.unfinished.length === 1 ? " is" : "s are"} closed now; those customers start again on the same pay link.` : "No checkout is open right now.",
        "Payments, refunds and receipts already recorded keep their provider. Refunds of earlier payments still go back through the provider that took them.",
      ],
      bindsTo: `${current}>${args.provider}:${facts.inFlight.length}:${facts.unfinished.map((p) => p._id).join(",")}`,
    };
  },
});

export const setPaymentProvider = ownerMutation({
  fullPlan: true,
  args: { provider: v.union(v.literal("stripe"), v.literal("square")), bindsTo: v.string() },
  handler: async (ctx, args) => {
    requireFinance(ctx, "edit");
    const row = await settingsRow(ctx, ctx.companyId);
    const current = settingsOf(row).paymentProvider;
    const facts = await switchFacts(ctx, ctx.companyId);
    if (args.bindsTo !== `${current}>${args.provider}:${facts.inFlight.length}:${facts.unfinished.map((p) => p._id).join(",")}`) throw userError("Something changed since you looked. Review the switch again.");
    if (current === args.provider) return { ok: true };
    const ready = args.provider === "square" ? (await squareState(ctx, ctx.companyId, await secretsConfigured())).canPay : (await stripeState(ctx, ctx.companyId)).canPayByCard;
    if (!ready) throw userError(args.provider === "square" ? "Connect Square and choose a location first." : "Finish connecting Stripe first.");
    if (facts.inFlight.length) throw userError("Wait until online payments being confirmed settle, then switch.");
    const now = Date.now();
    if (row) await ctx.db.patch(row._id, { paymentProvider: args.provider, revision: row.revision + 1, updatedBy: ctx.member._id, updatedAt: now });
    else {
      const d = settingsOf(null);
      await ctx.db.insert("financeSettings", { companyId: ctx.companyId, taxableServiceIds: [], paymentTermsDays: d.paymentTermsDays, allowPartialPayments: d.allowPartialPayments, nextInvoiceNumber: d.nextInvoiceNumber, invoicePrefix: d.invoicePrefix, paymentProvider: args.provider, revision: 1, updatedBy: ctx.member._id, updatedAt: now });
    }
    for (const invoiceId of new Set(facts.unfinished.map((p) => p.invoiceId))) await cancelStartedPayments(ctx, invoiceId);
    await recordEvent(ctx, { companyId: ctx.companyId, type: "finance_settings.provider", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { from: current, to: args.provider, closed: facts.unfinished.length } });
    return { ok: true };
  },
});

export const saveSettings = ownerMutation({
  fullPlan: true,
  args: {
    revision: v.number(),
    taxRateBps: v.union(v.number(), v.null()),
    taxLabel: v.string(),
    taxableServiceIds: v.array(v.string()),
    paymentTermsDays: v.number(),
    allowPartialPayments: v.boolean(),
    invoiceNote: v.union(v.string(), v.null()),
    invoicePrefix: v.string(),
  },
  handler: async (ctx, args) => {
    requireFinance(ctx, "edit");
    const row = await settingsRow(ctx, ctx.companyId);
    const current = settingsOf(row);
    if (args.revision !== current.revision) throw userError("These settings were changed somewhere else. Reload to see the latest.");
    if (args.taxRateBps !== null && (!Number.isInteger(args.taxRateBps) || args.taxRateBps < 0 || args.taxRateBps > LIMITS.taxRateBps)) throw userError("Enter a tax rate between 0% and 25%, with up to two decimals.");
    if (!Number.isInteger(args.paymentTermsDays) || args.paymentTermsDays < LIMITS.termsDays.min || args.paymentTermsDays > LIMITS.termsDays.max) throw userError("Payment terms must be between 0 and 120 days.");
    const prefix = args.invoicePrefix.trim().toUpperCase();
    if (!/^[A-Z0-9]{1,8}$/.test(prefix)) throw userError("Use up to 8 letters or digits for the invoice prefix.");
    const label = args.taxLabel.trim() || "Sales tax";
    if (label.length > 40) throw userError("Keep the tax name under 40 characters.");
    const note = args.invoiceNote?.trim() || undefined;
    if (note && note.length > 500) throw userError("Keep the invoice note under 500 characters.");
    const serviceIds = new Set((await companyServices(ctx)).map((s) => s.id));
    const taxable = [...new Set(args.taxableServiceIds)].filter((id) => serviceIds.has(id));
    const fields = {
      taxRateBps: args.taxRateBps ?? undefined,
      taxLabel: label,
      taxableServiceIds: taxable,
      paymentTermsDays: args.paymentTermsDays,
      allowPartialPayments: args.allowPartialPayments,
      invoiceNote: note,
      invoicePrefix: prefix,
      revision: current.revision + 1,
      updatedBy: ctx.member._id,
      updatedAt: Date.now(),
    };
    const id = row ? (await ctx.db.patch(row._id, fields), row._id) : await ctx.db.insert("financeSettings", { companyId: ctx.companyId, nextInvoiceNumber: current.nextInvoiceNumber, ...fields });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "finance_settings.saved", actor: byMember(ctx), subject: { table: "financeSettings", id }, data: { taxRateBps: args.taxRateBps, paymentTermsDays: args.paymentTermsDays } });
    return { revision: fields.revision };
  },
});

// ── Invoices ─────────────────────────────────────────────────────────────────────────────────────

function lineId(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Starts a draft from a completed visit (its price and service) or for a customer with no visit. */
export const createInvoice = booksMutation({
  fullPlan: true,
  args: { jobId: v.optional(v.id("jobs")), customerId: v.optional(v.id("customers")) },
  handler: async (ctx, args) => {
    requireFinance(ctx, "draft");
    const settings = settingsOf(await settingsRow(ctx, ctx.companyId));
    const now = Date.now();
    let lines: InvoiceLine[] = [];
    let customerId: Id<"customers">;
    let propertyId: Id<"properties"> | undefined;
    let jobId: Id<"jobs"> | undefined;
    if (args.jobId) {
      const job = await owned(ctx, args.jobId);
      const live = await liveInvoiceForJob(ctx, job);
      // One invoice per visit: asking again opens the one that exists, including a monthly plan invoice that lists this visit.
      if (live) return { invoiceId: live._id, existing: true };
      if (await paidByFee(ctx, job)) throw userError("This visit is part of a fixed monthly fee, so it isn't invoiced on its own. Start an invoice for the customer for work outside the contract.");
      if (job.status === "cancelled") throw userError("This visit was cancelled. Start an invoice for the customer instead if something is still owed.");
      customerId = job.customerId;
      propertyId = job.propertyId;
      jobId = job._id;
      const serviceId = job.serviceSnapshot?.serviceId;
      const name = job.serviceSnapshot?.name ?? job.serviceType;
      const day = new Intl.DateTimeFormat("en-US", { timeZone: ctx.company.timezone, month: "short", day: "numeric", year: "numeric" }).format(new Date(job.startsAt));
      lines = [{ id: lineId(), kind: "service", description: `${name} · ${day}`, quantity: 1, unitCents: job.priceCents ?? 0, amountCents: job.priceCents ?? 0, taxable: serviceId ? settings.taxableServiceIds.includes(serviceId) : false, serviceId }];
    } else if (args.customerId) {
      customerId = (await owned(ctx, args.customerId))._id;
    } else {
      throw userError("Choose a visit or a customer.");
    }
    const taxRateBps = settings.taxRateBps ?? 0;
    const invoiceId = await ctx.db.insert("invoices", {
      companyId: ctx.companyId,
      customerId,
      propertyId,
      jobId,
      status: "draft",
      lines,
      taxRateBps,
      taxLabel: settings.taxLabel,
      totals: { ...emptyTotals(), ...linesTotal(lines, taxRateBps), balanceCents: linesTotal(lines, taxRateBps).totalCents },
      memo: settings.invoiceNote ?? undefined,
      revision: 0,
      createdBy: ctx.member._id,
      createdAt: now,
      updatedAt: now,
    });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "invoice.created", actor: byMember(ctx), subject: { table: "invoices", id: invoiceId }, data: { jobId: jobId ?? null } });
    return { invoiceId, existing: false };
  },
});

async function draft(ctx: Ctx, invoiceId: Id<"invoices">, revision: number): Promise<Doc<"invoices">> {
  const invoice = await owned(ctx, invoiceId);
  if (invoice.status !== "draft") throw userError("This invoice was already issued, so its lines can't change. Add a credit or void it instead.");
  if (invoice.revision !== revision) throw userError("This draft was changed somewhere else. Reload to see the latest.");
  return invoice;
}

/** Saves a draft. Amounts are worked out again on the server; the browser's arithmetic is never trusted. */
export const saveDraft = booksMutation({
  fullPlan: true,
  args: {
    invoiceId: v.id("invoices"),
    revision: v.number(),
    lines: v.array(invoiceLineValidator),
    depositCents: v.union(v.number(), v.null()),
    memo: v.union(v.string(), v.null()),
    useCurrentTaxRate: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    requireFinance(ctx, "draft");
    const invoice = await draft(ctx, args.invoiceId, args.revision);
    const lines = cleanLines(args.lines);
    const settings = settingsOf(await settingsRow(ctx, ctx.companyId));
    const taxRateBps = args.useCurrentTaxRate ? (settings.taxRateBps ?? 0) : invoice.taxRateBps;
    const base = linesTotal(lines, taxRateBps);
    if (base.totalCents > LIMITS.invoiceCents) throw userError("An invoice can be up to $100,000.");
    if (base.totalCents < 0) throw userError("Discounts can't be more than the invoice.");
    let depositCents: number | undefined;
    if (args.depositCents !== null) {
      if (!Number.isInteger(args.depositCents) || args.depositCents <= 0) throw userError("Enter the deposit as an amount above zero, or remove it.");
      if (args.depositCents >= base.totalCents) throw userError("A deposit must be less than the invoice total. To ask for everything now, remove the deposit.");
      depositCents = args.depositCents;
    }
    const memo = args.memo?.trim() || undefined;
    if (memo && memo.length > LIMITS.memo) throw userError("Keep the note under 1,000 characters.");
    // A visit whose line was taken off a monthly draft is no longer billed by it, so it can be invoiced on its own
    // (platform review P3-027: it stayed listed as covered and could never be invoiced).
    const kept = invoice.coveredLines?.filter((row) => lines.some((line) => line.id === row.lineId));
    const dropped = new Set((invoice.coveredLines ?? []).filter((row) => !kept?.includes(row)).map((row) => row.jobId));
    const covered = invoice.coveredLines ? { coveredLines: kept, coveredJobIds: (invoice.coveredJobIds ?? []).filter((id) => !dropped.has(id)) } : {};
    await ctx.db.patch(invoice._id, {
      ...covered,
      lines,
      taxRateBps,
      taxLabel: args.useCurrentTaxRate ? settings.taxLabel : invoice.taxLabel,
      totals: { ...emptyTotals(), ...base, balanceCents: base.totalCents },
      depositCents,
      memo,
      revision: invoice.revision + 1,
      updatedAt: Date.now(),
    });
    return { revision: invoice.revision + 1 };
  },
});

/**
 * Issues a draft: it gets a number, a due date and a pay link, and its lines are frozen. Nothing is sent
 * to the customer by this; sharing the link is its own step.
 */
export const issueInvoice = ownerMutation({
  fullPlan: true,
  args: { invoiceId: v.id("invoices"), revision: v.number(), dueDate: v.union(v.string(), v.null()) },
  handler: async (ctx, args) => {
    requireFinance(ctx, "send");
    const invoice = await draft(ctx, args.invoiceId, args.revision);
    if (!invoice.lines.length) throw userError("Add at least one line before issuing.");
    const base = linesTotal(invoice.lines, invoice.taxRateBps);
    if (base.totalCents <= 0) throw userError("An invoice must be for more than $0.");
    const customer = await owned(ctx, invoice.customerId);
    if (customer.status !== "active") throw userError("This customer is archived. Restore them before issuing an invoice.");
    const now = Date.now();
    const tz = ctx.company.timezone;
    const row = await settingsRow(ctx, ctx.companyId);
    const settings = settingsOf(row);
    const dueAt = args.dueDate ? endOfLocalDate(args.dueDate, tz) : dueAfterDays(now, await termsDaysFor(ctx, invoice, settings), tz);
    if (dueAt < startOfLocalDay(now, tz)) throw userError("The due date can't be in the past.");
    const number = invoiceNumber(settings);
    if (row) await ctx.db.patch(row._id, { nextInvoiceNumber: settings.nextInvoiceNumber + 1 });
    else await ctx.db.insert("financeSettings", { companyId: ctx.companyId, taxableServiceIds: [], paymentTermsDays: settings.paymentTermsDays, allowPartialPayments: settings.allowPartialPayments, nextInvoiceNumber: settings.nextInvoiceNumber + 1, invoicePrefix: settings.invoicePrefix, revision: 0, updatedBy: ctx.member._id, updatedAt: now });
    await ctx.db.patch(invoice._id, { status: "open", number, publicId: newPublicId(), issuedAt: now, issuedBy: ctx.member._id, dueAt, revision: invoice.revision + 1, updatedAt: now });
    const after = await recompute(ctx, invoice._id);
    await recordEvent(ctx, { companyId: ctx.companyId, type: "invoice.issued", actor: byMember(ctx), subject: { table: "invoices", id: invoice._id }, data: { amountCents: after.totals.totalCents, number, depositCents: invoice.depositCents ?? null } });
    return { number, payLinksConfigured: payLinksConfigured() };
  },
});

/** Notes how the customer was given the pay link. Selestial does not send it itself yet, and does not claim to. */
export const markShared = ownerMutation({
  fullPlan: true,
  args: { invoiceId: v.id("invoices"), how: v.union(v.literal("link_copied"), v.literal("marked_sent")) },
  handler: async (ctx, args) => {
    requireFinance(ctx, "send");
    const invoice = await owned(ctx, args.invoiceId);
    if (invoice.status !== "open" && invoice.status !== "paid") throw userError("Only an issued invoice has a link to share.");
    // A copied link stays copied; "I sent it" is the stronger statement and replaces it.
    if (invoice.shared?.how === "marked_sent" || (invoice.shared && args.how === "link_copied")) return { already: true };
    await ctx.db.patch(invoice._id, { shared: { how: args.how, at: Date.now(), by: ctx.member._id }, updatedAt: Date.now() });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "invoice.shared", actor: byMember(ctx), subject: { table: "invoices", id: invoice._id }, data: { how: args.how } });
    return { already: false };
  },
});

/** After the visit, asks for the rest of an invoice that started with a deposit. */
export const requestBalance = ownerMutation({
  fullPlan: true,
  args: { invoiceId: v.id("invoices"), dueDate: v.union(v.string(), v.null()) },
  handler: async (ctx, args) => {
    requireFinance(ctx, "send");
    const invoice = await owned(ctx, args.invoiceId);
    if (invoice.protection) throw userError("The rest is a card hold's to collect, after the finished visit is reviewed. To ask for it another way, release the hold on this invoice first.");
    if (invoice.status !== "open" || !inDepositStage(invoice)) throw userError("This invoice isn't waiting to request its balance.");
    const now = Date.now();
    const tz = ctx.company.timezone;
    const settings = settingsOf(await settingsRow(ctx, ctx.companyId));
    const dueAt = args.dueDate ? endOfLocalDate(args.dueDate, tz) : dueAfterDays(now, await termsDaysFor(ctx, invoice, settings), tz);
    if (dueAt < startOfLocalDay(now, tz)) throw userError("The due date can't be in the past.");
    await ctx.db.patch(invoice._id, { balanceRequestedAt: now, dueAt, updatedAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "invoice.balance_requested", actor: byMember(ctx), subject: { table: "invoices", id: invoice._id }, data: { amountCents: invoice.totals.balanceCents } });
    return { ok: true };
  },
});

async function voidFacts(ctx: Ctx, invoice: Doc<"invoices">) {
  const rows = await invoiceRows(ctx, invoice);
  const netPaid = invoice.totals.paidCents - invoice.totals.refundedCents;
  const live = rows.payments.filter((p) => p.status === "processing" || p.status === "checking").length;
  return { invoice: invoice._id, status: invoice.status, total: invoice.totals.totalCents, netPaid, live, credited: invoice.totals.creditedCents };
}

export const voidPreview = booksQuery({
  args: { invoiceId: v.id("invoices") },
  handler: async (ctx, args) => {
    const invoice = await owned(ctx, args.invoiceId);
    // A draft nobody has seen can be thrown away by whoever may write one.
    requireFinance(ctx, invoice.status === "draft" ? "draft" : "edit");
    const facts = await voidFacts(ctx, invoice);
    const customer = await ctx.db.get(invoice.customerId);
    const blocked = facts.live > 0 ? "A payment on this invoice is still processing. Wait for it to finish." : facts.netPaid > 0 ? `The customer has paid ${dollars(facts.netPaid)} on this invoice. Refund it first, then void.` : null;
    return {
      blocked,
      lines: [`Void ${invoice.number ?? "this draft"} for ${customer?.name ?? "the customer"}.`, `${dollars(invoice.totals.totalCents)} will no longer be owed.`, "The pay link stops working. The invoice stays in the history with your reason."],
      bindsTo: await bindsTo("void_invoice", facts),
    };
  },
});

export const voidInvoice = booksMutation({
  fullPlan: true,
  args: { invoiceId: v.id("invoices"), reason: v.string(), bindsTo: v.string() },
  handler: async (ctx, args) => {
    const invoice = await owned(ctx, args.invoiceId);
    // A draft nobody has seen can be thrown away by whoever may write one.
    requireFinance(ctx, invoice.status === "draft" ? "draft" : "edit");
    if (invoice.status === "void") return { already: true };
    const facts = await voidFacts(ctx, invoice);
    await requireSame(args.bindsTo, "void_invoice", facts);
    if (facts.live > 0) throw userError("A payment on this invoice is still processing. Wait for it to finish.");
    if (facts.netPaid > 0) throw userError("Refund what was paid before voiding this invoice.");
    const reason = args.reason.trim();
    if (!reason) throw userError("Say why, so the history makes sense later.");
    if (reason.length > LIMITS.reason) throw userError("Keep the reason under 500 characters.");
    await ctx.db.patch(invoice._id, { status: "void", voided: { at: Date.now(), by: ctx.member._id, reason }, updatedAt: Date.now() });
    await cancelStartedPayments(ctx, invoice._id);
    // Nothing is owed on it any more, so nothing stays held on the customer's card for it.
    const hold = await holdForInvoice(ctx, invoice);
    if (hold) await look(ctx, hold._id, byMember(ctx));
    await releaseForInvoice(ctx, ctx.companyId, invoice._id);
    await recordEvent(ctx, { companyId: ctx.companyId, type: invoice.status === "draft" ? "invoice.discarded" : "invoice.voided", actor: byMember(ctx), subject: { table: "invoices", id: invoice._id }, data: { amountCents: invoice.totals.totalCents } });
    return { already: false };
  },
});

// ── Payments recorded by hand ────────────────────────────────────────────────────────────────────

/** The Owner records money they received outside Selestial. They confirm it arrived; it is never assumed. */
export const recordPayment = booksMutation({
  fullPlan: true,
  args: {
    invoiceId: v.id("invoices"),
    amountCents: v.number(),
    method: paymentMethodValidator,
    receivedOn: v.string(),
    reference: v.union(v.string(), v.null()),
    note: v.union(v.string(), v.null()),
    confirmedReceived: v.boolean(),
    clientKey: v.string(),
  },
  handler: async (ctx, args) => {
    requireFinance(ctx, "record");
    if (!args.confirmedReceived) throw userError("Confirm that you received this money.");
    if (!/^[\w-]{8,80}$/.test(args.clientKey)) throw userError("Reload the page and try again.");
    const repeat = await ctx.db
      .query("payments")
      .withIndex("by_company_clientKey", (q) => q.eq("companyId", ctx.companyId).eq("clientKey", args.clientKey))
      .unique();
    if (repeat) return { paymentId: repeat._id, repeated: true };
    const invoice = await owned(ctx, args.invoiceId);
    if (invoice.status !== "open") throw userError(invoice.status === "paid" ? "This invoice is already paid." : "Issue the invoice before recording a payment.");
    if (!MANUAL_METHODS.includes(args.method)) throw userError("Card and bank payments come through Stripe. Choose how you were paid.");
    if (!Number.isInteger(args.amountCents) || args.amountCents <= 0) throw userError("Enter the amount you received.");
    const owed = invoice.totals.balanceCents - invoice.totals.processingCents;
    if (args.amountCents > owed) throw userError(`That's more than the ${dollars(Math.max(0, owed))} still owed${invoice.totals.processingCents ? " (a card payment is processing)" : ""}.`);
    const tz = ctx.company.timezone;
    const receivedAt = endOfLocalDate(args.receivedOn, tz);
    const now = Date.now();
    if (receivedAt - DAY > now) throw userError("The date received can't be in the future.");
    const reference = args.reference?.trim() || undefined;
    const note = args.note?.trim() || undefined;
    if ((reference?.length ?? 0) > 80 || (note?.length ?? 0) > 500) throw userError("Keep the reference and note short.");
    // Placed at midday of the day received, so it counts in that day's totals, and never before the invoice it pays.
    const succeededAt = Math.max(invoice.issuedAt ?? 0, Math.min(now, startOfLocalDay(receivedAt, tz) + 12 * 3_600_000));
    const paymentId = await ctx.db.insert("payments", {
      companyId: ctx.companyId,
      invoiceId: invoice._id,
      customerId: invoice.customerId,
      amountCents: args.amountCents,
      method: args.method,
      source: "manual",
      status: "succeeded",
      clientKey: args.clientKey,
      manual: { receivedOn: args.receivedOn, reference, note, recordedBy: ctx.member._id },
      refundedCents: 0,
      succeededAt,
      createdAt: now,
      updatedAt: now,
    });
    const after = await recompute(ctx, invoice._id);
    await recordEvent(ctx, { companyId: ctx.companyId, type: "payment.recorded", actor: byMember(ctx), subject: { table: "payments", id: paymentId }, data: { amountCents: args.amountCents, method: args.method } });
    if (after.status === "paid") {
      await recordEvent(ctx, { companyId: ctx.companyId, type: "invoice.paid", actor: byMember(ctx), subject: { table: "invoices", id: invoice._id }, data: { amountCents: after.totals.totalCents } });
      await cancelStartedPayments(ctx, invoice._id);
    } else await closeOversizedPayments(ctx, invoice._id);
    await tellBooking(ctx, invoice, paymentId);
    return { paymentId, repeated: false };
  },
});

/** A customer left an online booking at its payment, and the company was paid another way: the booking follows that money too. */
async function tellBooking(ctx: MutationCtx, invoice: Doc<"invoices">, paymentId: Id<"payments">) {
  if (invoice.bookingSessionId && !invoice.jobId) await ctx.scheduler.runAfter(0, internal.bookingOps.recorded, { paymentId });
}

async function paymentVoidFacts(payment: Doc<"payments">) {
  return { payment: payment._id, status: payment.status, amount: payment.amountCents, refunded: payment.refundedCents, source: payment.source };
}

export const voidPaymentPreview = ownerQuery({
  args: { paymentId: v.id("payments") },
  handler: async (ctx, args) => {
    requireFinance(ctx, "edit");
    const payment = await owned(ctx, args.paymentId);
    const invoice = await owned(ctx, payment.invoiceId);
    const blocked = payment.source !== "manual" ? "Card and bank payments can't be voided. Refund them instead." : payment.status !== "succeeded" ? "This payment is already voided." : payment.refundedCents > 0 ? "Part of this payment was refunded, so it can't be voided." : null;
    return {
      blocked,
      lines: [`Void the ${dollars(payment.amountCents)} ${METHOD_WORDS[payment.method].toLowerCase()} payment on ${invoice.number}.`, `${invoice.number} will show ${dollars(invoice.totals.balanceCents + payment.amountCents)} owed again.`, "Use this only for a payment recorded by mistake. It stays in the history with your reason."],
      bindsTo: await bindsTo("void_payment", await paymentVoidFacts(payment)),
    };
  },
});

/** Corrects a payment recorded by mistake. It is kept, marked voided, with the reason. */
export const voidPayment = ownerMutation({
  fullPlan: true,
  args: { paymentId: v.id("payments"), reason: v.string(), bindsTo: v.string() },
  handler: async (ctx, args) => {
    requireFinance(ctx, "edit");
    const payment = await owned(ctx, args.paymentId);
    await requireSame(args.bindsTo, "void_payment", await paymentVoidFacts(payment));
    if (payment.source !== "manual") throw userError("Card and bank payments can't be voided. Refund them instead.");
    if (payment.status !== "succeeded") throw userError("This payment is already voided.");
    if (payment.refundedCents > 0) throw userError("Part of this payment was refunded, so it can't be voided.");
    const reason = args.reason.trim();
    if (!reason) throw userError("Say why, so the history makes sense later.");
    if (reason.length > LIMITS.reason) throw userError("Keep the reason under 500 characters.");
    await ctx.db.patch(payment._id, { status: "voided", voided: { at: Date.now(), by: ctx.member._id, reason }, updatedAt: Date.now() });
    await tellBooking(ctx, await recompute(ctx, payment.invoiceId), payment._id);
    await recordEvent(ctx, { companyId: ctx.companyId, type: "payment.voided", actor: byMember(ctx), subject: { table: "payments", id: payment._id }, data: { amountCents: payment.amountCents } });
    return { ok: true };
  },
});

// ── Credits ──────────────────────────────────────────────────────────────────────────────────────

async function creditFacts(invoice: Doc<"invoices">, amountCents: number) {
  return { invoice: invoice._id, amount: amountCents, balance: invoice.totals.balanceCents, processing: invoice.totals.processingCents, credited: invoice.totals.creditedCents, status: invoice.status };
}

export const creditPreview = ownerQuery({
  args: { invoiceId: v.id("invoices"), amountCents: v.number() },
  handler: async (ctx, args) => creditPlan(ctx, args),
});

/** What a credit will do, before the Owner confirms it. Revenue's preview, and Chat's and agents' approval card. */
export async function creditPlan(ctx: Ctx, args: { invoiceId: Id<"invoices">; amountCents: number }) {
    requireFinance(ctx, "edit");
    const invoice = await owned(ctx, args.invoiceId);
    const customer = await ctx.db.get(invoice.customerId);
    const room = invoice.totals.balanceCents - invoice.totals.processingCents;
    const blocked = invoice.status !== "open" ? "Credits apply to an issued invoice that still has a balance." : !Number.isInteger(args.amountCents) || args.amountCents <= 0 ? "Enter the amount to credit." : args.amountCents > room ? `A credit can be up to the ${dollars(Math.max(0, room))} still owed. To give money back, refund a payment.` : null;
    return {
      blocked,
      lines: [`${customer?.name ?? "The customer"} will owe ${dollars(args.amountCents)} less on ${invoice.number}.`, `New balance: ${dollars(invoice.totals.balanceCents - Math.max(0, args.amountCents))}.`, "No money moves. The credit and your reason are kept on the invoice."],
      bindsTo: await bindsTo("credit", await creditFacts(invoice, args.amountCents)),
    };
}

export const addCredit = ownerMutation({
  fullPlan: true,
  args: { invoiceId: v.id("invoices"), amountCents: v.number(), reason: v.string(), bindsTo: v.string() },
  handler: async (ctx, args) => applyCredit(ctx, args),
});

/** Adds a credit the Owner confirmed, bound to the preview they saw. */
export async function applyCredit(ctx: MutationCtx & MemberAccess, args: { invoiceId: Id<"invoices">; amountCents: number; reason: string; bindsTo: string }) {
    requireFinance(ctx, "edit");
    const invoice = await owned(ctx, args.invoiceId);
    await requireSame(args.bindsTo, "credit", await creditFacts(invoice, args.amountCents));
    if (invoice.status !== "open") throw userError("Credits apply to an issued invoice that still has a balance.");
    if (!Number.isInteger(args.amountCents) || args.amountCents <= 0) throw userError("Enter the amount to credit.");
    if (args.amountCents > invoice.totals.balanceCents - invoice.totals.processingCents) throw userError("A credit can't be more than what is still owed.");
    const reason = args.reason.trim();
    if (!reason) throw userError("Say why, so the customer's statement makes sense.");
    if (reason.length > LIMITS.reason) throw userError("Keep the reason under 500 characters.");
    const creditId = await ctx.db.insert("invoiceCredits", { companyId: ctx.companyId, invoiceId: invoice._id, customerId: invoice.customerId, amountCents: args.amountCents, reason, by: ctx.member._id, at: Date.now() });
    const after = await recompute(ctx, invoice._id);
    await recordEvent(ctx, { companyId: ctx.companyId, type: "credit.added", actor: byMember(ctx), subject: { table: "invoiceCredits", id: creditId }, data: { amountCents: args.amountCents } });
    if (after.status === "paid") await cancelStartedPayments(ctx, invoice._id);
    else await closeOversizedPayments(ctx, invoice._id);
    return { creditId };
}

export const reverseCredit = ownerMutation({
  fullPlan: true,
  args: { creditId: v.id("invoiceCredits"), reason: v.string() },
  handler: async (ctx, args) => {
    requireFinance(ctx, "edit");
    const credit = await owned(ctx, args.creditId);
    if (credit.reversed) return { already: true };
    if (credit.refundId) throw userError("This credit came with a refund, so it stays.");
    const invoice = await owned(ctx, credit.invoiceId);
    if (invoice.status === "void") throw userError("This invoice is void.");
    const reason = args.reason.trim();
    if (!reason) throw userError("Say why, so the history makes sense later.");
    await ctx.db.patch(credit._id, { reversed: { at: Date.now(), by: ctx.member._id, reason: reason.slice(0, LIMITS.reason) } });
    if (credit.customerCredit) await releaseForInvoice(ctx, ctx.companyId, invoice._id);
    await recompute(ctx, invoice._id);
    await recordEvent(ctx, { companyId: ctx.companyId, type: "credit.reversed", actor: byMember(ctx), subject: { table: "invoiceCredits", id: credit._id }, data: { amountCents: credit.amountCents } });
    return { already: false };
  },
});

// ── Refunds ──────────────────────────────────────────────────────────────────────────────────────

async function refundFacts(ctx: Ctx, payment: Doc<"payments">, amountCents: number, alsoCredit: boolean) {
  const refunds = await ctx.db
    .query("refunds")
    .withIndex("by_company_payment", (q) => q.eq("companyId", ctx.companyId).eq("paymentId", payment._id))
    .take(100);
  const inFlight = refunds.filter((r) => REFUND_IN_FLIGHT.includes(r.status)).reduce((s, r) => s + r.amountCents, 0);
  const invoice = (await ctx.db.get(payment.invoiceId))!;
  return { payment: payment._id, status: payment.status, amount: amountCents, refunded: payment.refundedCents, inFlight, alsoCredit, balance: invoice.totals.balanceCents, disputed: disputeStopsRefund(payment) !== null };
}

function refundRoom(payment: Doc<"payments">, inFlight: number): number {
  return payment.status === "succeeded" ? payment.amountCents - payment.refundedCents - inFlight : 0;
}

/** Exactly what a refund will do, before the Owner confirms it. */
export const refundPreview = ownerQuery({
  args: { paymentId: v.id("payments"), amountCents: v.number(), alsoCredit: v.boolean() },
  handler: async (ctx, args) => refundPlan(ctx, args),
});

/** Exactly what a refund will do, before the Owner confirms it. */
export async function refundPlan(ctx: Ctx, args: { paymentId: Id<"payments">; amountCents: number; alsoCredit: boolean }) {
    requireFinance(ctx, "issue_refunds");
    const payment = await owned(ctx, args.paymentId);
    const invoice = await owned(ctx, payment.invoiceId);
    const customer = await ctx.db.get(payment.customerId);
    const facts = await refundFacts(ctx, payment, args.amountCents, args.alsoCredit);
    const room = refundRoom(payment, facts.inFlight);
    const provider = payment.source === "stripe" ? "Stripe" : payment.source === "square" ? "Square" : null;
    const blocked =
      payment.status !== "succeeded"
        ? "Only a payment that was received can be refunded."
        : disputeStopsRefund(payment)
          ? disputeStopsRefund(payment)
          : payment.source === "square" && !payment.square?.paymentId
            ? "Selestial doesn't have Square's reference for this payment yet. Try again in a few minutes."
          : !Number.isInteger(args.amountCents) || args.amountCents <= 0
            ? "Enter the amount to refund."
            : args.amountCents > room
              ? `Up to ${dollars(Math.max(0, room))} of this payment can still be refunded.`
              : null;
    const owedAfter = invoice.totals.balanceCents + args.amountCents - (args.alsoCredit ? args.amountCents : 0);
    return {
      blocked,
      roomCents: Math.max(0, room),
      lines: [
        provider
          ? `${provider} returns ${dollars(args.amountCents)} to ${customer?.name ?? "the customer"}'s ${payment.stripe?.methodLabel ?? payment.square?.methodLabel ?? "card"}. ${provider === "Square" ? "Square usually finishes a card refund within a few days; it can take up to 14." : "It usually reaches them in 5 to 10 business days."}`
          : `You return ${dollars(args.amountCents)} to ${customer?.name ?? "the customer"} yourself. Selestial records that you did.`,
        args.alsoCredit ? `${invoice.number} is also credited ${dollars(args.amountCents)}, so they won't owe it again.` : `${invoice.number} will show ${dollars(Math.max(0, owedAfter))} owed after the refund.`,
        provider ? `${provider === "Square" ? "Square's" : "Stripe's"} fees on the original payment follow ${provider}'s own refund rules. A refund can't be undone.` : "No money moves through Selestial.",
      ],
      owedAfterCents: owedAfter,
      source: payment.source,
      bindsTo: await bindsTo("refund", facts),
    };
}

/**
 * Starts a refund the Owner confirmed. A card refund is sent to Stripe once, under one request key; if
 * Stripe's answer is unclear the refund is marked "checking" and the same request is asked again, never
 * a new one. A refund of money paid outside Stripe is recorded as already returned.
 */
export const requestRefund = ownerMutation({
  fullPlan: true,
  args: { paymentId: v.id("payments"), amountCents: v.number(), reason: v.string(), alsoCredit: v.boolean(), bindsTo: v.string(), clientKey: v.string(), confirmedReturned: v.optional(v.boolean()) },
  handler: async (ctx, args) => startRefund(ctx, args),
});

/** Starts a refund the Owner confirmed, bound to the preview they saw (see requestRefund). */
export async function startRefund(ctx: MutationCtx & MemberAccess, args: { paymentId: Id<"payments">; amountCents: number; reason: string; alsoCredit: boolean; bindsTo: string; clientKey: string; confirmedReturned?: boolean }) {
    requireFinance(ctx, "issue_refunds");
    if (!/^[\w-]{8,80}$/.test(args.clientKey)) throw userError("Reload the page and try again.");
    const repeat = await ctx.db
      .query("refunds")
      .withIndex("by_company_clientKey", (q) => q.eq("companyId", ctx.companyId).eq("clientKey", args.clientKey))
      .unique();
    if (repeat) return { refundId: repeat._id, repeated: true };
    const payment = await owned(ctx, args.paymentId);
    const facts = await refundFacts(ctx, payment, args.amountCents, args.alsoCredit);
    await requireSame(args.bindsTo, "refund", facts);
    if (payment.status !== "succeeded") throw userError("Only a payment that was received can be refunded.");
    const disputed = disputeStopsRefund(payment);
    if (disputed) throw userError(disputed);
    if (payment.source === "square" && !payment.square?.paymentId) throw userError("Selestial doesn't have Square's reference for this payment yet. Try again in a few minutes.");
    if (!Number.isInteger(args.amountCents) || args.amountCents <= 0 || args.amountCents > refundRoom(payment, facts.inFlight)) throw userError("That amount can't be refunded from this payment.");
    const reason = args.reason.trim();
    if (!reason) throw userError("Say why, so the customer's statement makes sense.");
    if (reason.length > LIMITS.reason) throw userError("Keep the reason under 500 characters.");
    if (payment.source === "manual" && !args.confirmedReturned) throw userError("Confirm that you returned this money to the customer.");
    const invoice = await owned(ctx, payment.invoiceId);
    if (args.alsoCredit && invoice.status === "void") throw userError("This invoice is void.");
    const now = Date.now();
    const manual = payment.source === "manual";
    const refundId = await ctx.db.insert("refunds", {
      companyId: ctx.companyId,
      paymentId: payment._id,
      invoiceId: payment.invoiceId,
      customerId: payment.customerId,
      amountCents: args.amountCents,
      reason,
      status: manual ? "recorded" : "sending",
      alsoCredit: args.alsoCredit,
      tries: 0,
      requestedBy: ctx.member._id,
      clientKey: args.clientKey,
      createdAt: now,
      updatedAt: now,
      settledAt: manual ? now : undefined,
    });
    await recordEvent(ctx, { companyId: ctx.companyId, type: manual ? "refund.recorded" : "refund.requested", actor: byMember(ctx), subject: { table: "refunds", id: refundId }, data: { amountCents: args.amountCents } });
    if (manual) {
      await ctx.db.patch(payment._id, { refundedCents: payment.refundedCents + args.amountCents, updatedAt: now });
      if (args.alsoCredit) await addRefundCredit(ctx, refundId);
      await recompute(ctx, payment.invoiceId);
    } else {
      await ctx.scheduler.runAfter(0, payment.source === "square" ? internal.financeSquarePay.sendRefund : internal.financeStripe.sendRefund, { refundId });
    }
    return { refundId, repeated: false };
}

/** The credit that goes with a refund the Owner chose to also take off what is owed. Written once the money is back. */
export async function addRefundCredit(ctx: MutationCtx, refundId: Id<"refunds">) {
  const refund = (await ctx.db.get(refundId))!;
  const existing = await ctx.db
    .query("invoiceCredits")
    .withIndex("by_company_invoice", (q) => q.eq("companyId", refund.companyId).eq("invoiceId", refund.invoiceId))
    .take(200);
  // A credit is the Owner's decision with their name on it; a refund made in Stripe has no member and never carries one.
  if (existing.some((c) => c.refundId === refund._id) || !refund.requestedBy) return;
  const creditId = await ctx.db.insert("invoiceCredits", { companyId: refund.companyId, invoiceId: refund.invoiceId, customerId: refund.customerId, amountCents: refund.amountCents, reason: refund.reason, refundId: refund._id, by: refund.requestedBy, at: Date.now() });
  await recordEvent(ctx, { companyId: refund.companyId, type: "credit.added", actor: { kind: "member", memberId: refund.requestedBy }, subject: { table: "invoiceCredits", id: creditId }, data: { amountCents: refund.amountCents } });
}
