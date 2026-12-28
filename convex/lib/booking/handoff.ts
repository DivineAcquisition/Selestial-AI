/**
 * Turning a finished booking into the company's records, once: the customer and property (matched, not
 * duplicated), the visit (through the same steps `jobs.create` takes, so Dispatch picks it up in the
 * same transaction), the invoice link, and the confirmation message (queued with a dedupe key, so a
 * retry never sends two). Everything happens server-side: closing the browser changes nothing.
 *
 * A request (estimate, walkthrough, recurring set-up, a size past online pricing) never makes a visit:
 * it opens a Sales task for a person, with the customer and what they asked for.
 *
 * With `payForPreferred`, a booking nobody could hold a time for is paid first: it is sent like a request, with its
 * payment, and becomes a visit when a person confirms the time (`confirmPaidTime`).
 *
 * When a paid booking can't be committed (the time was taken after the hold ended), the booking is
 * marked as needing attention and a task is opened. Nobody is told it is confirmed, and no other time is
 * picked for the customer.
 */
import { locateIfNeeded } from "../locate";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { sha256 } from "../agreements/hash";
import { refreshClient, visitBooked } from "../clients/directory";
import { setPermission } from "../compliance/permissions";
import { signupVersion } from "../texting/pages";
import { applyTemplate } from "../dispatch/templates";
import { coverJob } from "../dispatch/workflow";
import { localParts } from "../availability";
import { userError } from "../errors";
import { recordEvent, type Actor } from "../events";
import { quote as runQuote, type QuoteInput } from "../services/engine";
import { saveQuote } from "../services/operations";
import { normalizePostalCode } from "../settings/business";
import { liveTaskByKey, openTask, setTaskState } from "../taskState";
import { acquireHold, holdLive } from "./capacity";
import { funnel } from "./funnel";
import { bookingEmailDisclosure } from "./logic";
import { queueBookingMessage } from "./messages";
import { moneyMoving } from "./checkout";
import { addressLine, customerName, finishReason, load, quotedRow, recalc, summaryOf, type Loaded } from "./session";
import { cadenceWords, extraWords, summaryScope } from "./summary";
import { bookingSettingsOf } from "./settings";
import { MANAGE_LIFE_AFTER_VISIT } from "./tokens";
import { phoneKeyOf } from "../compliance/recipients";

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

/** The customer this booking is for: the company's own record with the same email, or a new one. */
export async function ensureCustomer(ctx: MutationCtx, session: Doc<"bookingSessions">, kind: Doc<"customers">["kind"]): Promise<Id<"customers">> {
  if (session.customerId) return session.customerId;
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

/** The property at this address for this customer, or a new one. Access notes go on the property only when it is new. */
export async function ensureProperty(ctx: MutationCtx, session: Doc<"bookingSessions">, customerId: Id<"customers">, kind: Doc<"customers">["kind"]): Promise<Id<"properties"> | null> {
  if (session.propertyId) return session.propertyId;
  const address = session.address;
  if (!address) return null;
  const owned = await ctx.db
    .query("properties")
    .withIndex("by_company_customer", (q) => q.eq("companyId", session.companyId).eq("customerId", customerId))
    .take(50);
  const postal = normalizePostalCode(address.postalCode);
  const found = owned.find((p) => p.status === "active" && normalizePostalCode(p.address.postalCode) === postal && sameLine(p.address.line1, address.line1));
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
function instructions(session: Doc<"bookingSessions">, L: Loaded, customer: Doc<"customers"> | null): string {
  const lines: string[] = ["Booked online."];
  // Matched to an existing customer by email: say so when the name or phone given differs from the record.
  const contact = session.contact;
  const digits = (value: string | undefined) => (value ?? "").replace(/\D/g, "").slice(-10);
  if (customer && contact && (customer.name.trim().toLowerCase() !== customerName(session).trim().toLowerCase() || (contact.phone && digits(customer.phone) !== digits(contact.phone)))) {
    lines.push(`Booked as ${customerName(session)}, ${contact.phone} (differs from the customer record: check before calling).`);
  }
  for (const q of L.def.behavior.questions) {
    const answer = session.answers[q.id];
    if (answer === undefined || q.purpose === "access") continue;
    lines.push(`${q.label}: ${Array.isArray(answer) ? answer.join(", ") : String(answer)}`);
  }
  if (session.accessNotes) lines.push(session.accessNotes);
  return lines.join("\n").slice(0, 4000);
}

/**
 * Commits a booking whose every requirement is met. Idempotent: a session that already has a visit is
 * left alone, so a retried finalize, a late webhook and a double click make one visit.
 */
export async function commitBooking(ctx: MutationCtx, sessionId: Id<"bookingSessions">): Promise<"committed" | "already" | "blocked" | "needs_attention" | "time_to_confirm"> {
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
  // The company stopped serving this place after it was paid for: a person decides, now, not after more questions.
  if (paid && session.inArea === false) {
    await needsAttention(ctx, session, L, `The payment was received, but ${session.postalCode ?? "the address"} is no longer in your service area. Agree to serve it, or refund the customer.`);
    return "needs_attention";
  }

  // The time: still held, or taken again now if it is still free. Never a different time.
  const hold = session.schedule?.holdId ? await ctx.db.get(session.schedule.holdId) : null;
  if (session.schedule && !session.schedule.preferredOnly && !holdLive(hold)) {
    const again = await acquireHold(ctx, {
      company,
      sessionId,
      startsAt: session.schedule.startsAt,
      need: { crew: quote.crew, skills: (await quotedRow(ctx, L, quote))?.spec.team.skills ?? [], postalCode: session.postalCode!, elapsedMinutes: quote.elapsedMinutes, windowMinutes: quote.windowMinutes },
      holdMinutes: 10,
      hours: [],
    });
    if (again.ok) {
      await ctx.db.patch(sessionId, { schedule: { ...session.schedule, holdId: again.holdId } });
      session = await recalc(ctx, sessionId);
    } else if (paid) {
      await needsAttention(ctx, session, L, "The payment was received, but the chosen time was taken after the hold ended. Call the customer to agree a new time, or refund them.");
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
  // Paid for a preferred time: nobody is reserved, so a person confirms it before there is a visit.
  if (session.schedule?.preferredOnly) {
    await submitPaidTime(ctx, session, L);
    return "time_to_confirm";
  }
  await makeVisit(ctx, session, L, paid);
  return "committed";
}

/** The visit, its records and the confirmation, for a session whose time is settled. */
async function makeVisit(ctx: MutationCtx, session: Doc<"bookingSessions">, L: Loaded, paid: boolean): Promise<Id<"jobs">> {
  const sessionId = session._id;
  const quote = session.quote!;
  // The version the customer was quoted, even when Services has published a newer one since.
  const row = (await quotedRow(ctx, L, quote))!;
  const summary = await summaryOf(ctx, session, L);
  const scope = summary ? summaryScope(summary) : row.spec.summary || row.spec.name;
  const kind = KIND[L.experience.kind];
  const customerId = await ensureCustomer(ctx, session, kind);
  const propertyId = (await ensureProperty(ctx, session, customerId, kind))!;
  session = (await ctx.db.get(sessionId))!;
  const startsAt = session.schedule!.startsAt;
  const endsAt = startsAt + quote.elapsedMinutes * MINUTE;
  const input = JSON.parse(quote.input) as QuoteInput;
  const result = runQuote(row.spec, input);
  const now = Date.now();
  const jobId = await ctx.db.insert("jobs", {
    companyId: session.companyId,
    customerId,
    propertyId,
    serviceType: row.spec.name.slice(0, 80),
    scope,
    requiredSkills: row.spec.team.skills,
    serviceSnapshot: {
      serviceId: row.service.key,
      name: row.spec.name,
      scope,
      durationMinutes: quote.elapsedMinutes,
      defaultCrew: row.spec.team.crewSize,
      skills: row.spec.team.skills,
      capturedAt: now,
      versionId: row.version._id,
      version: row.version.version,
      priceSource: "quote",
    },
    priceCents: quote.totalCents ?? undefined,
    startsAt,
    endsAt,
    status: "scheduled",
    ...(quote.crew > 1 ? { requiredCrew: quote.crew } : {}),
    ...(quote.windowMinutes > 0 ? { arrivalWindowMinutes: quote.windowMinutes } : {}),
    instructions: instructions(session, L, await ctx.db.get(customerId)),
    createdAt: now,
  });
  const quoteId = await saveQuote(ctx, { companyId: session.companyId, service: row.service, version: row.version, quoteInput: input, result, purpose: "visit", actor: SYSTEM, jobId });
  const job = (await ctx.db.get(jobId))!;
  await ctx.db.patch(jobId, { serviceSnapshot: { ...job.serviceSnapshot!, quoteId } });
  const template = await applyTemplate(ctx, (await ctx.db.get(jobId))!);
  await recordEvent(ctx, { companyId: session.companyId, type: "job.created", actor: SYSTEM, subject: { table: "jobs", id: jobId }, data: { source: "booking", ...(template ? { checklistVersion: template.version } : {}) } });
  await visitBooked(ctx, customerId, SYSTEM);

  const liveHold = session.schedule?.holdId ? await ctx.db.get(session.schedule.holdId) : null;
  if (liveHold) await ctx.db.patch(liveHold._id, { status: "committed", jobId, updatedAt: now });
  if (session.invoiceId) await ctx.db.patch(session.invoiceId, { jobId, propertyId, updatedAt: now });
  await ctx.db.patch(sessionId, {
    status: "confirmed",
    confirmationState: "confirmed",
    capacityState: "committed",
    jobId,
    confirmedAt: now,
    blockers: [],
    expiresAt: Math.max(session.expiresAt, endsAt + MANAGE_LIFE_AFTER_VISIT),
    updatedAt: now,
  });
  await recordEvent(ctx, { companyId: session.companyId, type: "booking.confirmed", actor: SYSTEM, subject: { table: "bookingSessions", id: sessionId }, data: { jobId, amountCents: quote.grandTotalCents ?? 0, paid } });
  await funnel(ctx, (await ctx.db.get(sessionId))!, "booking_confirmed", { amountCents: quote.grandTotalCents ?? undefined });
  if (session.recoveryOfferedAt) await funnel(ctx, (await ctx.db.get(sessionId))!, "recovery_completed");
  // A task opened while the paid booking waited for its details has nothing left to do.
  const waiting = await liveTaskByKey(ctx, session.companyId, `booking-details:${sessionId}`);
  if (waiting) await setTaskState(ctx, waiting, "done", { outcome: "The customer added the missing details and the booking was confirmed.", closedAt: now }, SYSTEM);
  // Dispatch looks at the new visit in this same step, as it does for any visit.
  await coverJob(ctx, jobId);
  await queueBookingMessage(ctx, { sessionId, purpose: "booking_confirmation", dedupeKey: `booking:${sessionId}:confirmation` });
  return jobId;
}

const longDay = (at: number, timezone: string) => new Intl.DateTimeFormat("en-US", { timeZone: timezone, month: "long", day: "numeric", year: "numeric" }).format(new Date(at));

/** Paid, with a time the company still has to confirm: sent to the office as a task, and the customer is told exactly that. */
async function submitPaidTime(ctx: MutationCtx, session: Doc<"bookingSessions">, L: Loaded): Promise<void> {
  const sessionId = session._id;
  const kind = KIND[L.experience.kind];
  const customerId = await ensureCustomer(ctx, session, kind);
  await ensureProperty(ctx, session, customerId, kind);
  const payment = session.paymentId ? await ctx.db.get(session.paymentId) : null;
  const startsAt = session.schedule!.startsAt;
  const preferred = new Intl.DateTimeFormat("en-US", { timeZone: L.company.timezone, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(startsAt));
  const key = `booking-time:${sessionId}`;
  const existing = await liveTaskByKey(ctx, session.companyId, key);
  const taskId =
    existing?._id ??
    (await openTask(ctx, {
      companyId: session.companyId,
      agent: "sales",
      title: `Paid booking: confirm the time for ${customerName(session) || "a customer"}`.slice(0, 200),
      nextAction: `${payment ? `$${(payment.amountCents / 100).toFixed(2)} was received. ` : ""}Preferred time: ${preferred}. No cleaner is reserved. In Booking Forms, open Recent bookings and press Confirm time, with this time or another you agree with the customer. If you can't cover it, refund the payment in Revenue.`.slice(0, 500),
      dueAt: Date.now() + 4 * HOUR,
      completionCondition: "The customer has a confirmed time and a visit, or has been refunded.",
      about: { table: "bookingSessions", id: sessionId },
      key,
      actor: SYSTEM,
    }));
  const now = Date.now();
  const waiting = await liveTaskByKey(ctx, session.companyId, `booking-details:${sessionId}`);
  if (waiting) await setTaskState(ctx, waiting, "done", { outcome: "The customer added the missing details.", closedAt: now }, SYSTEM);
  // The customer's link stays open past the visit they asked for, as it does for a confirmed one.
  await ctx.db.patch(sessionId, { status: "requested", confirmationState: "requested", requestedAt: now, timeToConfirm: true, taskId, blockers: [], expiresAt: Math.max(session.expiresAt, startsAt + MANAGE_LIFE_AFTER_VISIT), updatedAt: now });
  await recordEvent(ctx, { companyId: session.companyId, type: "booking.requested", actor: SYSTEM, subject: { table: "bookingSessions", id: sessionId }, data: { outOfArea: false, paid: true } });
  await funnel(ctx, (await ctx.db.get(sessionId))!, "request_sent");
  // Always sent: they paid, and need it in writing that the time isn't confirmed yet.
  await queueBookingMessage(ctx, { sessionId, purpose: "booking_request_received", dedupeKey: `booking:${sessionId}:request` });
}

/** A person settled the time of a paid booking: the visit is made at that time, on the invoice the customer already paid toward. */
export async function confirmPaidTime(ctx: MutationCtx, session: Doc<"bookingSessions">, startsAt: number, actor: Actor): Promise<Id<"jobs">> {
  if (session.status !== "requested" || !session.timeToConfirm || !session.schedule || !session.quote || session.jobId) throw userError("This booking has no time waiting to be confirmed.");
  if (!Number.isFinite(startsAt) || startsAt <= Date.now()) throw userError("Choose a time that hasn't passed.");
  const invoice = session.invoiceId ? await ctx.db.get(session.invoiceId) : null;
  const payment = session.paymentId ? await ctx.db.get(session.paymentId) : null;
  if (!invoice || invoice.status === "void" || !payment || payment.status !== "succeeded" || payment.refundedCents >= payment.amountCents) throw userError("This booking's payment was refunded or its invoice was closed, so no visit was made. Agree a new booking with the customer.");
  const company = (await ctx.db.get(session.companyId))!;
  const L = await load(ctx, session, company);
  const asked = session.schedule.startsAt;
  const now = Date.now();
  await ctx.db.patch(session._id, { schedule: { date: localParts(startsAt, company.timezone).day, startsAt, windowMinutes: session.schedule.windowMinutes, preferredOnly: false }, timeToConfirm: undefined, updatedAt: now });
  // The rest falls due with the visit, so the invoice follows the time that was agreed.
  if (startsAt !== asked) await ctx.db.patch(invoice._id, { dueAt: startsAt, ...(invoice.memo ? { memo: invoice.memo.replace(longDay(asked, company.timezone), longDay(startsAt, company.timezone)) } : {}), updatedAt: now });
  await recordEvent(ctx, { companyId: session.companyId, type: "booking.time_confirmed", actor, subject: { table: "bookingSessions", id: session._id }, data: { moved: startsAt !== asked } });
  const jobId = await makeVisit(ctx, (await ctx.db.get(session._id))!, L, true);
  const task = await liveTaskByKey(ctx, session.companyId, `booking-time:${session._id}`);
  if (task) await setTaskState(ctx, task, "done", { outcome: "The time was confirmed and the visit was made.", closedAt: now }, actor);
  return jobId;
}

/** Sends a request: a Sales task with what the customer asked for. No visit, no payment, no reserved crew. */
export async function submitRequest(ctx: MutationCtx, sessionId: Id<"bookingSessions">, words: string): Promise<void> {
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
  const preferred = fresh.schedule ? new Intl.DateTimeFormat("en-US", { timeZone: company.timezone, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(fresh.schedule.startsAt)) : null;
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
  await funnel(ctx, (await ctx.db.get(sessionId))!, "request_sent");
  if (customerId && L.def.behavior.notifyOfficeOnRequest) await queueBookingMessage(ctx, { sessionId, purpose: "booking_request_received", dedupeKey: `booking:${sessionId}:request` });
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
