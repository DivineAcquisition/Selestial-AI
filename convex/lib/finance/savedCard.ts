/**
 * Collecting what is left on an invoice from the card the customer agreed to have charged (docs/finance/00-plan.md).
 *
 * Paying a deposit is not permission. The customer ticks its own box beside exact words that name the company, what for,
 * when and the most it can be (`paymentAuthorizations`), and Stripe keeps the card on the company's own account. Nothing is
 * charged with it but that booking or that plan.
 *
 * One obligation, one payment. An automatic charge is an ordinary `payments` row on the same invoice as a pay link, and is
 * written as processing before Stripe is asked. Everything else that takes money reads what an invoice still asks for
 * less what is processing (`invoiceState.amountRequested`), inside a serializable transaction, so a pay link, a payment
 * recorded by hand and this can never collect the same balance twice. Each invoice is charged automatically once at most;
 * after a decline the customer pays by link.
 */
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { capabilityOn } from "../booking/capabilities";
import { afterCancelling } from "../booking/purchase";
import { referralOfVisit, settleReferral } from "../booking/referral";
import { bookingSettingsOf } from "../booking/settings";
import { recordEvent, type Actor } from "../events";
import { sha256 } from "../agreements/hash";
import { liveTaskByKey, openTask, setTaskState } from "../taskState";
import { HOLDING } from "./holdRules";
import { holdForInvoice, look, permissionStopped, visitChanged } from "./holds";
import { prepareDraft } from "./collections";
import { disputeState, inDepositStage } from "./invoiceState";
import { controlOn } from "../recurring/controls";
import { accountFields, cardOf, withCard, type HoldAccount } from "./holdAccount";
import { recompute } from "./ledger";
import { automaticChargesAllowed } from "./switches";
import { dollars } from "./money";
import { invoiceForVisit } from "./planBilling";
import { MIN_CENTS } from "./provider";
import { dueAfterDays, settingsOf, settingsRow } from "./settings";
import { stripeConfig } from "./stripe";
import { currentStripeAccount } from "./stripeState";

type Ctx = QueryCtx | MutationCtx;
const MINUTE = 60_000;
const SYSTEM: Actor = { kind: "system" };
/** A customer who opened the card form this recently is left to finish it. */
const PAYING_NOW = 30 * MINUTE;

export { automaticChargesAllowed };

/** The company's own Stripe account, when a card can be saved on it and charged later. New automatic billing is Stripe's only. */
export async function savedCardAccount(ctx: Ctx, companyId: Id<"companies">): Promise<{ accountId: string; livemode: boolean } | null> {
  if (settingsOf(await settingsRow(ctx, companyId)).paymentProvider !== "stripe") return null;
  const config = stripeConfig();
  const account = await currentStripeAccount(ctx, companyId);
  if (!config?.publishableKey || !account?.accountId || account.status !== "active" || account.livemode !== config.livemode || !automaticChargesAllowed(account.livemode)) return null;
  return { accountId: account.accountId, livemode: account.livemode };
}

/** The same answer in words for the Owner. */
export async function savedCardState(ctx: Ctx, companyId: Id<"companies">): Promise<{ ready: boolean; why: string | null }> {
  if (await savedCardAccount(ctx, companyId)) return { ready: true, why: null };
  if (settingsOf(await settingsRow(ctx, companyId)).paymentProvider !== "stripe") return { ready: false, why: "Saved cards work with Stripe only. Customers pay the rest with a link." };
  const account = await currentStripeAccount(ctx, companyId);
  if (account?.status === "active" && !automaticChargesAllowed(account.livemode)) return { ready: false, why: "Selestial hasn't switched on charging saved cards for live accounts yet. Customers pay the rest with a link." };
  return { ready: false, why: "Finish connecting Stripe in Revenue first." };
}

export type AutopayOffer = { words: string; hash: string; maxCents: number; /** A plan's first invoice, when what is left of it is another amount. */ firstMaxCents?: number };

/** The words for one booking's balance. They name everything the permission is for, so other terms are another permission. */
export function balanceWords(input: { company: string; balanceCents: number; visits: number }): AutopayOffer {
  const words = `I allow ${input.company} to save the card I pay with today and charge it the rest of this booking, up to ${dollars(input.balanceCents)}, once ${input.visits > 1 ? "both visits are" : "the visit is"} finished. Stripe keeps the card, only for this booking. I can stop this before then and pay by link instead.`;
  return { words, hash: sha256(words), maxCents: input.balanceCents };
}

export async function grant(
  ctx: MutationCtx,
  input: { companyId: Id<"companies">; customerId: Id<"customers">; scope: Extract<Doc<"paymentAuthorizations">["scope"], { kind: "booking" | "plan" }>; offer: AutopayOffer; hold?: Doc<"paymentAuthorizations">["hold"]; account: HoldAccount; at: number },
): Promise<Id<"paymentAuthorizations">> {
  const now = Date.now();
  // Starting the payment again under the same words is the same permission. Other words replace it.
  const before = await ctx.db
    .query("paymentAuthorizations")
    .withIndex("by_company_session", (q) => q.eq("companyId", input.companyId).eq("scope.sessionId", input.scope.sessionId))
    .take(20);
  for (const row of before) {
    if (row.status !== "pending") continue;
    if (row.wordsHash === input.offer.hash && row.customerId === input.customerId && row.scope.kind === input.scope.kind && cardOf(row).accountId === input.account.accountId) return row._id;
    await ctx.db.patch(row._id, { status: "stopped", updatedAt: now });
  }
  return ctx.db.insert("paymentAuthorizations", {
    companyId: input.companyId,
    customerId: input.customerId,
    scope: input.scope,
    words: input.offer.words,
    wordsHash: input.offer.hash,
    maxCents: input.offer.maxCents,
    ...(input.hold ? { hold: input.hold } : {}),
    ...(input.offer.firstMaxCents !== undefined ? { firstMaxCents: input.offer.firstMaxCents } : {}),
    status: "pending",
    ...accountFields(input.account),
    grantedAt: input.at,
    createdAt: now,
    updatedAt: now,
  });
}

/** The payment that saves the card arrived (or it didn't save one): the permission is usable from now, or never. */
export async function cardSaved(ctx: MutationCtx, payment: Doc<"payments">, saved: { customerId: string; paymentMethodId: string } | undefined, methodLabel?: string): Promise<void> {
  const row = payment.authorizationId ? await ctx.db.get(payment.authorizationId) : null;
  if (!row || row.status !== "pending" || row.companyId !== payment.companyId) return;
  const known = cardOf(row).customerId;
  const ok = saved !== undefined && (known === undefined || known === saved.customerId);
  await ctx.db.patch(row._id, { status: ok ? "active" : "unavailable", ...(ok ? withCard(row, { ...saved, methodLabel }) : {}), updatedAt: Date.now() });
  if (ok) await recordEvent(ctx, { companyId: row.companyId, type: "payment_authorization.active", actor: SYSTEM, subject: { table: "customers", id: row.customerId }, data: { scope: row.scope.kind, maxCents: row.maxCents } });
}

/** The permission that covers this invoice, if the customer gave one for it. */
export async function authorizationFor(ctx: Ctx, invoice: Pick<Doc<"invoices">, "_id" | "companyId" | "customerId" | "bookingSessionId" | "servicePlan">): Promise<Doc<"paymentAuthorizations"> | null> {
  if (invoice.servicePlan) {
    const planId = invoice.servicePlan.planId;
    const rows = await ctx.db
      .query("paymentAuthorizations")
      .withIndex("by_company_plan", (q) => q.eq("companyId", invoice.companyId).eq("scope.planId", planId))
      .take(20);
    return rows.find((row) => row.status === "active" && row.customerId === invoice.customerId) ?? null;
  }
  // Agreed to on a private page of its own, for this invoice (convex/protect.ts). The latest one counts.
  const own = await ctx.db
    .query("paymentAuthorizations")
    .withIndex("by_company_scope_invoice", (q) => q.eq("companyId", invoice.companyId).eq("scope.invoiceId", invoice._id))
    .order("desc")
    .take(20);
  const agreed = own.find((row) => row.status === "active" && row.customerId === invoice.customerId);
  if (agreed) return agreed;
  if (!invoice.bookingSessionId) return null;
  const rows = await ctx.db
    .query("paymentAuthorizations")
    .withIndex("by_company_session", (q) => q.eq("companyId", invoice.companyId).eq("scope.sessionId", invoice.bookingSessionId!))
    .take(20);
  return rows.find((row) => row.status === "active" && row.customerId === invoice.customerId) ?? null;
}

/** What the Owner sees on an invoice whose customer agreed to a later charge: the words, the card and how it went. */
export async function savedCardView(ctx: Ctx, invoice: Doc<"invoices">, payments: Doc<"payments">[]) {
  const row = await authorizationFor(ctx, invoice);
  // A hold has its own panel, and this one's "charge it now" isn't what they agreed to.
  if (!row || row.hold) return null;
  const tried = payments.filter((p) => p.automatic && p.status !== "canceled").at(-1);
  return { words: row.words, method: cardOf(row).methodLabel ?? "The card they paid with", maxCents: row.maxCents, grantedAt: row.grantedAt, tried: tried ? { status: tried.status, problem: tried.problem ?? null } : null };
}

/** The booking rule a saved card is charged under: a plan's own, or the one for the rest of a booking. */
const chargedUnder = (authorization: Pick<Doc<"paymentAuthorizations">, "scope">) => (authorization.scope.kind === "plan" ? "plans" : "auto_balance");

export type Collected = { state: "charging"; paymentId: Id<"payments"> } | { state: "settled" | "waiting" | "person" | "off"; why: string };

/** Open work on the visit that says something was wrong with it. A person settles that before money is taken for it. */
async function disputedVisit(ctx: Ctx, job: Doc<"jobs">): Promise<boolean> {
  const recovery = await ctx.db
    .query("retentionCases")
    .withIndex("by_company_job", (q) => q.eq("companyId", job.companyId).eq("jobId", job._id))
    .take(20);
  if (recovery.some((row) => row.kind === "recovery" && row.status !== "closed")) return true;
  const quality = await ctx.db
    .query("qualityCases")
    .withIndex("by_company_job", (q) => q.eq("companyId", job.companyId).eq("jobId", job._id))
    .take(20);
  return quality.some((row) => row.stage !== "closed");
}

/** The visits an invoice bills. None for one that bills a month. */
export async function visitsOf(ctx: Ctx, invoice: Pick<Doc<"invoices">, "jobId" | "coveredJobIds">): Promise<Doc<"jobs">[]> {
  const ids = invoice.coveredJobIds?.length ? invoice.coveredJobIds : invoice.jobId ? [invoice.jobId] : [];
  return (await Promise.all(ids.map((id) => ctx.db.get(id)))).filter((job): job is Doc<"jobs"> => job !== null);
}

export type NotYet = { code: "cancelled" | "not_finished" | "not_reviewed" | "share" | "concern" | "bank_dispute"; state: "waiting" | "person"; why: string };

/**
 * Why nothing may be taken for this invoice's work yet, or null. One answer for a saved card and for a hold: every visit is
 * finished and reviewed, nothing cancelled is still billed, and nobody has raised a concern or a dispute.
 */
export async function whyNotYet(ctx: Ctx, invoice: Doc<"invoices">, by?: Actor): Promise<NotYet | null> {
  const visits = await visitsOf(ctx, invoice);
  const live = visits.filter((job) => job.status !== "cancelled");
  if (visits.length && !live.length) return { code: "cancelled", state: "person", why: "The work was cancelled, so nothing is charged." };
  for (const job of live) if (job.status === "completed" && (await disputedVisit(ctx, job))) return { code: "concern", state: "person", why: "There is an open concern about this visit. Settle it first." };
  if (live.some((job) => job.status !== "completed")) return { code: "not_finished", state: "waiting", why: live.length > 1 ? "Collected once both visits are finished." : "Collected once the visit is finished." };
  // A person looked at the work before it is paid for. One closed without a review is for the Owner to decide.
  if (!by && live.some((job) => job.completionReview?.decision !== "closed")) return { code: "not_reviewed", state: "person", why: "The visit was closed without a review, so the saved card isn't charged by itself." };
  for (const job of visits) if (job.status === "cancelled" && (afterCancelling(invoice, job._id)?.creditCents ?? 0) > 0) return { code: "share", state: "person", why: "A cancelled visit's share is still on the invoice. Credit it first." };
  const payments = await ctx.db
    .query("payments")
    .withIndex("by_company_invoice", (q) => q.eq("companyId", invoice.companyId).eq("invoiceId", invoice._id))
    .take(200);
  if (payments.some((p) => ["open", "lost", "prevented"].includes(disputeState(p)))) return { code: "bank_dispute", state: "person", why: "The customer disputed a payment on this invoice with their bank." };
  return null;
}

/** The rest of this invoice is a hold's to collect: the hold decides, and nothing is charged beside it or instead of it. */
async function collectFromHold(ctx: MutationCtx, invoice: Doc<"invoices">, held: Doc<"paymentHolds">, by?: Actor): Promise<Collected> {
  const authorization = await ctx.db.get(held.authorizationId);
  if (authorization?.collectAt !== undefined) await ctx.db.patch(authorization._id, { collectAt: undefined, collectInvoiceId: undefined, updatedAt: Date.now() });
  if (invoice.status !== "open") return { state: "settled", why: invoice.status === "paid" ? "It is already paid." : "It isn't open." };
  const hold = (await look(ctx, held._id, by))!;
  if (hold.state === "capture_pending" && hold.paymentId) return { state: "charging", paymentId: hold.paymentId };
  if (hold.state === "captured") return { state: "settled", why: "The hold was already collected." };
  const early = await whyNotYet(ctx, invoice, by);
  if (HOLDING.has(hold.state)) return hold.state === "reconciliation_required" || hold.operationId ? { state: "waiting", why: "The bank's last answer is still being checked, so nothing new is asked of it." } : { state: hold.block ? "person" : (early?.state ?? "person"), why: early?.why ?? "The hold can't be collected right now. Its reason is shown beside it." };
  if (early) return { state: early.state, why: early.why };
  if (invoice.totals.balanceCents - invoice.totals.processingCents <= 0) return { state: "settled", why: "Nothing is owed." };
  return ask(ctx, (await ctx.db.get(invoice._id))!, "The hold on the customer's card ended before it was collected, so no money was taken from it.");
}

/**
 * Collects what an invoice still asks for, or says why it doesn't. Asked by a finished visit, by the hourly sweep when that
 * was lost, or by the Owner; asked twice it does the same thing once. `by`: the Owner, who can also collect for a visit
 * closed without a review.
 */
export async function collect(ctx: MutationCtx, invoiceId: Id<"invoices">, by?: Actor): Promise<Collected> {
  const invoice = await ctx.db.get(invoiceId);
  if (!invoice) return { state: "settled", why: "The invoice no longer exists." };
  const held = await holdForInvoice(ctx, invoice);
  if (held) return collectFromHold(ctx, invoice, held, by);
  const authorization = await authorizationFor(ctx, invoice);
  if (!authorization) return { state: "off", why: "The customer didn't agree to have a card charged for this." };
  const done = async (answer: Collected): Promise<Collected> => {
    if (authorization.collectAt !== undefined) await ctx.db.patch(authorization._id, { collectAt: undefined, collectInvoiceId: undefined, updatedAt: Date.now() });
    return answer;
  };
  const later = async (wait: number, why: string): Promise<Collected> => {
    const at = Date.now() + wait;
    await ctx.db.patch(authorization._id, { collectAt: at, collectInvoiceId: invoiceId, updatedAt: Date.now() });
    await ctx.scheduler.runAt(at, internal.financeAutopay.run, { invoiceId });
    return { state: "waiting", why };
  };
  if (invoice.status !== "open") return done({ state: "settled", why: invoice.status === "paid" ? "It is already paid." : "It isn't open." });
  const company = (await ctx.db.get(invoice.companyId))!;
  const settings = await bookingSettingsOf(ctx, company);
  if (company.suspendedAt || !capabilityOn(settings, chargedUnder(authorization))) return done({ state: "off", why: "Automatic collection is switched off in the booking rules, so the customer pays by link." });
  // They agreed to have a hold collected, and to nothing else: without one, a new charge isn't made in its place.
  if (!authorization.stripe) {
    const early = await whyNotYet(ctx, invoice, by);
    return done(early ? { state: early.state, why: early.why } : await ask(ctx, invoice, "The customer agreed to a hold on their card, and there isn't one."));
  }
  // The emergency stop (docs/recurring/03-controls-and-rollback.md). What is owed is still owed, and the customer can still pay by link.
  if (!(await controlOn(ctx, invoice.companyId, "collect"))) return later(60 * MINUTE, "Charging saved cards is switched off for now. Nothing is charged until it is on again.");
  const account = await savedCardAccount(ctx, invoice.companyId);
  if (!account || account.accountId !== authorization.stripe.accountId || account.livemode !== authorization.stripe.livemode) return done(await ask(ctx, invoice, "The saved card is on a Stripe account that isn't connected any more."));

  const early = await whyNotYet(ctx, invoice, by);
  if (early) return done({ state: early.state, why: early.why });
  // They agreed to have a hold collected, and to nothing else: without one, a new charge isn't made in its place.
  if (authorization.hold) return done(await ask(ctx, invoice, "The customer agreed to a hold on their card, and there isn't one."));

  const payments = await ctx.db
    .query("payments")
    .withIndex("by_company_invoice", (q) => q.eq("companyId", invoice.companyId).eq("invoiceId", invoiceId))
    .take(200);
  // Once. A declined card is never tried again by itself, and two requests for the same charge are one.
  const tried = payments.filter((p) => p.automatic);
  if (tried.some((p) => !(p.status === "canceled" && p.stripe?.createTries === 0))) return done({ state: "settled", why: "The saved card was already charged, or tried, for this invoice." });
  const owed = invoice.totals.balanceCents - invoice.totals.processingCents;
  if (owed <= 0) return invoice.totals.processingCents > 0 ? later(PAYING_NOW, "A payment is on its way.") : done({ state: "settled", why: "Nothing is owed." });
  // The customer may be paying by link at this moment, or Square's page may still be open. Theirs first.
  const open = payments.filter((p) => p.status === "awaiting_customer" || p.status === "checking" || (p.status === "failed" && Boolean(p.stripe?.paymentIntentId)));
  if (open.length) {
    if (open.some((p) => Date.now() - p.createdAt > PAYING_NOW)) await ctx.scheduler.runAfter(0, internal.financeAutopay.closeOpen, { invoiceId });
    return later(5 * MINUTE, "The customer has a payment open for this invoice.");
  }
  const most = invoice.bookingSessionId ? (authorization.firstMaxCents ?? authorization.maxCents) : authorization.maxCents;
  if (owed > most) return done(await ask(ctx, invoice, `${dollars(owed)} is more than the ${dollars(most)} the customer agreed to.`));
  if (owed < MIN_CENTS.stripe) return done({ state: "person", why: "What is left is less than Stripe takes for a card." });

  const now = Date.now();
  const paymentId = await ctx.db.insert("payments", {
    companyId: invoice.companyId,
    invoiceId,
    customerId: invoice.customerId,
    amountCents: owed,
    method: "card",
    source: "stripe",
    // Processing from the start: nothing else may ask for this money while Stripe is asked.
    status: "processing",
    clientKey: `auto-${invoiceId}-${tried.length + 1}`,
    stripe: { accountId: account.accountId, livemode: account.livemode, createTries: 0, ...(authorization.stripe.methodLabel ? { methodLabel: authorization.stripe.methodLabel } : {}) },
    authorizationId: authorization._id,
    automatic: true,
    refundedCents: 0,
    createdAt: now,
    updatedAt: now,
  });
  if (invoice.depositCents && invoice.balanceRequestedAt === undefined) await ctx.db.patch(invoiceId, { balanceRequestedAt: now, updatedAt: now });
  await recompute(ctx, invoiceId);
  await recordEvent(ctx, { companyId: invoice.companyId, type: "payment.started", actor: by ?? SYSTEM, subject: { table: "payments", id: paymentId }, data: { amountCents: owed, source: "saved_card" } });
  await ctx.scheduler.runAfter(0, internal.financeStripe.createIntent, { paymentId });
  return done({ state: "charging", paymentId });
}

/** Asks for the rest with the invoice's own pay link instead, and tells the office once. The customer's booking page has the link. */
async function ask(ctx: MutationCtx, invoice: Doc<"invoices">, why: string): Promise<Collected> {
  await requestByLink(ctx, invoice, why);
  return { state: "person", why };
}

export async function requestByLink(ctx: MutationCtx, invoice: Doc<"invoices">, why: string): Promise<void> {
  if (invoice.status !== "open") return;
  const now = Date.now();
  const company = (await ctx.db.get(invoice.companyId))!;
  const terms = settingsOf(await settingsRow(ctx, invoice.companyId)).paymentTermsDays;
  await ctx.db.patch(invoice._id, { ...(invoice.depositCents ? { balanceRequestedAt: invoice.balanceRequestedAt ?? now } : {}), dueAt: dueAfterDays(now, terms, company.timezone), updatedAt: now });
  const key = `autopay:${invoice._id}`;
  if (await liveTaskByKey(ctx, invoice.companyId, key)) return;
  await openTask(ctx, {
    companyId: invoice.companyId,
    agent: "sales",
    title: `Saved card not charged: ${dollars(invoice.totals.balanceCents)} on ${invoice.number ?? "an invoice"}`.slice(0, 200),
    nextAction: `${why} Send the customer the invoice's pay link from Revenue. ${invoice.servicePlan ? "Their plan's visits go on unless you pause it in Clients." : "Their booking page shows it too."} Nothing more is charged for this by itself.`.slice(0, 500),
    dueAt: now + 24 * 60 * MINUTE,
    completionCondition: "The invoice is paid, or another arrangement is recorded on it.",
    ...(invoice.bookingSessionId ? { about: { table: "bookingSessions" as const, id: invoice.bookingSessionId } } : { about: { table: "customers" as const, id: invoice.customerId } }),
    key,
    actor: SYSTEM,
  });
}

/** An automatic charge settled either way: a decline or a bank that wants the customer goes to the pay link. */
export async function automaticSettled(ctx: MutationCtx, payment: Doc<"payments">, status: Doc<"payments">["status"], why?: string): Promise<void> {
  if (!payment.automatic) return;
  const invoice = (await ctx.db.get(payment.invoiceId))!;
  if (status === "failed" || status === "canceled") await requestByLink(ctx, invoice, why ?? payment.problem ?? "The card was declined.");
  if (status === "succeeded") {
    const task = await liveTaskByKey(ctx, payment.companyId, `autopay:${payment.invoiceId}`);
    if (task) await setTaskState(ctx, task, "done", { outcome: "The invoice was paid.", closedAt: Date.now() }, SYSTEM);
  }
}

/** Looks at an invoice whose time has come now, and again by the sweep if this is lost. Nothing happens without a permission. */
export async function collectSoon(ctx: MutationCtx, invoiceId: Id<"invoices">): Promise<void> {
  const invoice = await ctx.db.get(invoiceId);
  const authorization = invoice ? await authorizationFor(ctx, invoice) : null;
  // The hold it was counting on ended, or they took their permission back: somebody still asks for what is owed.
  if (invoice && !authorization && (await holdForInvoice(ctx, invoice))) return void (await ctx.scheduler.runAfter(0, internal.financeAutopay.run, { invoiceId }));
  if (!authorization) return;
  await ctx.db.patch(authorization._id, { collectAt: Date.now(), collectInvoiceId: invoiceId, updatedAt: Date.now() });
  await ctx.scheduler.runAfter(0, internal.financeAutopay.run, { invoiceId });
}

/** A visit was finished and reviewed: what its invoice still asks for is looked at. A plan's visit gets its invoice first. */
export async function visitFinished(ctx: MutationCtx, job: Doc<"jobs">): Promise<void> {
  // A hold for this visit is looked at in this same step, so its review and its collection can't be pulled apart.
  await visitChanged(ctx, job);
  await ctx.scheduler.runAfter(0, internal.financeAutopay.afterVisit, { jobId: job._id });
  // Whoever sent this customer is thanked once their first visit was finished and looked at.
  const referral = await referralOfVisit(ctx, job);
  if (referral) await settleReferral(ctx, referral);
  const planned = await invoiceForVisit(ctx, job);
  if (planned) return collectSoon(ctx, planned);
  const session = job.purchase
    ? await ctx.db.get(job.purchase.sessionId)
    : await ctx.db
        .query("invoices")
        .withIndex("by_company_job", (q) => q.eq("companyId", job.companyId).eq("jobId", job._id))
        .take(10)
        .then((rows) => rows.find((row) => row.status !== "void" && row.bookingSessionId))
        .then((invoice) => (invoice?.bookingSessionId ? ctx.db.get(invoice.bookingSessionId) : null));
  const invoice = session?.invoiceId ? await ctx.db.get(session.invoiceId) : null;
  if (invoice && invoice.companyId === job.companyId) await collectSoon(ctx, invoice._id);
}

/**
 * A visit was closed and its invoice still asks for the deposit only: the rest is asked for now, as customers are told when they
 * book ("Invoiced after the visit"), unless the company switched that off. From here the pay link asks for it. The message with
 * it waits for the Owner like every other. Left to a person: a card that will be charged for it instead, another visit on the
 * same invoice still ahead or cancelled and not credited, and an open concern or a dispute. Finance shows those as finished
 * visits with the balance not requested.
 */
export async function askForRest(ctx: MutationCtx, jobId: Id<"jobs">): Promise<void> {
  const job = await ctx.db.get(jobId);
  const company = job ? await ctx.db.get(job.companyId) : null;
  if (!job || job.status !== "completed" || !company || company.suspendedAt || company.closingAt) return;
  const settings = settingsOf(await settingsRow(ctx, company._id));
  if (!settings.requestBalance) return;
  const own = await ctx.db
    .query("invoices")
    .withIndex("by_company_job", (q) => q.eq("companyId", company._id).eq("jobId", jobId))
    .take(10);
  // The second of two visits bought together is on the first one's invoice.
  const bought = job.purchase ? (await ctx.db.get(job.purchase.sessionId))?.invoiceId : undefined;
  const invoice = own.find((row) => row.status === "open") ?? (bought ? await ctx.db.get(bought) : null);
  if (!invoice || invoice.companyId !== company._id || invoice.status !== "open" || !inDepositStage(invoice)) return;
  if (invoice.totals.balanceCents - invoice.totals.processingCents <= 0) return;
  // The bank holds this money for the invoice. Asking for it as well would be asking twice: the hold asks if it ends uncollected.
  if (invoice.protection) return;
  const card = await authorizationFor(ctx, invoice);
  if (card && capabilityOn(await bookingSettingsOf(ctx, company), chargedUnder(card))) return;
  const visits = await visitsOf(ctx, invoice);
  for (const visit of visits) {
    if (visit.status === "cancelled" ? (afterCancelling(invoice, visit._id)?.creditCents ?? 0) > 0 : visit.status !== "completed" || (await disputedVisit(ctx, visit))) return;
  }
  const payments = await ctx.db
    .query("payments")
    .withIndex("by_company_invoice", (q) => q.eq("companyId", company._id).eq("invoiceId", invoice._id))
    .take(200);
  if (payments.some((p) => ["open", "lost", "prevented"].includes(disputeState(p)))) return;
  const now = Date.now();
  await ctx.db.patch(invoice._id, { balanceRequestedAt: now, dueAt: dueAfterDays(now, settings.paymentTermsDays, company.timezone), updatedAt: now });
  await recordEvent(ctx, { companyId: company._id, type: "invoice.balance_requested", actor: SYSTEM, subject: { table: "invoices", id: invoice._id }, data: { amountCents: invoice.totals.balanceCents, automatic: true } });
  await prepareDraft(ctx, { invoice: (await ctx.db.get(invoice._id))!, stage: "invoice", preparedBy: { kind: "selestial" }, actor: SYSTEM });
}

/** The customer, or the company for them, takes the permission back. A charge already with Stripe is not undone by it. */
export async function stop(ctx: MutationCtx, authorization: Doc<"paymentAuthorizations">, by: "customer" | Id<"members">, actor: Actor = SYSTEM): Promise<void> {
  if (authorization.status === "stopped") return;
  const now = Date.now();
  await ctx.db.patch(authorization._id, { status: "stopped", stopped: { at: now, by }, collectAt: undefined, collectInvoiceId: undefined, updatedAt: now });
  await permissionStopped(ctx, authorization);
  await recordEvent(ctx, { companyId: authorization.companyId, type: "payment_authorization.stopped", actor, subject: { table: "customers", id: authorization.customerId }, data: { by: by === "customer" ? "customer" : "company" } });
}
