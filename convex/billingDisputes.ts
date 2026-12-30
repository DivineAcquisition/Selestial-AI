/**
 * Chargebacks on payments to Selestial itself (plans, credit packs, messaging funds), from the stripe-billing
 * webhook. The event only names the dispute: it is read back from Stripe, so an event can never set a dispute's
 * state by what it claims, and the same event delivered twice changes nothing.
 *
 * - The company is found from the charge's Stripe customer: the billing workspace's copy first, then the Autumn
 *   customer id Autumn puts on the Stripe customer. A dispute no company matches is still kept, for staff.
 * - A disputed messaging top-up has its funds held back when the dispute opens, and returned if it is won
 *   (convex/messagingFunds.ts paymentEvent). A lost plan payment also reverses a partner's commission
 *   (convex/partners.ts, called from convex/http.ts).
 * - Open disputes raise a staff incident with the evidence deadline (convex/lib/operations/detectors.ts); the
 *   answer itself is sent in Stripe's dashboard.
 */
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalAction, internalMutation } from "./_generated/server";
import { billingState } from "./lib/billing/access";
import { customerHintOfCustomer } from "./lib/billing/lock";
import { recordEvent } from "./lib/events";
import { getPlatformCharge, getPlatformCustomer, getPlatformDispute, invoiceOfCharge } from "./lib/finance/stripe";
import { paymentEvent } from "./messagingFunds";

/** Stripe's statuses for a dispute that is still open. */
export const OPEN_DISPUTE_STATUSES = ["warning_needs_response", "needs_response", "warning_under_review", "under_review"] as const;
export const isOpenDispute = (status: string) => (OPEN_DISPUTE_STATUSES as readonly string[]).includes(status);

const CUSTOMER_ID = /^company_([a-z0-9]{10,64})$/;
const idOf = (value: unknown): string | null => (typeof value === "string" ? value : value && typeof value === "object" && typeof (value as { id?: unknown }).id === "string" ? (value as { id: string }).id : null);

export const received = internalAction({
  args: { eventId: v.string(), disputeId: v.string() },
  handler: async (ctx, args): Promise<string> => {
    const state = billingState();
    if (!state.connected) return "ignored";
    const dispute = await getPlatformDispute(args.disputeId);
    // Stripe not answering fails the delivery, so Stripe sends the event again: a dispute is never lost to a bad minute.
    if (dispute.kind === "unavailable") throw new Error("Stripe could not be reached to read a dispute.");
    if (dispute.kind !== "ok") return "unreadable";
    const chargeId = idOf(dispute.data.charge);
    if (!chargeId) return "no_charge";
    const paymentIntentId = idOf(dispute.data.payment_intent) ?? undefined;
    // A company's bank taking contractor pay back isn't about its Selestial plan: the pay run itself deals with it (convex/connectPay.ts).
    if ((await ctx.runQuery(internal.connectPay.contractorCharges, { charges: [chargeId] })).length) return "contractor_pay";
    const invoiceId = await invoiceOfCharge(chargeId, paymentIntentId);
    const charge = await getPlatformCharge(chargeId);
    const stripeCustomerId = charge.kind === "ok" ? idOf(charge.data.customer) : null;
    let customerHint: string | null = null;
    if (stripeCustomerId) {
      const customer = await getPlatformCustomer(stripeCustomerId);
      customerHint = customer.kind === "ok" ? customerHintOfCustomer(customer.data) : null;
    }
    return ctx.runMutation(internal.billingDisputes.record, {
      eventId: args.eventId.slice(0, 100),
      disputeId: dispute.data.id.slice(0, 100),
      chargeId: chargeId.slice(0, 100),
      ...(invoiceId ? { invoiceId: invoiceId.slice(0, 100) } : {}),
      ...(stripeCustomerId ? { stripeCustomerId: stripeCustomerId.slice(0, 100) } : {}),
      customerHint,
      amountCents: Math.max(0, Math.round(dispute.data.amount)),
      currency: (dispute.data.currency || "usd").toLowerCase().slice(0, 10),
      reason: (dispute.data.reason ?? "general").slice(0, 60),
      status: dispute.data.status.slice(0, 40),
      ...(typeof dispute.data.evidence_details?.due_by === "number" ? { evidenceDueBy: dispute.data.evidence_details.due_by * 1000 } : {}),
      openedAt: dispute.data.created * 1000,
    });
  },
});

export const record = internalMutation({
  args: {
    eventId: v.string(),
    disputeId: v.string(),
    chargeId: v.string(),
    invoiceId: v.optional(v.string()),
    stripeCustomerId: v.optional(v.string()),
    customerHint: v.union(v.string(), v.null()),
    amountCents: v.number(),
    currency: v.string(),
    reason: v.string(),
    status: v.string(),
    evidenceDueBy: v.optional(v.number()),
    openedAt: v.number(),
  },
  handler: async (ctx, args): Promise<string> => {
    const state = billingState();
    if (!state.connected) return "ignored";
    const now = Date.now();
    const existing = await ctx.db
      .query("billingDisputes")
      .withIndex("by_dispute", (q) => q.eq("disputeId", args.disputeId))
      .first();
    if (existing?.events.includes(args.eventId)) return "duplicate";

    let companyId: Id<"companies"> | undefined = existing?.companyId;
    if (!companyId && args.stripeCustomerId) {
      const profile = await ctx.db
        .query("billingProfiles")
        .withIndex("by_env_customer", (q) => q.eq("env", state.env).eq("stripeCustomerId", args.stripeCustomerId))
        .first();
      companyId = profile?.companyId;
    }
    if (!companyId && args.customerHint) {
      // The hint is only a pointer: it must name a real company.
      const raw = CUSTOMER_ID.exec(args.customerHint)?.[1];
      const id = raw ? ctx.db.normalizeId("companies", raw) : null;
      if (id && (await ctx.db.get(id))) companyId = id;
    }

    const open = isOpenDispute(args.status);
    const fields = {
      ...(companyId ? { companyId } : {}),
      env: state.env,
      chargeId: args.chargeId,
      ...(args.invoiceId ? { invoiceId: args.invoiceId } : {}),
      ...(args.stripeCustomerId ? { stripeCustomerId: args.stripeCustomerId } : {}),
      amountCents: args.amountCents,
      currency: args.currency,
      reason: args.reason,
      status: args.status,
      ...(args.evidenceDueBy !== undefined ? { evidenceDueBy: args.evidenceDueBy } : {}),
      updatedAt: now,
    };
    let rowId: Id<"billingDisputes">;
    const wasOpen = existing ? isOpenDispute(existing.status) : false;
    if (existing) {
      await ctx.db.patch(existing._id, { ...fields, events: [...existing.events, args.eventId].slice(-30), ...(!open && existing.closedAt === undefined ? { closedAt: now } : {}) });
      rowId = existing._id;
    } else {
      rowId = await ctx.db.insert("billingDisputes", { ...fields, disputeId: args.disputeId, openedAt: args.openedAt, events: [args.eventId], ...(!open ? { closedAt: now } : {}) });
    }

    // Messaging funds a disputed top-up added are held back while it's open, and returned if it is won.
    // Each step is keyed to the dispute, so Stripe's several events for one dispute apply it once.
    if (args.invoiceId) {
      if (!existing || (!wasOpen && open)) await paymentEvent(ctx, { invoiceId: args.invoiceId, eventId: `${args.disputeId}:opened`, kind: "dispute_opened", cents: args.amountCents });
      if (args.status === "won") await paymentEvent(ctx, { invoiceId: args.invoiceId, eventId: `${args.disputeId}:won`, kind: "dispute_won", cents: args.amountCents });
      if (args.status === "lost") await paymentEvent(ctx, { invoiceId: args.invoiceId, eventId: `${args.disputeId}:lost`, kind: "dispute_lost", cents: args.amountCents });
    }
    if (companyId && (!existing || existing.status !== args.status)) {
      await recordEvent(ctx, { companyId, type: open ? "billing.payment_disputed" : "billing.dispute_closed", actor: { kind: "system" }, subject: { table: "billingDisputes", id: rowId }, data: { status: args.status, amountCents: args.amountCents } });
    }
    return companyId ? "applied" : "unmatched";
  },
});
