/**
 * Turning a finished booking into the company's records, once: the customer and property (matched, not
 * duplicated), the visit (through the same steps `jobs.create` takes, so Dispatch picks it up in the
 * same transaction), the invoice link, and the confirmation message (queued with a dedupe key, so a
 * retry never sends two). Everything happens server-side: closing the browser changes nothing.
 *
 * A request (estimate, walkthrough, recurring set-up, a size past online pricing) never makes a visit:
 * it opens a Sales task for a person, with the customer and what they asked for.
 *
 * When a paid booking can't be committed (the time was taken after the hold ended), the booking is
 * marked as needing attention and a task is opened. Nobody is told it is confirmed, and no other time is
 * picked for the customer.
 */
import { locateIfNeeded } from "../locate";
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { sha256 } from "../agreements/hash";
import { refreshClient, visitBooked } from "../clients/directory";
import { setPermission } from "../compliance/permissions";
import { signupVersion } from "../texting/pages";
import { applyTemplate } from "../dispatch/templates";
import { localParts } from "../availability";
import { userError } from "../errors";
import { recordEvent, type Actor } from "../events";
import { openHold } from "../finance/holds";
import { recompute } from "../finance/ledger";
import { authorizationFor } from "../finance/savedCard";
import { quote as runQuote, type QuoteInput } from "../services/engine";
import { saveQuote } from "../services/operations";
import { normalizePostalCode } from "../settings/business";
import { liveTaskByKey, openTask, setTaskState } from "../taskState";
import { acquireHolds, holdLive, releaseHolds, type Want } from "./capacity";
import { applyCreditUses } from "./credit";
import { startPlan } from "./enroll";
import { funnel, offerKind } from "./funnel";
import { bookingInvoice } from "./invoice";
import { countReferral } from "./referral";
import { wantsOf } from "./holding";
import { lineVisit } from "./purchase";
import { bookingEmailDisclosure } from "./logic";
import { queueBookingMessage } from "./messages";
import { acknowledges } from "./definition";
import { textConfirmed } from "../notices/booking";
import { tellOfficeOfBooking, tellOfficeOfRequest } from "../notices/office";
import { closeUnpaidCheckout, moneyMoving } from "./checkout";
import { addressLine, addressUnplaced, customerName, finishReason, load, openTeamFor, quotedRow, recalc, summaryOf, timeLater, visitSummary, savedForHold, type Loaded, questionsOf } from "./session";
import { cadenceWords, extraWords, summaryScope } from "./summary";
import { bookingSettingsOf } from "./settings";
import { MANAGE_LIFE_AFTER_VISIT } from "./tokens";
import { clock, dayName } from "../time";
import { phoneKeyOf } from "../compliance/recipients";
import { bookedAnotherWay } from "../sales/agentOpportunity";

const SYSTEM: Actor = { kind: "system" };
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const KIND: Record<Doc<"bookingExperiences">["kind"], Doc<"customers">["kind"]> = {
  residential: "home",
  recurring: "home",
  campaign: "home",
  commercial: "commercial",
  short_term_rental: "short_term_rental",
};

/** The kind of client a booking on this kind of page makes. */
export const customerKind = (kind: Doc<"bookingExperiences">["kind"]): Doc<"customers">["kind"] => KIND[kind];

/** The customer this booking is for: the company's own record with the same email, or a new one. */
export async function ensureCustomer(ctx: MutationCtx, session: Doc<"bookingSessions">, kind: Doc<"customers">["kind"]): Promise<Id<"customers">> {
  if (session.customerId) return session.customerId;
  // Proven by a code sent to the email on this record: theirs, whichever of several records has the same address.
  if (session.verified) {
    await ctx.db.patch(session._id, { customerId: session.verified.customerId });
    return session.verified.customerId;
  }
  const contact = session.contact!;
  const email = contact.email.trim().toLowerCase();
  const matches = await ctx.db
    .query("customers")
    .withIndex("by_company_email", (q) => q.eq("companyId", session.companyId).eq("email", email))
    .take(5);
  const found = matches.find((c) => c.status === "active");
  if (found) {
    // Whoever books only typed this email: nothing they entered changes the company's existing record
    // (a phone written here would send that customer's texts to a stranger). The visit shows what they gave.
    await ctx.db.patch(session._id, { customerId: found._id });
    return found._id;
  }
  const customerId = await ctx.db.insert("customers", { companyId: session.companyId, name: customerName(session).slice(0, 120), kind, email, phone: contact.phone, phoneKey: phoneKeyOf(contact.phone), status: "active", source: "booking", createdAt: Date.now() });
  await recordEvent(ctx, { companyId: session.companyId, type: "customer.created", actor: SYSTEM, subject: { table: "customers", id: customerId }, data: { source: "booking" } });
  // The customer gave this address on the booking page under words saying it would get their booking's
  // emails: that is their permission for operational email, recorded with those words. Not marketing.
  // (A match to an existing customer records nothing: whoever typed the address may not be its owner.)
  if (!session.test) {
    const company = (await ctx.db.get(session.companyId))!;
    const settings = await bookingSettingsOf(ctx, company);
    const now = Date.now();
    await setPermission(ctx, {
      companyId: session.companyId,
      recipient: { kind: "customer", id: customerId },
      channel: "email",
      category: "operational",
      status: "granted",
      source: "web_form",
      disclosureText: bookingEmailDisclosure(settings.profile.displayName || company.name),
      evidence: `Online booking ${sha256(`booking-reference:${session._id}`).slice(0, 8).toUpperCase()}`,
      recordedBy: { kind: "recipient" },
      at: now,
      actor: SYSTEM,
    });
    // They checked the optional text box beside the company's published texting wording: permission for
    // texts about their requests and bookings, recorded against exactly that wording version.
    const page = contact.textOk && contact.textVersion !== undefined ? await signupVersion(ctx, session.companyId, contact.textVersion) : null;
    if (page?.smsDisclosureId) {
      await setPermission(ctx, {
        companyId: session.companyId,
        recipient: { kind: "customer", id: customerId },
        channel: "sms",
        category: "operational",
        status: "granted",
        source: "web_form",
        disclosureId: page.smsDisclosureId,
        evidence: `Online booking ${sha256(`booking-reference:${session._id}`).slice(0, 8).toUpperCase()} (texting wording version ${page.version})`,
        recordedBy: { kind: "recipient" },
        at: now,
        actor: SYSTEM,
      });
    }
  }
  await ctx.db.patch(session._id, { customerId });
  // Into Clients' directory, like a client added by a person.
  await refreshClient(ctx, customerId);
  return customerId;
}

const sameLine = (a: string, b: string) => a.trim().toLowerCase().replace(/\s+/g, " ") === b.trim().toLowerCase().replace(/\s+/g, " ");

/** "Apt 4B", "Unit 4b" and "#4B" are one place. */
export const unitOf = (line2: string | undefined): string => (line2 ?? "").toLowerCase().replace(/^\W*(?:apartment|apt|unit|suite|ste|number|no)?\W*/, "").replace(/[^a-z0-9]/g, "");

/**
 * The property at this address for this customer, or a new one. Another apartment in the same building is another property: the
 * crew goes to the one on the visit. Where only one side names an apartment it is taken as the same home, and the visit says
 * what was given (`instructions`). Access notes go on the property only when it is new.
 */
export async function ensureProperty(ctx: MutationCtx, session: Doc<"bookingSessions">, customerId: Id<"customers">, kind: Doc<"customers">["kind"]): Promise<Id<"properties"> | null> {
  if (session.propertyId) return session.propertyId;
  const address = session.address;
  if (!address) return null;
  const owned = await ctx.db
    .query("properties")
    .withIndex("by_company_customer", (q) => q.eq("companyId", session.companyId).eq("customerId", customerId))
    .take(50);
  const postal = normalizePostalCode(address.postalCode);
  const here = owned.filter((p) => p.status === "active" && normalizePostalCode(p.address.postalCode) === postal && sameLine(p.address.line1, address.line1));
  const unit = unitOf(address.line2);
  const found = here.find((p) => unitOf(p.address.line2) === unit) ?? (unit ? here.find((p) => !unitOf(p.address.line2)) : here.length === 1 ? here[0] : undefined);
  const propertyId =
    found?._id ??
    (await ctx.db.insert("properties", {
      companyId: session.companyId,
      customerId,
      address: { line1: address.line1, ...(address.line2 ? { line2: address.line2 } : {}), city: address.city, region: address.region, postalCode: postal, ...(typeof address.lat === "number" && typeof address.lng === "number" ? { lat: address.lat, lng: address.lng } : {}) },
      kind,
      ...(session.accessNotes ? { accessInstructions: session.accessNotes.slice(0, 2000) } : {}),
      status: "active",
      createdAt: Date.now(),
    }));
  if (!found) {
    await recordEvent(ctx, { companyId: session.companyId, type: "property.created", actor: SYSTEM, subject: { table: "properties", id: propertyId }, data: { source: "booking" } });
    await locateIfNeeded(ctx, propertyId);
    await refreshClient(ctx, customerId);
  }
  await ctx.db.patch(session._id, { propertyId });
  return propertyId;
}

/** What the crew reads on the visit: the customer's own answers and access notes. */
function instructions(session: Doc<"bookingSessions">, L: Loaded, customer: Doc<"customers"> | null, property: Doc<"properties"> | null): string {
  const lines: string[] = ["Booked online."];
  // Matched to an existing customer by email: say so when the name or phone given differs from the record.
  const contact = session.contact;
  const digits = (value: string | undefined) => (value ?? "").replace(/\D/g, "").slice(-10);
  if (customer && contact && (customer.name.trim().toLowerCase() !== customerName(session).trim().toLowerCase() || (contact.phone && digits(customer.phone) !== digits(contact.phone)))) {
    lines.push(`Booked as ${customerName(session)}, ${contact.phone} (differs from the customer record: check before calling).`);
  }
  if (property && session.address && unitOf(property.address.line2) !== unitOf(session.address.line2)) {
    lines.push(`They gave the address as ${addressLine(session.address)}. The property on file says ${property.address.line2?.trim() || "no apartment or unit"}: check before the visit.`);
  }
  for (const q of questionsOf(session, L)) {
    const answer = session.answers[q.id];
    if (answer === undefined || q.purpose === "access") continue;
    lines.push(`${q.label}: ${Array.isArray(answer) ? answer.join(", ") : String(answer)}`);
  }
  if (addressUnplaced(session, L)) lines.push("The map doesn't know this address: confirm it with the customer before the visit.");
  if (session.accessNotes) lines.push(session.accessNotes);
  return lines.join("\n").slice(0, 4000);
}

/**
 * Commits a booking whose every requirement is met. Idempotent: a session that already has a visit is
 * left alone, so a retried finalize, a late webhook and a double click make one visit.
 */
export async function commitBooking(ctx: MutationCtx, sessionId: Id<"bookingSessions">): Promise<"committed" | "already" | "blocked" | "needs_attention"> {
  let session = await recalc(ctx, sessionId);
  if (session.jobId || session.status === "confirmed") return "already";
  if (session.status !== "active" || session.test) return "blocked";
  const company = (await ctx.db.get(session.companyId))!;
  const L = await load(ctx, session, company);
  const quote = session.quote!;
  const paid = session.paymentState === "succeeded";
  // A request (a preferred time included) never becomes a visit here: it goes to the office as a request. A payment
  // that arrived anyway is caught below by its blocker and handed to the office (platform review P2-078).
  if (!paid && finishReason(session, L, session.quote ?? null)) return "blocked";
  if (!paid && session.inArea !== true) return "blocked";
  // Paid, then the address was given: it is being looked up, and the answer finishes the booking (coverage.saveSessionLocation).
  if (paid && session.address && session.inArea === undefined && session.areaLookup?.state === "pending") return "blocked";
  // Outside the area after all, or the company stopped serving it: a person decides, now, not after more questions.
  if (paid && session.inArea === false) {
    const where = session.address ? `${session.address.line1}, ${session.address.city} is outside your service area` : `${session.postalCode ?? "the address"} is no longer in your service area`;
    await needsAttention(ctx, session, L, `The payment was received, but ${where}. Agree to serve it, or refund the customer.`);
    return "needs_attention";
  }

  // The time: still held, or taken again now if it is still free. Never a different time. Two visits sold together are
  // both taken here or neither is, so one is never confirmed without the other.
  const time = session.schedule;
  const later = timeLater(session, L, quote);
  // Money recorded by hand can come days later. A visit is never made in the past for it.
  if (paid && time && [time, ...(quote.pair ? [session.followUp] : [])].some((at) => at && at.startsAt <= Date.now())) {
    await releaseHolds(ctx, session.companyId, sessionId);
    await ctx.db.patch(sessionId, { timeToConfirm: true });
    await needsAttention(ctx, session, L, `The payment was received, but the chosen time had already passed${quote.pair ? ", so neither visit is booked. Call the customer to agree both times" : ". Call the customer to agree a new time"}, then press Confirm time in Booking Forms, Recent bookings. Or refund them.`);
    return "needs_attention";
  }
  if (time && (!time.preferredOnly || later) && (!quote.pair || session.followUp)) {
    const missing: Want[] = [];
    for (const want of await wantsOf(ctx, L, session, quote)) {
      const at = want.visit === 2 ? session.followUp! : time;
      if (!holdLive(at.holdId ? await ctx.db.get(at.holdId) : null)) missing.push(want);
    }
    const again = missing.length ? await acquireHolds(ctx, { company, sessionId, wants: missing, holdMinutes: 10, openTeam: openTeamFor(L, session) }) : null;
    if (again?.ok) {
      const holdOf = (visit: 1 | 2) => again.holds[missing.findIndex((want) => want.visit === visit)];
      await ctx.db.patch(sessionId, {
        ...(holdOf(1) ? { schedule: { ...time, preferredOnly: false, holdId: holdOf(1)! } } : {}),
        ...(holdOf(2) ? { followUp: { ...session.followUp!, preferredOnly: false, holdId: holdOf(2)! } } : {}),
      });
      session = await recalc(ctx, sessionId);
    } else if (again && paid) {
      await releaseHolds(ctx, session.companyId, sessionId);
      await ctx.db.patch(sessionId, { timeToConfirm: true });
      await needsAttention(
        ctx,
        session,
        L,
        quote.pair
          ? `The payment was received, but the time for the ${again.ok ? "" : again.visit === 2 ? "second" : "first"} visit was taken after the hold ended, so neither visit is booked. Call the customer to agree both times, then press Confirm time in Booking Forms, Recent bookings. Or refund them in Revenue.`
          : "The payment was received, but the chosen time was taken after the hold ended. Call the customer to agree a new time, then press Confirm time in Booking Forms, Recent bookings. Or refund them in Revenue.",
      );
      return "needs_attention";
    }
  }
  // Taking details after payment is supported, but a visit is never made without them: the booking
  // waits as "payment received, details incomplete" and is finished when the customer adds them.
  if (session.answersState !== "complete") return "blocked";
  if (session.blockers.length) {
    if (paid) {
      await needsAttention(ctx, session, L, `The payment was received, but the booking can't be confirmed yet: ${session.blockers.join(" ")}`);
      return "needs_attention";
    }
    return "blocked";
  }
  await makeVisit(ctx, session, L, paid);
  return "committed";
}

type Made = { customerId: Id<"customers">; propertyId: Id<"properties">; planId?: Id<"servicePlans"> };

/** One visit of a booking: the job, its price and its checklist, from the version the customer was quoted. */
async function insertVisit(ctx: MutationCtx, session: Doc<"bookingSessions">, L: Loaded, visit: 1 | 2, made: Made): Promise<{ job: Doc<"jobs">; eventId: Id<"events"> }> {
  const quote = session.quote!;
  const part = visit === 2 ? quote.pair!.second : quote;
  const time = (visit === 2 ? session.followUp : session.schedule)!;
  // The version the customer was quoted, even when Services has published a newer one since.
  const row = (await quotedRow(ctx, L, part))!;
  const summary = await visitSummary(ctx, session, L, visit);
  const scope = summary ? summaryScope(summary) : row.spec.summary || row.spec.name;
  const input = JSON.parse(part.input) as QuoteInput;
  const now = Date.now();
  const about = quote.pair ? `Visit ${visit} of 2: ${quote.pair.name}.\n` : "";
  const jobId = await ctx.db.insert("jobs", {
    companyId: session.companyId,
    customerId: made.customerId,
    propertyId: made.propertyId,
    serviceType: row.spec.name.slice(0, 80),
    scope,
    requiredSkills: row.spec.team.skills,
    serviceSnapshot: {
      serviceId: row.service.key,
      name: row.spec.name,
      scope,
      durationMinutes: part.elapsedMinutes,
      defaultCrew: row.spec.team.crewSize,
      skills: row.spec.team.skills,
      capturedAt: now,
      versionId: row.version._id,
      version: row.version.version,
      priceSource: "quote",
    },
    // A month's fee is the invoice's; the visit carries only its average part of it, for the crew's pay.
    priceCents: (quote.plan?.kind === "monthly" ? quote.plan.visitCents : quote.pair ? (visit === 2 ? quote.pair.second.totalCents : quote.pair.first.totalCents) : quote.totalCents) ?? undefined,
    startsAt: time.startsAt,
    endsAt: time.startsAt + part.elapsedMinutes * MINUTE,
    status: "scheduled",
    ...(part.crew > 1 ? { requiredCrew: part.crew } : {}),
    ...(part.windowMinutes > 0 ? { arrivalWindowMinutes: part.windowMinutes } : {}),
    instructions: `${about}${instructions(session, L, await ctx.db.get(made.customerId), await ctx.db.get(made.propertyId))}`.slice(0, 4000),
    ...(quote.pair ? { purchase: { sessionId: session._id, ...(session.invoiceId ? { invoiceId: session.invoiceId } : {}), name: quote.pair.name, visit, of: 2 } } : {}),
    ...(made.planId ? { planId: made.planId, planDate: time.date } : {}),
    createdAt: now,
  });
  const quoteId = await saveQuote(ctx, { companyId: session.companyId, service: row.service, version: row.version, quoteInput: input, result: runQuote(row.spec, input), purpose: "visit", actor: SYSTEM, jobId });
  const job = (await ctx.db.get(jobId))!;
  await ctx.db.patch(jobId, { serviceSnapshot: { ...job.serviceSnapshot!, quoteId } });
  const template = await applyTemplate(ctx, (await ctx.db.get(jobId))!);
  const eventId = await recordEvent(ctx, { companyId: session.companyId, type: "job.created", runAfter: "caller", actor: SYSTEM, subject: { table: "jobs", id: jobId }, data: { source: "booking", ...(template ? { checklistVersion: template.version } : {}) } });
  await visitBooked(ctx, made.customerId, SYSTEM);
  const hold = time.holdId ? await ctx.db.get(time.holdId) : null;
  if (hold) await ctx.db.patch(hold._id, { status: "committed", jobId, updatedAt: now });
  return { job: (await ctx.db.get(jobId))!, eventId };
}

/**
 * The booking's invoice is the one that holds its money. Paid in the moment the customer changed something, its checkout was
 * closed as unpaid (closeUnpaidCheckout) and Stripe then said the money had gone through: that invoice is a live one again and
 * the rest can be asked for. A checkout they opened since, for the same price, closes, or it would ask for the same deposit again.
 */
async function onPaidInvoice(ctx: MutationCtx, session: Doc<"bookingSessions">): Promise<Doc<"bookingSessions">> {
  const payment = session.paymentId ? await ctx.db.get(session.paymentId) : null;
  const paid = payment?.status === "succeeded" ? await ctx.db.get(payment.invoiceId) : null;
  if (!paid || paid.bookingSessionId !== session._id || paid.voided?.by || paid.totals.paidCents - paid.totals.refundedCents <= 0) return session;
  if (session.invoiceId && session.invoiceId !== paid._id) {
    await closeUnpaidCheckout(ctx, session, `The customer had already paid for this booking on ${paid.number ?? "another invoice"}.`);
    // One with money of its own stays: two payments for one booking are a person's to settle (payments.ts paidTwice).
    if ((await ctx.db.get(session.invoiceId))?.status !== "void") return session;
  }
  if (paid.status === "void") {
    await ctx.db.patch(paid._id, { status: "open", voided: undefined, updatedAt: Date.now() });
    await recompute(ctx, paid._id);
  }
  if (session.invoiceId !== paid._id) await ctx.db.patch(session._id, { invoiceId: paid._id });
  return (await ctx.db.get(session._id))!;
}

/** The visit or the two visits, their records and one confirmation, for a session whose times are settled. */
async function makeVisit(ctx: MutationCtx, session: Doc<"bookingSessions">, L: Loaded, paid: boolean): Promise<Id<"jobs">> {
  const sessionId = session._id;
  session = await onPaidInvoice(ctx, session);
  const quote = session.quote!;
  const kind = KIND[L.experience.kind];
  const customerId = await ensureCustomer(ctx, session, kind);
  const propertyId = (await ensureProperty(ctx, session, customerId, kind))!;
  session = (await ctx.db.get(sessionId))!;
  const planId = quote.plan ? await startPlan(ctx, session, L, { customerId, propertyId, notes: instructions(session, L, await ctx.db.get(customerId), await ctx.db.get(propertyId)) }) : undefined;
  session = (await ctx.db.get(sessionId))!;
  const visits = [await insertVisit(ctx, session, L, 1, { customerId, propertyId, ...(planId ? { planId } : {}) }), ...(quote.pair ? [await insertVisit(ctx, session, L, 2, { customerId, propertyId })] : [])];
  const first = visits[0]!.job;
  const second = visits[1]?.job ?? null;
  const jobId = first._id;
  const now = Date.now();
  // Credit is used on an invoice, so one is made even when nothing is due today.
  const credit = quote.creditCents ?? 0;
  // A hold is collected on an invoice, so one is made when a card was saved for one and nothing is paid today.
  const cardForHold = session.invoiceId ? null : await savedForHold(ctx, session);
  const invoice = session.invoiceId ? await ctx.db.get(session.invoiceId) : credit > 0 || cardForHold ? await bookingInvoice(ctx, session, L, quote, { customerId, propertyId }) : null;
  if (invoice && credit > 0) await applyCreditUses(ctx, session, invoice._id, credit);
  await countReferral(ctx, L.settings, L.referral?.code ?? null, session, { customerId, jobId });
  // One invoice for the purchase. Which line bills which visit is kept, so neither is ever invoiced again on its own and
  // each one's share is known when a visit changes, is cancelled or is refunded (purchase.ts).
  if (invoice) await ctx.db.patch(invoice._id, { jobId, propertyId, ...(second ? { coveredJobIds: [jobId, second._id], coveredLines: invoice.lines.map((line) => ({ lineId: line.id, jobId: lineVisit(line.id) === 2 ? second._id : jobId })) } : {}), updatedAt: now });
  // The visit is confirmed, so what the customer agreed to have held for it is planned now, and never before.
  const agreed = invoice?.status === "open" ? await authorizationFor(ctx, invoice) : null;
  if (agreed?.hold && !second) await openHold(ctx, { authorization: agreed, job: first, invoiceId: invoice!._id });
  await ctx.db.patch(sessionId, {
    status: "confirmed",
    confirmationState: "confirmed",
    capacityState: "committed",
    jobId,
    ...(second ? { followUpJobId: second._id } : {}),
    confirmedAt: now,
    blockers: [],
    expiresAt: Math.max(session.expiresAt, (second ?? first).endsAt + MANAGE_LIFE_AFTER_VISIT),
    updatedAt: now,
  });
  await recordEvent(ctx, { companyId: session.companyId, type: "booking.confirmed", actor: SYSTEM, subject: { table: "bookingSessions", id: sessionId }, data: { jobId, ...(second ? { secondJobId: second._id } : {}), amountCents: quote.grandTotalCents ?? 0, paid } });
  await funnel(ctx, (await ctx.db.get(sessionId))!, "booking_confirmed", { amountCents: quote.grandTotalCents ?? undefined, visits: second ? 2 : 1, detail: offerKind(quote) });
  if (second) await funnel(ctx, (await ctx.db.get(sessionId))!, "bundle_confirmed", { amountCents: quote.grandTotalCents ?? undefined, visits: 2 });
  if (session.recoveryOfferedAt) await funnel(ctx, (await ctx.db.get(sessionId))!, "recovery_completed");
  // A task opened while the paid booking waited for its details has nothing left to do.
  const waiting = await liveTaskByKey(ctx, session.companyId, `booking-details:${sessionId}`);
  if (waiting) await setTaskState(ctx, waiting, "done", { outcome: "The customer added the missing details and the booking was confirmed.", closedAt: now }, SYSTEM);
  const short = await liveTaskByKey(ctx, session.companyId, `booking-cash:${sessionId}`);
  if (short) await setTaskState(ctx, short, "done", { outcome: "The rest was paid and the booking was confirmed.", closedAt: now }, SYSTEM);
  // Booked on the strength of its ZIP code: somebody makes sure of the address while there is time.
  if (addressUnplaced(session, L)) {
    await openTask(ctx, {
      companyId: session.companyId,
      agent: "sales",
      title: `Check the address: ${customerName(session) || "a customer"}`.slice(0, 200),
      nextAction: `The map doesn't know ${addressLine(session.address)}. Confirm it with the customer and correct it on their property. If you don't serve it, cancel the visit and refund what they paid.`.slice(0, 500),
      dueAt: now + HOUR,
      completionCondition: "The address is confirmed or corrected, or the visit is cancelled and refunded.",
      about: { table: "jobs", id: jobId },
      key: `booking-address:${sessionId}`,
      actor: SYSTEM,
    });
  }
  // A request Sales is working for the same person: this customer, or one with the same phone and name (sales/intake.ts).
  const phoneKey = phoneKeyOf(session.contact?.phone);
  const alike = phoneKey
    ? (await ctx.db.query("customers").withIndex("by_company_phone_key", (q) => q.eq("companyId", session.companyId).eq("phoneKey", phoneKey)).take(20)).filter((row) => sameLine(row.name, customerName(session)))
    : [];
  await bookedAnotherWay(ctx, { companyId: session.companyId, customerIds: [customerId, ...alike.map((row) => row._id)], words: `${customerName(session) || "The customer"} booked a visit for ${dayName(first.startsAt, L.company.timezone)} at ${clock(first.startsAt, L.company.timezone)} on the booking page`, actor: SYSTEM });
  // Dispatch looks at each new visit, and everybody is told, right after this step and each in one of its own. They read and
  // write what every message and every assistant of the company changes, and Convex makes the whole step again when it does: a customer who had paid waited up
  // to a minute for "Booking confirmed" (docs/reliability/02-retry-policy.md). What is scheduled here runs exactly when this holds.
  for (const visit of visits) await ctx.scheduler.runAfter(0, internal.dispatch.coverNew, { jobId: visit.job._id, eventId: visit.eventId });
  await ctx.scheduler.runAfter(0, internal.bookingOps.tellBooked, { sessionId });
  return jobId;
}

/** One confirmation, the text beside it and word to the office, for a booking that was just made. Each is owed once, by its key. */
export async function tellBooked(ctx: MutationCtx, sessionId: Id<"bookingSessions">): Promise<void> {
  const session = await ctx.db.get(sessionId);
  // Undone in the moment between: whoever undid it says so.
  if (!session?.jobId || session.status !== "confirmed") return;
  const job = await ctx.db.get(session.jobId);
  const company = await ctx.db.get(session.companyId);
  if (!job || job.status === "cancelled" || !company) return;
  await queueBookingMessage(ctx, { sessionId, purpose: "booking_confirmation", dedupeKey: `booking:${sessionId}:confirmation` });
  // A text beside the email and word to the office, for a company that turned them on.
  const totals = session.invoiceId ? (await ctx.db.get(session.invoiceId))?.totals : null;
  await textConfirmed(ctx, company, { customerId: job.customerId, jobIds: session.followUpJobId ? [job._id, session.followUpJobId] : [job._id], sessionId, paidCents: totals ? totals.paidCents - totals.refundedCents : 0, totalCents: session.quote?.grandTotalCents ?? null });
  await tellOfficeOfBooking(ctx, session);
}

const longDay = (at: number, timezone: string) => new Intl.DateTimeFormat("en-US", { timeZone: timezone, month: "long", day: "numeric", year: "numeric" }).format(new Date(at));

/**
 * A person settled the time of a paid booking: the visit is made at that time, on the invoice the customer already paid
 * toward. Two visits sold together are settled together, so both times are given.
 */
export async function confirmPaidTime(ctx: MutationCtx, session: Doc<"bookingSessions">, startsAt: number, actor: Actor, followUpAt?: number): Promise<Id<"jobs">> {
  if (!["requested", "needs_attention"].includes(session.status) || !session.timeToConfirm || !session.schedule || !session.quote || session.jobId) throw userError("This booking has no time waiting to be confirmed.");
  if (!Number.isFinite(startsAt) || startsAt <= Date.now()) throw userError("Choose a time that hasn't passed.");
  const pair = session.quote.pair;
  if (pair && (followUpAt === undefined || !Number.isFinite(followUpAt) || followUpAt <= startsAt)) throw userError("Choose a time for the second visit too, after the first.");
  const { invoiceId } = await onPaidInvoice(ctx, session);
  const invoice = invoiceId ? await ctx.db.get(invoiceId) : null;
  const payment = session.paymentId ? await ctx.db.get(session.paymentId) : null;
  if (!invoice || invoice.status === "void" || !payment || payment.status !== "succeeded" || payment.refundedCents >= payment.amountCents) throw userError("This booking's payment was refunded or its invoice was closed, so no visit was made. Agree a new booking with the customer.");
  const company = (await ctx.db.get(session.companyId))!;
  const L = await load(ctx, session, company);
  const asked = session.schedule.startsAt;
  const now = Date.now();
  const settled = (at: number, windowMinutes: number) => ({ date: localParts(at, company.timezone).day, startsAt: at, windowMinutes, preferredOnly: false });
  const askedSecond = pair ? session.followUp?.startsAt : undefined;
  await ctx.db.patch(session._id, { schedule: settled(startsAt, session.schedule.windowMinutes), ...(pair ? { followUp: settled(followUpAt!, pair.second.windowMinutes) } : {}), timeToConfirm: undefined, updatedAt: now });
  // The rest falls due with the last visit, so the invoice follows the times that were agreed.
  const moves = [[asked, startsAt], ...(pair && askedSecond !== undefined ? [[askedSecond, followUpAt!]] : [])].filter(([from, to]) => from !== to) as [number, number][];
  if (moves.length) await ctx.db.patch(invoice._id, { dueAt: pair ? followUpAt! : startsAt, ...(invoice.memo ? { memo: moves.reduce((memo, [from, to]) => memo.replace(longDay(from, company.timezone), longDay(to, company.timezone)), invoice.memo) } : {}), updatedAt: now });
  await recordEvent(ctx, { companyId: session.companyId, type: "booking.time_confirmed", actor, subject: { table: "bookingSessions", id: session._id }, data: { moved: moves.length > 0 } });
  const jobId = await makeVisit(ctx, (await ctx.db.get(session._id))!, L, true);
  for (const key of [`booking-recovery:${session._id}`, `booking-time:${session._id}`]) {
    const task = await liveTaskByKey(ctx, session.companyId, key);
    if (task) await setTaskState(ctx, task, "done", { outcome: "The time was confirmed and the visit was made.", closedAt: now }, actor);
  }
  return jobId;
}

/** Sends a request: a Sales task with what the customer asked for. No visit, no payment, no reserved crew. */
export async function submitRequest(ctx: MutationCtx, sessionId: Id<"bookingSessions">, words: string, reason: string): Promise<void> {
  const session = (await ctx.db.get(sessionId))!;
  if (session.status !== "active" || session.test) return;
  const company = (await ctx.db.get(session.companyId))!;
  const L = await load(ctx, session, company);
  const kind = KIND[L.experience.kind];
  const customerId = session.inArea === false ? null : await ensureCustomer(ctx, session, kind);
  if (customerId) await ensureProperty(ctx, session, customerId, kind);
  const fresh = (await ctx.db.get(sessionId))!;
  const summary = await summaryOf(ctx, fresh, L);
  const service = summary?.name;
  const extras = summary?.extras.length ? `Extras: ${summary.extras.map(extraWords).join("; ")}.` : null;
  // What they expect to happen and be charged, so nobody quotes a monthly plan as one visit.
  const how = summary && fresh.inArea !== false ? `How often: ${cadenceWords(summary.cadence, fresh.quote?.totalCents)}.` : null;
  const preferred = fresh.schedule ? [fresh.schedule, ...(fresh.quote?.pair && fresh.followUp ? [fresh.followUp] : [])].map((time) => new Intl.DateTimeFormat("en-US", { timeZone: company.timezone, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(time.startsAt))).join(", then ") : null;
  const key = `booking-request:${sessionId}`;
  const existing = await liveTaskByKey(ctx, session.companyId, key);
  const taskId =
    existing?._id ??
    (await openTask(ctx, {
      companyId: session.companyId,
      agent: "sales",
      title: `${fresh.inArea === false ? "Out-of-area request" : "Booking request"}: ${customerName(fresh) || "a customer"}${service ? ` · ${service}` : ""}`.slice(0, 200),
      nextAction: [words, how, extras, addressLine(fresh.address) ? `Address: ${addressLine(fresh.address)}.` : null, preferred ? `Preferred time: ${preferred}.` : null, fresh.quote?.grandTotalCents ? `Online estimate: $${(fresh.quote.grandTotalCents / 100).toFixed(2)}.` : null, "Contact the customer and agree the next step."].filter(Boolean).join(" ").slice(0, 500),
      dueAt: Date.now() + 4 * HOUR,
      completionCondition: "The customer has a quote, a walkthrough time, or a clear answer.",
      about: { table: "bookingSessions", id: sessionId },
      key,
      actor: SYSTEM,
    }));
  const now = Date.now();
  await ctx.db.patch(sessionId, { status: "requested", confirmationState: "requested", requestedAt: now, taskId, blockers: [], updatedAt: now });
  await recordEvent(ctx, { companyId: session.companyId, type: "booking.requested", actor: SYSTEM, subject: { table: "bookingSessions", id: sessionId }, data: { outOfArea: fresh.inArea === false } });
  await funnel(ctx, (await ctx.db.get(sessionId))!, "request_sent", { detail: reason });
  // Two switches on the form, each with its own message: one tells the person their request arrived, the other tells the
  // office. The to-do above is made whatever either says.
  if (customerId && acknowledges(L.def.behavior)) await queueBookingMessage(ctx, { sessionId, purpose: "booking_request_received", dedupeKey: `booking:${sessionId}:request` });
  if (L.def.behavior.notifyOfficeOnRequest) await tellOfficeOfRequest(ctx, company, (await ctx.db.get(sessionId))!);
}

/** A paid booking that couldn't be committed: visible to the office as a task, honest to the customer. */
export async function needsAttention(ctx: MutationCtx, session: Doc<"bookingSessions">, L: Loaded, why: string): Promise<void> {
  if (session.status === "needs_attention" || !moneyMoving(session) || !session.contact) return;
  const kind = KIND[L.experience.kind];
  const customerId = await ensureCustomer(ctx, session, kind);
  await ensureProperty(ctx, session, customerId, kind);
  const key = `booking-recovery:${session._id}`;
  const existing = await liveTaskByKey(ctx, session.companyId, key);
  const taskId =
    existing?._id ??
    (await openTask(ctx, {
      companyId: session.companyId,
      agent: "sales",
      title: `Paid booking needs a person: ${customerName(session) || "a customer"}`.slice(0, 200),
      nextAction: why.slice(0, 500),
      dueAt: Date.now() + HOUR,
      completionCondition: "The customer has an agreed time and a visit, or has been refunded.",
      about: { table: "bookingSessions", id: session._id },
      key,
      actor: SYSTEM,
    }));
  const now = Date.now();
  await ctx.db.patch(session._id, { status: "needs_attention", confirmationState: "needs_attention", taskId, updatedAt: now });
  await recordEvent(ctx, { companyId: session.companyId, type: "booking.needs_attention", actor: SYSTEM, subject: { table: "bookingSessions", id: session._id }, data: { paid: session.paymentState === "succeeded" } });
  await funnel(ctx, (await ctx.db.get(session._id))!, "needs_attention");
}

/** How a test ends: confirmed, without a visit, a message or money. */
export async function finishTest(ctx: MutationCtx, session: Doc<"bookingSessions">): Promise<void> {
  await ctx.db.patch(session._id, { status: "confirmed", confirmationState: "confirmed", confirmedAt: Date.now() });
  // Nobody is coming, so the time is a real customer's again at once.
  await releaseHolds(ctx, session.companyId, session._id);
  await funnel(ctx, session, "booking_confirmed", { amountCents: session.quote?.grandTotalCents ?? undefined, visits: session.quote?.pair ? 2 : 1, detail: offerKind(session.quote) });
}

/** The details came after the payment: with the last of them, the booking is finished. Waits while the address is looked up. */
export async function finishPaid(ctx: MutationCtx, session: Doc<"bookingSessions">): Promise<void> {
  if (session.status !== "active" || session.answersState !== "complete" || session.areaLookup?.state === "pending") return;
  if (session.paymentState === "succeeded" && !session.test) await commitBooking(ctx, session._id);
  if (session.test && session.paymentState === "simulated" && !session.blockers.length) await finishTest(ctx, session);
}
