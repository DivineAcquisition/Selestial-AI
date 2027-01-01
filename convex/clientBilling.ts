/**
 * A client's billing, for the Billing tab on their profile. Read from Finance's own records (invoices,
 * payments, refunds, credits) under Finance's rule: the Owner only, checked here on every call, not by
 * hiding the tab. Amounts are kept apart by what they are: invoiced, collected, still processing,
 * overdue, owed but not yet due, credited, and an estimate from booked visits that is not an invoice.
 * No card or bank details are read: a payment is described by its kind only.
 */
import { badgeOf, type HoldTone } from "./lib/finance/holdRules";
import { factsOf, holdForInvoice } from "./lib/finance/holds";
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import { owned } from "./lib/access";
import { byMember, recordEvent } from "./lib/events";
import { giveCredit, usableCredits } from "./lib/booking/credit";
import { userError } from "./lib/errors";
import { areaBuilders, booksQuery } from "./lib/builders";
import { requireFinance } from "./lib/finance/authority";
import { amountRequested, invoiceState, keptCents, STATE_WORDS } from "./lib/finance/invoiceState";
import { invoiceRows, liveInvoiceForJob, paidByFee, REFUND_COUNTS } from "./lib/finance/ledger";
import { localDateKey, settingsOf, settingsRow } from "./lib/finance/settings";

/** Finance area (convex/lib/areas.ts): every company function here is refused to a member whose areas leave it out. */
const { ownerMutation } = areaBuilders("finance");

const DAY = 86_400_000;
const ESTIMATE_DAYS = 60;

const METHOD_WORDS: Record<Doc<"payments">["method"], string> = { card: "Card", bank_debit: "Bank debit", cash: "Cash", check: "Check", bank_transfer: "Bank transfer", zelle: "Zelle", venmo: "Venmo", other: "Other" };

export const summary = booksQuery({
  args: { customerId: v.id("customers") },
  handler: async (ctx, args) => {
    requireFinance(ctx, "read");
    const customer = await owned(ctx, args.customerId);
    const now = Date.now();
    const tz = ctx.company.timezone;
    const invoices = await ctx.db
      .query("invoices")
      .withIndex("by_company_customer", (q) => q.eq("companyId", ctx.companyId).eq("customerId", customer._id))
      .order("desc")
      .take(500);
    const issued = invoices.filter((i) => i.status !== "draft" && i.status !== "void");
    let collected = 0;
    let refunded = 0;
    const methods = new Set<string>();
    // Money received is money received, even on an invoice voided since (platform review P3-023: a card payment that
    // completed as the invoice was voided was left out).
    for (const invoice of invoices.filter((i) => i.status !== "draft")) {
      const rows = await invoiceRows(ctx, invoice);
      for (const p of rows.payments) {
        if (p.status !== "succeeded") continue;
        collected += keptCents(p);
        methods.add(METHOD_WORDS[p.method]);
      }
      for (const r of rows.refunds) if (REFUND_COUNTS.includes(r.status)) refunded += r.amountCents;
    }
    let overdue = 0;
    let due = 0;
    let processing = 0;
    let credited = 0;
    for (const invoice of issued) {
      credited += invoice.totals.creditedCents;
      if (invoice.status !== "open") continue;
      processing += invoice.totals.processingCents;
      const owed = Math.max(0, invoice.totals.balanceCents - invoice.totals.processingCents);
      if (invoiceState(invoice, now) === "overdue") overdue += owed;
      else due += owed;
    }
    // Booked visits carry the price they were booked at. Until invoiced, that is an estimate, not money owed.
    const jobs = await ctx.db
      .query("jobs")
      .withIndex("by_company_customer_start", (q) => q.eq("companyId", ctx.companyId).eq("customerId", customer._id).gte("startsAt", now - 90 * DAY))
      .take(300);
    let estimated = 0;
    let estimatedCount = 0;
    let unpriced = 0;
    let notInvoiced = 0;
    let notInvoicedCount = 0;
    for (const job of jobs) {
      // A correction visit is never billed: it is left out of what is owed and what is estimated.
      if (job.status === "cancelled" || job.skipped || job.recovery) continue;
      // Billed is what Finance says is billed: a live invoice of its own or a monthly invoice that lists it, never the
      // oldest one found, which can be void (platform review P3-026).
      // A fixed monthly fee pays for it: the fee's own invoice is what is owed.
      if ((await liveInvoiceForJob(ctx, job)) || (await paidByFee(ctx, job))) continue;
      if (job.status === "completed") {
        notInvoicedCount += 1;
        notInvoiced += job.priceCents ?? 0;
      } else if (job.startsAt >= now && job.startsAt < now + ESTIMATE_DAYS * DAY) {
        if (job.priceCents === undefined) unpriced += 1;
        else {
          estimated += job.priceCents;
          estimatedCount += 1;
        }
      }
    }
    const contacts = await ctx.db
      .query("clientContacts")
      .withIndex("by_company_customer", (q) => q.eq("companyId", ctx.companyId).eq("customerId", customer._id))
      .take(50);
    const billingContacts = contacts.filter((c) => c.status === "active" && c.roles.includes("billing")).map((c) => ({ name: c.name, email: c.email ?? null, phone: c.phone ?? null }));
    const settings = settingsOf(await settingsRow(ctx, ctx.companyId));
    const holds = new Map<Id<"invoices">, { label: string; tone: HoldTone; next: string }>();
    for (const i of invoices.slice(0, 25)) {
      const hold = i.status === "open" ? await holdForInvoice(ctx, i) : null;
      if (hold) holds.set(i._id, badgeOf(hold, (await factsOf(ctx, hold)).owedCents, hold.visitEndsAt, now));
    }
    return {
      amounts: {
        invoicedCents: issued.reduce((sum, i) => sum + i.totals.totalCents, 0),
        collectedCents: collected - refunded,
        refundedCents: refunded,
        processingCents: processing,
        overdueCents: overdue,
        dueCents: due,
        creditedCents: credited,
        estimatedCents: estimated,
        estimatedVisits: estimatedCount,
        unpricedVisits: unpriced,
        notInvoicedCents: notInvoiced,
        notInvoicedVisits: notInvoicedCount,
      },
      invoices: invoices.slice(0, 25).map((i) => {
        const state = invoiceState(i, now);
        return {
          id: i._id,
          number: i.number ?? null,
          state,
          stateWords: STATE_WORDS[state],
          issuedOn: i.issuedAt ? localDateKey(i.issuedAt, tz) : null,
          dueOn: i.dueAt ? localDateKey(i.dueAt, tz) : null,
          totalCents: i.totals.totalCents,
          balanceCents: i.status === "open" ? i.totals.balanceCents : 0,
          requestedCents: amountRequested(i),
          /** The hold on their card, by the same badge as every other screen. */
          hold: holds.get(i._id) ?? null,
        };
      }),
      drafts: invoices.filter((i) => i.status === "draft").length,
      methods: [...methods],
      billingContacts,
      billingEmail: customer.email ?? null,
      termsDays: settings.paymentTermsDays,
      today: localDateKey(now, tz),
      estimateDays: ESTIMATE_DAYS,
    };
  },
});

// ── Credit ─────────────────────────────────────────────────────────────────────────

const MOST_CREDIT = 5_000_00;

/** What this client can use on a booking, where it came from, and what each part was used on. */
export const credit = booksQuery({
  args: { customerId: v.id("customers") },
  handler: async (ctx, args) => {
    requireFinance(ctx, "read");
    const customer = await owned(ctx, args.customerId);
    const tz = ctx.company.timezone;
    const now = Date.now();
    const usable = await usableCredits(ctx, ctx.companyId, customer._id);
    const rows = await ctx.db
      .query("customerCredits")
      .withIndex("by_company_customer", (q) => q.eq("companyId", ctx.companyId).eq("customerId", customer._id))
      .order("desc")
      .take(100);
    const uses = await ctx.db
      .query("creditUses")
      .withIndex("by_company_customer", (q) => q.eq("companyId", ctx.companyId).eq("customerId", customer._id))
      .take(1000);
    return {
      availableCents: usable.reduce((sum, row) => sum + row.leftCents, 0),
      rows: rows.map((row) => {
        const of = uses.filter((use) => use.creditId === row._id);
        return {
          id: row._id,
          cents: row.cents,
          leftCents: usable.find((other) => other.credit._id === row._id)?.leftCents ?? 0,
          usedCents: of.filter((use) => use.status === "applied").reduce((sum, use) => sum + use.cents, 0),
          heldCents: of.filter((use) => use.status === "reserved" && use.reservedUntil > now).reduce((sum, use) => sum + use.cents, 0),
          reason: row.reason,
          from: row.source.kind,
          givenOn: localDateKey(row.createdAt, tz),
          expiresOn: row.expiresAt ? localDateKey(row.expiresAt, tz) : null,
          state: row.withdrawn ? ("withdrawn" as const) : row.expiresAt !== undefined && row.expiresAt <= now ? ("expired" as const) : ("open" as const),
        };
      }),
    };
  },
});

/** The Owner gives a client credit to use on a booking. No money moves and no invoice changes until they use it. */
export const addCredit = ownerMutation({
  fullPlan: true,
  args: { customerId: v.id("customers"), amountCents: v.number(), reason: v.string(), days: v.optional(v.number()) },
  handler: async (ctx, args) => {
    requireFinance(ctx, "edit");
    const customer = await owned(ctx, args.customerId);
    if (!Number.isInteger(args.amountCents) || args.amountCents <= 0 || args.amountCents > MOST_CREDIT) throw userError("Enter an amount up to $5,000.");
    const reason = args.reason.trim();
    if (!reason) throw userError("Say why, so the history makes sense later.");
    if (args.days !== undefined && (!Number.isInteger(args.days) || args.days < 1 || args.days > 1095)) throw userError("Credit can last from 1 to 1,095 days.");
    return { creditId: await giveCredit(ctx, { companyId: ctx.companyId, customerId: customer._id, cents: args.amountCents, reason: reason.slice(0, 200), source: { kind: "member", memberId: ctx.member._id }, ...(args.days ? { expiresAt: Date.now() + args.days * DAY } : {}), actor: byMember(ctx) }) };
  },
});

/** Takes back what is left of a credit. What was used, and what a booking being paid for has reserved, stays used. */
export const withdrawCredit = ownerMutation({
  fullPlan: true,
  args: { creditId: v.id("customerCredits") },
  handler: async (ctx, args) => {
    requireFinance(ctx, "edit");
    const row = await owned(ctx, args.creditId);
    if (row.withdrawn) return { already: true };
    await ctx.db.patch(row._id, { withdrawn: { at: Date.now(), by: ctx.member._id } });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "customer_credit.withdrawn", actor: byMember(ctx), subject: { table: "customers", id: row.customerId } });
    return { already: false };
  },
});
