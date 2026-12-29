/**
 * Taking a booking's payment through Finance (docs/finance/00-plan.md), never beside it.
 *
 * The booking becomes an ordinary Finance invoice for the customer: the engine's lines, the company's tax
 * rate, and a deposit when the policy asks for one. The payment is an ordinary `payments` row on the
 * company's own connected Stripe account, created with the payment's id as Stripe's idempotency key
 * (convex/financeStripe.ts). The amount is the server's: the page never names one. Whether money arrived
 * is only ever Stripe's answer, read by a verified webhook or by asking Stripe; a redirect or a query
 * parameter proves nothing. When Finance records a change, `bookingPaymentChanged` tells the booking.
 *
 * This is the company's customer money. Selestial's own subscription and credits are elsewhere and never
 * touch these rows.
 */
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { cancelStartedPayments } from "../../finance";
import { extendHolds } from "./capacity";
import { closeUnpaidCheckout } from "./checkout";
import { userError } from "../errors";
import { recordEvent } from "../events";
import { amountRequested } from "../finance/invoiceState";
import { recompute } from "../finance/ledger";
import { emptyTotals } from "../finance/ledger";
import { cleanLines } from "../finance/money";
import { newPublicId } from "../finance/payLinks";
import { invoiceNumber, settingsOf, settingsRow } from "../finance/settings";
import { startSquareAttempt } from "../../financeSquarePay";
import { onlinePaymentState } from "../finance/provider";
import { linkOrigin } from "../dispatch/links";
import { returnOrigin } from "../invitations";
import { stripeConfig } from "../finance/stripe";
import { currentStripeAccount } from "../finance/stripeState";
import type { InvoiceLine } from "../finance/schema";
import { allow } from "../rateLimit";
import { ensureCustomer, ensureProperty } from "./handoff";
import { funnel } from "./funnel";
import { matchesAccepted, matchesAcceptedPrice } from "./logic";
import { termsAccepted } from "./sameDay";
import { grant } from "../finance/autopay";
import { autopayOffer, customerName, finishReason, load, policiesPending, quotedRow, type Loaded } from "./session";
import { liveTaskByKey, openTask } from "../taskState";

const MINUTE = 60_000;
/** How long a paid customer's time stays theirs while they finish their details. */
const PAID_HOLD = 24 * 60 * MINUTE;
/** How long after a payment the office is told that its details are still missing. */
const DETAILS_CHASE = 30 * MINUTE;

const KIND: Record<Doc<"bookingExperiences">["kind"], Doc<"customers">["kind"]> = { residential: "home", recurring: "home", campaign: "home", commercial: "commercial", short_term_rental: "short_term_rental" };

/**
 * The engine's lines as invoice lines. A line that takes money off is a discount line, as Finance requires. Two visits are
 * billed on one invoice, each line saying which visit it is for and taxed as that visit's service is.
 */
export function invoiceLines(quote: NonNullable<Doc<"bookingSessions">["quote"]>, first: { name: string; taxable: boolean }, second?: { name: string; taxable: boolean }): InvoiceLine[] {
  const lines: InvoiceLine[] = [];
  let i = 0;
  for (const line of quote.lines) {
    if (line.kind === "billed_later" || line.amountCents === 0) continue;
    i += 1;
    const other = line.visit === 2 && second ? second : null;
    const { name: serviceName, taxable } = other ?? first;
    const which = second ? `${other ? "Second" : "First"} visit: ` : "";
    const discount = line.amountCents < 0;
    // More than one of an extra says how many on the invoice too ("2 × $25.00 per oven"), as the customer's review does.
    const many = line.kind === "add_on" && line.detail && !line.detail.startsWith("1 × ") ? ` (${line.detail})` : "";
    const label = which + (line.key.startsWith("space:") ? `${serviceName}: ${line.label} (${line.detail})` : line.kind === "base" ? `${serviceName}${line.detail ? ` — ${line.detail}` : ""}` : `${line.label}${many}`);
    lines.push({ id: other ? `bk2-${i}` : `bk${i}`, kind: discount ? "discount" : line.kind === "add_on" ? "item" : "service", description: label.slice(0, 190), quantity: 1, unitCents: line.amountCents, amountCents: line.amountCents, taxable, ...(line.kind === "base" ? { serviceId: other ? quote.pair!.second.serviceKey : quote.serviceKey } : {}) });
  }
  return cleanLines(lines);
}

/**
 * Why a visit booked for today can't be paid for any more, or null. The cutoff was checked when the time was chosen and
 * when its terms were accepted; what was accepted in time is still theirs while it is held. A rule that was turned off,
 * a service taken out of it, new words, or a start that has passed stop it here.
 */
function sameDayStop(session: Doc<"bookingSessions">, L: Loaded): string | null {
  const time = session.schedule;
  if (!time?.sameDay) return null;
  const rule = L.settings.scheduling.sameDay;
  if (!rule || !session.selection || !rule.serviceKeys.includes(session.selection.serviceKey) || time.startsAt <= Date.now()) return "Today can't be booked any more, so nothing was charged. Please choose another day.";
  return termsAccepted(L, time, session.sameDayAccepted) ? null : "The terms for a same-day visit changed, so nothing was charged. Please read and accept them first.";
}

/**
 * Starts the customer's payment for exactly what they accepted. Everything else must already be done:
 * a firm, accepted price, a live hold on the time, a signed agreement when one is required, and (unless
 * the experience takes details after payment) every required detail.
 */
export async function startBookingPayment(ctx: MutationCtx, session: Doc<"bookingSessions">, clientKey: string, returnTo?: string): Promise<{ paymentId: Id<"payments"> } | { refused: string }> {
  if (!/^[\w-]{8,80}$/.test(clientKey)) throw userError("Reload the page and try again.");
  const repeat = await ctx.db
    .query("payments")
    .withIndex("by_company_clientKey", (q) => q.eq("companyId", session.companyId).eq("clientKey", clientKey))
    .unique();
  if (repeat) {
    if (repeat.invoiceId !== session.invoiceId) throw userError("Reload the page and try again.");
    return { paymentId: repeat._id };
  }
  if (!(await allow(ctx, `booking-pay:${session._id}`, 10, 15 * MINUTE))) return { refused: "Too many tries. Please wait a few minutes and try again." };
  if (session.test) throw userError("A test booking never takes a real payment.");
  // What was received, or is on its way, is never asked for again: a second tab or the back button must not start a
  // second charge (platform review P3-002).
  if (session.paymentState === "succeeded") return { refused: "Your payment was received. There's nothing more to pay now." };
  if (session.paymentState === "processing") return { refused: "Your payment is being processed. There's nothing more to pay now." };
  const already = session.invoiceId ? await ctx.db.get(session.invoiceId) : null;
  if (already && already.status !== "void" && already.totals.processingCents > 0) return { refused: "Your payment is being processed. There's nothing more to pay now." };
  const company = (await ctx.db.get(session.companyId))!;
  const L = await load(ctx, session, company);
  const quote = session.quote;
  if (!quote || quote.outcome !== "firm" || quote.grandTotalCents === null) throw userError("There's no firm price to pay yet.");
  if (session.inArea === false) throw userError(`We don't currently serve ${session.address ? "this address" : session.postalCode}, so nothing was charged.`);
  if (session.inArea !== true) throw userError("We're still checking that we serve this address, so nothing can be paid yet.");
  if (finishReason(session, L, quote)) throw userError("This booking is sent as a request, so nothing is paid online.");
  if (!matchesAcceptedPrice(quote, session.accepted ?? null)) return { refused: "The price or amount due now changed. Review and accept the updated terms before paying." };
  if (!matchesAccepted(quote, session.accepted ?? null, session.schedule?.startsAt, session.followUp?.startsAt)) return { refused: "The arrival time changed. Review and accept it before paying." };
  if (quote.dueNowCents <= 0) throw userError("Nothing needs to be paid now.");
  const today = sameDayStop(session, L);
  if (today) return { refused: today };
  if (policiesPending(session, L)) throw userError("Please acknowledge the policies first.");
  if (await planPending(ctx, session, L)) return { refused: "Please read and agree to the plan's terms before paying." };
  if (session.capacityState !== "held") throw userError(session.capacityState === "expired" ? "The time you chose is no longer held. Please choose a time again." : quote.pair ? "Choose a time for both visits first." : "Choose a time first.");
  if (session.agreementState === "pending") throw userError("Please sign the agreement first.");
  if (L.def.behavior.detailsTiming === "before_payment" && session.answersState !== "complete") throw userError("Please finish the property details first.");
  if (!L.eligible.ok) throw userError(L.eligible.why ?? "This company isn't taking online bookings right now.");
  const online = await onlinePaymentState(ctx, company._id);
  if (quote.dueNowCents < online.minCents) throw userError(`${L.settings.profile.displayName || company.name} can't take an amount this small online. Please contact them to book.`);
  const config = stripeConfig();
  const account = await currentStripeAccount(ctx, company._id);
  const unavailable = `${L.settings.profile.displayName || company.name} can't take card payments right now. Please contact them directly.`;
  // Square sends the customer back to this booking page, which must be one of Selestial's own addresses.
  const back = online.provider === "square" ? bookingReturn(returnTo) : null;
  if (online.provider === "square") {
    if (!online.connection) throw userError(unavailable);
    // Not the provider's fault: this page's address isn't one Square may send people back to.
    if (!back) throw userError(`The payment can't be started from this address. Open the booking link ${L.settings.profile.displayName || company.name} shared, then try again.`);
  } else if (!config || !account?.accountId || account.status !== "active" || account.livemode !== config.livemode || !config.publishableKey) throw userError(unavailable);

  const kind = KIND[L.experience.kind];
  const customerId = await ensureCustomer(ctx, session, kind);
  const propertyId = await ensureProperty(ctx, session, customerId, kind);
  const fresh = (await ctx.db.get(session._id))!;
  const now = Date.now();

  // The invoice: reused while it still says exactly this; otherwise a new one (the old one voided with a reason).
  let invoice = fresh.invoiceId ? await ctx.db.get(fresh.invoiceId) : null;
  const deposit = quote.dueNowCents < quote.grandTotalCents ? quote.dueNowCents : undefined;
  if (invoice && (invoice.status !== "open" || invoice.propertyId !== (propertyId ?? undefined) || invoice.totals.totalCents !== quote.grandTotalCents || invoice.depositCents !== deposit)) {
    await closeUnpaidCheckout(ctx, fresh, "The booking's price changed before payment.");
    invoice = null;
  }
  if (!invoice) {
    const fin = settingsOf(await settingsRow(ctx, company._id));
    const billed = async (part: Pick<typeof quote, "serviceKey" | "versionId" | "serviceId">) => ({ name: (await quotedRow(ctx, L, part))!.spec.name, taxable: fin.taxableServiceIds.includes(part.serviceKey) && (fin.taxRateBps ?? 0) > 0 });
    const lines = invoiceLines(quote, await billed(quote), quote.pair ? await billed(quote.pair.second) : undefined);
    const taxable = lines.some((line) => line.taxable);
    const finRow = await settingsRow(ctx, company._id);
    const number = invoiceNumber(fin);
    if (finRow) await ctx.db.patch(finRow._id, { nextInvoiceNumber: fin.nextInvoiceNumber + 1 });
    else await ctx.db.insert("financeSettings", { companyId: company._id, taxableServiceIds: [], paymentTermsDays: fin.paymentTermsDays, allowPartialPayments: fin.allowPartialPayments, nextInvoiceNumber: fin.nextInvoiceNumber + 1, invoicePrefix: fin.invoicePrefix, revision: 0, updatedAt: now });
    const invoiceId = await ctx.db.insert("invoices", {
      companyId: company._id,
      customerId,
      ...(propertyId ? { propertyId } : {}),
      number,
      status: "open",
      lines,
      taxRateBps: taxable ? (fin.taxRateBps ?? 0) : 0,
      ...(taxable ? { taxLabel: fin.taxLabel } : {}),
      totals: emptyTotals(),
      ...(deposit !== undefined ? { depositCents: deposit } : {}),
      // The rest of one purchase falls due once, with its last visit.
      dueAt: (quote.pair ? fresh.followUp?.startsAt : undefined) ?? fresh.schedule?.startsAt ?? now,
      memo: `Online booking${fresh.schedule ? ` for ${[fresh.schedule, ...(quote.pair && fresh.followUp ? [fresh.followUp] : [])].map((time) => new Intl.DateTimeFormat("en-US", { timeZone: company.timezone, month: "long", day: "numeric", year: "numeric" }).format(new Date(time.startsAt))).join(" and ")}` : ""}.${quote.policy?.balanceTerms && deposit !== undefined ? ` ${quote.policy.balanceTerms}` : ""}`.slice(0, 500),
      revision: 1,
      publicId: newPublicId(),
      issuedAt: now,
      bookingSessionId: session._id,
      createdAt: now,
      updatedAt: now,
    });
    invoice = await recompute(ctx, invoiceId);
    // Never charge a different amount than the customer accepted.
    if (invoice.totals.totalCents !== quote.grandTotalCents || amountRequested(invoice) !== quote.dueNowCents) {
      await ctx.db.patch(invoiceId, { status: "void", voided: { at: now, reason: "The invoice didn't match the booking's accepted price." }, updatedAt: now });
      throw userError("The price couldn't be confirmed. Nothing was charged. Please reload and try again.");
    }
    await recordEvent(ctx, { companyId: company._id, type: "invoice.issued", actor: { kind: "system" }, subject: { table: "invoices", id: invoiceId }, data: { amountCents: invoice.totals.totalCents, number, depositCents: deposit ?? null, source: "booking" } });
    await ctx.db.patch(session._id, { invoiceId });
  }

  // Ticked, for exactly these words: the card is saved with this payment for the rest of this booking and nothing else.
  const offer = fresh.autopay && online.provider === "stripe" ? await autopayOffer(ctx, L, quote, fresh.schedule?.date) : null;
  if (fresh.autopay && !quote.plan && offer?.hash !== fresh.autopay.hash) {
    await ctx.db.patch(session._id, { autopay: undefined });
    if (offer) return { refused: "The amount charged later changed. Please read and tick it again, or pay without it." };
  }
  // A plan paid by link keeps no card.
  const saves = offer && fresh.autopay && (!quote.plan || quote.plan.collect === "card") ? offer : null;
  const authorizationId = saves && fresh.autopay ? await grant(ctx, { companyId: company._id, customerId, scope: { kind: quote.plan ? "plan" : "booking", sessionId: session._id }, offer: saves, account: { accountId: account!.accountId!, livemode: account!.livemode }, at: fresh.autopay.at }) : undefined;

  const paymentId =
    online.provider === "square"
      ? await startSquareAttempt(ctx, { invoice, connection: online.connection!, amountCents: quote.dueNowCents, tipCents: 0, clientKey, returnTo: back! })
      : await ctx.db.insert("payments", {
          companyId: company._id,
          invoiceId: invoice._id,
          customerId,
          amountCents: quote.dueNowCents,
          method: "card",
          source: "stripe",
          status: "awaiting_customer",
          clientKey,
          stripe: { accountId: account!.accountId!, livemode: account!.livemode, createTries: 0 },
          ...(authorizationId ? { authorizationId } : {}),
          refundedCents: 0,
          createdAt: now,
          updatedAt: now,
        });
  await cancelStartedPayments(ctx, invoice._id, paymentId);
  // A Square attempt records its own start (financeSquarePay.startSquareAttempt).
  if (online.provider === "stripe") await recordEvent(ctx, { companyId: company._id, type: "payment.started", actor: { kind: "system" }, subject: { table: "payments", id: paymentId }, data: { amountCents: quote.dueNowCents, source: "booking" } });
  // The time stays held while the customer is paying.
  await extendHolds(ctx, company._id, session._id, now + 20 * MINUTE);
  await ctx.db.patch(session._id, { paymentId, paymentState: "started", payBeforeTime: undefined, updatedAt: now });
  await funnel(ctx, (await ctx.db.get(session._id))!, "payment_started", { amountCents: quote.dueNowCents });
  if (online.provider === "stripe") await ctx.scheduler.runAfter(0, internal.financeStripe.createIntent, { paymentId });
  return { paymentId };
}

/**
 * Whether this attempt may be paid at this moment. Called by the page just before the card is confirmed or Square's
 * page opens, after everything about the booking has been worked out again. A refusal closes the attempt when it is no
 * longer for this booking, so the same form can't be paid from another tab either.
 */
export async function checkBookingPayment(ctx: MutationCtx, session: Doc<"bookingSessions">, paymentId: Id<"payments">): Promise<{ ok: true } | { ok: false; why: string }> {
  const payment = await ctx.db.get(paymentId);
  if (!payment || payment.companyId !== session.companyId || !session.invoiceId) return { ok: false, why: "This checkout is no longer open. Please start the payment again." };
  if (session.paymentState === "succeeded" || payment.status === "succeeded") return { ok: false, why: "Your payment was received. There's nothing more to pay now." };
  if (session.paymentState === "processing" || payment.status === "processing") return { ok: false, why: "Your payment is being processed. There's nothing more to pay now." };
  const stop = async (why: string) => {
    if (session.status === "active") {
      await closeUnpaidCheckout(ctx, session, "The booking changed before it was paid.");
      await ctx.db.patch(session._id, { paymentId: undefined, paymentState: "pending", updatedAt: Date.now() });
    }
    return { ok: false as const, why };
  };
  const quote = session.quote;
  const invoice = await ctx.db.get(session.invoiceId);
  if (session.paymentId !== paymentId || payment.invoiceId !== session.invoiceId || !invoice || invoice.status !== "open") return { ok: false, why: "This checkout was replaced by a newer one. Reload the page to continue." };
  if (session.inArea !== true) return stop("The service area for this booking changed, so nothing was charged. Check your ZIP code and address.");
  if (!quote || !matchesAccepted(quote, session.accepted ?? null, session.schedule?.startsAt, session.followUp?.startsAt) || payment.amountCents !== quote.dueNowCents || invoice.totals.totalCents !== quote.grandTotalCents) return stop("The price or the amount due today changed, or your time moved, so nothing was charged. Please review and accept it.");
  const L = await load(ctx, session, (await ctx.db.get(session.companyId))!);
  const today = sameDayStop(session, L);
  if (today) return stop(today);
  if (policiesPending(session, L)) return stop("Please acknowledge the policies before paying.");
  if (await planPending(ctx, session, L)) return stop("The plan's terms changed, so nothing was charged. Please read and agree to them first.");
  if (session.capacityState !== "held") return stop("The time you chose is no longer held, so nothing was charged. Please choose a time again.");
  if (session.agreementState === "pending") return stop("Please sign the agreement before paying.");
  const online = await onlinePaymentState(ctx, session.companyId);
  if (online.provider !== (payment.square ? "square" : "stripe") || !online.ready) return stop("This company's online payments changed, so nothing was charged. Please start the payment again.");
  // Square's own page takes a few minutes: the time stays held for the customer who is on their way to it.
  // Never past two hours from when it was chosen, however often this is asked: a time can't be kept by not paying.
  await extendHolds(ctx, session.companyId, session._id, Date.now() + 20 * MINUTE, 120 * MINUTE);
  return { ok: true };
}

/** A plan starts only on terms the customer agreed to exactly as they read now. */
async function planPending(ctx: MutationCtx, session: Doc<"bookingSessions">, L: Loaded): Promise<boolean> {
  if (!session.quote?.plan) return false;
  return (await autopayOffer(ctx, L, session.quote, session.schedule?.date))?.hash !== session.autopay?.hash || !session.autopay;
}

/** The booking page Square returns the customer to: an allowed Selestial address on a booking path, or nothing. */
export function bookingReturn(candidate: string | undefined): string | null {
  if (!candidate || candidate.length > 2000) return null;
  if (!URL.canParse(candidate)) return null;
  const url = new URL(candidate);
  // The host booking pages are served on is Selestial's own too, whatever it is called on this deployment.
  const origin = returnOrigin(candidate) ?? (linkOrigin() === url.origin ? url.origin : null);
  if (!origin) return null;
  if (!url.pathname.startsWith("/b/")) return null;
  url.searchParams.delete("square");
  url.hash = "";
  return `${origin}${url.pathname}${url.search}`;
}

/** Two attempts for one booking both went through at the provider. Nothing is refunded by itself: a person is told, once. */
async function paidTwice(ctx: MutationCtx, session: Doc<"bookingSessions">, payment: Doc<"payments">): Promise<void> {
  const key = `booking-paid-twice:${session._id}`;
  if (await liveTaskByKey(ctx, session.companyId, key)) return;
  await openTask(ctx, {
    companyId: session.companyId,
    agent: "sales",
    title: `Two payments for one booking: ${customerName(session) || "a customer"}`.slice(0, 200),
    nextAction: `A second payment of $${(payment.amountCents / 100).toFixed(2)} was received for the same online booking. Open its invoice in Revenue and refund the extra payment, or agree with the customer to keep it toward the balance.`,
    dueAt: Date.now() + 60 * MINUTE,
    completionCondition: "The extra payment is refunded, or the customer agreed it counts toward their balance.",
    about: { table: "bookingSessions", id: session._id },
    key,
    actor: { kind: "system" },
  });
}

/**
 * Finance recorded a change to a payment on a booking's invoice. The booking follows the money: a
 * succeeded payment is finalized (in its own step, so this never slows the payment record down).
 */
export async function bookingPaymentChanged(ctx: MutationCtx, payment: Doc<"payments">): Promise<void> {
  const invoice = await ctx.db.get(payment.invoiceId);
  if (!invoice?.bookingSessionId) return;
  const session = await ctx.db.get(invoice.bookingSessionId);
  if (!session || session.companyId !== payment.companyId) return;
  const now = Date.now();
  if (payment.status === "succeeded") {
    // The deposit is in, whichever attempt brought it: any other card form or Square page for this booking is closed, so
    // it can't be paid a second time (a deposit leaves the invoice open, so Finance doesn't do this itself).
    if (session.status !== "confirmed") await cancelStartedPayments(ctx, payment.invoiceId, payment._id);
    if (session.paymentState === "succeeded" && session.paymentId && session.paymentId !== payment._id && payment.createdAt < (session.confirmedAt ?? now + 1)) await paidTwice(ctx, session, payment);
    if (session.paymentState !== "succeeded") {
      await ctx.db.patch(session._id, { paymentState: "succeeded", paymentId: payment._id, updatedAt: now });
      // They paid for this time: it isn't given away while they type an address.
      await extendHolds(ctx, session.companyId, session._id, now + PAID_HOLD);
      await funnel(ctx, (await ctx.db.get(session._id))!, "payment_verified", { amountCents: payment.amountCents });
      await recordEvent(ctx, { companyId: session.companyId, type: "booking.payment_received", actor: { kind: "system" }, subject: { table: "bookingSessions", id: session._id }, data: { amountCents: payment.amountCents } });
    }
    await ctx.scheduler.runAfter(0, internal.bookingOps.finalize, { sessionId: session._id });
    await ctx.scheduler.runAfter(DETAILS_CHASE, internal.bookingOps.paidWithoutDetails, { sessionId: session._id });
  } else if (session.paymentId === payment._id && session.status === "active") {
    const state = payment.status === "processing" ? "processing" : payment.status === "failed" || payment.status === "canceled" ? "failed" : session.paymentState;
    if (state !== session.paymentState) await ctx.db.patch(session._id, { paymentState: state, updatedAt: now });
  }
}
