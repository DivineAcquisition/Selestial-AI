/**
 * The billing workspace: the Owner manages Selestial billing without leaving Selestial. That means payment methods
 * (several, a default, removing unused ones), the business details Stripe prints on invoices, the invoice center (every
 * Stripe invoice with its lines, discounts, tax, refunds and Stripe's own PDF), and paying an open invoice, including
 * the bank's 3-D Secure step.
 *
 * Where the money is accounted for. Plans, credit packs and messaging funds are Autumn's purchases, billed on Selestial's
 * own Stripe account (never a Stripe Connect account: those belong to the cleaning companies). Nothing here creates a
 * charge of its own. "Pay an invoice" pays an invoice Autumn already made, so Autumn learns of the payment from Stripe
 * exactly as it would on Stripe's page, and the credits, balance or plan follow from Autumn's record (the billing sync).
 *
 * Trust. The browser names a payment method or an invoice by Stripe's id. Every one is read back from Stripe and must
 * belong to this company's Stripe customer before anything is done with it. The customer is the one Autumn's record
 * names, or one whose metadata names this company exactly (lib/billing/card.ts readCard).
 *
 *   overview / invoices / invoice / request   (Owner) what the workspace shows
 *   refresh, loadMoreInvoices, setDefault, removeMethod, saveDetails, payInvoice, authenticated   (Owner) requests
 *   run                                        does a request against Stripe and stores the answer
 */
import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type ActionCtx, type MutationCtx, type QueryCtx } from "./_generated/server";
import { accountFor, billingState, customerIdFor } from "./lib/billing/access";
import { getCustomer, type AutumnEnv } from "./lib/billing/autumn";
import { cardReadable, readCard } from "./lib/billing/card";
import { invoicePaymentState } from "./lib/billing/paymentState";
import { markPaymentProcessing } from "./lib/billing/provisional";
import { addressValidator, checkDetails, detailsOf, detailsValidator, invoicePaymentSecret, invoiceRow, invoiceValidator, methodRows, methodValidator, TAX_ID_TYPES, type InvoiceRow } from "./lib/billing/workspace";
import { ownerMutation, ownerQuery } from "./lib/builders";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import {
  createPlatformTaxId,
  deletePlatformTaxId,
  detachPlatformPaymentMethod,
  getPlatformBillingCustomer,
  getPlatformInvoiceForPayment,
  getPlatformPaymentMethod,
  listPlatformInvoices,
  listPlatformPaymentMethods,
  listPlatformSubscriptions,
  payPlatformInvoice,
  setPlatformDefaultCard,
  setPlatformSubscriptionCard,
  stripeConfig,
  updatePlatformBillingCustomer,
} from "./lib/finance/stripe";
import { envValidator } from "./lib/billing/schema";
import { allow } from "./lib/rateLimit";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const UNREACHABLE = "Stripe could not be reached. Nothing was changed. Try again in a few minutes.";
/** Stripe took the payment and is still settling it. Never called paid; never offered to pay again meanwhile. */
export const PROCESSING_WORDS = "Your bank is still confirming this payment. There’s no need to pay again: we’ll keep checking and update this on its own.";
/** Stripe's answer was lost: the payment may or may not have gone. Checked, never repeated. */
export const UNCONFIRMED_WORDS = "We couldn’t confirm this payment with Stripe yet. Don’t pay again: check its status first. You won’t be charged twice for this invoice.";
/** A request still pending after this long is shown as failed (or, for a payment, unconfirmed): its action never finished. */
const STALE_MS = 10 * MINUTE;
/** A processing or unconfirmed payment is asked about at Stripe this often at first, then less often (reconcilePayments). */
const CHECK_FIRST_MS = 15 * MINUTE;
const CHECK_MOST_MS = 6 * HOUR;
/** Payment states that may mean money moved: a second payment is never started while one of these stands. */
const UNSETTLED = ["pending", "needs_action", "processing", "unconfirmed"] as const;
const unsettled = (status: Doc<"billingRequests">["status"]) => (UNSETTLED as readonly string[]).includes(status);
const idOf = (value: unknown): string | null => (typeof value === "string" ? value : value && typeof value === "object" && typeof (value as { id?: unknown }).id === "string" ? (value as { id: string }).id : null);

type Kind = Doc<"billingRequests">["kind"];

// ── What the Owner sees ──────────────────────────────────────────────────────────────────────────

export const overview = ownerQuery({
  whileLocked: true,
  args: {},
  handler: async (ctx) => {
    const state = billingState();
    if (!state.connected) return { available: false as const, reason: "Billing isn’t connected yet." };
    if (!cardReadable(state.env)) return { available: false as const, reason: "Selestial's Stripe account isn't set up for this billing mode yet." };
    const profile = await profileFor(ctx, ctx.companyId, state.env);
    const open = await ctx.db
      .query("billingInvoices")
      .withIndex("by_company_env_created", (q) => q.eq("companyId", ctx.companyId).eq("env", state.env))
      .order("desc")
      .take(100);
    const outstanding = open.filter((row) => row.status === "open" && row.dueCents > 0).map(invoiceSummary);
    return {
      available: true as const,
      fetchedAt: profile?.fetchedAt ?? null,
      hasCustomer: !!profile?.stripeCustomerId,
      methods: profile?.methods ?? [],
      details: profile?.details ?? null,
      taxStatus: profile?.taxStatus ?? null,
      problem: profile?.problem ?? null,
      moreInvoices: profile?.moreInvoices ?? false,
      outstanding,
      locked: ctx.company.billingLockedAt !== undefined,
    };
  },
});

const invoiceSummary = (row: Doc<"billingInvoices">) => ({ invoiceId: row.invoiceId, number: row.number, createdAt: row.createdAt, status: row.status, label: row.label, currency: row.currency, totalCents: row.totalCents, dueCents: row.dueCents, refundedCents: row.refundedCents });

/** The invoice history, newest first: the rows read from Stripe so far. `loadMoreInvoices` reads further pages. */
export const invoices = ownerQuery({
  whileLocked: true,
  args: { limit: v.number() },
  handler: async (ctx, args) => {
    const state = billingState();
    if (!state.connected) return [];
    const rows = await ctx.db
      .query("billingInvoices")
      .withIndex("by_company_env_created", (q) => q.eq("companyId", ctx.companyId).eq("env", state.env))
      .order("desc")
      .take(Math.max(1, Math.min(200, Math.floor(args.limit))));
    return rows.map(invoiceSummary);
  },
});

/**
 * The whole invoice history, newest first, a page at a time. `invoices` stops at 200 rows; this has no ceiling, and its
 * cursor never skips or repeats invoices that share a date. Kept beside `invoices` so older tabs keep working.
 */
export const invoicePage = ownerQuery({
  whileLocked: true,
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    const state = billingState();
    if (!state.connected) return { page: [], isDone: true, continueCursor: "" };
    const numItems = Math.max(1, Math.min(100, Math.floor(args.paginationOpts.numItems)));
    const result = await ctx.db
      .query("billingInvoices")
      .withIndex("by_company_env_created", (q) => q.eq("companyId", ctx.companyId).eq("env", state.env))
      .order("desc")
      .paginate({ ...args.paginationOpts, numItems });
    return { page: result.page.map(invoiceSummary), isDone: result.isDone, continueCursor: result.continueCursor };
  },
});

/** One invoice for the detail drawer: its lines, discounts, tax, refunds, and Stripe's PDF and payment page. */
export const invoice = ownerQuery({
  whileLocked: true,
  args: { invoiceId: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("billingInvoices")
      .withIndex("by_invoice", (q) => q.eq("invoiceId", args.invoiceId.slice(0, 80)))
      .first();
    if (!row || row.companyId !== ctx.companyId) return null;
    const { _id, _creationTime, companyId, env, updatedAt, ...invoice } = row;
    void [_id, _creationTime, companyId, env, updatedAt];
    return invoice satisfies InvoiceRow;
  },
});

/** A request's state, and, while the bank asks the Owner to approve a payment, what Stripe.js needs to show it. */
export const request = ownerQuery({
  whileLocked: true,
  args: { requestId: v.id("billingRequests") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.requestId);
    if (!row || row.companyId !== ctx.companyId) return null;
    const stale = row.status === "pending" && Date.now() - row.updatedAt > STALE_MS;
    // A payment whose work never finished may still have reached Stripe: it is unconfirmed, never "failed".
    const payment = row.kind === "pay_invoice";
    return {
      kind: row.kind,
      status: stale ? (payment ? ("unconfirmed" as const) : ("failed" as const)) : row.status,
      problem: stale ? (payment ? UNCONFIRMED_WORDS : "This took too long to confirm. Check your invoices before trying again.") : (row.problem ?? null),
      clientSecret: row.status === "needs_action" ? (row.clientSecret ?? null) : null,
      publishableKey: row.status === "needs_action" ? (stripeConfig()?.publishableKey ?? null) : null,
      checkedAt: row.checkedAt ?? null,
    };
  },
});

// ── The Owner's requests ─────────────────────────────────────────────────────────────────────────

async function startRequest(ctx: MutationCtx & { companyId: Id<"companies">; member: Doc<"members"> }, kind: Kind, fields: Partial<Pick<Doc<"billingRequests">, "target" | "methodId" | "details">> = {}): Promise<Id<"billingRequests">> {
  const state = billingState();
  if (!state.connected) throw userError("Billing isn’t available yet.", "limit");
  if (!cardReadable(state.env)) throw userError("Selestial's Stripe account isn't set up for this yet.", "limit");
  const limit = kind === "refresh" || kind === "more_invoices" ? 12 : 10;
  if (!(await allow(ctx, `billing.workspace.${kind}:${ctx.companyId}`, limit, 10 * MINUTE))) throw userError("That is a lot of billing changes in a few minutes. Wait a moment and try again.", "limit");
  const now = Date.now();
  const requestId = await ctx.db.insert("billingRequests", { companyId: ctx.companyId, env: state.env, memberId: ctx.member._id, kind, status: "pending", ...fields, createdAt: now, updatedAt: now });
  if (kind !== "refresh" && kind !== "more_invoices") await recordEvent(ctx, { companyId: ctx.companyId, type: `billing.workspace_${kind}`, actor: byMember(ctx), subject: { table: "billingRequests", id: requestId }, data: { target: fields.target ?? null } });
  await ctx.scheduler.runAfter(0, internal.billingWorkspace.run, { requestId });
  return requestId;
}

const checkId = (value: string, prefix: string) => {
  if (!new RegExp(`^${prefix}_\\w{4,200}$`).test(value)) throw userError("That wasn't found. Refresh the page and try again.", "not_found");
  return value;
};

export const refresh = ownerMutation({ whileLocked: true, args: {}, handler: (ctx) => startRequest(ctx, "refresh") });

/**
 * Reads a company's billing from Stripe again because Stripe said something changed (a renewal that needs the
 * bank's approval, convex/billingLock.ts). Nobody asked, so no member is named; it is skipped when Stripe can't be read.
 */
export const refreshFor = internalMutation({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args) => {
    const state = billingState();
    if (!state.connected || !cardReadable(state.env)) return null;
    const now = Date.now();
    const requestId = await ctx.db.insert("billingRequests", { companyId: args.companyId, env: state.env, kind: "refresh", status: "pending", createdAt: now, updatedAt: now });
    await ctx.scheduler.runAfter(0, internal.billingWorkspace.run, { requestId });
    return requestId;
  },
});
export const loadMoreInvoices = ownerMutation({ whileLocked: true, args: {}, handler: (ctx) => startRequest(ctx, "more_invoices") });

export const setDefault = ownerMutation({
  whileLocked: true,
  args: { methodId: v.string() },
  handler: (ctx, args) => startRequest(ctx, "set_default", { target: checkId(args.methodId, "(pm|card|src|ba)") }),
});

export const removeMethod = ownerMutation({
  whileLocked: true,
  args: { methodId: v.string() },
  handler: (ctx, args) => startRequest(ctx, "remove_method", { target: checkId(args.methodId, "(pm|card|src|ba)") }),
});

export const saveDetails = ownerMutation({
  whileLocked: true,
  args: { name: v.string(), email: v.string(), address: addressValidator, language: v.optional(v.string()), reference: v.optional(v.string()), taxId: v.optional(v.object({ type: v.string(), value: v.string() })), removeTaxIds: v.array(v.string()) },
  handler: async (ctx, args) => {
    const checked = checkDetails(args);
    if (!checked.ok) throw userError(checked.problem);
    let taxId: { type: string; value: string } | undefined;
    if (args.taxId && args.taxId.value.trim()) {
      if (!(TAX_ID_TYPES as readonly string[]).includes(args.taxId.type)) throw userError("Choose the kind of tax ID.");
      taxId = { type: args.taxId.type, value: args.taxId.value.trim().slice(0, 40) };
    }
    const removeTaxIds = args.removeTaxIds.slice(0, 10).map((id) => checkId(id, "txi"));
    return startRequest(ctx, "save_details", { details: { ...checked.details, ...(taxId ? { taxId } : {}), removeTaxIds } });
  },
});

/** Pays an open Selestial invoice with a saved method (the default unless one is named). */
export const payInvoice = ownerMutation({
  whileLocked: true,
  args: { invoiceId: v.string(), methodId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const invoiceId = checkId(args.invoiceId, "in");
    // One payment at a time for an invoice: a second click returns the request already running. A payment that is
    // processing or unconfirmed (however old) is returned too: the Owner checks it, and is never offered to pay twice.
    const recent = await ctx.db
      .query("billingRequests")
      .withIndex("by_company_created", (q) => q.eq("companyId", ctx.companyId))
      .order("desc")
      .take(50);
    const running = recent.find((row) => row.kind === "pay_invoice" && row.target === invoiceId && unsettled(row.status) && (row.status === "processing" || row.status === "unconfirmed" || Date.now() - row.updatedAt < STALE_MS || Date.now() - row.createdAt < 30 * DAY));
    if (running) return running._id;
    return startRequest(ctx, "pay_invoice", { target: invoiceId, ...(args.methodId ? { methodId: checkId(args.methodId, "(pm|card|src|ba)") } : {}) });
  },
});

/**
 * "Check payment status" for a payment that is processing or unconfirmed (or whose work never finished). It reads
 * Stripe's invoice again and never starts a payment: the outcome is paid, still processing, waiting on the bank,
 * or not paid (and then paying is offered again).
 */
export const checkPayment = ownerMutation({
  whileLocked: true,
  args: { requestId: v.id("billingRequests") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.requestId);
    if (!row || row.companyId !== ctx.companyId || row.kind !== "pay_invoice") throw userError("That payment wasn't found.", "not_found");
    const stale = row.status === "pending" && Date.now() - row.updatedAt > STALE_MS;
    if (row.status !== "processing" && row.status !== "unconfirmed" && !stale) return null;
    if (!(await allow(ctx, `billing.workspace.check:${ctx.companyId}`, 12, 10 * MINUTE))) throw userError("Checked a moment ago. We keep checking on our own, too: this updates once Stripe answers.", "limit");
    // The status stays as the Owner sees it while Stripe is read; the check only ever reads.
    if (stale) await ctx.db.patch(row._id, { status: "unconfirmed", problem: UNCONFIRMED_WORDS, updatedAt: Date.now() });
    await ctx.scheduler.runAfter(0, internal.billingWorkspace.run, { requestId: row._id, check: true });
    return null;
  },
});

/** The browser finished the bank's approval step. Nothing is believed yet: Stripe's invoice is read again. */
export const authenticated = ownerMutation({
  whileLocked: true,
  args: { requestId: v.id("billingRequests") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.requestId);
    if (!row || row.companyId !== ctx.companyId || row.kind !== "pay_invoice") throw userError("That payment wasn't found.", "not_found");
    if (row.status !== "needs_action") return null;
    await ctx.db.patch(row._id, { status: "pending", clientSecret: undefined, updatedAt: Date.now() });
    await ctx.scheduler.runAfter(0, internal.billingWorkspace.run, { requestId: row._id, afterAuthentication: true });
    return null;
  },
});

// ── Internal ─────────────────────────────────────────────────────────────────────────────────────

async function profileFor(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, env: AutumnEnv) {
  return ctx.db
    .query("billingProfiles")
    .withIndex("by_company_env", (q) => q.eq("companyId", companyId).eq("env", env))
    .first();
}

export const context = internalQuery({
  args: { requestId: v.id("billingRequests") },
  handler: async (ctx, args) => {
    const request = await ctx.db.get(args.requestId);
    if (!request) return null;
    const account = await accountFor(ctx, request.companyId, request.env);
    const profile = await profileFor(ctx, request.companyId, request.env);
    return { request, stripeCustomerId: profile?.stripeCustomerId ?? account?.stripeCustomerId ?? null, hasPlan: !!account?.plan, invoiceCursor: profile?.invoiceCursor ?? null, taxIds: profile?.details?.taxIds.map((row) => row.id) ?? [] };
  },
});

const finishStatus = v.union(v.literal("needs_action"), v.literal("processing"), v.literal("unconfirmed"), v.literal("done"), v.literal("failed"));

export const finish = internalMutation({
  args: { requestId: v.id("billingRequests"), status: finishStatus, problem: v.optional(v.string()), clientSecret: v.optional(v.string()), intentId: v.optional(v.string()), checked: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.requestId);
    if (!row) return;
    const now = Date.now();
    // A check that finds nothing new records nothing new.
    const before = row.status;
    const waiting = args.status === "processing" || args.status === "unconfirmed";
    await ctx.db.patch(row._id, {
      status: args.status,
      problem: args.problem?.slice(0, 300),
      clientSecret: args.status === "needs_action" ? args.clientSecret : undefined,
      updatedAt: now,
      ...(waiting || args.checked ? { checkedAt: now, checks: (row.checks ?? 0) + 1 } : {}),
    });
    if (row.kind !== "pay_invoice") return;
    // A processing payment for an unpaid plan invoice opens a locked account provisionally (lib/billing/provisional.ts).
    if (args.status === "processing" && row.target) await markPaymentProcessing(ctx, { companyId: row.companyId, invoiceId: row.target, intentId: args.intentId ?? null, now });
    if (args.status !== "needs_action" && args.status !== before) await recordEvent(ctx, { companyId: row.companyId, type: `billing.invoice_payment_${args.status}`, actor: { kind: "system" }, subject: { table: "billingRequests", id: row._id }, data: { invoice: row.target ?? null } });
  },
});

/**
 * Every 15 minutes: payments that are processing or unconfirmed are asked about at Stripe again, soon at first and
 * then every few hours, until they settle. A payment whose work never finished becomes unconfirmed and is checked
 * the same way. Nothing here ever pays: it only reads (billingWorkspace.run with `check`).
 */
export const reconcilePayments = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    let scheduled = 0;
    const stuck = await ctx.db
      .query("billingRequests")
      .withIndex("by_status_updated", (q) => q.eq("status", "pending").lt("updatedAt", now - STALE_MS))
      .take(50);
    for (const row of stuck) {
      if (row.kind === "pay_invoice") {
        await ctx.db.patch(row._id, { status: "unconfirmed", problem: UNCONFIRMED_WORDS, updatedAt: now });
      } else {
        await ctx.db.patch(row._id, { status: "failed", problem: "This took too long to confirm. Check your invoices before trying again.", updatedAt: now });
      }
    }
    for (const status of ["processing", "unconfirmed"] as const) {
      const rows = await ctx.db
        .query("billingRequests")
        .withIndex("by_status_updated", (q) => q.eq("status", status).lt("updatedAt", now - CHECK_FIRST_MS))
        .take(100);
      for (const row of rows) {
        const due = Math.min(CHECK_MOST_MS, CHECK_FIRST_MS * 2 ** Math.min(10, row.checks ?? 0));
        if (now - (row.checkedAt ?? row.updatedAt) < due || scheduled >= 40) continue;
        await ctx.scheduler.runAfter(0, internal.billingWorkspace.run, { requestId: row._id, check: true });
        scheduled += 1;
      }
    }
    return { stuck: stuck.length, scheduled };
  },
});

export const storeProfile = internalMutation({
  args: {
    companyId: v.id("companies"),
    env: envValidator,
    stripeCustomerId: v.union(v.string(), v.null()),
    methods: v.optional(v.array(methodValidator)),
    details: v.optional(detailsValidator),
    taxStatus: v.optional(v.string()),
    problem: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const found = await profileFor(ctx, args.companyId, args.env);
    const fields = {
      ...(args.stripeCustomerId ? { stripeCustomerId: args.stripeCustomerId } : {}),
      ...(args.methods ? { methods: args.methods } : {}),
      ...(args.details ? { details: args.details } : {}),
      ...(args.taxStatus ? { taxStatus: args.taxStatus } : {}),
      problem: args.problem,
      ...(args.problem ? {} : { fetchedAt: now }),
      updatedAt: now,
    };
    if (found) await ctx.db.patch(found._id, fields);
    else await ctx.db.insert("billingProfiles", { companyId: args.companyId, env: args.env, methods: [], ...fields });
  },
});

export const storeInvoices = internalMutation({
  args: { companyId: v.id("companies"), env: envValidator, rows: v.array(invoiceValidator), cursor: v.union(v.string(), v.null()), more: v.boolean(), firstPage: v.boolean() },
  handler: async (ctx, args) => {
    const now = Date.now();
    for (const row of args.rows) {
      const found = await ctx.db
        .query("billingInvoices")
        .withIndex("by_invoice", (q) => q.eq("invoiceId", row.invoiceId))
        .first();
      // An invoice id names one company's invoice; one already stored for another company is never overwritten.
      if (found && found.companyId !== args.companyId) continue;
      if (found) await ctx.db.patch(found._id, { ...row, updatedAt: now });
      else await ctx.db.insert("billingInvoices", { companyId: args.companyId, env: args.env, ...row, updatedAt: now });
    }
    const profile = await profileFor(ctx, args.companyId, args.env);
    // The first page is read on every refresh: it keeps the cursor of the deepest page already read, unless there was none.
    const cursor = args.firstPage && profile?.invoiceCursor ? {} : { invoiceCursor: args.cursor ?? undefined, moreInvoices: args.more };
    if (profile) await ctx.db.patch(profile._id, { ...cursor, updatedAt: now });
    else await ctx.db.insert("billingProfiles", { companyId: args.companyId, env: args.env, methods: [], ...cursor, updatedAt: now });
  },
});

/** The company's Stripe customer, checked: Autumn's record names it, or its metadata names the company. */
async function customerOf(companyId: Id<"companies">, env: AutumnEnv, stored: string | null): Promise<{ kind: "ok"; id: string } | { kind: "none" } | { kind: "unknown" }> {
  const autumnId = customerIdFor(companyId);
  const autumn = await getCustomer(autumnId);
  const read = await readCard({ env, customerId: autumnId, stripeCustomerId: stored, autumnStripeId: autumn.kind === "ok" && typeof autumn.data.stripe_id === "string" ? autumn.data.stripe_id : null }, Date.now());
  if (read.kind === "unknown") return { kind: "unknown" };
  return read.stripeCustomerId ? { kind: "ok", id: read.stripeCustomerId } : { kind: "none" };
}

/** Whether a payment method is one of this customer's. */
async function ownsMethod(customerId: string, methodId: string): Promise<boolean | null> {
  const answer = await getPlatformPaymentMethod(methodId);
  if (answer.kind === "unavailable") return null;
  return answer.kind === "ok" && idOf(answer.data.customer) === customerId;
}

/** Reads the customer's methods and details, and the first page of invoices, and stores them. */
async function readProfile(ctx: ActionCtx, companyId: Id<"companies">, env: AutumnEnv, customerId: string, invoicesToo: boolean): Promise<boolean> {
  const customer = await getPlatformBillingCustomer(customerId);
  const methods = await listPlatformPaymentMethods(customerId);
  if (customer.kind !== "ok" || methods.kind !== "ok") {
    await ctx.runMutation(internal.billingWorkspace.storeProfile, { companyId, env, stripeCustomerId: customerId, problem: UNREACHABLE });
    return false;
  }
  const taxStatus = typeof customer.data.tax?.automatic_tax === "string" ? customer.data.tax.automatic_tax.slice(0, 40) : undefined;
  await ctx.runMutation(internal.billingWorkspace.storeProfile, { companyId, env, stripeCustomerId: customerId, methods: methodRows(methods.data.data ?? [], customer.data.invoice_settings?.default_payment_method), details: detailsOf(customer.data), ...(taxStatus ? { taxStatus } : {}) });
  if (invoicesToo) await readInvoices(ctx, companyId, env, customerId, null);
  return true;
}

async function readInvoices(ctx: ActionCtx, companyId: Id<"companies">, env: AutumnEnv, customerId: string, after: string | null): Promise<boolean> {
  const page = await listPlatformInvoices(customerId, after);
  if (page.kind !== "ok") return false;
  // Only this customer's invoices: Stripe filters by customer, and each one is checked again here.
  const raw = (page.data.data ?? []).filter((row) => idOf((row as { customer?: unknown }).customer) === customerId);
  const rows = raw.map(invoiceRow).filter((row): row is InvoiceRow => row !== null);
  const last = (page.data.data ?? []).at(-1) as { id?: string } | undefined;
  await ctx.runMutation(internal.billingWorkspace.storeInvoices, { companyId, env, rows, cursor: last?.id ?? null, more: !!page.data.has_more, firstPage: after === null });
  return true;
}

/** The PaymentIntent waiting on the Owner for an invoice, under either Stripe API version. */
async function paymentSecretFor(invoiceId: string) {
  for (const newer of [false, true]) {
    const answer = await getPlatformInvoiceForPayment(invoiceId, newer);
    if (answer.kind === "ok") {
      const secret = invoicePaymentSecret(answer.data);
      if (secret) return secret;
    }
  }
  return null;
}

/** The invoice with its PaymentIntent filled in, under whichever Stripe API version the account uses. */
async function invoiceWithPayment(invoiceId: string) {
  const answer = await getPlatformInvoiceForPayment(invoiceId, false);
  return answer.kind === "refused" ? getPlatformInvoiceForPayment(invoiceId, true) : answer;
}

export const run = internalAction({
  args: { requestId: v.id("billingRequests"), afterAuthentication: v.optional(v.boolean()), check: v.optional(v.boolean()) },
  handler: async (ctx, args): Promise<void> => {
    const found = await ctx.runQuery(internal.billingWorkspace.context, { requestId: args.requestId });
    if (!found) return;
    const { request } = found;
    // A status check reads a payment that is processing or unconfirmed as it stands; everything else runs once, from pending.
    const checkable = request.kind === "pay_invoice" && (request.status === "processing" || request.status === "unconfirmed" || request.status === "pending");
    if (args.check ? !checkable : request.status !== "pending") return;
    // Reading again after a payment may have started: an unanswered read is unconfirmed, never failed.
    const looking = Boolean(args.afterAuthentication || args.check);
    const end = async (status: "done" | "failed" | "needs_action" | "processing" | "unconfirmed", problem?: string, clientSecret?: string, intentId?: string | null): Promise<void> => {
      await ctx.runMutation(internal.billingWorkspace.finish, { requestId: request._id, status, ...(problem ? { problem } : {}), ...(clientSecret ? { clientSecret } : {}), ...(intentId ? { intentId } : {}), ...(looking ? { checked: true } : {}) });
    };
    const customer = await customerOf(request.companyId, request.env, found.stripeCustomerId);
    if (customer.kind === "unknown") return request.kind === "pay_invoice" && looking ? end("unconfirmed", UNCONFIRMED_WORDS) : end("failed", UNREACHABLE);
    if (customer.kind === "none") {
      await ctx.runMutation(internal.billingWorkspace.storeProfile, { companyId: request.companyId, env: request.env, stripeCustomerId: null, methods: [] });
      return end(request.kind === "refresh" ? "done" : "failed", request.kind === "refresh" ? undefined : "There is no billing account in Stripe yet. Add a payment method or buy a plan first.");
    }
    const cus = customer.id;
    const syncCard = () => ctx.runAction(internal.billing.syncCompany, { companyId: request.companyId });

    switch (request.kind) {
      case "refresh":
        return (await readProfile(ctx, request.companyId, request.env, cus, true)) ? end("done") : end("failed", UNREACHABLE);

      case "more_invoices":
        if (!found.invoiceCursor) return end("done");
        return (await readInvoices(ctx, request.companyId, request.env, cus, found.invoiceCursor)) ? end("done") : end("failed", UNREACHABLE);

      case "set_default": {
        const methodId = request.target!;
        const owns = await ownsMethod(cus, methodId);
        if (owns === null) return end("failed", UNREACHABLE);
        if (!owns) return end("failed", "That payment method isn't on this account.");
        const made = await setPlatformDefaultCard(cus, methodId);
        if (made.kind !== "ok") return end("failed", made.kind === "refused" ? made.message : UNREACHABLE);
        // A subscription that names its own card keeps charging that one unless it is moved too.
        const subs = await listPlatformSubscriptions(cus);
        if (subs.kind === "ok") {
          for (const sub of subs.data.data) {
            const current = idOf(sub.default_payment_method);
            if (current && current !== methodId && !["canceled", "incomplete_expired"].includes(sub.status)) await setPlatformSubscriptionCard(sub.id, methodId);
          }
        }
        await readProfile(ctx, request.companyId, request.env, cus, false);
        await syncCard();
        return end("done");
      }

      case "remove_method": {
        const methodId = request.target!;
        const owns = await ownsMethod(cus, methodId);
        if (owns === null) return end("failed", UNREACHABLE);
        if (!owns) return end("failed", "That payment method isn't on this account.");
        const customerNow = await getPlatformBillingCustomer(cus);
        const methods = await listPlatformPaymentMethods(cus);
        const subs = await listPlatformSubscriptions(cus);
        if (customerNow.kind !== "ok" || methods.kind !== "ok" || subs.kind !== "ok") return end("failed", UNREACHABLE);
        const live = subs.data.data.filter((sub) => !["canceled", "incomplete_expired"].includes(sub.status));
        const isDefault = idOf(customerNow.data.invoice_settings?.default_payment_method) === methodId;
        const count = (methods.data.data ?? []).length;
        // Safe removal: never the card the plan is charged to, and never leave a paid plan with nothing to charge.
        if (live.some((sub) => idOf(sub.default_payment_method) === methodId) || (isDefault && (live.length > 0 || found.hasPlan))) return end("failed", "This is the card your plan is charged to. Make another payment method the default first, then remove this one.");
        if (count <= 1 && (live.length > 0 || found.hasPlan)) return end("failed", "Your plan needs a payment method on file. Add another one before removing this.");
        const gone = await detachPlatformPaymentMethod(methodId);
        if (gone.kind !== "ok") return end("failed", gone.kind === "refused" ? gone.message : UNREACHABLE);
        await readProfile(ctx, request.companyId, request.env, cus, false);
        await syncCard();
        return end("done");
      }

      case "save_details": {
        const details = request.details!;
        const saved = await updatePlatformBillingCustomer(cus, { name: details.name, email: details.email, address: { line1: details.address.line1, line2: details.address.line2, city: details.address.city, state: details.address.state, postal_code: details.address.postalCode, country: details.address.country }, ...(details.language !== undefined ? { language: details.language } : {}), ...(details.reference !== undefined ? { reference: details.reference } : {}) });
        if (saved.kind !== "ok") return end("failed", saved.kind === "refused" ? saved.message : UNREACHABLE);
        const problems: string[] = [];
        // Only tax IDs already read from this customer can be removed.
        for (const taxId of details.removeTaxIds.filter((id) => found.taxIds.includes(id))) {
          const removed = await deletePlatformTaxId(cus, taxId);
          if (removed.kind !== "ok") problems.push("A tax ID couldn't be removed.");
        }
        if (details.taxId) {
          const added = await createPlatformTaxId(cus, details.taxId.type, details.taxId.value);
          if (added.kind !== "ok") problems.push(added.kind === "refused" ? `The tax ID wasn't saved: ${added.message}` : "The tax ID wasn't saved. Try again.");
        }
        await readProfile(ctx, request.companyId, request.env, cus, false);
        return problems.length ? end("failed", `Your billing details were saved. ${problems.join(" ")}`) : end("done");
      }

      case "pay_invoice": {
        const invoiceId = request.target!;
        const settle = async (): Promise<void> => {
          await readInvoices(ctx, request.companyId, request.env, cus, null);
          // A paid plan invoice can lift a lock; the plan, credits or balance follow from Autumn's record.
          await ctx.runAction(internal.billingLock.recheck, { companyId: request.companyId });
          await syncCard();
        };
        const current = await invoiceWithPayment(invoiceId);
        if (current.kind === "unavailable") return looking ? end("unconfirmed", UNCONFIRMED_WORDS) : end("failed", UNREACHABLE);
        if (current.kind !== "ok" || idOf(current.data.customer) !== cus) return end("failed", "That invoice isn't on this account.");
        const reading = invoicePaymentState(current.data);
        // Only an invoice Stripe itself calls paid is paid. Processing is its own state: never "paid", never paid twice.
        if (reading.state === "paid") {
          await settle();
          return end("done");
        }
        if (reading.state === "processing") {
          await settle();
          return end("processing", PROCESSING_WORDS, undefined, reading.paymentIntentId);
        }
        if (reading.state === "void") {
          await settle();
          return end("failed", "This invoice was canceled, so nothing is owed on it.");
        }
        if (reading.state === "requires_action" && reading.clientSecret && !args.afterAuthentication) {
          // The bank is already waiting on the Owner for this invoice: that step is shown again, nothing new is started.
          return end("needs_action", undefined, reading.clientSecret);
        }
        if (looking) {
          // Back from the bank, or a status check: nothing is under way and the invoice is unpaid.
          await settle();
          return end("failed", args.afterAuthentication ? "The bank didn't approve the payment, so nothing was charged. Try again, or use a different card." : "This payment didn't go through, so nothing was taken for it. You can pay the invoice again.");
        }
        if (reading.state !== "open" && reading.state !== "uncollectible") return end("failed", "This invoice can't be paid: it isn't open.");
        let methodId = request.methodId ?? null;
        if (methodId) {
          const owns = await ownsMethod(cus, methodId);
          if (owns === null) return end("failed", UNREACHABLE);
          if (!owns) return end("failed", "That payment method isn't on this account.");
        } else {
          const customerNow = await getPlatformBillingCustomer(cus);
          if (customerNow.kind !== "ok") return end("failed", UNREACHABLE);
          methodId = idOf(customerNow.data.invoice_settings?.default_payment_method);
          if (!methodId) {
            const methods = await listPlatformPaymentMethods(cus);
            methodId = methods.kind === "ok" ? idOf(methods.data.data?.[0]) : null;
          }
        }
        if (!methodId) return end("failed", "Add a payment method first, then pay the invoice.");
        // Keyed by this request: a retry after a lost answer is the same payment, never a second one.
        const paid = await payPlatformInvoice(invoiceId, methodId, `pay:${request._id}`);
        // Whatever Stripe answered, the invoice is read again: its own status decides, never the answer alone.
        const after = paid.kind === "ok" && paid.data.status === "paid" ? null : await invoiceWithPayment(invoiceId);
        const afterReading = after?.kind === "ok" ? invoicePaymentState(after.data) : null;
        if ((paid.kind === "ok" && paid.data.status === "paid") || afterReading?.state === "paid") {
          await settle();
          return end("done");
        }
        if (afterReading?.state === "processing") {
          await settle();
          return end("processing", PROCESSING_WORDS, undefined, afterReading.paymentIntentId);
        }
        if (paid.kind === "ok" || paid.kind === "unavailable") {
          // Stripe took the request but the outcome isn't readable yet, or the answer was lost: unconfirmed, then checked.
          if (afterReading?.state === "requires_action" && afterReading.clientSecret) return end("needs_action", undefined, afterReading.clientSecret);
          return end("unconfirmed", UNCONFIRMED_WORDS);
        }
        // The bank wants the Owner to approve it (3-D Secure): the browser shows the bank's step with Stripe.js.
        if (paid.code === "invoice_payment_intent_requires_action" || /authenticat|requires_action/i.test(paid.message)) {
          const secret = afterReading?.clientSecret ? { clientSecret: afterReading.clientSecret } : await paymentSecretFor(invoiceId);
          if (secret) return end("needs_action", undefined, secret.clientSecret);
        }
        await settle();
        return end("failed", paid.message || "The payment was declined. Nothing was charged.");
      }
    }
  },
});
