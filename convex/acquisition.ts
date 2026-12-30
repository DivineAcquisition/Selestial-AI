/**
 * Selestial's own acquisition measurement: from a campaign click to a company's first paid subscription.
 * docs/marketing/meta-conversions.md is the event contract; this file is where each event is decided.
 *
 *   CompleteRegistration  a NEW company created by its Owner (companies.create), and only once that owner's
 *                         email is verified. One per sign-in identity: the same person creating a second company,
 *                         or anyone joining by invitation, is not a new registration.
 *   InitiateCheckout      a real payment page was opened for a plan (Autumn answered with a checkout URL). Not a
 *                         button press, not a preview, not a top-up. Once per purchase attempt.
 *   StartTrial            Autumn shows a card-required trial actually running (trial end in the future). Not the
 *                         checkout page, not a $0 invoice. Once per company. No price is sent: nothing was paid.
 *   FirstApplicantReceived  the company's first genuine application (lib/acquisition/applicants.ts). Once.
 *   Subscribe             the company's first successful, non-zero recurring plan payment. The revenue conversion.
 *   Purchase              that same first payment, with its value, for revenue attribution. Not a renewal, not an
 *                         upgrade, not a top-up. Once per company, ever.
 *   PlanUpgraded          a later verified payment that moved a Recruiter company onto the full platform.
 *   RecruiterActivated    internal only (acquisitionJourneys.recruiterActivatedAt). Not sent to Meta.
 *
 * Every payment, refund and cancellation is kept in revenueEvents by kind, so renewals, upgrades and top-ups
 * stay visible without ever counting as new customers.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx } from "./_generated/server";
import { touchLabel } from "./lib/attribution/model";
import { accountFor, billingState, customerIdFor } from "./lib/billing/access";
import { customerHintOf, customerHintOfCustomer } from "./lib/billing/lock";
import { syncAccount } from "./lib/billing/reserve";
import { classifyPaidInvoice, productOfPlan, reportedValueCents, type PaidInvoice, type Product } from "./lib/acquisition/classify";
import { journeyArg, journeyOf, upsertJourney, type JourneyArg } from "./lib/acquisition/journey";
import { mayRecordMetaEvent } from "./lib/acquisition/metaGate";
import { ownerMutation, signedInMutation, staffQuery } from "./lib/builders";
import { onRevenueEvent as partnerRevenue } from "./partners";
import { notAllowed } from "./lib/errors";
import { getPlatformCustomer, getPlatformInvoice, type RawPlatformInvoice } from "./lib/finance/stripe";
import { queueMetaEvent } from "./metaConversions";
import { queueGhlCustomer, queueGhlLost, queueGhlSignup, queueGhlTrial } from "./ghlTracking";
import { onFirstPayment, onPlanEnded } from "./prospects";

const MINUTE = 60_000;
/** Autumn's record can trail Stripe's event by a little: the plan is asked for again this many times. */
const PLAN_RECHECKS = [1, 5, 15, 60].map((m) => m * MINUTE);
/** Waits before a refund of a payment not recorded here yet is looked at again: past the last PLAN_RECHECKS, then a day on. */
const REFUND_RECHECKS = [5, 30, 120, 24 * 60].map((m) => m * MINUTE);

// ── Registration ────────────────────────────────────────────────────────────────────────────────

/**
 * Called by companies.create in the same transaction as the company. Writes the journey and, for a person's
 * first company only, queues CompleteRegistration once their email is verified.
 */
export async function recordRegistration(ctx: MutationCtx, input: { companyId: Id<"companies">; memberId: Id<"members">; userId: string; journey: JourneyArg | undefined; now: number; emailVerified: boolean }): Promise<void> {
  const journey = await upsertJourney(ctx, input.companyId, input.journey, { ownerMemberId: input.memberId, registeredAt: input.now });
  // An unverified session is not an account yet. The event waits until the same person comes back verified.
  if (!input.emailVerified) {
    await ctx.db.patch(journey._id, { registrationAwaitingVerification: true, updatedAt: input.now });
    return;
  }
  await queueRegistration(ctx, input.userId, input.companyId, input.now);
  await queueGhlSignup(ctx, input.companyId, input.now);
}

/** One CompleteRegistration for a person's first company. A second company, or an invitation, is not one. */
async function queueRegistration(ctx: MutationCtx, userId: string, companyId: Id<"companies">, occurredAt: number): Promise<void> {
  const earlier = await ctx.db
    .query("companies")
    .withIndex("by_creator_setupKey", (q) => q.eq("createdBy", userId))
    .take(2);
  if (earlier.some((company) => company._id !== companyId)) return;
  await queueMetaEvent(ctx, { eventName: "CompleteRegistration", eventId: `registration_${companyId}`, companyId, occurredAt, sourcePath: "/signup" });
}

/**
 * The workspace calls this once a signed-in person is in a company. It does nothing unless that person
 * created a company before their email was verified and the email is verified now.
 */
export const confirmRegistration = signedInMutation({
  args: {},
  handler: async (ctx) => {
    if (!ctx.emailVerified) return null;
    const companies = await ctx.db
      .query("companies")
      .withIndex("by_creator_setupKey", (q) => q.eq("createdBy", ctx.userId))
      .take(20);
    const waiting = [];
    for (const company of companies) {
      const journey = await journeyOf(ctx, company._id);
      if (journey?.registrationAwaitingVerification) waiting.push({ company, journey });
    }
    if (waiting.length === 0) return null;
    const first = [...waiting].sort((a, b) => a.company.createdAt - b.company.createdAt)[0];
    for (const row of waiting) await ctx.db.patch(row.journey._id, { registrationAwaitingVerification: false, updatedAt: Date.now() });
    await queueRegistration(ctx, ctx.userId, first.company._id, first.journey.registeredAt ?? first.company.createdAt);
    for (const row of waiting) await queueGhlSignup(ctx, row.company._id, row.journey.registeredAt ?? row.company.createdAt);
    return null;
  },
});

/**
 * The Owner's browser refreshes the journey when it opens a checkout: a later campaign visit and the current
 * advertising choice. Support staff acting in a company never do (their browser isn't the Owner's).
 */
export const noteJourney = ownerMutation({
  args: { journey: journeyArg },
  handler: async (ctx, args) => {
    if (ctx.support) return null;
    await upsertJourney(ctx, ctx.companyId, args.journey);
    return null;
  },
});

// ── Checkout ────────────────────────────────────────────────────────────────────────────────────

/**
 * Called from billing.storeAccount when Autumn's own record shows a trial still running. Once per company.
 * A checkout page, a preview, and a $0 invoice are not a trial: those never reach here.
 */
export async function recordTrialActivated(ctx: MutationCtx, input: { companyId: Id<"companies">; autumnPlanId: string | null; at: number; endsAt?: number | null }): Promise<void> {
  const product = productOfPlan(input.autumnPlanId);
  if (product !== "recruiter" && product !== "platform") return;
  const existing = await journeyOf(ctx, input.companyId);
  if (existing?.trialActivatedAt !== undefined) return;
  const now = Date.now();
  // Autumn's start time, when it is a real recent moment. A missing or ancient one would be refused by Meta,
  // so the moment Selestial first confirmed the trial is used instead.
  const at = input.at <= now + MINUTE && now - input.at < 6 * 86_400_000 ? input.at : now;
  if (existing) await ctx.db.patch(existing._id, { trialActivatedAt: at, updatedAt: now });
  else await ctx.db.insert("acquisitionJourneys", { companyId: input.companyId, adsAllowed: false, trialActivatedAt: at, updatedAt: now });
  await queueGhlTrial(ctx, input.companyId, at);
  if (!mayRecordMetaEvent()) return;
  // A trial costs nothing: its value is 0, never the plan's price, which is only counted once Stripe is paid.
  // The trial's length from Autumn's own start and end; the moment Selestial saw it, when Autumn's start is unusable.
  const from = typeof input.endsAt === "number" && input.at > 0 && input.endsAt > input.at && input.endsAt - input.at <= 90 * 86_400_000 ? input.at : at;
  const trialDays = typeof input.endsAt === "number" && input.endsAt > from ? Math.round((input.endsAt - from) / 86_400_000) : undefined;
  await queueMetaEvent(ctx, { eventName: "StartTrial", eventId: `trial_${input.companyId}`, companyId: input.companyId, occurredAt: at, sourcePath: "/app/settings/billing", product, valueCents: 0, currency: "usd", details: { plan: input.autumnPlanId ?? undefined, trialDays } });
}

/** Called when a plan purchase got a real payment page. Only before the company's first payment. */
export async function recordCheckoutOpened(ctx: MutationCtx, intent: Doc<"billingIntents">): Promise<void> {
  if (intent.kind !== "plan_change") return;
  const first = await ctx.db
    .query("revenueEvents")
    .withIndex("by_company", (q) => q.eq("companyId", intent.companyId))
    .filter((q) => q.eq(q.field("kind"), "first_payment"))
    .first();
  if (first) return;
  const product: Product = intent.offer === "recruiter_intro" || intent.planId === "recruiter" ? "recruiter" : "platform";
  // The value is Autumn's own quote for the plan: what it bills each cycle (after any trial), else what is due now.
  const preview = intent.preview;
  const quoted = preview ? (preview.nextCycleCents ?? preview.dueNowCents) : null;
  const money = preview && typeof quoted === "number" && quoted >= 0 ? { valueCents: quoted, currency: preview.currency } : {};
  await queueMetaEvent(ctx, {
    eventName: "InitiateCheckout",
    eventId: `checkout_${intent._id}`,
    companyId: intent.companyId,
    occurredAt: Date.now(),
    sourcePath: intent.offer === "recruiter_intro" ? "/app/recruiter-start" : "/app/settings/billing",
    product,
    ...money,
    details: { plan: intent.planId, trialDays: intent.trialDays, offer: intent.promo ?? intent.offer },
  });
}

// ── Verified payments (Stripe's signed events, /webhooks/stripe-billing) ────────────────────────

/** When a paid invoice that still has no record is read again: the job that reads it can stop part way, and Stripe says it once. */
const LOOK_AGAIN = [2, 24].map((hours) => hours * 60 * MINUTE);

/** A verified invoice.paid. Only says "look": the invoice itself is read back from Stripe. */
export const invoicePaidSeen = internalMutation({
  args: { eventId: v.string(), invoiceId: v.string(), stripeCustomerId: v.union(v.string(), v.null()), customerHint: v.union(v.string(), v.null()), look: v.optional(v.number()) },
  handler: async (ctx, { look = 0, ...args }): Promise<void> => {
    const state = billingState();
    if (!state.connected) return;
    const seen = await ctx.db
      .query("revenueEvents")
      .withIndex("by_env_ref_kind", (q) => q.eq("env", state.env).eq("ref", args.invoiceId))
      .first();
    if (seen) return;
    await ctx.scheduler.runAfter(0, internal.acquisition.invoicePaid, { ...args, attempt: 0 });
    if (look < LOOK_AGAIN.length) await ctx.scheduler.runAfter(LOOK_AGAIN[look], internal.acquisition.invoicePaidSeen, { ...args, look: look + 1 });
  },
});

function invoiceFacts(raw: RawPlatformInvoice): PaidInvoice {
  const subscriptionId = typeof raw.subscription === "string" ? raw.subscription : (raw.subscription?.id ?? raw.parent?.subscription_details?.subscription ?? null);
  const tax = typeof raw.tax === "number" ? raw.tax : (raw.total_taxes ?? []).reduce((sum, row) => sum + (typeof row.amount === "number" ? row.amount : 0), 0);
  const paidAt = raw.status_transitions?.paid_at ?? raw.created ?? null;
  return {
    invoiceId: raw.id,
    status: raw.status ?? "unknown",
    billingReason: raw.billing_reason ?? null,
    subscription: Boolean(subscriptionId) || (raw.billing_reason ?? "").startsWith("subscription"),
    amountPaid: Math.max(0, Math.round(raw.amount_paid ?? 0)),
    tax: Math.max(0, Math.round(tax)),
    currency: (raw.currency ?? "usd").toLowerCase().slice(0, 3),
    paidAt: paidAt ? paidAt * 1000 : Date.now(),
  };
}

export const invoicePaid = internalAction({
  args: { eventId: v.string(), invoiceId: v.string(), stripeCustomerId: v.union(v.string(), v.null()), customerHint: v.union(v.string(), v.null()), attempt: v.number() },
  handler: async (ctx, args): Promise<string> => {
    const answer = await getPlatformInvoice(args.invoiceId);
    if (answer.kind !== "ok") {
      if (answer.kind === "unavailable" && args.attempt < PLAN_RECHECKS.length) await ctx.scheduler.runAfter(PLAN_RECHECKS[args.attempt], internal.acquisition.invoicePaid, { ...args, attempt: args.attempt + 1 });
      return `invoice_${answer.kind}`;
    }
    const invoice = invoiceFacts(answer.data);
    // The company: the Autumn id on the invoice, or on the Stripe customer, checked against Selestial's own record below.
    let hint = args.customerHint ?? customerHintOf(answer.data as unknown as Record<string, unknown>);
    if (!hint && args.stripeCustomerId) {
      const customer = await getPlatformCustomer(args.stripeCustomerId);
      hint = customer.kind === "ok" ? customerHintOfCustomer(customer.data) : null;
    }
    if (!hint) return "unmatched";
    const companyId = await ctx.runQuery(internal.acquisition.companyForHint, { hint });
    if (!companyId) return "unmatched";
    // Autumn's view of the plan, fresh, so the product is the one just bought.
    await syncAccount(ctx, companyId);
    const outcome: string = await ctx.runMutation(internal.acquisition.recordPaid, { companyId, eventId: args.eventId, invoice });
    if (outcome === "plan_unknown" && args.attempt < PLAN_RECHECKS.length) await ctx.scheduler.runAfter(PLAN_RECHECKS[args.attempt], internal.acquisition.invoicePaid, { ...args, attempt: args.attempt + 1 });
    return outcome;
  },
});

export const companyForHint = internalQuery({
  args: { hint: v.string() },
  handler: async (ctx, args): Promise<Id<"companies"> | null> => {
    const state = billingState();
    if (!state.connected) return null;
    const account = await ctx.db
      .query("billingAccounts")
      .withIndex("by_env_customer", (q) => q.eq("env", state.env).eq("customerId", args.hint))
      .first();
    // The hint is only a pointer: the account must be Selestial's own record under the id derived from its company.
    return account && account.customerId === customerIdFor(account.companyId) ? account.companyId : null;
  },
});

const invoiceValidator = v.object({ invoiceId: v.string(), status: v.string(), billingReason: v.union(v.string(), v.null()), subscription: v.boolean(), amountPaid: v.number(), tax: v.number(), currency: v.string(), paidAt: v.number() });

/** Decides what the paid invoice is, records it once, and queues Purchase for a first payment. */
export const recordPaid = internalMutation({
  args: { companyId: v.id("companies"), eventId: v.string(), invoice: invoiceValidator },
  handler: async (ctx, args): Promise<string> => {
    const state = billingState();
    if (!state.connected) return "billing_off";
    const invoice = args.invoice;
    const already = await ctx.db
      .query("revenueEvents")
      .withIndex("by_env_ref_kind", (q) => q.eq("env", state.env).eq("ref", invoice.invoiceId))
      .first();
    if (already) return "duplicate";
    const account = await accountFor(ctx, args.companyId, state.env);
    const acquisition = await ctx.db
      .query("revenueEvents")
      .withIndex("by_company", (q) => q.eq("companyId", args.companyId))
      .filter((q) => q.eq(q.field("kind"), "first_payment"))
      .first();
    // Companies that paid before these records existed: Autumn's invoice list shows an earlier paid plan invoice. This very
    // invoice is on that list too, under Autumn's own id, written an hour before it was charged when a trial ends.
    const paidPlanBefore = (account?.invoices ?? []).some((row) => !isInvoice(row, invoice.invoiceId) && row.status === "paid" && row.cents > 0 && row.createdAt < invoice.paidAt - MINUTE && (row.planIds ?? []).some((plan) => productOfPlan(plan) === "recruiter" || productOfPlan(plan) === "platform"));
    const oneOff = invoice.subscription ? null : await oneOffProduct(ctx, args.companyId, invoice.invoiceId, account);
    const classification = classifyPaidInvoice(invoice, {
      acquiredBefore: acquisition !== null,
      paidPlanBefore,
      planProduct: productOfPlan(account?.autumnPlanId),
      previousProduct: acquisition ? acquisition.product : null,
      oneOffProduct: oneOff,
    });
    if (classification.kind === null) return classification.reason === "plan not known yet" ? "plan_unknown" : "ignored";
    const journey = await journeyOf(ctx, args.companyId);
    const valueCents = reportedValueCents(invoice);
    const id = await ctx.db.insert("revenueEvents", {
      companyId: args.companyId,
      env: state.env,
      kind: classification.kind,
      product: classification.product,
      ref: invoice.invoiceId,
      stripeEventId: args.eventId.slice(0, 100),
      amountCents: invoice.amountPaid,
      valueCents,
      taxCents: invoice.tax,
      currency: invoice.currency,
      occurredAt: invoice.paidAt,
      reason: classification.reason.slice(0, 200),
      // The attribution as it stands at payment, copied: later visits can't rewrite it.
      ...(classification.kind === "first_payment" && journey?.first ? { first: journey.first } : {}),
      ...(classification.kind === "first_payment" && journey?.last ? { last: journey.last } : {}),
      createdAt: Date.now(),
    });
    // Selestial Partners: a referred company's plan payment may earn its partner a commission (convex/partners.ts).
    await partnerRevenue(ctx, id);
    if (classification.kind === "first_payment") {
      // Selestial's own acquisition pipeline: the opportunity is won only from this verified payment.
      await onFirstPayment(ctx, args.companyId, invoice.paidAt);
      await queueGhlCustomer(ctx, args.companyId, invoice.paidAt);
    }
    // Sandbox billing only ever reaches Meta as a test event. A renewal is kept above and is not sent:
    // it is not a new subscriber, a new purchase, or an upgrade.
    if (mayRecordMetaEvent() && (classification.kind === "first_payment" || classification.kind === "upgrade")) {
      const shared = { companyId: args.companyId, occurredAt: invoice.paidAt, sourcePath: "/app/settings/billing", product: classification.product, valueCents, currency: invoice.currency, revenueEventId: id, details: { plan: account?.autumnPlanId ?? undefined } };
      if (classification.kind === "first_payment") {
        await queueMetaEvent(ctx, { ...shared, eventName: "Subscribe", eventId: `subscribe_${id}` });
        await queueMetaEvent(ctx, { ...shared, eventName: "Purchase", eventId: `purchase_${id}` });
      } else {
        await queueMetaEvent(ctx, { ...shared, eventName: "PlanUpgraded", eventId: `upgrade_${id}` });
      }
    }
    return classification.kind;
  },
});

/** Whether a row of Autumn's invoice list is the invoice Stripe names: Autumn has an id of its own for it, and keeps Stripe's beside it. */
const isInvoice = (row: { id: string; stripeId?: string }, stripeInvoiceId: string) => row.stripeId === stripeInvoiceId || row.id === stripeInvoiceId;

/** What a one-off invoice bought, from Selestial's own purchase records (billing intents, messaging top-ups). */
async function oneOffProduct(ctx: MutationCtx, companyId: Id<"companies">, invoiceId: string, account: Doc<"billingAccounts"> | null): Promise<Product | null> {
  const intents = await ctx.db
    .query("billingIntents")
    .withIndex("by_company_created", (q) => q.eq("companyId", companyId))
    .order("desc")
    .take(50);
  const listed = account?.invoices.find((row) => isInvoice(row, invoiceId));
  const intent = intents.find((row) => row.stripeInvoiceId === invoiceId || row.invoiceId === invoiceId || (listed !== undefined && row.invoiceId === listed.id));
  if (intent?.kind === "top_up") return "credits";
  if (intent?.kind === "messaging_top_up") return "messaging";
  for (const plan of listed?.planIds ?? []) {
    const product = productOfPlan(plan);
    if (product === "credits" || product === "messaging") return product;
  }
  return null;
}

/** A verified charge.refunded: kept against the invoice it refunds, never as a negative purchase. */
export const refundSeen = internalMutation({
  /** `attempt`: this refund was seen before its payment was, and is looked at again. */
  args: { eventId: v.string(), invoiceId: v.string(), refundedCents: v.number(), currency: v.string(), at: v.number(), attempt: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const state = billingState();
    if (!state.connected) return "billing_off";
    // Messaging funds have their own record of what was bought, matched on its own (convex/messagingFunds.ts), applied once per event.
    if (args.attempt) await ctx.scheduler.runAfter(0, internal.messagingFunds.paymentEventReceived, { invoiceId: args.invoiceId, eventId: args.eventId, kind: "refund", cents: Math.round(args.refundedCents) });
    const paid = await ctx.db
      .query("revenueEvents")
      .withIndex("by_env_ref_kind", (q) => q.eq("env", state.env).eq("ref", args.invoiceId))
      .first();
    if (!paid || paid.kind === "refund") {
      // Stripe's events arrive in any order, and a payment is recorded only once it was read back from Stripe. This one was
      // answered, so it isn't sent again: it is kept going here until its payment is known.
      const attempt = args.attempt ?? 0;
      if (attempt < REFUND_RECHECKS.length) await ctx.scheduler.runAfter(REFUND_RECHECKS[attempt], internal.acquisition.refundSeen, { ...args, attempt: attempt + 1 });
      return "unmatched";
    }
    // Stripe reports the charge's total refunded so far: each event adds only what is new since the last one.
    const cumulative = Math.max(0, Math.round(args.refundedCents));
    const ref = `refund:${args.invoiceId}:${cumulative}`;
    const earlier = (
      await ctx.db
        .query("revenueEvents")
        .withIndex("by_company", (q) => q.eq("companyId", paid.companyId))
        .take(500)
    ).filter((row) => row.kind === "refund" && row.ref.startsWith(`refund:${args.invoiceId}:`));
    if (earlier.some((row) => row.ref === ref)) return "duplicate";
    const before = earlier.reduce((sum, row) => sum + row.amountCents, 0);
    const cents = cumulative - before;
    if (cents <= 0) return "duplicate";
    const refundId = await ctx.db.insert("revenueEvents", { companyId: paid.companyId, env: state.env, kind: "refund", product: paid.product, ref, stripeEventId: args.eventId.slice(0, 100), amountCents: cents, valueCents: cents, taxCents: 0, currency: args.currency.toLowerCase().slice(0, 3), occurredAt: args.at, reason: `refund of ${paid.kind} ${paid.ref}`.slice(0, 200), createdAt: Date.now() });
    await partnerRevenue(ctx, refundId);
    return "recorded";
  },
});

/** Called by billing.storeAccount when Autumn shows a company's plan has ended. */
export async function recordPlanEnded(ctx: MutationCtx, companyId: Id<"companies">, env: "sandbox" | "production", plan: string | null, at: number): Promise<void> {
  const ref = `ended:${companyId}:${Math.floor(at / 60_000)}`;
  const seen = await ctx.db
    .query("revenueEvents")
    .withIndex("by_env_ref_kind", (q) => q.eq("env", env).eq("ref", ref).eq("kind", "cancellation"))
    .first();
  if (seen) return;
  await onPlanEnded(ctx, companyId);
  await ctx.db.insert("revenueEvents", { companyId, env, kind: "cancellation", product: productOfPlan(plan) === "unknown" ? (plan === "recruiter" ? "recruiter" : "platform") : productOfPlan(plan), ref, amountCents: 0, valueCents: 0, taxCents: 0, currency: "usd", occurredAt: at, reason: "plan ended (Autumn)", createdAt: Date.now() });
  await queueGhlLost(ctx, companyId, at, ref);
}

// ── Reporting (Selestial staff admins) ────────────────────────────────────────────────────────────

/**
 * Selestial's own acquisition numbers, from its payment records. Campaign labels are Selestial's own UTM
 * records, not Meta's attribution: the two are different measurements and can disagree. No ad spend is
 * connected, so no CAC or ROAS is shown; the counts and revenue here are what those need.
 */
export const report = staffQuery({
  args: { days: v.optional(v.number()) },
  handler: async (ctx, args) => {
    if (ctx.staff.role !== "admin") notAllowed();
    const state = billingState();
    const env = state.connected ? state.env : "production";
    const days = Math.min(Math.max(Math.round(args.days ?? 90), 1), 730);
    const since = Date.now() - days * 86_400_000;
    const rows = await ctx.db
      .query("revenueEvents")
      .withIndex("by_env_kind_time", (q) => q.eq("env", env).eq("kind", "first_payment").gte("occurredAt", since))
      .take(2000);
    const byCurrency = (list: Doc<"revenueEvents">[]) => {
      const out: Record<string, number> = {};
      for (const row of list) out[row.currency] = (out[row.currency] ?? 0) + row.valueCents;
      return out;
    };
    const kinds = ["upgrade", "refund", "cancellation", "renewal", "credit_purchase", "messaging_purchase", "plan_change"] as const;
    const others: Record<string, { count: number; cents: Record<string, number> }> = {};
    for (const kind of kinds) {
      const list = await ctx.db
        .query("revenueEvents")
        .withIndex("by_env_kind_time", (q) => q.eq("env", env).eq("kind", kind).gte("occurredAt", since))
        .take(5000);
      others[kind] = { count: list.length, cents: byCurrency(list) };
    }
    const campaigns = new Map<string, { label: string; companies: number; cents: Record<string, number> }>();
    let unattributed = 0;
    let activated = 0;
    let applicants = 0;
    for (const row of rows) {
      const label = touchLabel(row.first);
      if (!label) unattributed += 1;
      const key = label ?? "Unattributed";
      const entry = campaigns.get(key) ?? { label: key, companies: 0, cents: {} };
      entry.companies += 1;
      entry.cents[row.currency] = (entry.cents[row.currency] ?? 0) + row.valueCents;
      campaigns.set(key, entry);
      const journey = await journeyOf(ctx, row.companyId);
      if (journey?.recruiterActivatedAt !== undefined) activated += 1;
      if (journey?.firstApplicantAt !== undefined) applicants += 1;
    }
    return {
      env,
      days,
      newPayingCompanies: rows.length,
      firstPaymentRevenue: byCurrency(rows),
      recruiterFirstPurchases: rows.filter((row) => row.product === "recruiter").length,
      platformFirstPurchases: rows.filter((row) => row.product === "platform").length,
      activatedRecruiterCustomers: activated,
      withFirstApplicant: applicants,
      unattributed,
      byFirstTouch: [...campaigns.values()].sort((a, b) => b.companies - a.companies).slice(0, 25),
      other: others,
      recent: rows.slice(-25).reverse().map((row) => ({ companyId: row.companyId, product: row.product, valueCents: row.valueCents, amountCents: row.amountCents, taxCents: row.taxCents, currency: row.currency, at: row.occurredAt, firstTouch: touchLabel(row.first), lastTouch: touchLabel(row.last) })),
    };
  },
});
