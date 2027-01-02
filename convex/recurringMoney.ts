/**
 * Recurring clients' money, read from Revenue's own invoices and payments (docs/recurring/05-money.md). Revenue stays the one
 * place money is written: nothing here issues, charges, refunds or marks anything as paid. Only whoever has Revenue reaches it.
 */
import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { owned } from "./lib/access";
import { booksMutation, booksQuery, ownerMutation as anyOwnerMutation, type MemberAccess } from "./lib/builders";
import { nextMonth } from "./lib/booking/repeat";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { requireFinance } from "./lib/finance/authority";
import { cardOf } from "./lib/finance/holdAccount";
import { disputeState, invoiceState, keptCents, STATE_WORDS } from "./lib/finance/invoiceState";
import { invoiceRows, liveInvoiceForJob } from "./lib/finance/ledger";
import { authorizationFor, stop } from "./lib/finance/savedCard";
import { paidByBenefit, recount } from "./lib/recurring/benefits";
import { checkInvoice, type Difference } from "./lib/recurring/check";
import { recurringOn, requireControl } from "./lib/recurring/controls";
import { invoicesOf, markService, totalsOf } from "./lib/recurring/project";
import { loadPlan, termsOf } from "./lib/recurring/sources";
import { addDays } from "./lib/sales/cadence";
import { todayIn } from "./lib/sales/plans";
import { text } from "./lib/text";
import { startOfDate } from "./lib/time";

type Ctx = QueryCtx & MemberAccess;
const DAY = 86_400_000;
const BACK = ["succeeded", "recorded"];

/** What is owed, on its way and due, each on its own: they overlap, so they are never added to each other. */
export const summary = booksQuery({
  args: {},
  handler: async (ctx) => {
    requireFinance(ctx, "read");
    await requireControl(ctx, ctx.companyId, "visible");
    const today = todayIn(ctx.company.timezone);
    const open = await ctx.db
      .query("invoices")
      .withIndex("by_company_recurring_status", (q) => q.eq("companyId", ctx.companyId).eq("recurring.on", true).eq("status", "open"))
      .order("desc")
      .take(1500);
    const drafts = await ctx.db
      .query("invoices")
      .withIndex("by_company_recurring_status", (q) => q.eq("companyId", ctx.companyId).eq("recurring.on", true).eq("status", "draft"))
      .take(501);
    const now = Date.now();
    let owed = 0;
    let onItsWay = 0;
    let overdue = 0;
    for (const invoice of open) {
      const left = Math.max(0, invoice.totals.balanceCents - invoice.totals.processingCents);
      owed += left;
      onItsWay += invoice.totals.processingCents;
      if (invoiceState(invoice, now) === "overdue") overdue += left;
    }
    const failed = await ctx.db
      .query("recurringIssues")
      .withIndex("by_company_money_status", (q) => q.eq("companyId", ctx.companyId).eq("money", true).eq("status", "open"))
      .take(300);
    const sum = (code: string) => failed.filter((row) => row.code === code).reduce((total, row) => total + (row.facts?.cents ?? 0), 0);
    const due = await ctx.db
      .query("recurringPlanIndex")
      .withIndex("by_company_bills", (q) => q.eq("companyId", ctx.companyId).gte("billsOn", today).lte("billsOn", addDays(today, 30)))
      .take(2001);
    return {
      currency: "usd" as const,
      owedCents: owed,
      overdueCents: overdue,
      onItsWayCents: onItsWay,
      openInvoices: open.length,
      drafts: Math.min(drafts.length, 500),
      draftsMore: drafts.length > 500,
      failedCents: sum("payment_failed"),
      unknownCents: sum("payment_unknown"),
      recovery: failed.filter((row) => row.code === "payment_failed" || row.code === "payment_unknown").length,
      /** Monthly fees with a date in the next thirty days. An estimate: a pause or an end before then takes one away. */
      expectedCents: due.filter((row) => row.state !== "paused").reduce((total, row) => total + (row.cents ?? 0), 0),
      expected: Math.min(due.length, 2000),
      more: open.length === 1500 || due.length > 2000 || failed.length === 300,
    };
  },
});

// ── What came in, a day at a time ───────────────────────────────────────────────────────────────────

/** Each day's payments and refunds on recurring invoices, in the company's own day. Worked out from the rows, whole or not at all. */
export const workDay = internalMutation({
  args: { companyId: v.id("companies"), day: v.string() },
  handler: async (ctx, args) => {
    const company = await ctx.db.get(args.companyId);
    if (!recurringOn() || !company) return null;
    const from = startOfDate(args.day, company.timezone);
    const to = startOfDate(addDays(args.day, 1), company.timezone);
    const payments = await ctx.db
      .query("payments")
      .withIndex("by_company_succeeded", (q) => q.eq("companyId", args.companyId).gte("succeededAt", from).lt("succeededAt", to))
      .take(3001);
    const refunds = await ctx.db
      .query("refunds")
      .withIndex("by_company_settled", (q) => q.eq("companyId", args.companyId).gte("settledAt", from).lt("settledAt", to))
      .take(1501);
    const recurring = new Map<string, boolean>();
    const isOurs = async (id: Id<"invoices">) => {
      if (!recurring.has(id)) recurring.set(id, Boolean((await ctx.db.get(id))?.recurring));
      return recurring.get(id)!;
    };
    let collected = 0;
    let count = 0;
    for (const payment of payments) {
      if (payment.status !== "succeeded" || !(await isOurs(payment.invoiceId))) continue;
      collected += keptCents(payment);
      count += 1;
    }
    let refunded = 0;
    for (const refund of refunds) if (BACK.includes(refund.status) && (await isOurs(refund.invoiceId))) refunded += refund.amountCents;
    const row = await ctx.db
      .query("recurringMoneyDays")
      .withIndex("by_company_day", (q) => q.eq("companyId", args.companyId).eq("day", args.day))
      .unique();
    const next = { companyId: args.companyId, day: args.day, currency: "usd" as const, collectedCents: collected, refundedCents: refunded, payments: count, done: payments.length <= 3000 && refunds.length <= 1500, computedAt: Date.now() };
    if (row) await ctx.db.replace(row._id, next);
    else await ctx.db.insert("recurringMoneyDays", next);
    return null;
  },
});

/** Goes back over a year of days once, newest first, a few at a time. */
export const workBack = internalMutation({
  args: { companyId: v.id("companies"), through: v.string(), left: v.number() },
  handler: async (ctx, args) => {
    if (!recurringOn()) return null;
    for (let i = 0; i < Math.min(10, args.left); i += 1) await ctx.scheduler.runAfter(0, internal.recurringMoney.workDay, { companyId: args.companyId, day: addDays(args.through, -i) });
    if (args.left > 10) await ctx.scheduler.runAfter(200, internal.recurringMoney.workBack, { companyId: args.companyId, through: addDays(args.through, -10), left: args.left - 10 });
    return null;
  },
});

export const prepareMoney = booksMutation({
  args: {},
  handler: async (ctx) => {
    requireFinance(ctx, "read");
    await requireControl(ctx, ctx.companyId, "visible");
    const today = todayIn(ctx.company.timezone);
    const oldest = await ctx.db
      .query("recurringMoneyDays")
      .withIndex("by_company_day", (q) => q.eq("companyId", ctx.companyId))
      .first();
    if (oldest && oldest.day <= addDays(today, -700)) return { started: false };
    await ctx.scheduler.runAfter(0, internal.recurringMoney.workBack, { companyId: ctx.companyId, through: today, left: 735 });
    return { started: true };
  },
});

/** What came in and what is expected, in the same buckets, kept apart. A draft or an expectation is never counted as money received. */
export const series = booksQuery({
  args: { range: v.union(v.literal("30"), v.literal("90"), v.literal("365")) },
  handler: async (ctx, args) => {
    requireFinance(ctx, "read");
    await requireControl(ctx, ctx.companyId, "visible");
    const today = todayIn(ctx.company.timezone);
    const days = Number(args.range);
    const size = days === 30 ? 3 : days === 90 ? 7 : 0;
    const from = days === 365 ? `${addDays(`${today.slice(0, 7)}-01`, -335).slice(0, 7)}-01` : addDays(today, -(days - 1));
    const span = Math.round((Date.parse(today) - Date.parse(from)) / DAY) + 1;
    const rows = await ctx.db
      .query("recurringMoneyDays")
      .withIndex("by_company_day", (q) => q.eq("companyId", ctx.companyId).gte("day", addDays(from, -span)).lte("day", today))
      .take(800);
    const byDay = new Map(rows.map((row) => [row.day, row]));
    const sum = (a: string, b: string) => {
      let collected = 0;
      let refunded = 0;
      let known = true;
      for (let day = a; day <= b; day = addDays(day, 1)) {
        const row = byDay.get(day);
        if (!row?.done) known = false;
        collected += row?.collectedCents ?? 0;
        refunded += row?.refundedCents ?? 0;
      }
      return { collected, refunded, net: collected - refunded, known };
    };
    const buckets: { from: string; to: string }[] = [];
    if (size) for (let at = from; at <= today; at = addDays(at, size)) buckets.push({ from: at, to: [addDays(at, size - 1), today].sort()[0]! });
    else for (let at = from; at <= today; at = nextMonth(at, 1)) buckets.push({ from: at, to: [addDays(nextMonth(at, 1), -1), today].sort()[0]! });
    const totals = await totalsOf(ctx, ctx.companyId);
    const aDay = (totals.monthlyCents + totals.visitsMonthCents) / (365.25 / 12);
    const past = buckets.map((one) => ({ ...one, ...sum(one.from, one.to) }));
    const ahead = buckets.map((one, i) => {
      const length = Math.round((Date.parse(one.to) - Date.parse(one.from)) / DAY) + 1;
      const start = addDays(today, 1 + buckets.slice(0, i).reduce((total, row) => total + Math.round((Date.parse(row.to) - Date.parse(row.from)) / DAY) + 1, 0));
      return { from: start, to: addDays(start, length - 1), expectedCents: Math.round(aDay * length) };
    });
    const total = sum(from, today);
    const before = sum(addDays(from, -span), addDays(from, -1));
    return { currency: "usd" as const, from, to: today, past, ahead, total, before, expectedCents: ahead.reduce((all, row) => all + row.expectedCents, 0) };
  },
});

// ── The bills ───────────────────────────────────────────────────────────────────────────────────────

async function billView(ctx: Ctx, invoice: Doc<"invoices">, now: number) {
  const state = invoiceState(invoice, now);
  return {
    id: invoice._id,
    ref: invoice.recurring?.ref ?? null,
    customerId: invoice.customerId,
    client: (await ctx.db.get(invoice.customerId))?.name ?? "A client",
    number: invoice.number ?? null,
    what: invoice.lines[0]?.description ?? "An invoice",
    lines: invoice.lines.length,
    state,
    words: STATE_WORDS[state],
    totalCents: invoice.totals.totalCents,
    owedCents: Math.max(0, invoice.totals.balanceCents - invoice.totals.processingCents),
    onItsWayCents: invoice.totals.processingCents,
    creditedCents: invoice.totals.creditedCents,
    refundedCents: invoice.totals.refundedCents,
    dueAt: invoice.dueAt ?? null,
    issuedAt: invoice.issuedAt ?? null,
    paidAt: invoice.paidAt ?? null,
    createdAt: invoice.createdAt,
  };
}

export const BILL_TABS = ["drafts", "outstanding", "processing", "paid", "recovery", "adjustments"] as const;

export const bills = booksQuery({
  args: { paginationOpts: paginationOptsValidator, tab: v.union(...(BILL_TABS.map((tab) => v.literal(tab)) as [ReturnType<typeof v.literal<(typeof BILL_TABS)[number]>>, ReturnType<typeof v.literal<(typeof BILL_TABS)[number]>>])) },
  handler: async (ctx, args) => {
    requireFinance(ctx, "read");
    await requireControl(ctx, ctx.companyId, "visible");
    const now = Date.now();
    const opts = { ...args.paginationOpts, numItems: Math.min(args.paginationOpts.numItems, 50), maximumRowsRead: 1500 };
    if (args.tab === "recovery") {
      const page = await ctx.db
        .query("recurringIssues")
        .withIndex("by_company_money_status", (q) => q.eq("companyId", ctx.companyId).eq("money", true).eq("status", "open"))
        .filter((q) => q.or(q.eq(q.field("code"), "payment_failed"), q.eq(q.field("code"), "payment_unknown")))
        .paginate(opts);
      const found = await Promise.all(page.page.map((row) => (row.invoiceId ? ctx.db.get(row.invoiceId) : null)));
      return { ...page, page: await Promise.all(found.filter((row): row is Doc<"invoices"> => row !== null).map((row) => billView(ctx, row, now))) };
    }
    const status = args.tab === "drafts" ? "draft" : args.tab === "paid" ? "paid" : "open";
    const base = args.tab === "adjustments" ? ctx.db.query("invoices").withIndex("by_company_recurring_status", (q) => q.eq("companyId", ctx.companyId).eq("recurring.on", true)) : ctx.db.query("invoices").withIndex("by_company_recurring_status", (q) => q.eq("companyId", ctx.companyId).eq("recurring.on", true).eq("status", status));
    const page = await base
      .order("desc")
      .filter((q) =>
        args.tab === "processing"
          ? q.gt(q.field("totals.processingCents"), 0)
          : args.tab === "outstanding"
            ? q.gt(q.field("totals.balanceCents"), q.field("totals.processingCents"))
            : args.tab === "adjustments"
              ? q.or(q.gt(q.field("totals.creditedCents"), 0), q.gt(q.field("totals.refundedCents"), 0), q.eq(q.field("status"), "void"))
              : true,
      )
      .paginate(opts);
    return { ...page, page: await Promise.all(page.page.map((row) => billView(ctx, row, now))) };
  },
});

/** The next days plans bill by themselves. */
export const scheduled = booksQuery({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    requireFinance(ctx, "read");
    await requireControl(ctx, ctx.companyId, "visible");
    const page = await ctx.db
      .query("recurringPlanIndex")
      .withIndex("by_company_bills", (q) => q.eq("companyId", ctx.companyId).gt("billsOn", ""))
      .paginate({ ...args.paginationOpts, numItems: Math.min(args.paginationOpts.numItems, 50) });
    return { ...page, page: page.page.map((row) => ({ ref: row.ref, client: row.client, address: row.address, service: row.service, on: row.billsOn!, cents: row.cents, collect: row.collect, state: row.state })) };
  },
});

/** One invoice, with everything that was tried on it and what may be done now. */
export const bill = booksQuery({
  args: { invoiceId: v.id("invoices") },
  handler: async (ctx, args) => {
    requireFinance(ctx, "read");
    await requireControl(ctx, ctx.companyId, "visible");
    const invoice = await owned(ctx, args.invoiceId);
    const rows = await invoiceRows(ctx, invoice);
    const permission = await authorizationFor(ctx, invoice);
    // The bank was asked and hasn't said. Until it does, asking again or taking the money another way could take it twice.
    const asking = rows.payments.filter((p) => p.status === "processing" || p.status === "checking");
    const plan = invoice.recurring ? await loadPlan(ctx, ctx.companyId, invoice.recurring.ref) : null;
    const canAsk = invoice.status === "open" && !asking.length && invoice.totals.balanceCents > 0;
    return {
      ...(await billView(ctx, invoice, Date.now())),
      covers: invoice.lines.map((line) => ({ what: line.description, cents: line.amountCents })).slice(0, 60),
      taxCents: invoice.totals.taxCents,
      paidCents: invoice.totals.paidCents,
      plan: plan ? { ref: invoice.recurring!.ref, service: (await termsOf(ctx, plan, ctx.company)).service } : null,
      payments: rows.payments
        .slice()
        .sort((a, b) => b.createdAt - a.createdAt)
        .map((p) => ({ id: p._id, status: p.status, cents: p.amountCents, refundedCents: p.refundedCents, automatic: p.automatic ?? false, method: p.stripe?.methodLabel ?? p.square?.methodLabel ?? null, how: p.method, problem: p.problem ?? null, at: p.succeededAt ?? p.updatedAt, dispute: disputeState(p), /** Only money that arrived has a receipt. */ receipt: p.status === "succeeded" })),
      refunds: rows.refunds.map((r) => ({ id: r._id, status: r.status, cents: r.amountCents, at: r.settledAt ?? r.updatedAt })),
      permission: permission ? { words: permission.words, method: cardOf(permission).methodLabel ?? "The card they paid with", maxCents: permission.maxCents, grantedAt: permission.grantedAt } : null,
      waiting: asking.length > 0,
      can: { review: invoice.status === "draft", sendLink: canAsk, recordPayment: canAsk, updateCard: canAsk, askBank: asking.some((p) => p.source !== "manual"), stopCard: permission !== null },
    };
  },
});

/** Asks the provider what became of a payment. It only reads: the answer is recorded the way a notice from them would be. */
export const askBank = booksMutation({
  args: { paymentId: v.id("payments") },
  handler: async (ctx, args) => {
    requireFinance(ctx, "read");
    await requireControl(ctx, ctx.companyId, "visible");
    const payment = await owned(ctx, args.paymentId);
    if (payment.status !== "processing" && payment.status !== "checking") return { asked: false };
    if (payment.source === "stripe") await ctx.scheduler.runAfter(0, internal.financeStripe.syncPayment, { paymentId: payment._id });
    else if (payment.source === "square") await ctx.scheduler.runAfter(0, internal.financeSquarePay.syncPayment, { paymentId: payment._id });
    else return { asked: false };
    await recordEvent(ctx, { companyId: ctx.companyId, type: "recurring.bank_asked", actor: byMember(ctx), subject: { table: "payments", id: payment._id } });
    return { asked: true };
  },
});

/** One plan's money: how it is billed, the permission it has, what was billed and what came in over its whole life. */
export const forPlan = booksQuery({
  args: { ref: v.string() },
  handler: async (ctx, args) => {
    requireFinance(ctx, "read");
    await requireControl(ctx, ctx.companyId, "visible");
    const found = await loadPlan(ctx, ctx.companyId, args.ref);
    if (!found) throw userError("Not found.", "not_found");
    const terms = await termsOf(ctx, found, ctx.company);
    const now = Date.now();
    const invoices = await invoicesOf(ctx, terms, 60);
    let collected = 0;
    let refunded = 0;
    let credited = 0;
    for (const invoice of invoices) {
      if (invoice.status === "draft") continue;
      collected += invoice.totals.paidCents;
      refunded += invoice.totals.refundedCents;
      credited += invoice.totals.creditedCents;
    }
    const permissions =
      found.source === "service"
        ? await ctx.db
            .query("paymentAuthorizations")
            .withIndex("by_company_plan", (q) => q.eq("companyId", ctx.companyId).eq("scope.planId", found.plan._id))
            .take(20)
        : [];
    const permission = permissions.sort((a, b) => b.grantedAt - a.grantedAt)[0];
    return {
      basis: terms.basis,
      collect: terms.collect,
      cents: terms.cents,
      unit: terms.unit,
      billsOn: terms.billsOn,
      agreed: found.source === "service" ? (found.plan.billing?.words ?? null) : null,
      prices: found.source === "service" ? (found.plan.prices ?? []).map((row) => ({ from: row.from, visitCents: row.visitCents, monthCents: row.monthCents ?? null, agreed: row.agreed })) : [],
      permission: permission ? { status: permission.status, method: cardOf(permission).methodLabel ?? "The card they paid with", maxCents: permission.maxCents, words: permission.words, grantedAt: permission.grantedAt, stoppedAt: permission.stopped?.at ?? null } : null,
      life: { collectedCents: collected, refundedCents: refunded, creditedCents: credited, netCents: collected - refunded, partial: invoices.length >= 60 },
      invoices: await Promise.all(invoices.slice(0, 20).map((row) => billView(ctx, row, now))),
    };
  },
});

/** Takes back the permission to charge this plan's card. What is owed is still owed, and is asked for by link. */
export const stopCard = anyOwnerMutation({
  area: "finance",
  whileLocked: true,
  args: { ref: v.string() },
  handler: async (ctx, args) => {
    requireFinance(ctx, "edit");
    const found = await loadPlan(ctx, ctx.companyId, args.ref);
    if (found?.source !== "service") throw userError("This plan has no saved card.");
    const rows = await ctx.db
      .query("paymentAuthorizations")
      .withIndex("by_company_plan", (q) => q.eq("companyId", ctx.companyId).eq("scope.planId", found.plan._id))
      .take(20);
    const active = rows.filter((row) => row.status === "active");
    if (!active.length) throw userError("There is no permission to stop.");
    for (const row of active) await stop(ctx, row, ctx.member._id, byMember(ctx));
    await markService(ctx, found.plan);
    return { stopped: active.length };
  },
});

// ── Checking that it agrees ─────────────────────────────────────────────────────────────────────────

const CHECK_PAGE = 20;

async function sameWork(ctx: QueryCtx, invoice: Doc<"invoices">): Promise<{ id: string; number: string | null }[]> {
  const rows: Doc<"invoices">[] = [];
  const jobIds = invoice.coveredJobIds?.length ? invoice.coveredJobIds : invoice.jobId ? [invoice.jobId] : [];
  for (const jobId of jobIds.slice(0, 60)) {
    rows.push(...(await ctx.db.query("invoices").withIndex("by_company_job", (q) => q.eq("companyId", invoice.companyId).eq("jobId", jobId)).take(10)));
    const job = await ctx.db.get(jobId);
    const live = job ? await liveInvoiceForJob(ctx, job) : null;
    if (live) rows.push(live);
  }
  const month = invoice.servicePlan?.month?.from;
  if (month) rows.push(...(await ctx.db.query("invoices").withIndex("by_company_service_plan", (q) => q.eq("companyId", invoice.companyId).eq("servicePlan.planId", invoice.servicePlan!.planId)).take(200)).filter((row) => row.servicePlan?.month?.from === month));
  if (invoice.contractFee) rows.push(...(await ctx.db.query("invoices").withIndex("by_company_customer", (q) => q.eq("companyId", invoice.companyId).eq("customerId", invoice.customerId)).order("desc").take(200)).filter((row) => row.contractFee?.contractId === invoice.contractFee!.contractId && row.contractFee.period === invoice.contractFee!.period));
  return [...new Map(rows.filter((row) => row._id !== invoice._id && row.status !== "void").map((row) => [row._id as string, { id: row._id as string, number: row.number ?? null }])).values()];
}

async function settleDifferences(ctx: MutationCtx, invoice: Doc<"invoices">, found: Difference[], now: number): Promise<void> {
  const keys = new Set(found.map((one) => `${one.kind}|${one.kind === "billed_twice" ? one.about : `${invoice._id}|${one.about}`}`));
  for (const one of found) {
    const key = `${one.kind}|${one.kind === "billed_twice" ? one.about : `${invoice._id}|${one.about}`}`;
    const before = await ctx.db
      .query("moneyDifferences")
      .withIndex("by_company_key", (q) => q.eq("companyId", invoice.companyId).eq("key", key))
      .unique();
    const facts = { expectedCents: one.expectedCents, foundCents: one.foundCents, evidence: one.evidence, lastSeenAt: now };
    if (!before) await ctx.db.insert("moneyDifferences", { companyId: invoice.companyId, key, invoiceId: invoice._id, customerId: invoice.customerId, kind: one.kind, ...facts, status: "open", firstSeenAt: now });
    // Settled by a person with a reason, and still the same: it stays settled. Another amount is another question.
    else if (before.status === "open" || before.foundCents !== one.foundCents || before.expectedCents !== one.expectedCents) await ctx.db.patch(before._id, { ...facts, status: "open", resolution: undefined, settledAt: undefined });
  }
  for (const row of await ctx.db
    .query("moneyDifferences")
    .withIndex("by_invoice", (q) => q.eq("invoiceId", invoice._id).eq("status", "open"))
    .take(20))
    if (!keys.has(row.key)) await ctx.db.patch(row._id, { status: "settled", settledAt: now, resolution: "The records agree again." });
}

export async function startCheck(ctx: MutationCtx, companyId: Id<"companies">, trigger: Doc<"moneyChecks">["trigger"]): Promise<Id<"moneyChecks">> {
  const last = await ctx.db
    .query("moneyChecks")
    .withIndex("by_company_started", (q) => q.eq("companyId", companyId))
    .order("desc")
    .first();
  if (last?.state === "running" && Date.now() - last.updatedAt < 10 * 60_000) return last._id;
  const now = Date.now();
  const id = await ctx.db.insert("moneyChecks", { companyId, state: "running", checked: 0, different: 0, trigger, startedAt: now, updatedAt: now });
  await ctx.scheduler.runAfter(0, internal.recurringMoney.check, { checkId: id });
  return id;
}

/** Looks at the company's recurring invoices a page at a time. It reads money and writes only what it found. */
export const check = internalMutation({
  args: { checkId: v.id("moneyChecks") },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.checkId);
    if (!run || run.state !== "running") return null;
    const now = Date.now();
    const page = await ctx.db
      .query("invoices")
      .withIndex("by_company_recurring_status", (q) => q.eq("companyId", run.companyId).eq("recurring.on", true))
      .paginate({ cursor: run.cursor ?? null, numItems: CHECK_PAGE });
    let different = 0;
    for (const invoice of page.page) {
      const job = invoice.jobId ? await ctx.db.get(invoice.jobId) : null;
      const found = checkInvoice(invoice, await invoiceRows(ctx, invoice), { now, sameWork: await sameWork(ctx, invoice), byBenefit: job ? await paidByBenefit(ctx, job) : false });
      const lot = await lotOf(ctx, invoice);
      if (lot) found.push(...(await lotDifference(ctx, lot)));
      if (found.length) different += 1;
      await settleDifferences(ctx, invoice, found, now);
    }
    await ctx.db.patch(run._id, { checked: run.checked + page.page.length, different: run.different + different, updatedAt: now, ...(page.isDone ? { state: "done" as const, cursor: undefined } : { cursor: page.continueCursor }) });
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.recurringMoney.check, { checkId: run._id });
    return null;
  },
});

/** The membership month this invoice paid for, whose visits are added up again beside it. */
async function lotOf(ctx: QueryCtx, invoice: Doc<"invoices">): Promise<Doc<"membershipLots"> | null> {
  const month = invoice.servicePlan?.month?.from;
  const membership = month ? await ctx.db.query("memberships").withIndex("by_plan", (q) => q.eq("planId", invoice.servicePlan!.planId)).first() : null;
  return membership ? ctx.db.query("membershipLots").withIndex("by_membership_period", (q) => q.eq("membershipId", membership._id).eq("periodFrom", month!)).first() : null;
}
async function lotDifference(ctx: QueryCtx, lot: Doc<"membershipLots">): Promise<Difference[]> {
  const again = recount(await ctx.db.query("membershipEntries").withIndex("by_lot", (q) => q.eq("lotId", lot._id)).take(400));
  const keys = ["given", "reserved", "spent", "expired", "adjusted"] as const;
  return keys.some((key) => again[key] !== lot[key]) ? [{ kind: "benefits", about: lot._id, expectedCents: 0, foundCents: 0, evidence: `Entries say ${keys.map((key) => `${key} ${again[key]}`).join(", ")}; the month says ${keys.map((key) => `${key} ${lot[key]}`).join(", ")}.` }] : [];
}

/** Every night, for companies that have recurring plans. */
export const checkAll = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, args) => {
    if (!recurringOn()) return null;
    const page = await ctx.db.query("companies").paginate({ cursor: args.cursor ?? null, numItems: 50 });
    for (const company of page.page) {
      if (company.closingAt !== undefined || company.deletedAt !== undefined) continue;
      if (await ctx.db.query("recurringPlanIndex").withIndex("by_company_name", (q) => q.eq("companyId", company._id)).first()) await startCheck(ctx, company._id, "schedule");
    }
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.recurringMoney.checkAll, { cursor: page.continueCursor });
    return null;
  },
});

export const runCheck = booksMutation({
  args: {},
  handler: async (ctx) => {
    requireFinance(ctx, "read");
    await requireControl(ctx, ctx.companyId, "visible");
    return { checkId: await startCheck(ctx, ctx.companyId, "person") };
  },
});

export const checks = booksQuery({
  args: {},
  handler: async (ctx) => {
    requireFinance(ctx, "read");
    await requireControl(ctx, ctx.companyId, "visible");
    const last = await ctx.db
      .query("moneyChecks")
      .withIndex("by_company_started", (q) => q.eq("companyId", ctx.companyId))
      .order("desc")
      .first();
    const open = await ctx.db
      .query("moneyDifferences")
      .withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", "open"))
      .take(100);
    return {
      last: last ? { state: last.state, checked: last.checked, different: last.different, at: last.updatedAt } : null,
      open: await Promise.all(open.map(async (row) => ({ id: row._id, kind: row.kind, invoiceId: row.invoiceId, number: (await ctx.db.get(row.invoiceId))?.number ?? null, client: (await ctx.db.get(row.customerId))?.name ?? "A client", expectedCents: row.expectedCents, foundCents: row.foundCents, evidence: row.evidence, since: row.firstSeenAt }))),
    };
  },
});

/** The Owner found out what happened and says so. Nothing about the money changes here. */
export const settleDifference = anyOwnerMutation({
  area: "finance",
  args: { differenceId: v.id("moneyDifferences"), resolution: v.string() },
  handler: async (ctx, args) => {
    requireFinance(ctx, "edit");
    const row = await owned(ctx, args.differenceId);
    if (row.status !== "open") return null;
    if (row.kind === "unsettled") throw userError("This settles by itself once the bank answers. Ask the bank about the payment.");
    const resolution = text(args.resolution, "What you found", 500);
    await ctx.db.patch(row._id, { status: "settled", resolution, ownerId: ctx.member._id, settledAt: Date.now() });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "recurring.difference_settled", actor: byMember(ctx), subject: { table: "invoices", id: row.invoiceId }, data: { kind: row.kind, reason: resolution } });
    return null;
  },
});
