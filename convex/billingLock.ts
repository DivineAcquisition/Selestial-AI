/**
 * An unpaid Selestial plan: told after the first failed payment and after the third, locked on day 7, its
 * systems stopped 7 days later, never canceled by Selestial itself, and reinstated the moment it's paid. The
 * rules and their reasons are in convex/lib/billing/lock.ts; docs/billing/04-unpaid-plan.md explains it for people.
 *
 * What a lock does, and what it leaves alone:
 *  - The team can't open the workspace (convex/lib/builders.ts refuses company functions not marked
 *    `whileLocked`). The Owner sees what's owed and pays; everyone else is told who can.
 *  - Everything else keeps running: agents, integrations, booking pages, links and the records.
 *
 * What the stop adds, 7 days into the lock: every agent is paused through the company's own pause list (so
 * every place that honors a pause honors it), and the developer API and knowledge upkeep stop. The Owner's
 * earlier pause choices are kept and put back when it is paid. Customer-facing pages keep working. Nothing is
 * deleted.
 *
 * Stripe's signed invoice events say what happened (/webhooks/stripe-billing). The company is found from
 * the Autumn customer id Autumn puts on the invoice or on the Stripe customer, then checked against
 * Selestial's own billing record, so an event can only ever touch the company that record names.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx } from "./_generated/server";
import { billingState, customerIdFor } from "./lib/billing/access";
import { updateSubscription } from "./lib/billing/autumn";
import { COLLECTION_ATTEMPTS, customerHintOfCustomer, DUNNING_EVENTS, holdsLock, lockDueAt, PROCESSING_RECHECK_MS, stopDueFor, type InvoiceEvent } from "./lib/billing/lock";
import { invoicePaymentState } from "./lib/billing/paymentState";
import { markPaymentProcessing, paymentProcessingFailed } from "./lib/billing/provisional";
import { companyQuery, staffMutation, staffQuery } from "./lib/builders";
import { notFound, userError } from "./lib/errors";
import { recordEvent } from "./lib/events";
import { getPlatformCustomer, getPlatformInvoiceForPayment } from "./lib/finance/stripe";
import { notifyMembers } from "./lib/notify/route";
import { isOwner } from "./lib/roles";
import { AGENTS } from "./lib/statuses";
import { openPlanCancelledWork } from "./lib/texting/offboarding";
import { openNonPaymentDeletionRequest } from "./lib/trust/requests";

const eventValidator = v.object({
  eventId: v.string(),
  type: v.union(...DUNNING_EVENTS.map((type) => v.literal(type))),
  invoiceId: v.string(),
  stripeCustomerId: v.union(v.string(), v.null()),
  subscription: v.boolean(),
  attempts: v.number(),
  amountCents: v.number(),
  currency: v.string(),
  hostedUrl: v.union(v.string(), v.null()),
  nextAttemptAt: v.union(v.number(), v.null()),
  failure: v.union(v.string(), v.null()),
  customerHint: v.union(v.string(), v.null()),
  at: v.number(),
});

type Outcome = "applied" | "duplicate" | "ignored" | "unmatched";

/** How a failed plan payment that no company could be found for is kept in billingWebhooks. */
export const UNMATCHED_FAILURE = "stripe.invoice.payment_failed.unmatched";

// ── Receiving Stripe's events ────────────────────────────────────────────────────────────────────

/**
 * A verified Stripe invoice event. When the invoice itself doesn't say which company it's for, the Stripe
 * customer is read for Autumn's id and the event is applied with that. An event no company can be found
 * for is kept for Selestial staff (billingWebhooks) and changes nothing.
 */
export const received = internalAction({
  args: { event: eventValidator },
  handler: async (ctx, args): Promise<Outcome> => {
    const first: Outcome = await ctx.runMutation(internal.billingLock.apply, { event: args.event as InvoiceEvent, customerHint: args.event.customerHint });
    if (first !== "unmatched") return first;
    const customer = args.event.stripeCustomerId ? await getPlatformCustomer(args.event.stripeCustomerId) : null;
    const hint = customer?.kind === "ok" ? customerHintOfCustomer(customer.data) : null;
    if (hint) {
      const second: Outcome = await ctx.runMutation(internal.billingLock.apply, { event: args.event as InvoiceEvent, customerHint: hint });
      if (second !== "unmatched") return second;
    }
    await ctx.runMutation(internal.billingLock.unmatched, { event: args.event as InvoiceEvent });
    return "unmatched";
  },
});

export const unmatched = internalMutation({
  args: { event: eventValidator },
  handler: async (ctx, args) => {
    const state = billingState();
    if (!state.connected) return;
    const seen = await ctx.db
      .query("billingWebhooks")
      .withIndex("by_env_delivery", (q) => q.eq("env", state.env).eq("deliveryId", args.event.eventId))
      .first();
    // A failure nobody can be told about is the one that matters: it is kept where the billing check finds it
    // for staff (convex/lib/operations/detectors.ts). A paid or voided invoice for a stranger needs nothing.
    if (args.event.type !== "invoice.payment_failed") return;
    if (!seen) await ctx.db.insert("billingWebhooks", { env: state.env, deliveryId: args.event.eventId, type: UNMATCHED_FAILURE, customerId: args.event.stripeCustomerId ?? undefined, receivedAt: Date.now() });
    console.warn(`billingLock: no company for Stripe invoice ${args.event.invoiceId} (${args.event.type})`);
  },
});

export const apply = internalMutation({
  args: { event: eventValidator, customerHint: v.union(v.string(), v.null()) },
  handler: async (ctx, args): Promise<Outcome> => {
    const state = billingState();
    if (!state.connected) return "ignored";
    const event = args.event;
    if (!event.subscription) return "ignored";
    let row = await ctx.db
      .query("billingDunning")
      .withIndex("by_invoice", (q) => q.eq("invoiceId", event.invoiceId))
      .first();
    if (row?.events.includes(event.eventId)) return "duplicate";

    if (!row) {
      if (event.type === "invoice.marked_uncollectible") return "ignored";
      const account = args.customerHint
        ? await ctx.db
            .query("billingAccounts")
            .withIndex("by_env_customer", (q) => q.eq("env", state.env).eq("customerId", args.customerHint!))
            .first()
        : null;
      // The hint is only a pointer: the account must be Selestial's own record, under the id derived from its company.
      if (!account || account.customerId !== customerIdFor(account.companyId)) return "unmatched";
      const now = Date.now();
      if (event.type !== "invoice.payment_failed" && event.type !== "invoice.payment_action_required") {
        // Paid or voided before any failure was seen. Stripe's events can arrive out of order, so the invoice
        // is recorded as settled: a failure for it that arrives late finds this and locks nothing.
        await ctx.db.insert("billingDunning", {
          companyId: account.companyId,
          env: state.env,
          invoiceId: event.invoiceId,
          stripeCustomerId: event.stripeCustomerId ?? undefined,
          attempts: 0,
          amountCents: event.amountCents,
          currency: event.currency,
          hostedUrl: event.hostedUrl,
          firstFailedAt: event.at,
          lastFailedAt: event.at,
          nextAttemptAt: null,
          resolvedAt: now,
          resolution: event.type === "invoice.paid" ? "paid" : "voided",
          events: [event.eventId],
          updatedAt: now,
        });
        return "applied";
      }
      const id = await ctx.db.insert("billingDunning", {
        companyId: account.companyId,
        env: state.env,
        invoiceId: event.invoiceId,
        stripeCustomerId: event.stripeCustomerId ?? undefined,
        attempts: 0,
        amountCents: event.amountCents,
        currency: event.currency,
        hostedUrl: event.hostedUrl,
        firstFailedAt: event.at,
        lastFailedAt: event.at,
        nextAttemptAt: event.nextAttemptAt,
        events: [],
        updatedAt: now,
      });
      row = (await ctx.db.get(id))!;
    }

    await ctx.db.patch(row._id, { events: [...row.events, event.eventId].slice(-30), updatedAt: Date.now() });
    if (row.resolvedAt !== undefined) return "applied";

    if (event.type === "invoice.payment_failed") await failed(ctx, row, event);
    else if (event.type === "invoice.payment_action_required") await actionRequired(ctx, row, event);
    else if (event.type === "invoice.paid") await resolve(ctx, row._id, "paid");
    else if (event.type === "invoice.voided") await resolve(ctx, row._id, "voided");
    // marked_uncollectible: Stripe has stopped retrying. It's still owed, so the lock and the stop follow the calendar until paid.
    return "applied";
  },
});

/**
 * The bank wants the cardholder to approve this renewal (3-D Secure). Stripe can't finish it off-session, so the
 * Owner is told once and approves it in Plan & Usage › Billing, where the invoice is paid in-page with the bank's
 * check (convex/billingWorkspace.ts). It is still unpaid, so the usual countdown applies if nobody approves it.
 */
async function actionRequired(ctx: MutationCtx, row: Doc<"billingDunning">, event: InvoiceEvent) {
  if (row.actionRequiredAt !== undefined) return;
  await ctx.db.patch(row._id, { actionRequiredAt: event.at, amountCents: event.amountCents, currency: event.currency, hostedUrl: event.hostedUrl ?? row.hostedUrl, firstFailedAt: Math.min(row.firstFailedAt, event.at) });
  await recordEvent(ctx, { companyId: row.companyId, type: "billing.plan_payment_needs_authentication", actor: { kind: "system" }, subject: { table: "billingDunning", id: row._id }, data: { amountCents: event.amountCents } });
  if (row.lockedAt === undefined) await notifyMembers(ctx, { companyId: row.companyId, event: "plan_access", ref: row._id, key: "needs_authentication", facts: { kind: "needs_authentication" } });
  // The workspace's copy of the invoice is read again, so it shows under "Outstanding" with a way to approve it.
  await ctx.scheduler.runAfter(0, internal.billingWorkspace.refreshFor, { companyId: row.companyId });
}

async function failed(ctx: MutationCtx, row: Doc<"billingDunning">, event: InvoiceEvent) {
  // A bank payment that was processing has failed: the provisional unlock ends and the lock comes back. A failure
  // from before the payment started (an older event arriving late) leaves the processing payment alone.
  if (row.processingSince !== undefined && event.at >= row.processingSince) {
    await paymentProcessingFailed(ctx, row, Date.now());
    row = (await ctx.db.get(row._id))!;
  }
  // Events can arrive out of order: the count only ever goes up, and the newest failure's details win.
  const attempts = Math.max(row.attempts, event.attempts);
  const newer = event.at >= row.lastFailedAt;
  await ctx.db.patch(row._id, {
    attempts,
    ...(newer ? { lastFailedAt: event.at, nextAttemptAt: event.nextAttemptAt, amountCents: event.amountCents, currency: event.currency, hostedUrl: event.hostedUrl ?? row.hostedUrl, ...(event.failure ? { lastFailure: event.failure } : {}) } : {}),
    firstFailedAt: Math.min(row.firstFailedAt, event.at),
  });
  if (attempts > row.attempts) {
    await recordEvent(ctx, { companyId: row.companyId, type: "billing.plan_payment_failed", actor: { kind: "system" }, subject: { table: "billingDunning", id: row._id }, data: { attempt: attempts, amountCents: event.amountCents } });
  }
  const fresh = (await ctx.db.get(row._id))!;
  // A payment still processing waits: nothing locks on the strength of an older failure meanwhile.
  if (fresh.processingSince !== undefined) return;
  // A failure reported after the countdown already ran out (a late or replayed event) locks at once.
  if (Date.now() >= lockDueAt(fresh.firstFailedAt)) {
    await lock(ctx, fresh);
    return;
  }
  if (fresh.lockedAt !== undefined) return;
  // The last collection attempt failed: the Owner is told the day the account locks unless it is paid.
  if (attempts >= COLLECTION_ATTEMPTS && row.attempts < COLLECTION_ATTEMPTS) {
    await notifyMembers(ctx, { companyId: row.companyId, event: "plan_access", ref: row._id, key: "lock_soon", facts: { kind: "lock_soon" } });
  } else if (row.attempts === 0 && attempts > 0) {
    await notifyMembers(ctx, { companyId: row.companyId, event: "plan_access", ref: row._id, key: "first_failure", facts: { kind: "first_failure" } });
  }
}

/** Locks the workspace. Agents, integrations and customer-facing pages keep running until the stop. */
async function lock(ctx: MutationCtx, row: Doc<"billingDunning">) {
  if (row.lockedAt !== undefined || row.resolvedAt !== undefined || row.processingSince !== undefined) return;
  const company = await ctx.db.get(row.companyId);
  if (!company) return;
  const now = Date.now();
  await ctx.db.patch(row._id, { lockedAt: now, updatedAt: now });
  // Another unpaid invoice may already hold the lock; then this one only records that it's locked too.
  if (company.billingLockedAt === undefined) await ctx.db.patch(company._id, { billingLockedAt: now });
  await recordEvent(ctx, { companyId: company._id, type: "billing.account_locked", actor: { kind: "system" }, subject: { table: "billingDunning", id: row._id }, data: { attempts: row.attempts, amountCents: row.amountCents } });
  await notifyMembers(ctx, { companyId: company._id, event: "plan_access", ref: row._id, key: "locked", facts: { kind: "locked" } });
  // A second look, at Stripe itself: if the invoice is in fact paid (its "paid" event was lost or could not be
  // matched), the lock lifts straight away instead of waiting for someone to notice.
  await ctx.scheduler.runAfter(0, internal.billingLock.recheck, { companyId: company._id });
}

/**
 * A row locked before December 8, 2026: the old rule paused every agent at the lock and kept the Owner's own
 * choices on the row, without a stop date. Its systems are already stopped.
 */
function lockedUnderOldRule(row: Doc<"billingDunning">): boolean {
  return row.stoppedAt === undefined && row.lockedAt !== undefined && row.priorPausedAgents !== undefined;
}

/** 7 days into the lock: pauses every agent and stops integrations, keeping the Owner's own pause choices to put back. */
async function stop(ctx: MutationCtx, row: Doc<"billingDunning">) {
  if (row.stoppedAt !== undefined || row.lockedAt === undefined || row.resolvedAt !== undefined || row.processingSince !== undefined) return;
  const company = await ctx.db.get(row.companyId);
  if (!company) return;
  const now = Date.now();
  if (lockedUnderOldRule(row)) {
    // Its agents were paused at the lock and the Owner's choices are kept on the row: they are never overwritten
    // with "everything paused", and the Owner isn't told again. It is only marked stopped, so integrations and
    // the developer API stay off and paying puts back what the Owner had.
    await ctx.db.patch(row._id, { stoppedAt: row.lockedAt, updatedAt: now });
    if (company.billingStoppedAt === undefined) await ctx.db.patch(company._id, { billingStoppedAt: row.lockedAt });
    return;
  }
  const alreadyStopped = company.billingStoppedAt !== undefined;
  await ctx.db.patch(row._id, { stoppedAt: now, updatedAt: now, ...(alreadyStopped ? {} : { priorPausedAgents: company.pausedAgents }) });
  if (!alreadyStopped) await ctx.db.patch(company._id, { billingStoppedAt: now, pausedAgents: [...AGENTS] });
  await recordEvent(ctx, { companyId: company._id, type: "billing.systems_stopped", actor: { kind: "system" }, subject: { table: "billingDunning", id: row._id }, data: { amountCents: row.amountCents } });
  await notifyMembers(ctx, { companyId: company._id, event: "plan_access", ref: row._id, key: "stopped", facts: { kind: "stopped" } });
}

type Resolution = NonNullable<Doc<"billingDunning">["resolution"]>;

/** The invoice is no longer owed (paid, voided, lifted by Selestial): the lock and any stop end. */
async function resolve(ctx: MutationCtx, rowId: Id<"billingDunning">, resolution: Resolution, note?: string) {
  const row = await ctx.db.get(rowId);
  if (!row || row.resolvedAt !== undefined) return;
  const now = Date.now();
  await ctx.db.patch(row._id, { resolvedAt: now, resolution, updatedAt: now });
  const company = await ctx.db.get(row.companyId);
  if (!company) return;
  // The lock (and the stop) stays while any other unpaid invoice for this company holds one too.
  const others = (
    await ctx.db
      .query("billingDunning")
      .withIndex("by_company_resolved", (q) => q.eq("companyId", company._id).eq("resolvedAt", undefined))
      .take(20)
  ).filter((other) => other._id !== row._id);
  const patch: Partial<Doc<"companies">> = {};
  // Rows from before December 8, 2026 paused the agents at the lock: those count as stopped too.
  const stopped = (other: Doc<"billingDunning">) => other.stoppedAt !== undefined || (other.lockedAt !== undefined && other.priorPausedAgents !== undefined);
  const systemsWereStopped = company.billingStoppedAt !== undefined || (company.billingLockedAt !== undefined && row.priorPausedAgents !== undefined);
  if (systemsWereStopped && !others.some(stopped)) {
    const holder = row.priorPausedAgents ? row : await priorHolder(ctx, company._id);
    const prior = (holder?.priorPausedAgents ?? []).filter((agent): agent is (typeof AGENTS)[number] => (AGENTS as readonly string[]).includes(agent));
    patch.billingStoppedAt = undefined;
    // During a restore lock-down agents stay paused until it is released; the release then restores what the
    // billing stop would have (platform review P4-059: paying during it turned the agents back on).
    const lockdown = await openLockdownRow(ctx, company._id);
    if (lockdown) await ctx.db.patch(lockdown._id, { priorPausedAgents: prior });
    else patch.pausedAgents = prior;
  }
  const stillHeld = others.some(holdsLock);
  // A row opened provisionally while its payment processed was locked too: its settling reinstates the account.
  const reopened = !stillHeld && (company.billingLockedAt !== undefined || (row.lockedAt !== undefined && row.processingSince !== undefined));
  if (reopened && company.billingLockedAt !== undefined) patch.billingLockedAt = undefined;
  if (Object.keys(patch).length > 0) await ctx.db.patch(company._id, patch);
  if (reopened) {
    await recordEvent(ctx, { companyId: company._id, type: "billing.account_reinstated", actor: { kind: "system" }, subject: { table: "billingDunning", id: row._id }, data: { resolution, ...(note ? { note } : {}) } });
    if (resolution === "paid" || resolution === "voided" || resolution === "lifted") {
      await notifyMembers(ctx, { companyId: company._id, event: "plan_access", ref: row._id, key: "reinstated", facts: { kind: "reinstated" } });
    }
  }
  // The plan's state (past due, active) is read back from Autumn rather than assumed.
  await ctx.scheduler.runAfter(0, internal.billing.syncCompany, { companyId: company._id });
}

/** The locked invoice that kept the Owner's pause choices, when the one being resolved joined the lock later. */
async function priorHolder(ctx: MutationCtx, companyId: Id<"companies">) {
  const rows = await ctx.db
    .query("billingDunning")
    .withIndex("by_company_resolved", (q) => q.eq("companyId", companyId))
    .order("desc")
    .take(20);
  return rows.find((row) => row.priorPausedAgents !== undefined) ?? null;
}

// ── Asking Stripe directly ───────────────────────────────────────────────────────────────────────

export const unpaidFor = internalQuery({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("billingDunning")
      .withIndex("by_company_resolved", (q) => q.eq("companyId", args.companyId).eq("resolvedAt", undefined))
      .take(5);
    return rows.map((row) => ({ rowId: row._id, invoiceId: row.invoiceId, stripeCustomerId: row.stripeCustomerId ?? null, processing: row.processingSince !== undefined }));
  },
});

/**
 * Reads each unpaid plan invoice of a company from Stripe and ends its lock when Stripe itself says the
 * invoice is paid or voided. Run when an account locks and when the Owner says they've paid. What the
 * browser says is never the reason: only Stripe's own record of the invoice Selestial already holds is.
 */
export const recheck = internalAction({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args): Promise<void> => {
    const rows = await ctx.runQuery(internal.billingLock.unpaidFor, { companyId: args.companyId });
    for (const row of rows) {
      // The invoice with its payment filled in, under whichever API version the account uses.
      let answer = await getPlatformInvoiceForPayment(row.invoiceId, false);
      if (answer.kind === "refused") answer = await getPlatformInvoiceForPayment(row.invoiceId, true);
      if (answer.kind !== "ok" || answer.data.id !== row.invoiceId) continue;
      const customer = typeof answer.data.customer === "string" ? answer.data.customer : (answer.data.customer?.id ?? null);
      // The invoice must still belong to the Stripe customer the failure named.
      if (row.stripeCustomerId && customer !== row.stripeCustomerId) continue;
      const reading = invoicePaymentState(answer.data);
      if (reading.state === "paid" || reading.state === "void") {
        await ctx.runMutation(internal.billingLock.settled, { rowId: row.rowId, resolution: reading.state === "paid" ? "paid" : "voided" });
      } else if (reading.state === "processing") {
        // Paid on Stripe's own page by bank debit, or still settling: processing, never paid.
        await ctx.runMutation(internal.billingLock.processingSeen, { rowId: row.rowId, intentId: reading.paymentIntentId });
      } else if (row.processing && (reading.state === "open" || reading.state === "uncollectible")) {
        // It was processing and nothing is under way now: the bank failed it (its failure event may be late or lost).
        await ctx.runMutation(internal.billingLock.processingEnded, { rowId: row.rowId });
      }
    }
  },
});

export const processingSeen = internalMutation({
  args: { rowId: v.id("billingDunning"), intentId: v.union(v.string(), v.null()) },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.rowId);
    if (!row) return;
    await markPaymentProcessing(ctx, { companyId: row.companyId, invoiceId: row.invoiceId, intentId: args.intentId, now: Date.now() });
  },
});

export const processingEnded = internalMutation({
  args: { rowId: v.id("billingDunning") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.rowId);
    if (!row) return;
    await paymentProcessingFailed(ctx, row, Date.now());
  },
});

export const settled = internalMutation({
  args: { rowId: v.id("billingDunning"), resolution: v.union(v.literal("paid"), v.literal("voided")) },
  handler: async (ctx, args) => {
    await resolve(ctx, args.rowId, args.resolution, "Read from Stripe's record of the invoice.");
  },
});

// ── Day 7 and day 14 ─────────────────────────────────────────────────────────────────────────────

/**
 * Hourly: locks an account whose invoice is still unpaid 7 days after the first failed payment, and stops the
 * systems of one locked for 7 days. Selestial never cancels an unpaid plan by itself; staff decide. So an account nobody
 * pays for stays locked, and in the list, for good: both lists are read to the end, a page at a time.
 */
export const sweep = internalMutation({
  args: { list: v.optional(v.union(v.literal("failing"), v.literal("locked"))), cursor: v.optional(v.string()) },
  handler: async (ctx, args): Promise<void> => {
    const now = Date.now();
    const list = args.list ?? "failing";
    const page = await ctx.db
      .query("billingDunning")
      .withIndex("by_resolved_locked", (q) => (list === "failing" ? q.eq("resolvedAt", undefined).eq("lockedAt", undefined) : q.eq("resolvedAt", undefined).gt("lockedAt", 0)))
      .paginate({ cursor: args.cursor ?? null, numItems: 200 });
    for (const row of page.page) {
      if (row.processingSince !== undefined) continue;
      if (list === "failing") {
        if (row.attempts > 0 && now >= lockDueAt(row.firstFailedAt)) await lock(ctx, row);
      }
      // A row locked under the old rule is marked stopped at once: its agents were already paused at the lock.
      else if (row.stoppedAt === undefined && (lockedUnderOldRule(row) || now >= stopDueFor(row)!)) await stop(ctx, row);
    }
    // A payment still processing is asked about at Stripe every few hours, in case its outcome event was lost.
    const recheckFor = new Set<Id<"companies">>();
    for (const row of page.page) if (row.processingSince !== undefined && now - (row.processingCheckedAt ?? row.processingSince) >= PROCESSING_RECHECK_MS) recheckFor.add(row.companyId);
    for (const companyId of recheckFor) await ctx.scheduler.runAfter(0, internal.billingLock.recheck, { companyId });
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.billingLock.sweep, { list, cursor: page.continueCursor });
    else if (list === "failing") await ctx.scheduler.runAfter(0, internal.billingLock.sweep, { list: "locked" });
  },
});

// ── Canceling an unpaid plan: a staff decision, never automatic ──────────────────────────────────

const SETTLING = "Their bank payment is still settling, so the plan can't be canceled now. If the bank returns it, the account locks again and you can cancel then.";

/**
 * Staff with billing adjustments cancel a locked, unpaid plan, saying why. Selestial never does this by itself
 * (the Owner's rule of December 8, 2026); when staff do, the company is told, a texting number still set up
 * becomes a staff work item, and the Privacy Notice's 90-day deletion clock starts. Nothing is deleted.
 */
export const cancelForNonPayment = staffMutation({
  capability: "billing.adjust",
  args: { id: v.id("billingDunning"), note: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.id);
    if (!row) notFound();
    if (row.resolvedAt !== undefined || row.lockedAt === undefined) throw userError("Only a locked plan that is still unpaid can be canceled here.");
    if (row.processingSince !== undefined) throw userError(SETTLING);
    const note = args.note.trim();
    if (note.length < 10) throw userError("Say why, so the next person can tell what happened.");
    await ctx.db.patch(row._id, { cancelTriedAt: Date.now(), cancelProblem: undefined, updatedAt: Date.now() });
    await recordEvent(ctx, { companyId: row.companyId, type: "billing.unpaid_cancel_requested", actor: { kind: "system" }, subject: { table: "billingDunning", id: row._id }, data: { staffId: ctx.staff._id, note: note.slice(0, 300) } });
    await ctx.scheduler.runAfter(0, internal.billingLock.cancelUnpaid, { rowId: row._id });
    return null;
  },
});

export const cancelTarget = internalQuery({
  args: { rowId: v.id("billingDunning") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.rowId);
    if (!row || row.resolvedAt !== undefined || row.lockedAt === undefined || row.processingSince !== undefined) return null;
    const account = await ctx.db
      .query("billingAccounts")
      .withIndex("by_company_env", (q) => q.eq("companyId", row.companyId).eq("env", row.env))
      .unique();
    // Autumn's own plan id ("operate_early" for the introductory price), else the plan family: cancelling by
    // the family alone would miss a company on the introductory plan.
    return { companyId: row.companyId, customerId: customerIdFor(row.companyId), planId: account?.autumnPlanId ?? account?.plan ?? null };
  },
});

/** The cancellation staff asked for didn't happen, said on the company's row. */
export const cancelFailed = internalMutation({
  args: { rowId: v.id("billingDunning"), problem: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.rowId);
    if (row && row.resolvedAt === undefined) await ctx.db.patch(row._id, { cancelProblem: args.problem, updatedAt: Date.now() });
  },
});

/** Cancels the plan in Autumn when staff decided to. A failure is shown to them, and they can ask again. */
export const cancelUnpaid = internalAction({
  args: { rowId: v.id("billingDunning") },
  handler: async (ctx, args): Promise<void> => {
    const asked = await ctx.runQuery(internal.billingLock.cancelTarget, { rowId: args.rowId });
    if (!asked) return;
    // Stripe's own record once more, because this can't be undone: a payment whose event was lost, or one that started
    // settling after staff looked, resolves the row or marks it processing, and then nothing is canceled.
    await ctx.runAction(internal.billingLock.recheck, { companyId: asked.companyId });
    const target = await ctx.runQuery(internal.billingLock.cancelTarget, { rowId: args.rowId });
    if (!target) return void (await ctx.runMutation(internal.billingLock.cancelFailed, { rowId: args.rowId, problem: SETTLING }));
    if (target.planId) {
      const answer = await updateSubscription({ customerId: target.customerId, planId: target.planId, cancelAction: "cancel_immediately" }, `dunning-cancel:${args.rowId}`);
      // A replay means Autumn already has this exact cancellation: it is done, not failed.
      if (answer.kind !== "ok" && answer.kind !== "replayed") {
        console.warn(`billingLock: canceling the unpaid plan failed (${answer.kind}); staff can ask again`);
        await ctx.runMutation(internal.billingLock.cancelFailed, { rowId: args.rowId, problem: "The plan wasn't canceled: billing didn't accept it. Try again in a few minutes." });
        return;
      }
    }
    await ctx.runMutation(internal.billingLock.canceled, { rowId: args.rowId });
  },
});

export const canceled = internalMutation({
  args: { rowId: v.id("billingDunning") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.rowId);
    if (!row || row.resolvedAt !== undefined) return;
    await recordEvent(ctx, { companyId: row.companyId, type: "billing.plan_canceled_unpaid", actor: { kind: "system" }, subject: { table: "billingDunning", id: row._id }, data: { amountCents: row.amountCents } });
    await notifyMembers(ctx, { companyId: row.companyId, event: "plan_access", ref: row._id, key: "canceled", facts: { kind: "canceled" } });
    // A texting number still set up becomes a work item for Selestial staff. It releases nothing by itself.
    await openPlanCancelledWork(ctx, row.companyId, "unpaid");
    // The company has left: the Privacy Notice's 90-day deletion clock starts. It deletes nothing by itself.
    await openNonPaymentDeletionRequest(ctx, row.companyId);
    await resolve(ctx, row._id, "canceled");
  },
});

// ── What the people in the company see ───────────────────────────────────────────────────────────

/**
 * The lock, for the locked screen and the billing page. Readable while locked. Only the Owner sees the
 * payment link and the decline reason; everyone else sees who can fix it.
 */
export const status = companyQuery({
  args: {},
  whileLocked: true,
  handler: async (ctx) => {
    const rows = await ctx.db
      .query("billingDunning")
      .withIndex("by_company_resolved", (q) => q.eq("companyId", ctx.companyId).eq("resolvedAt", undefined))
      .take(20);
    const owner = isOwner(ctx.role);
    const ownerMember = await ctx.db
      .query("members")
      .withIndex("by_company", (q) => q.eq("companyId", ctx.companyId))
      .filter((q) => q.eq(q.field("role"), "owner"))
      .first();
    const locked = rows.filter(holdsLock).sort((a, b) => a.lockedAt! - b.lockedAt!);
    const warning = rows.filter((row) => row.lockedAt === undefined && row.attempts > 0 && row.processingSince === undefined).sort((a, b) => a.firstFailedAt - b.firstFailedAt)[0] ?? null;
    const processing = rows.filter((row) => row.processingSince !== undefined).sort((a, b) => a.processingSince! - b.processingSince!)[0] ?? null;
    const head = locked[0] ?? null;
    const amountCents = locked.reduce((sum, row) => sum + row.amountCents, 0);
    return {
      locked: ctx.company.billingLockedAt !== undefined,
      lockedAt: ctx.company.billingLockedAt ?? null,
      owner,
      ownerName: ownerMember?.name ?? null,
      companyName: ctx.company.name,
      timezone: ctx.company.timezone,
      invoices: locked.length,
      amountCents,
      currency: head?.currency ?? "usd",
      attempts: head?.attempts ?? 0,
      firstFailedAt: head?.firstFailedAt ?? null,
      lastFailedAt: head?.lastFailedAt ?? null,
      stopped: ctx.company.billingStoppedAt !== undefined,
      stopAt: head ? (head.stoppedAt ?? stopDueFor(head)) : null,
      payUrl: owner ? (head?.hostedUrl ?? null) : null,
      failure: owner ? (head?.lastFailure ?? null) : null,
      /** A plan payment the bank is still settling: the account is open provisionally until it confirms. */
      processing: processing ? { since: processing.processingSince!, amountCents: processing.amountCents, currency: processing.currency, provisional: processing.lockedAt !== undefined } : null,
      warning: warning ? { amountCents: warning.amountCents, currency: warning.currency, failedAt: warning.lastFailedAt, attempts: warning.attempts, nextAttemptAt: warning.nextAttemptAt, lockAt: lockDueAt(warning.firstFailedAt), payUrl: owner ? warning.hostedUrl : null } : null,
    };
  },
});

// ── Selestial staff ──────────────────────────────────────────────────────────────────────────────

/** Accounts locked for an unpaid plan, oldest first, with when each one's systems stop (or stopped). */
export const lockedAccounts = staffQuery({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db
      .query("billingDunning")
      .withIndex("by_resolved_locked", (q) => q.eq("resolvedAt", undefined).gt("lockedAt", 0))
      .take(200);
    return Promise.all(
      rows.map(async (row) => {
        const company = await ctx.db.get(row.companyId);
        return { id: row._id, companyId: row.companyId, company: company?.name ?? "A company", amountCents: row.amountCents, currency: row.currency, attempts: row.attempts, lockedAt: row.lockedAt!, stopAt: row.stoppedAt ?? stopDueFor(row)!, stopped: row.stoppedAt !== undefined || company?.billingStoppedAt !== undefined, processingSince: row.processingSince ?? null, cancelProblem: row.cancelProblem ?? null };
      }),
    );
  },
});

/** Staff with billing adjustments lift a lock by hand (paid another way, a mistake), saying why. */
export const lift = staffMutation({
  capability: "billing.adjust",
  args: { id: v.id("billingDunning"), note: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.id);
    if (!row) notFound();
    if (row.resolvedAt !== undefined) return null;
    const note = args.note.trim();
    if (note.length < 10) throw userError("Say why, so the next person can tell what happened.");
    await resolve(ctx, row._id, "lifted", `${note.slice(0, 300)} (staff ${ctx.staff._id})`);
    return null;
  },
});

/** This company's row in a restore lock-down that hasn't been released (convex/restoration.ts), or null. */
async function openLockdownRow(ctx: MutationCtx, companyId: Id<"companies">) {
  const open = (await ctx.db.query("lockdowns").withIndex("by_started").order("desc").take(5)).find((row) => row.releasedAt === undefined);
  if (!open) return null;
  return ctx.db
    .query("lockdownCompanies")
    .withIndex("by_lockdown_company", (q) => q.eq("lockdownId", open._id).eq("companyId", companyId))
    .first();
}
