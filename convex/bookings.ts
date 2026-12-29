/**
 * Bookings: the request to perform service, and what must be true before it is confirmed.
 *
 * A booking is not a quote, an invoice, an agreement or a job. It links to each and keeps its own
 * requirements, each with its own state:
 *  - schedule: crew held for the time (convex/lib/sales/capacity.ts), or a proposed time not yet held;
 *  - payment: what is due up front, paid only when Finance records a payment (never because staff chose
 *    cash or "paid outside Selestial");
 *  - agreement: signed by the customer through their own link, when the booking needs one;
 *  - a changed price: approved by the Owner unless the Owner made it.
 *
 * Confirmation happens when every requirement is met, by a person or on its own when the last
 * requirement is met (a payment arrives, the customer signs). It re-checks capacity in the same
 * transaction: a payment that arrives after the hold lapsed does not book a time someone else took; the
 * booking goes back to staff as a conflict with the money kept on the invoice. Confirming hands the work
 * to Dispatch through a step that is retried until it is done, so closing the browser interrupts nothing.
 */
import { discountInBand } from "./lib/sales/settings";
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { requestApproval } from "./lib/approvalQueue";
import { owned } from "./lib/access";
import { bookingAgreementRequirement, defaultDocType } from "./lib/agreements/coverage";
import { createAgreement } from "./lib/agreements/store";
import { approvedStart } from "./lib/agreements/templates";
import { startRequest } from "./lib/agreements/signingStore";
import { companyMutation, companyQuery, type MemberAccess } from "./lib/builders";
import { userError } from "./lib/errors";
import { byMember, recordEvent, type Actor } from "./lib/events";
import { payToken, payUrl } from "./lib/finance/payLinks";
import { agreementGate, signedAtCurrentVersion } from "./lib/booking/agreementGate";
import { isManager, isOwner } from "./lib/roles";
import { cadenceLabel, cadenceProblem, localInstant } from "./lib/sales/cadence";
import { checkCapacity, expireHolds, holdCapacity, keepHold, liveHold, placeOf, releaseHolds, type CapacityPlace } from "./lib/sales/capacity";
import type { DraftBody } from "./lib/sales/draft";
import { issueBookingInvoice, paidUpFront } from "./lib/sales/invoices";
import { publicName } from "./lib/messaging/identity";
import { aboutHold, holdsEnding, textConfirmed } from "./lib/notices/booking";
import { longDay, windowWords } from "./lib/notices/facts";
import { noticesReleased } from "./lib/notices/settings";
import { channelFor, queueSalesMessage } from "./lib/sales/outbox";
import { createPlanFromBooking } from "./lib/sales/plans";
import { bookingDetails, detailsCheck, priceBooking, type PricedVisit } from "./lib/sales/pricing";
import { checkinDeadline, mergedDetails, missingWords, segmentOfKind } from "./lib/properties/requirements";
import { cleanDetails } from "./lib/properties/details";
import type { AgreementState, PaymentState, ScheduleState } from "./lib/sales/schema";
import { createVisit } from "./lib/sales/visits";
import { saveQuote } from "./lib/services/operations";
import { publishedByKey } from "./lib/services/store";
import { formatCents } from "./lib/services/words";
import { businessSettingsOf, checkArea } from "./lib/settings/business";
import { liveTaskByKey, openTask } from "./lib/taskState";
import { invoiceRows } from "./lib/finance/ledger";
import { cancelStartedPayments } from "./finance";
import { optionalText } from "./lib/text";
import { setMilestone } from "./sales";
import { agentBookingConfirmed } from "./lib/sales/agentBooking";
import { bookedAnotherWay, SALES, view, type Opp } from "./lib/sales/agentOpportunity";
import { internalMutation } from "./_generated/server";
import { customerFacingName } from "./lib/booking/settings";
import { greetingName } from "./lib/greeting";

type MemberCtx = MutationCtx & MemberAccess;

const DAY = 86_400_000;
const FREQUENCY_TERM: Record<string, string> = { weekly: "weekly", every_2_weeks: "every two weeks", every_4_weeks: "every four weeks", monthly: "monthly" };

/** Why a changed price that isn't approved holds the booking, in words. */
function overrideWords(state: "waiting" | "declined" | "expired"): string {
  if (state === "declined") return "The changed price was declined.";
  // The Owner let it expire: cancelling the booking reopens its draft, and booking it again asks once more (platform review P3-049).
  if (state === "expired") return "The Owner didn't decide on the changed price in time. Cancel this booking and book it again to ask once more, or book it at the calculated price.";
  return "The changed price is waiting for the Owner's approval.";
}

/** What still stands between this booking and confirmation, in words. Empty means it can be confirmed. */
export function blockers(booking: Doc<"bookings">, invoice: Doc<"invoices"> | null, hold: Doc<"capacityHolds"> | null): string[] {
  const out: string[] = [];
  if (booking.status === "cancelled") return ["The booking was cancelled."];
  if (booking.status === "confirmed") return [];
  if (booking.override && booking.override.state !== "approved") out.push(overrideWords(booking.override.state));
  if (booking.slot.proposed) out.push("The time is only proposed: confirm a time with the customer.");
  else if (!hold && booking.requirements.schedule.state !== "held") out.push("No crew is held for this time.");
  const pay = booking.requirements.payment;
  if (pay.state === "approval_needed") out.push("The payment link is waiting for an Owner or Manager.");
  else if (!paidUpFront(booking, invoice)) out.push(pay.policy === "deposit" ? `The deposit of ${formatCents(pay.dueNowCents)} hasn't been paid.` : `Payment of ${formatCents(pay.dueNowCents)} hasn't been received.`);
  const agreement = booking.requirements.agreement;
  if (agreement.state !== "not_required" && agreement.state !== "signed") out.push(agreement.state === "declined" ? "The customer declined the agreement." : "The customer hasn't signed the agreement.");
  return out;
}

// ── Requesting a booking ─────────────────────────────────────────────────────────────────────────

async function saveVisitQuote(ctx: MemberCtx, priced: PricedVisit) {
  const found = (await publishedByKey(ctx, ctx.companyId, priced.serviceKey))!;
  return saveQuote(ctx, { companyId: ctx.companyId, service: found.service, version: found.version, quoteInput: priced.input, result: priced.quote, purpose: "sales", actor: byMember(ctx) });
}

/**
 * Turns the draft into a booking request. Priced on the server again, the area and hours checked, crew
 * held for the time (unless it is only proposed), the invoice issued and the agreement started when the
 * booking needs them. Asked twice for the same draft revision, it answers with the same booking.
 */
export const request = companyMutation({
  fullPlan: true,
  args: { draftId: v.id("salesDrafts"), revision: v.number(), sendLinks: v.boolean() },
  handler: async (ctx, args) => {
    const draft = await owned(ctx, args.draftId);
    const key = `draft:${draft._id}:${args.revision}`;
    const again = await ctx.db
      .query("bookings")
      .withIndex("by_company_key", (q) => q.eq("companyId", ctx.companyId).eq("idempotencyKey", key))
      .unique();
    if (again) return { bookingId: again._id, repeated: true };
    if (draft.revision !== args.revision) throw userError("The draft changed since the summary was shown. Review it again.");
    if (draft.mode !== "booking") throw userError("This draft is a proposal. Send it as a proposal.");
    if (draft.bookingId) {
      const existing = await ctx.db.get(draft.bookingId);
      if (existing && existing.status !== "cancelled") throw userError("This draft already has a booking. Open it instead of booking again.");
    }
    if (!draft.customerId || !draft.propertyId) throw userError("Choose the customer and the service address.");
    const customer = await owned(ctx, draft.customerId);
    const property = await owned(ctx, draft.propertyId);
    if (property.customerId !== customer._id) throw userError("That address belongs to a different customer.");
    checkArea(businessSettingsOf(ctx.company), property);
    const body = draft.body as DraftBody;
    const recurring = draft.bookingKind === "recurring";
    if (recurring) {
      const cadence = body.recurring?.cadence;
      if (!cadence) throw userError("Choose how often the service repeats.");
      const problem = cadenceProblem(cadence);
      if (problem) throw userError(problem);
    }
    const details = bookingDetails(property, body);
    const pricing = await priceBooking(ctx, ctx.company, body, draft.bookingKind, property.address.postalCode, details);
    if (!pricing.visit) throw userError("Choose a published service.");
    // The details the price and schedule depend on, checked again here: the summary the person saw may be old.
    const detailState = detailsCheck(segmentOfKind(property.kind), details, pricing);
    if (detailState.missing.length) throw userError(`Add the property's ${missingWords(detailState.missing)} before booking.`);
    for (const priced of [pricing.visit, pricing.first]) {
      if (!priced) continue;
      if (priced.quote.outcome === "incomplete") throw userError(`The price needs: ${priced.quote.missing.join(", ")}.`);
      if (priced.quote.outcome === "walkthrough" || priced.quote.totalCents === null) throw userError(`${priced.quote.reasons.join(" ")} Prepare a proposal or schedule an assessment instead.`);
    }
    if (pricing.startsAt === null || pricing.endsAt === null || pricing.crew === null || pricing.firstCents === null) throw userError("Choose the date and arrival time.");
    if (pricing.startsAt < Date.now()) throw userError("That time has already passed.");
    const policy = body.payment?.policy;
    if (!policy) throw userError("Choose how the customer pays.");
    if (policy === "deposit" && (pricing.dueNowCents === null || pricing.dueNowCents <= 0 || pricing.dueNowCents >= pricing.firstCents)) throw userError("Enter a deposit above $0 and below the first visit's price.");
    if (pricing.override && !pricing.override.reason) throw userError("Give a reason for the changed price.");

    const serviceQuoteId = await saveVisitQuote(ctx, pricing.visit);
    const firstQuoteId = pricing.first ? await saveVisitQuote(ctx, pricing.first) : null;
    const owner = isOwner(ctx.role);
    // The Owner may change a price. Anyone else may lower it inside the Playbook's discount band; beyond that it waits for the Owner.
    const overrideState = pricing.override ? (owner || discountInBand(ctx.company, pricing.override) ? ("approved" as const) : ("waiting" as const)) : null;
    const dueNow = policy === "deposit" || policy === "full" ? (pricing.dueNowCents ?? 0) : 0;
    const proposed = body.schedule?.proposed === true;
    // Per sale, unless this customer already has a signed agreement in force for the same service line.
    const agreementNeeded = await bookingAgreementRequirement(ctx, { company: ctx.company, customerId: customer._id, segment: draft.segment, kind: draft.bookingKind, agreement: body.agreement });
    const now = Date.now();
    const bookingId = await ctx.db.insert("bookings", {
      companyId: ctx.companyId,
      draftId: draft._id,
      ...(draft.opportunityId ? { opportunityId: draft.opportunityId } : {}),
      ...(draft.quoteId ? { quoteId: draft.quoteId } : {}),
      customerId: customer._id,
      propertyId: property._id,
      kind: draft.bookingKind,
      status: "requested",
      idempotencyKey: key,
      serviceKey: pricing.visit.serviceKey,
      versionId: pricing.visit.versionId,
      quoteInput: pricing.visit.input,
      serviceQuoteId,
      // The ongoing visit's price; a different first visit, or a changed first price, is on `first`.
      priceCents: recurring ? pricing.visit.quote.totalCents! : pricing.firstCents,
      ...(pricing.first && firstQuoteId
        ? { first: { serviceKey: pricing.first.serviceKey, versionId: pricing.first.versionId, quoteInput: pricing.first.input, serviceQuoteId: firstQuoteId, priceCents: pricing.firstCents } }
        : recurring && pricing.firstCents !== pricing.visit.quote.totalCents
          ? { first: { serviceKey: pricing.visit.serviceKey, versionId: pricing.visit.versionId, quoteInput: pricing.visit.input, serviceQuoteId, priceCents: pricing.firstCents } }
          : {}),
      slot: { startsAt: pricing.startsAt, endsAt: pricing.endsAt, arrivalWindowMinutes: Math.max(0, Math.min(body.schedule?.windowMinutes ?? 60, 720)), crew: pricing.crew, proposed },
      ...(recurring && body.recurring?.cadence ? { recurring: { cadence: body.recurring.cadence, ...(body.recurring.endDate ? { endDate: body.recurring.endDate } : {}), billing: body.recurring.billing ?? "per_visit" } } : {}),
      requirements: {
        payment: { policy, dueNowCents: dueNow, state: policy === "deposit" || policy === "full" ? "link_needed" : "not_required" },
        agreement: agreementNeeded,
        schedule: { state: proposed ? "proposed" : "held" },
      },
      ...(pricing.override && overrideState ? { override: { referenceCents: pricing.override.referenceCents, proposedCents: pricing.override.proposedCents, reason: pricing.override.reason, state: overrideState } } : {}),
      instructions: { customer: optionalText(body.notes?.customer, "Customer note", 2000), cleaner: optionalText(body.notes?.cleaner, "Access notes", 2000), office: optionalText(body.notes?.office, "Office note", 2000) },
      ...(body.visitDetails && body.visitPropertyId === property._id && Object.keys(body.visitDetails).length ? { visitDetails: cleanDetails(body.visitDetails) } : {}),
      ...(body.schedule?.preferredCleanerId ? { preferredCleanerId: (await owned(ctx, body.schedule.preferredCleanerId as Id<"cleaners">))._id } : {}),
      handoff: { state: "not_started", attempts: 0 },
      createdBy: ctx.member._id,
      createdAt: now,
      updatedAt: now,
    });
    let booking = (await ctx.db.get(bookingId))!;

    // The time: held now in the same transaction as the check, or carried as a proposal.
    if (!proposed) {
      // Only cleaners who serve this place count, as in the times offered for it (salesTimes.ts).
      const place = { ...(await placeOf(ctx, property.address.postalCode, pricing.first ?? pricing.visit)), byPerson: true };
      const held = await holdCapacity(ctx, ctx.company, { bookingId, startsAt: booking.slot.startsAt, endsAt: booking.slot.endsAt, crew: booking.slot.crew, place });
      if (!held.ok) throw userError(`${held.answer.why} Choose another time, or send it as a proposed date.`);
      await patchRequirement(ctx, booking, "schedule", { state: "held", holdId: held.holdId });
    }

    // A changed price made by someone other than the Owner waits for the Owner.
    if (overrideState === "waiting") {
      const approvalId = await requestApproval(ctx, {
        companyId: ctx.companyId,
        action: "sales.discount_out_of_band",
        summary: `Change ${customer.name}'s price to ${formatCents(pricing.override!.proposedCents)} (calculated ${pricing.override!.referenceCents !== null ? formatCents(pricing.override!.referenceCents) : "—"})`,
        reason: pricing.override!.reason,
        decideBy: Math.min(now + 2 * DAY, booking.slot.startsAt),
        authorizes: "Charging this booking's first visit at the changed price, and sending the customer its payment link.",
        ifWaiting: "Nothing is sent and the booking is not confirmed.",
        proposal: { kind: "sales_price_override", bookingId },
        about: { table: "customers", id: customer._id },
      });
      booking = (await ctx.db.get(bookingId))!;
      await ctx.db.patch(bookingId, { override: { ...booking.override!, approvalId } });
    }

    // Payment up front: Owners and Managers issue the link now; Office asks an Owner or Manager first.
    booking = (await ctx.db.get(bookingId))!;
    if (booking.requirements.payment.state === "link_needed" && overrideState !== "waiting") {
      if (isManager(ctx.role)) await issueAndSend(ctx, booking, ctx.member._id, args.sendLinks, byMember(ctx));
      else await askForPaymentLink(ctx, booking, customer);
    }

    // The agreement: started from the company's terms with what the booking already knows.
    booking = (await ctx.db.get(bookingId))!;
    if (booking.requirements.agreement.state === "to_send") {
      const agreementId = await startAgreement(ctx, booking, pricing, body);
      await patchRequirement(ctx, (await ctx.db.get(bookingId))!, "agreement", { state: "to_send", agreementId, docType: booking.requirements.agreement.docType });
    }

    await ctx.db.patch(draft._id, { bookingId, status: "requested", updatedAt: Date.now() });
    await setMilestone(ctx, draft.opportunityId, "booking_requested", "Wait for payment and signature, then confirm");
    await recordEvent(ctx, { companyId: ctx.companyId, type: "booking.requested", actor: byMember(ctx), subject: { table: "bookings", id: bookingId }, data: { kind: draft.bookingKind, firstCents: pricing.firstCents, proposed } });
    await refreshStatus(ctx, bookingId);
    return { bookingId, repeated: false };
  },
});

async function patchRequirement<K extends keyof Doc<"bookings">["requirements"]>(ctx: MutationCtx, booking: Doc<"bookings">, key: K, value: Doc<"bookings">["requirements"][K]) {
  await ctx.db.patch(booking._id, { requirements: { ...booking.requirements, [key]: value }, updatedAt: Date.now() });
}

async function askForPaymentLink(ctx: MemberCtx, booking: Doc<"bookings">, customer: Doc<"customers">) {
  const approvalId = await requestApproval(ctx, {
    companyId: ctx.companyId,
    action: "sales.reply_and_quote",
    summary: `Send ${customer.name} a payment link for ${formatCents(booking.requirements.payment.dueNowCents)}`,
    reason: `${ctx.member.name} took this booking and asked for the ${booking.requirements.payment.policy === "deposit" ? "deposit" : "payment"} link to go out.`,
    decideBy: Math.min(Date.now() + DAY, booking.slot.startsAt),
    authorizes: "Issuing the booking's invoice at its server-calculated price and sending the customer its secure payment link.",
    ifWaiting: "The link isn't sent and the booking can't be confirmed.",
    proposal: { kind: "sales_payment_link", bookingId: booking._id },
    about: { table: "customers", id: customer._id },
  });
  await patchRequirement(ctx, booking, "payment", { ...booking.requirements.payment, state: "approval_needed", approvalId });
}

/** Issues the booking's invoice and, when asked, sends the customer the link. Never marks it paid. */
async function issueAndSend(ctx: MutationCtx, booking: Doc<"bookings">, by: Id<"members">, send: boolean, actor: Actor) {
  const invoice = await issueBookingInvoice(ctx, booking, by);
  await ctx.db.patch(booking._id, { invoiceId: invoice._id, requirements: { ...booking.requirements, payment: { ...booking.requirements.payment, state: "awaiting", approvalId: undefined } }, updatedAt: Date.now() });
  if (send) await sendBookingRequest(ctx, (await ctx.db.get(booking._id))!, actor);
}

async function sendBookingRequest(ctx: MutationCtx, booking: Doc<"bookings">, actor: Actor) {
  const company = (await ctx.db.get(booking.companyId))!;
  const customer = (await ctx.db.get(booking.customerId))!;
  const version = await ctx.db.get(booking.first?.versionId ?? booking.versionId);
  const when = new Intl.DateTimeFormat("en-US", { timeZone: company.timezone, weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(booking.slot.startsAt));
  const pay = booking.requirements.payment;
  const from = await customerFacingName(ctx, company);
  const lines = [
    `Hi ${greetingName(customer.name)},`,
    "",
    `Thanks for booking with ${from}. Here is what we have for you:`,
    `${version?.spec.name ?? "Cleaning"}${booking.slot.proposed ? ", proposed for" : ","} ${when}.`,
    `${booking.kind === "recurring" ? "First visit" : "Price"}: ${formatCents(booking.first?.priceCents ?? booking.priceCents)}.`,
  ];
  if (booking.kind === "recurring") lines.push(`Each visit after: ${formatCents(booking.priceCents)}.`);
  const links: { placeholder: string; kind: "pay"; id: string }[] = [];
  if (booking.invoiceId && (pay.policy === "deposit" || pay.policy === "full")) {
    lines.push("", `To hold your appointment, please pay ${pay.policy === "deposit" ? `the ${formatCents(pay.dueNowCents)} deposit` : formatCents(pay.dueNowCents)} here:`, "{pay}");
    links.push({ placeholder: "{pay}", kind: "pay", id: booking.invoiceId });
  }
  if (booking.requirements.agreement.state === "to_send" || booking.requirements.agreement.state === "sent") lines.push("", "We'll also send you the service agreement to review and sign.");
  if (booking.instructions?.customer) lines.push("", booking.instructions.customer);
  lines.push("", "Your booking is confirmed once everything above is done. We'll let you know.");
  const opportunity = booking.opportunityId ? await ctx.db.get(booking.opportunityId) : null;
  await queueSalesMessage(ctx, { company, customer, opportunity: opportunity ? view(opportunity) : null, purpose: "booking_request", channel: opportunity?.channel ?? channelFor(customer), subject: `Your booking with ${from}`, body: lines.join("\n"), links, dedupeKey: `booking-request:${booking._id}`, actor });
}

async function startAgreement(ctx: MemberCtx, booking: Doc<"bookings">, pricing: Awaited<ReturnType<typeof priceBooking>>, body: DraftBody): Promise<Id<"agreements">> {
  const recurring = booking.kind === "recurring";
  const docType = booking.requirements.agreement.docType ?? defaultDocType("residential", booking.kind);
  const cadence = body.recurring?.cadence;
  const terms: Record<string, string | number> = {
    serviceName: pricing.visit?.name ?? "",
    scopeSummary: (pricing.visit?.quote.includedScope ?? []).join("; ").slice(0, 2000),
    startDate: new Intl.DateTimeFormat("en-CA", { timeZone: ctx.company.timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(booking.slot.startsAt)),
    pricePerVisitCents: booking.priceCents,
    visitDurationHours: Math.max(1, Math.round((booking.slot.endsAt - booking.slot.startsAt) / 3_600_000)),
  };
  if (!recurring) terms.frequency = "one time";
  else if (cadence && FREQUENCY_TERM[cadence.kind] && !(cadence.kind === "weekly" && cadence.weekdays.length > 1)) terms.frequency = FREQUENCY_TERM[cadence.kind]!;
  if (booking.requirements.payment.policy === "deposit") terms.depositCents = booking.requirements.payment.dueNowCents;
  const start = await approvedStart(ctx, { docType, propertyId: booking.propertyId });
  return createAgreement(ctx, { docType, links: [{ table: "customers", id: booking.customerId }, { table: "properties", id: booking.propertyId }], terms: { ...start?.terms, ...terms }, ...(start ? { kit: start.kit, sourceTemplate: start.sourceTemplate } : {}), origin: start ? "template" : "manual", note: "Started from a booking" } as never);
}

// ── Confirming ───────────────────────────────────────────────────────────────────────────────────

/** The place a booking's crew must serve: its property's ZIP code and the skills its first visit's service needs. */
async function bookingPlace(ctx: MutationCtx, booking: Doc<"bookings">, byPerson = false): Promise<CapacityPlace | undefined> {
  const property = await ctx.db.get(booking.propertyId);
  // A booking somebody at the company made keeps the time they chose (lib/sales/capacity.ts byPerson).
  return property ? { ...(await placeOf(ctx, property.address.postalCode, { versionId: booking.first?.versionId ?? booking.versionId })), byPerson: byPerson || booking.createdBy !== undefined } : undefined;
}

/**
 * Re-reads every requirement and moves the booking on: to "awaiting" while something is outstanding,
 * or confirmed when nothing is. A lapsed hold is re-checked against capacity now; if the time is gone,
 * staff are told and nothing is booked.
 */
async function refreshStatus(ctx: MutationCtx, bookingId: Id<"bookings">, by?: Actor): Promise<{ confirmed: boolean; blockers: string[] }> {
  let booking = (await ctx.db.get(bookingId))!;
  if (booking.status === "cancelled" || booking.status === "confirmed") return { confirmed: booking.status === "confirmed", blockers: [] };
  const invoice = booking.invoiceId ? await ctx.db.get(booking.invoiceId) : null;
  let hold = await liveHold(ctx, booking.companyId, booking._id);
  // Payment state follows Finance's record, never a choice in the form.
  if (booking.requirements.payment.state === "awaiting" && paidUpFront(booking, invoice)) {
    await patchRequirement(ctx, booking, "payment", { ...booking.requirements.payment, state: "paid" });
    booking = (await ctx.db.get(bookingId))!;
  }
  const others = blockers(booking, invoice, hold).filter((b) => b !== "No crew is held for this time.");
  if (others.length === 0 && !booking.slot.proposed && !hold) {
    // Everything else is done but the hold lapsed (for example the payment came late). Check the time again.
    const company = (await ctx.db.get(booking.companyId))!;
    const held = await holdCapacity(ctx, company, { bookingId, startsAt: booking.slot.startsAt, endsAt: booking.slot.endsAt, crew: booking.slot.crew, holdMinutes: 30, place: await bookingPlace(ctx, booking) });
    if (!held.ok) {
      const problem = `Everything is done, but the time is no longer available: ${held.answer.why} Agree a new time with the customer. Any payment stays on the invoice.`;
      await ctx.db.patch(bookingId, { status: "awaiting", problem, requirements: { ...booking.requirements, schedule: { state: "conflict", why: held.answer.why } }, updatedAt: Date.now() });
      await openTask(ctx, { companyId: booking.companyId, agent: "sales", title: "A paid booking lost its time", nextAction: "Call the customer and agree a new time, then confirm the booking.", dueAt: Date.now() + 4 * 3_600_000, completionCondition: "The booking is confirmed for a new time, or cancelled.", about: { table: "customers", id: booking.customerId }, key: `booking-conflict:${bookingId}`, actor: { kind: "system" } });
      return { confirmed: false, blockers: [problem] };
    }
    await patchRequirement(ctx, booking, "schedule", { state: "held", holdId: held.holdId });
    booking = (await ctx.db.get(bookingId))!;
    hold = await liveHold(ctx, booking.companyId, booking._id);
  }
  const remaining = blockers(booking, invoice, hold);
  if (remaining.length) {
    await ctx.db.patch(bookingId, { status: "awaiting", updatedAt: Date.now() });
    return { confirmed: false, blockers: remaining };
  }
  await confirm(ctx, booking, by ?? { kind: "system" });
  return { confirmed: true, blockers: [] };
}

async function confirm(ctx: MutationCtx, booking: Doc<"bookings">, actor: Actor) {
  const now = Date.now();
  await keepHold(ctx, booking.companyId, booking._id, booking.slot.startsAt);
  await ctx.db.patch(booking._id, {
    status: "confirmed",
    problem: undefined,
    confirmedAt: now,
    confirmedBy: actor.kind === "member" ? actor.memberId : "system",
    requirements: { ...booking.requirements, schedule: { state: "confirmed" } },
    handoff: { state: "pending", attempts: 0 },
    updatedAt: now,
  });
  const draft = await ctx.db.get(booking.draftId);
  if (draft) await ctx.db.patch(draft._id, { status: "confirmed", updatedAt: now });
  await recordEvent(ctx, { companyId: booking.companyId, type: "booking.confirmed", actor, subject: { table: "bookings", id: booking._id } });
  // Handing the work to Dispatch is its own step, retried until done.
  await ctx.scheduler.runAfter(0, internal.bookings.handoff, { bookingId: booking._id });
}

/** Makes the visit (or the recurring plan and its first visits) and hands it to Dispatch. Safe to run again. */
/** How many failed tries before a person is told. The sweep keeps retrying up to `HANDOFF_TRIES`. */
const HANDOFF_ALERT_AFTER = 3;
const HANDOFF_TRIES = 10;

/** The property's details for the booked visit, the visit's own changes on top, and an STR's check-in as its deadline. */
async function placeFor(ctx: MutationCtx, booking: Doc<"bookings">, company: Doc<"companies">) {
  const property = await ctx.db.get(booking.propertyId);
  if (!property) return {};
  const placeDetails = mergedDetails(property.details, booking.visitDetails);
  const hardDeadlineAt = checkinDeadline(property.kind, placeDetails, booking.slot.startsAt, property.timezone ?? company.timezone, localInstant);
  return { placeDetails, ...(hardDeadlineAt !== undefined ? { hardDeadlineAt } : {}) };
}

export const handoff = internalMutation({
  args: { bookingId: v.id("bookings") },
  handler: async (ctx, args) => {
    const booking = await ctx.db.get(args.bookingId);
    if (!booking || booking.status !== "confirmed" || booking.handoff.state === "done") return null;
    const company = (await ctx.db.get(booking.companyId))!;
    const attempts = booking.handoff.attempts + 1;
    try {
      if (booking.kind === "one_time" && !booking.jobId) {
        const first = booking.first;
        const jobId = await createVisit(ctx, {
          company,
          customerId: booking.customerId,
          propertyId: booking.propertyId,
          versionId: first?.versionId ?? booking.versionId,
          serviceKey: first?.serviceKey ?? booking.serviceKey,
          serviceQuoteId: first?.serviceQuoteId ?? booking.serviceQuoteId,
          // The settled price: a changed price is already on the booking, and was approved before it got here.
          priceCents: first?.priceCents ?? booking.priceCents,
          startsAt: booking.slot.startsAt,
          endsAt: booking.slot.endsAt,
          crew: booking.slot.crew,
          arrivalWindowMinutes: booking.slot.arrivalWindowMinutes,
          instructions: booking.instructions?.cleaner,
          ...(await placeFor(ctx, booking, company)),
          actor: { kind: "system" },
          from: "booking",
        });
        await ctx.db.patch(booking._id, { jobId });
        // The booking's invoice now belongs to the visit too, so Finance shows them together.
        if (booking.invoiceId) {
          const invoice = await ctx.db.get(booking.invoiceId);
          if (invoice && !invoice.jobId) await ctx.db.patch(invoice._id, { jobId });
        }
      }
      if (booking.kind === "recurring" && !booking.planId) {
        const planId = await createPlanFromBooking(ctx, company, booking);
        await ctx.db.patch(booking._id, { planId });
        // The first visit's invoice is the booking's, so Finance shows them together.
        const first = await ctx.db
          .query("planVisits")
          .withIndex("by_plan_date", (q) => q.eq("planId", planId))
          .first();
        if (booking.invoiceId && first?.jobId) {
          const invoice = await ctx.db.get(booking.invoiceId);
          if (invoice && !invoice.jobId) await ctx.db.patch(invoice._id, { jobId: first.jobId });
        }
      }
      // The visit holds the crew from here.
      await releaseHolds(ctx, booking.companyId, booking._id, "consumed");
      await ctx.db.patch(booking._id, { handoff: { state: "done", attempts }, updatedAt: Date.now() });
      await setMilestoneSystem(ctx, booking, "service_activated");
      const customer = (await ctx.db.get(booking.customerId))!;
      // The window they were promised, never one time where there is a window.
      const when = `${longDay(booking.slot.startsAt, company.timezone)}, ${windowWords({ startsAt: booking.slot.startsAt, arrivalWindowMinutes: booking.slot.arrivalWindowMinutes }, company.timezone)}`;
      await bookedAnotherWay(ctx, { companyId: company._id, customerIds: [customer._id], words: `The office booked a visit for ${customer.name} on ${when}`, except: booking.opportunityId, actor: { kind: "system" } });
      const opportunity = booking.opportunityId ? await ctx.db.get(booking.opportunityId) : null;
      await queueSalesMessage(ctx, { company, customer, opportunity: opportunity ? view(opportunity) : null, purpose: "booking_confirmed", channel: opportunity?.channel ?? channelFor(customer), subject: `Booked: ${when}`, body: `Hi ${greetingName(customer.name)},\n\nYou're booked with ${await publicName(ctx, company)} for ${when}. Anything we should know about pets, parking or getting in? If your plans change, just reply.`, links: [], dedupeKey: `booking-confirmed:${booking._id}`, actor: { kind: "system" } });
      const done = (await ctx.db.get(booking._id))!;
      const firstVisit = done.jobId ?? (done.planId ? (await ctx.db.query("planVisits").withIndex("by_plan_date", (q) => q.eq("planId", done.planId!)).first())?.jobId : undefined);
      const bill = done.invoiceId ? await ctx.db.get(done.invoiceId) : null;
      if (firstVisit) await textConfirmed(ctx, company, { customerId: customer._id, jobIds: [firstVisit], bookingId: done._id, paidCents: bill ? bill.totals.paidCents - bill.totals.refundedCents : 0, totalCents: bill?.totals.totalCents ?? null, alreadyTexted: (opportunity?.channel ?? channelFor(customer)) === "sms" });
    } catch (caught) {
      const problem = caught instanceof Error ? caught.message.slice(0, 300) : "The handoff failed.";
      await ctx.db.patch(booking._id, { handoff: { state: "failed", attempts, problem }, updatedAt: Date.now() });
      // A confirmed (often paid) booking that isn't on the schedule never waits in silence: after a few
      // tries a person is told, once, and it is still retried until the limit.
      const key = `booking-handoff:${booking._id}`;
      if (attempts >= HANDOFF_ALERT_AFTER && !(await liveTaskByKey(ctx, booking.companyId, key))) {
        await openTask(ctx, { companyId: booking.companyId, agent: "sales", title: "A confirmed booking isn't on the schedule", nextAction: `Selestial couldn't put this booking on the schedule (${problem}). Open the booking, fix what it names, or schedule the visit by hand. Any payment stays on its invoice.`.slice(0, 500), dueAt: Date.now() + 2 * 3_600_000, completionCondition: "The visit or plan for this booking is on the schedule, or the booking is cancelled and refunded.", about: { table: "customers", id: booking.customerId }, key, actor: { kind: "system" } });
      }
    }
    return null;
  },
});

async function setMilestoneSystem(ctx: MutationCtx, booking: Doc<"bookings">, milestone: "service_activated") {
  if (!booking.opportunityId) return;
  const opportunity = await ctx.db.get(booking.opportunityId);
  if (!opportunity) return;
  await ctx.db.patch(opportunity._id, { milestone, stage: "won", nextAction: undefined, nextActionAt: undefined, nextBy: undefined, followUps: "stopped", ...(opportunity.wonAt === undefined ? { wonAt: Date.now(), closedAt: Date.now() } : {}), updatedAt: Date.now() });
  // A deal the Sales agent worked: its reminders end, its open drafts are set aside and its task closes as won.
  if (opportunity.intake) await agentBookingConfirmed(ctx, opportunity._id);
}

/** A person confirms the booking. Refused, with what is missing, unless every requirement is met. */
export const confirmNow = companyMutation({
  fullPlan: true,
  args: { bookingId: v.id("bookings") },
  handler: async (ctx, args) => {
    const booking = await owned(ctx, args.bookingId);
    if (booking.status === "confirmed") return { confirmed: true, blockers: [] };
    const result = await refreshStatus(ctx, booking._id, byMember(ctx));
    if (!result.confirmed) throw userError(`Not yet: ${result.blockers.join(" ")}`);
    return result;
  },
});

/** Turns a proposed time into a held one, or moves the booking to a new time. Checked against capacity now. */
export const setTime = companyMutation({
  fullPlan: true,
  args: { bookingId: v.id("bookings"), startsAt: v.number() },
  handler: async (ctx, args) => {
    const booking = await owned(ctx, args.bookingId);
    if (booking.status === "confirmed" || booking.status === "cancelled") throw userError("Move a confirmed visit from Dispatch.");
    const length = booking.slot.endsAt - booking.slot.startsAt;
    const held = await holdCapacity(ctx, ctx.company, { bookingId: booking._id, startsAt: args.startsAt, endsAt: args.startsAt + length, crew: booking.slot.crew, place: await bookingPlace(ctx, booking, true) });
    if (!held.ok) throw userError(held.answer.why);
    await ctx.db.patch(booking._id, { slot: { ...booking.slot, startsAt: args.startsAt, endsAt: args.startsAt + length, proposed: false }, requirements: { ...booking.requirements, schedule: { state: "held", holdId: held.holdId } }, problem: undefined, updatedAt: Date.now() });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "booking.time_set", actor: byMember(ctx), subject: { table: "bookings", id: booking._id } });
    return refreshStatus(ctx, booking._id, byMember(ctx));
  },
});

/** Sends the approved agreement to the customer to sign through their own link. */
export const sendAgreement = companyMutation({
  fullPlan: true,
  args: { bookingId: v.id("bookings") },
  handler: async (ctx, args) => {
    const booking = await owned(ctx, args.bookingId);
    const agreementId = booking.requirements.agreement.agreementId;
    if (!agreementId) throw userError("This booking has no agreement.");
    const agreement = await owned(ctx, agreementId);
    const requestId = await startRequest(ctx as never, agreement, {});
    await ctx.scheduler.runAfter(0, internal.agreementSigning.dispatch, { requestId });
    await patchRequirement(ctx, booking, "agreement", { ...booking.requirements.agreement, state: "sent" });
    await setMilestone(ctx, booking.opportunityId, "agreement_pending", "Wait for the customer to sign");
    return null;
  },
});

/** Sends (or re-sends) the booking request with its payment link. The link is made at the moment of sending. */
/**
 * "Send again": a reminder of what the customer still has to do, and only that. A payment is asked for only
 * while it is due on an invoice that can still be paid, with its link; a booking with nothing left for the
 * customer, or one waiting on something only the company can do, sends nothing and says why. No message is
 * ever queued with a placeholder that has no record to fill it (platform review P3-001).
 */
export const resend = companyMutation({
  fullPlan: true,
  /** clientKey: the same for every retry of one click, so a retry after a lost answer finds the reminder already queued. */
  args: { bookingId: v.id("bookings"), clientKey: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const booking = await owned(ctx, args.bookingId);
    if (booking.status === "cancelled") throw userError("This booking was cancelled.");
    if (booking.status === "confirmed") throw userError("This booking is confirmed, so there is nothing left for the customer to do. Nothing was sent.");
    const pay = booking.requirements.payment;
    // A payment link asks for the booking's price: while a changed price isn't approved there is no price to ask for. The
    // Owner approves it from Approvals, which sends the link (platform review P3-047).
    if (booking.override && booking.override.state !== "approved") throw userError(`${overrideWords(booking.override.state)} The payment link goes once the Owner approves it. Nothing was sent.`);
    if (pay.state === "link_needed") {
      if (!isManager(ctx.role)) throw userError("An Owner or Manager sends payment links.");
      await issueAndSend(ctx, booking, ctx.member._id, true, byMember(ctx));
      return null;
    }
    if (pay.state === "approval_needed") throw userError("The payment link is waiting for an Owner or Manager to approve it. Nothing was sent.");
    const invoice = booking.invoiceId ? await ctx.db.get(booking.invoiceId) : null;
    const upFront = pay.policy === "deposit" || pay.policy === "full";
    const paymentDue = upFront && !paidUpFront(booking, invoice);
    if (paymentDue && (!invoice || invoice.companyId !== ctx.companyId || invoice.status !== "open")) {
      throw userError("This booking's invoice can no longer be paid, so there is no payment link to send. Issue a new invoice for it in Revenue, or cancel the booking. Nothing was sent.");
    }
    const agreement = booking.requirements.agreement.state;
    // The pay link refuses payment until the agreement is signed (lib/booking/agreementGate.ts), so a reminder that
    // asks for payment before then points at a page that says no: the agreement comes first, from its own link.
    if (paymentDue && !(await agreementGate(ctx, invoice!)).open) {
      if (agreement === "to_send") throw userError("The agreement hasn't been sent yet, and the customer can pay only once it's signed. Send it from this booking first. Nothing was sent.");
      if (agreement === "declined") throw userError("The customer declined the agreement, so the booking can't be paid. Nothing was sent.");
      throw userError("The customer needs to sign the agreement before they can pay. Use Remind signers on the agreement: their signing link is personal and comes from there. Nothing was sent.");
    }
    if (!paymentDue) {
      // The customer signs through their own link from the agreement itself; this message never stands in for it.
      if (agreement === "to_send") throw userError("The agreement hasn't been sent yet. Send it from this booking first. Nothing was sent.");
      if (agreement === "sent") throw userError("The customer still needs to sign the agreement. Use Remind signers on the agreement: their signing link is personal and comes from there. Nothing was sent.");
      throw userError("There is nothing left for the customer to do on this booking, so nothing was sent.");
    }
    const company = ctx.company;
    const customer = await owned(ctx, booking.customerId);
    const lines = [
      `A reminder about your booking with ${await customerFacingName(ctx, company)}.`,
      "",
      `To hold your appointment, please pay ${pay.policy === "deposit" ? `the ${formatCents(pay.dueNowCents)} deposit` : formatCents(pay.dueNowCents)} here:`,
      "{pay}",
    ];
    if (agreement === "sent") lines.push("", "We also sent you the service agreement to review and sign.");
    await queueSalesMessage(ctx, { company, customer, purpose: "booking_request", channel: channelFor(customer), subject: `Your booking with ${await customerFacingName(ctx, company)}`, body: lines.join("\n"), links: [{ placeholder: "{pay}", kind: "pay", id: invoice!._id }], dedupeKey: `booking-resend:${booking._id}:${args.clientKey ? args.clientKey.slice(0, 80) : Date.now()}`, actor: byMember(ctx) });
    return null;
  },
});

export const cancel = companyMutation({
  fullPlan: true,
  args: { bookingId: v.id("bookings"), reason: v.string() },
  handler: async (ctx, args) => {
    const booking = await owned(ctx, args.bookingId);
    if (booking.status === "cancelled") return null;
    if (booking.status === "confirmed") throw userError("This booking is confirmed. Cancel the visit from Dispatch, or end the recurring plan.");
    const reason = optionalText(args.reason, "Reason", 500);
    if (!reason) throw userError("Say why the booking is cancelled.");
    await releaseHolds(ctx, ctx.companyId, booking._id, "released");
    await ctx.db.patch(booking._id, { status: "cancelled", cancelledReason: reason, updatedAt: Date.now() });
    const draft = await ctx.db.get(booking.draftId);
    if (draft) await ctx.db.patch(draft._id, { status: "open", bookingId: undefined, updatedAt: Date.now() });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "booking.cancelled", actor: byMember(ctx), subject: { table: "bookings", id: booking._id }, data: { reason } });
    // The booking's invoice must not stay payable. With nothing paid and nothing in flight it is voided, which
    // closes its pay link and stops any payment the customer started. With money on it, it stays for the
    // Owner to refund or void in Finance, and the answer says so.
    let invoice = booking.invoiceId ? await ctx.db.get(booking.invoiceId) : null;
    let invoiceVoided = false;
    if (invoice && (invoice.status === "open" || invoice.status === "draft")) {
      const payments = (await invoiceRows(ctx, invoice)).payments;
      const inFlight = payments.some((p) => p.status === "processing" || p.status === "checking");
      if (!inFlight && invoice.totals.paidCents - invoice.totals.refundedCents <= 0) {
        const now = Date.now();
        await ctx.db.patch(invoice._id, { status: "void", voided: { at: now, by: ctx.member._id, reason: `The booking was cancelled: ${reason}`.slice(0, 500) }, updatedAt: now });
        await cancelStartedPayments(ctx, invoice._id);
        await recordEvent(ctx, { companyId: ctx.companyId, type: invoice.status === "draft" ? "invoice.discarded" : "invoice.voided", actor: byMember(ctx), subject: { table: "invoices", id: invoice._id }, data: { amountCents: invoice.totals.totalCents, bookingId: booking._id } });
        invoiceVoided = true;
        invoice = await ctx.db.get(invoice._id);
      }
    }
    return { invoiceStillOpen: Boolean(invoice && invoice.status === "open"), invoiceVoided, paidCents: invoice?.totals.paidCents ?? 0 };
  },
});

// ── Events from other modules ────────────────────────────────────────────────────────────────────

/** A payment, refund or credit changed an invoice: the booking it belongs to looks again. */
export const invoiceChanged = internalMutation({
  args: { invoiceId: v.id("invoices") },
  handler: async (ctx, args) => {
    const invoice = await ctx.db.get(args.invoiceId);
    if (!invoice) return null;
    const rows = await ctx.db
      .query("bookings")
      .withIndex("by_company_invoice", (q) => q.eq("companyId", invoice.companyId).eq("invoiceId", invoice._id))
      .take(5);
    for (const booking of rows) await refreshStatus(ctx, booking._id);
    return null;
  },
});

/** An agreement was signed or declined: the bookings waiting on it look again. */
export const agreementChanged = internalMutation({
  args: { agreementId: v.id("agreements") },
  handler: async (ctx, args) => {
    const agreement = await ctx.db.get(args.agreementId);
    if (!agreement) return null;
    // Read by the agreement itself: reading each waiting status's first 300 bookings missed this one in a company
    // with more waiting, and it was never confirmed. A repeat customer's later sales in the same service line point
    // at the agreement that covers them (lib/agreements/coverage.ts), so one agreement can have many bookings.
    const rows = await ctx.db
      .query("bookings")
      .withIndex("by_company_agreement", (q) => q.eq("companyId", agreement.companyId).eq("requirements.agreement.agreementId", agreement._id))
      .order("desc")
      .take(500);
    // Signed means this exact version: an agreement changed after signing goes back to waiting for a signature.
    const signed = await signedAtCurrentVersion(ctx, agreement);
    for (const booking of rows) {
      if (booking.status !== "requested" && booking.status !== "awaiting") continue;
      const state: AgreementState = signed ? "signed" : agreement.workflow === "declined" ? "declined" : booking.requirements.agreement.state === "signed" ? "sent" : booking.requirements.agreement.state;
      if (state !== booking.requirements.agreement.state) await patchRequirement(ctx, booking, "agreement", { ...booking.requirements.agreement, state });
      await refreshStatus(ctx, booking._id);
    }
    return null;
  },
});

/** Carries out an approved Sales proposal from the approval queue, checking everything again. */
export async function afterSalesDecision(ctx: MutationCtx & MemberAccess, approval: Doc<"approvals">, decision: "approved" | "changed" | "skipped"): Promise<{ ok: boolean; detail: string; at: number }> {
  const at = Date.now();
  const proposal = approval.proposal;
  if (!proposal || (proposal.kind !== "sales_payment_link" && proposal.kind !== "sales_price_override")) return { ok: false, detail: "Not a booking decision.", at };
  const booking = await ctx.db.get(proposal.bookingId);
  if (!booking || booking.companyId !== ctx.companyId || booking.status === "cancelled" || booking.status === "confirmed") return { ok: false, detail: "The booking is no longer waiting for this.", at };
  if (proposal.kind === "sales_price_override") {
    if (!booking.override || booking.override.approvalId !== approval._id) return { ok: false, detail: "The price on the booking changed since this was asked.", at };
    const state = decision === "approved" ? ("approved" as const) : ("declined" as const);
    await ctx.db.patch(booking._id, { override: { ...booking.override, state }, updatedAt: at });
    if (state === "approved") {
      const fresh = (await ctx.db.get(booking._id))!;
      // Approving the price covers sending its payment link. The booking already carries the changed price.
      if (fresh.requirements.payment.state === "link_needed") await issueAndSend(ctx, fresh, ctx.member._id, true, byMember(ctx));
    }
    await refreshStatus(ctx, booking._id, byMember(ctx));
    return { ok: true, detail: state === "approved" ? "The price was approved." : "The price change was declined; the booking keeps waiting.", at };
  }
  if (decision !== "approved") {
    await patchRequirement(ctx, booking, "payment", { ...booking.requirements.payment, state: "link_needed", approvalId: undefined });
    return { ok: true, detail: "The link was not sent.", at };
  }
  await issueAndSend(ctx, booking, ctx.member._id, true, byMember(ctx));
  await refreshStatus(ctx, booking._id, byMember(ctx));
  return { ok: true, detail: "The invoice was issued and the payment link sent.", at };
}

// ── The sweep ────────────────────────────────────────────────────────────────────────────────────

/** Expires lapsed holds, marks bookings whose time lapsed, and retries handoffs to Dispatch. */
export const sweep = internalMutation({
  // A booking out of tries, or cancelled before its handoff, keeps its place in these lists: they are read to the end, a page at a time.
  args: { state: v.optional(v.union(v.literal("pending"), v.literal("failed"))), cursor: v.optional(v.string()), asOf: v.optional(v.number()) },
  handler: async (ctx, args): Promise<null> => {
    const now = args.asOf ?? Date.now();
    const state = args.state ?? "pending";
    if (args.state === undefined) {
      const ended = await expireHolds(ctx, now);
      // Word to the customer about their held time, for the companies that turned it on (lib/notices/booking.ts).
      if (noticesReleased()) {
        for (const hold of ended) await aboutHold(ctx, hold, "hold_released");
        await holdsEnding(ctx, now);
      }
    }
    const page = await ctx.db
      .query("bookings")
      .withIndex("by_handoff", (q) => q.eq("handoff.state", state).lt("updatedAt", now - 60_000))
      .paginate({ cursor: args.cursor ?? null, numItems: 50 });
    for (const booking of page.page) {
      if (booking.status !== "confirmed") continue;
      if (booking.handoff.attempts < HANDOFF_TRIES) await ctx.scheduler.runAfter(0, internal.bookings.handoff, { bookingId: booking._id });
      // Out of tries before anyone was ever told (bookings that stalled before the alert existed): one more try, which tells a person if it fails.
      else if (!(await ctx.db.query("tasks").withIndex("by_company_key", (q) => q.eq("companyId", booking.companyId).eq("key", `booking-handoff:${booking._id}`)).first())) await ctx.scheduler.runAfter(0, internal.bookings.handoff, { bookingId: booking._id });
    }
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.bookings.sweep, { state, cursor: page.continueCursor, asOf: now });
    else if (state === "pending") await ctx.scheduler.runAfter(0, internal.bookings.sweep, { state: "failed", asOf: now });
    return null;
  },
});

// ── Reading ──────────────────────────────────────────────────────────────────────────────────────

const PAYMENT_WORDS: Record<PaymentState, string> = { not_required: "Nothing due up front", link_needed: "Payment link not sent", awaiting: "Waiting for payment", paid: "Paid", failed: "Payment failed", approval_needed: "Link waiting for approval" };
const AGREEMENT_WORDS: Record<AgreementState, string> = { not_required: "No agreement needed", to_send: "Agreement to send", sent: "Waiting for signature", signed: "Signed", declined: "Declined" };
/** A repeat customer's sale covered by the agreement they signed for an earlier one says so. */
function agreementWords(required: Doc<"bookings">["requirements"]["agreement"]): string {
  return required.coveredBy && required.state === "signed" ? "Covered by the customer's signed agreement" : AGREEMENT_WORDS[required.state];
}
const SCHEDULE_WORDS: Record<ScheduleState, string> = { proposed: "Proposed time", held: "Time held", confirmed: "Confirmed", expired: "Hold expired", conflict: "Time no longer available" };

export const get = companyQuery({
  args: { bookingId: v.id("bookings") },
  handler: async (ctx, args) => {
    const booking = await owned(ctx, args.bookingId);
    const invoice = booking.invoiceId ? await ctx.db.get(booking.invoiceId) : null;
    const hold = await liveHold(ctx, ctx.companyId, booking._id);
    const agreement = booking.requirements.agreement.agreementId ? await ctx.db.get(booking.requirements.agreement.agreementId) : null;
    const token = invoice && isManager(ctx.role) ? await payToken(invoice) : null;
    return {
      booking,
      blockers: blockers(booking, invoice, hold),
      hold: hold ? { expiresAt: hold.expiresAt } : null,
      payment: { words: PAYMENT_WORDS[booking.requirements.payment.state], invoiceNumber: invoice?.number ?? null, paidCents: invoice?.totals.paidCents ?? 0, payUrl: token ? payUrl(token) : null },
      agreement: agreement ? { words: agreementWords(booking.requirements.agreement), title: agreement.title, workflow: agreement.workflow, id: agreement._id } : { words: agreementWords(booking.requirements.agreement), title: null, workflow: null, id: null },
      schedule: { words: SCHEDULE_WORDS[booking.requirements.schedule.state] },
    };
  },
});

export const forDraft = companyQuery({
  args: { draftId: v.id("salesDrafts") },
  handler: async (ctx, args) => {
    const draft = await owned(ctx, args.draftId);
    if (!draft.bookingId) return null;
    const booking = await ctx.db.get(draft.bookingId);
    if (!booking || booking.companyId !== ctx.companyId) return null;
    const invoice = booking.invoiceId ? await ctx.db.get(booking.invoiceId) : null;
    const hold = await liveHold(ctx, ctx.companyId, booking._id);
    const agreement = booking.requirements.agreement.agreementId ? await ctx.db.get(booking.requirements.agreement.agreementId) : null;
    return {
      _id: booking._id,
      status: booking.status,
      kind: booking.kind,
      blockers: blockers(booking, invoice, hold),
      problem: booking.problem ?? null,
      payment: { state: booking.requirements.payment.state, words: PAYMENT_WORDS[booking.requirements.payment.state], invoiceId: invoice?._id ?? null, number: invoice?.number ?? null, paidCents: invoice?.totals.paidCents ?? 0 },
      agreement: { state: booking.requirements.agreement.state, words: agreementWords(booking.requirements.agreement), id: agreement?._id ?? null, workflow: agreement?.workflow ?? null },
      schedule: { state: booking.requirements.schedule.state, words: SCHEDULE_WORDS[booking.requirements.schedule.state], startsAt: booking.slot.startsAt, proposed: booking.slot.proposed, holdExpiresAt: hold?.expiresAt ?? null },
      override: booking.override ?? null,
      jobId: booking.jobId ?? null,
      planId: booking.planId ?? null,
      handoff: booking.handoff,
      cadence: null as string | null,
    };
  },
});

export const list = companyQuery({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db
      .query("bookings")
      .withIndex("by_company_created", (q) => q.eq("companyId", ctx.companyId))
      .order("desc")
      .take(100);
    const out = [];
    for (const row of rows) {
      const customer = await ctx.db.get(row.customerId);
      const invoice = row.invoiceId ? await ctx.db.get(row.invoiceId) : null;
      out.push({ _id: row._id, draftId: row.draftId, customer: customer?.name ?? "Customer", kind: row.kind, status: row.status, startsAt: row.slot.startsAt, priceCents: row.first?.priceCents ?? row.priceCents, blockers: blockers(row, invoice, null).filter((b) => b !== "No crew is held for this time."), createdAt: row.createdAt });
    }
    return out;
  },
});

export { cadenceLabel, checkCapacity };

/** Nobody decided on sending an Office member's payment link in time: the booking says so again. */
export async function afterSalesExpiry(ctx: MutationCtx, approval: Doc<"approvals">) {
  // A changed price nobody decided in time: the booking says so, rather than waiting on an approval that is gone (platform review P3-049).
  if (approval.proposal?.kind === "sales_price_override") {
    const held = await ctx.db.get(approval.proposal.bookingId);
    if (!held || held.override?.approvalId !== approval._id || held.override.state !== "waiting") return;
    await ctx.db.patch(held._id, { override: { ...held.override, state: "expired" }, updatedAt: Date.now() });
    await refreshStatus(ctx, held._id);
    return;
  }
  if (approval.proposal?.kind !== "sales_payment_link") return;
  const booking = await ctx.db.get(approval.proposal.bookingId);
  if (!booking || booking.requirements.payment.approvalId !== approval._id) return;
  await patchRequirement(ctx, booking, "payment", { ...booking.requirements.payment, state: "link_needed", approvalId: undefined });
}

// ── The Sales agent's bookings ───────────────────────────────────────────────────────────────────

export type AgentBooked = { ok: true; bookingId: Id<"bookings">; confirmed: boolean; blockers: string[] } | { ok: false; problem: string };

/**
 * The Sales agent books an accepted quote: the same request a person makes from the workspace, from the
 * opportunity's draft, priced on the server again and checked against the area, hours and capacity. No
 * member stands behind it, so what needs one waits for one: a payment link is asked of an Owner or
 * Manager (as an Office member's would be), and a required agreement is prepared by a person from the
 * booking. With nothing outstanding the booking confirms on its own and goes to Dispatch.
 *
 * Asked twice for the same draft revision, it answers with the booking it already made. Nothing here
 * throws for a problem with the booking: the problem comes back in words, and nothing was written.
 */
export async function requestFromAgent(ctx: MutationCtx, company: Doc<"companies">, opportunity: Opp): Promise<AgentBooked> {
  const draft = opportunity.draftId ? await ctx.db.get(opportunity.draftId) : null;
  if (!draft || draft.companyId !== company._id || draft.mode !== "booking") return { ok: false, problem: "There is no booking draft for this request." };
  const key = `agent:${draft._id}:${draft.revision}`;
  const again = await ctx.db
    .query("bookings")
    .withIndex("by_company_key", (q) => q.eq("companyId", company._id).eq("idempotencyKey", key))
    .unique();
  if (again) return { ok: true, bookingId: again._id, confirmed: again.status === "confirmed", blockers: [] };
  if (draft.bookingId) {
    const existing = await ctx.db.get(draft.bookingId);
    if (existing && existing.status !== "cancelled") return { ok: true, bookingId: existing._id, confirmed: existing.status === "confirmed", blockers: [] };
  }
  if (!draft.customerId || !draft.propertyId) return { ok: false, problem: "The service address is not on record yet." };
  const customer = await ctx.db.get(draft.customerId);
  const property = await ctx.db.get(draft.propertyId);
  if (!customer || !property || property.customerId !== customer._id || property.companyId !== company._id) return { ok: false, problem: "The service address belongs to a different customer." };
  try {
    checkArea(businessSettingsOf(company), property);
  } catch (caught) {
    return { ok: false, problem: caught instanceof Error ? caught.message : "The address is outside the service area." };
  }
  const body = draft.body as DraftBody;
  const recurring = draft.bookingKind === "recurring";
  if (recurring) {
    const cadence = body.recurring?.cadence;
    const problem = cadence ? cadenceProblem(cadence) : "How often the service repeats is not known.";
    if (problem) return { ok: false, problem };
  }
  const details = bookingDetails(property, body);
  const pricing = await priceBooking(ctx, company, body, draft.bookingKind, property.address.postalCode, details);
  if (!pricing.visit) return { ok: false, problem: "The service is no longer published." };
  const detailState = detailsCheck(segmentOfKind(property.kind), details, pricing);
  if (detailState.missing.length) return { ok: false, problem: `The property's ${missingWords(detailState.missing)} ${detailState.missing.length === 1 ? "is" : "are"} not known yet.` };
  for (const priced of [pricing.visit, pricing.first]) {
    if (!priced) continue;
    if (priced.quote.outcome === "incomplete") return { ok: false, problem: `The price needs: ${priced.quote.missing.join(", ")}.` };
    if (priced.quote.outcome === "walkthrough" || priced.quote.totalCents === null) return { ok: false, problem: priced.quote.reasons.join(" ") || "This needs a walkthrough before it can be booked." };
  }
  if (pricing.startsAt === null || pricing.endsAt === null || pricing.crew === null || pricing.firstCents === null) return { ok: false, problem: "No time has been chosen yet." };
  if (pricing.startsAt < Date.now()) return { ok: false, problem: "The chosen time has already passed." };
  // The price booked is the one the customer accepted. If the engine now says otherwise, a person decides.
  const quote = opportunity.quoteId ? await ctx.db.get(opportunity.quoteId) : null;
  // Each recurring visit too, not only the first (platform review P3-013: a series was booked at a per-visit price the
  // customer never accepted).
  const perVisitChanged = recurring && pricing.visit.quote.totalCents !== quote?.visit.totalCents;
  if (quote && quote.status === "accepted" && ((quote.first?.totalCents ?? quote.visit.totalCents) !== pricing.firstCents || perVisitChanged)) return { ok: false, problem: "The price changed since the customer accepted the quote. Review it before booking." };
  const place = await placeOf(ctx, property.address.postalCode, pricing.first ?? pricing.visit);
  const capacity = await checkCapacity(ctx, company, { startsAt: pricing.startsAt, endsAt: pricing.endsAt }, pricing.crew, undefined, place);
  if (capacity.state !== "fits" && capacity.state !== "tight") return { ok: false, problem: capacity.why || "The chosen time could not be confirmed as open." };
  const policy = body.payment?.policy ?? "after_service";
  const dueNow = policy === "deposit" || policy === "full" ? (pricing.dueNowCents ?? 0) : 0;
  const saveOne = async (priced: PricedVisit) => {
    const found = (await publishedByKey(ctx, company._id, priced.serviceKey))!;
    return saveQuote(ctx, { companyId: company._id, service: found.service, version: found.version, quoteInput: priced.input, result: priced.quote, purpose: "sales", actor: SALES });
  };
  const serviceQuoteId = await saveOne(pricing.visit);
  const firstQuoteId = pricing.first ? await saveOne(pricing.first) : null;
  const agreementNeeded = await bookingAgreementRequirement(ctx, { company, customerId: customer._id, segment: draft.segment, kind: draft.bookingKind, agreement: body.agreement });
  const now = Date.now();
  const bookingId = await ctx.db.insert("bookings", {
    companyId: company._id,
    draftId: draft._id,
    opportunityId: opportunity._id,
    ...(quote ? { quoteId: quote._id } : {}),
    customerId: customer._id,
    propertyId: property._id,
    kind: draft.bookingKind,
    status: "requested",
    idempotencyKey: key,
    serviceKey: pricing.visit.serviceKey,
    versionId: pricing.visit.versionId,
    quoteInput: pricing.visit.input,
    serviceQuoteId,
    priceCents: recurring ? pricing.visit.quote.totalCents! : pricing.firstCents,
    ...(pricing.first && firstQuoteId
      ? { first: { serviceKey: pricing.first.serviceKey, versionId: pricing.first.versionId, quoteInput: pricing.first.input, serviceQuoteId: firstQuoteId, priceCents: pricing.firstCents } }
      : recurring && pricing.firstCents !== pricing.visit.quote.totalCents
        ? { first: { serviceKey: pricing.visit.serviceKey, versionId: pricing.visit.versionId, quoteInput: pricing.visit.input, serviceQuoteId, priceCents: pricing.firstCents } }
        : {}),
    slot: { startsAt: pricing.startsAt, endsAt: pricing.endsAt, arrivalWindowMinutes: Math.max(0, Math.min(body.schedule?.windowMinutes ?? 60, 720)), crew: pricing.crew, proposed: false },
    ...(recurring && body.recurring?.cadence ? { recurring: { cadence: body.recurring.cadence, ...(body.recurring.endDate ? { endDate: body.recurring.endDate } : {}), billing: body.recurring.billing ?? "per_visit" } } : {}),
    requirements: {
      payment: { policy, dueNowCents: dueNow, state: dueNow > 0 ? "link_needed" : "not_required" },
      agreement: agreementNeeded,
      schedule: { state: "held" },
    },
    instructions: { customer: optionalText(body.notes?.customer, "Customer note", 2000), cleaner: optionalText(body.notes?.cleaner, "Access notes", 2000), office: optionalText(body.notes?.office, "Office note", 2000) },
    handoff: { state: "not_started", attempts: 0 },
    createdAt: now,
    updatedAt: now,
  });
  let booking = (await ctx.db.get(bookingId))!;
  const held = await holdCapacity(ctx, company, { bookingId, startsAt: booking.slot.startsAt, endsAt: booking.slot.endsAt, crew: booking.slot.crew, place });
  if (!held.ok) throw new Error(held.answer.why);
  await patchRequirement(ctx, booking, "schedule", { state: "held", holdId: held.holdId });
  booking = (await ctx.db.get(bookingId))!;
  // A payment link is a person's to send: an Owner or Manager is asked, as for an Office member's booking.
  if (booking.requirements.payment.state === "link_needed") {
    const approvalId = await requestApproval(ctx, {
      companyId: company._id,
      action: "sales.reply_and_quote",
      summary: `Send ${customer.name} a payment link for ${formatCents(booking.requirements.payment.dueNowCents)}`,
      reason: `${customer.name} accepted the Sales agent's quote and chose a time. Your Playbook asks for ${booking.requirements.payment.policy === "deposit" ? "a deposit" : "payment"} before the booking is confirmed.`,
      decideBy: Math.min(now + DAY, booking.slot.startsAt),
      authorizes: "Issuing the booking's invoice at its server-calculated price and sending the customer its secure payment link.",
      ifWaiting: "The link isn't sent and the booking can't be confirmed.",
      proposal: { kind: "sales_payment_link", bookingId },
      about: { table: "salesOpportunities", id: opportunity._id },
    });
    await patchRequirement(ctx, booking, "payment", { ...booking.requirements.payment, state: "approval_needed", approvalId });
  }
  await ctx.db.patch(draft._id, { bookingId, status: "requested", updatedAt: Date.now() });
  await ctx.db.patch(opportunity._id, { bookingId, updatedAt: Date.now() });
  await recordEvent(ctx, { companyId: company._id, type: "booking.requested", actor: SALES, subject: { table: "bookings", id: bookingId }, data: { kind: draft.bookingKind, firstCents: pricing.firstCents, proposed: false, by: "agent" } });
  const status = await refreshStatus(ctx, bookingId, SALES);
  return { ok: true, bookingId, confirmed: status.confirmed, blockers: status.blockers };
}

/**
 * A person prepares the service agreement for a booking that needs one and has none yet (the Sales
 * agent's bookings: an agreement is drafted under a person's authority). Started from the company's
 * terms with what the booking knows, then reviewed and sent like any other.
 */
export const prepareAgreement = companyMutation({
  fullPlan: true,
  args: { bookingId: v.id("bookings") },
  handler: async (ctx, args) => {
    const booking = await owned(ctx, args.bookingId);
    if (booking.status === "cancelled" || booking.status === "confirmed") throw userError("This booking is no longer waiting for an agreement.");
    if (booking.requirements.agreement.state === "not_required") throw userError("This booking does not need an agreement.");
    if (booking.requirements.agreement.agreementId) return booking.requirements.agreement.agreementId;
    const draft = await owned(ctx, booking.draftId);
    const property = await owned(ctx, booking.propertyId);
    const body = draft.body as DraftBody;
    const pricing = await priceBooking(ctx, ctx.company, body, booking.kind, property.address.postalCode, bookingDetails(property, body));
    const agreementId = await startAgreement(ctx, booking, pricing, body);
    await patchRequirement(ctx, booking, "agreement", { ...booking.requirements.agreement, state: "to_send", agreementId });
    return agreementId;
  },
});
