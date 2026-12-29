import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, dispatchCleaner, NOW, refusal, start, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { localInstant } from "./lib/sales/cadence";
import { homeSpec, publish } from "../tests/salesHarness";
import { payToken } from "./lib/finance/payLinks";

type As = Awaited<ReturnType<typeof company>>["as"];
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

/** A draft for an existing customer's home, ready to book on the seeded Tuesday at 9:00. */
async function readyDraft(as: As, companyId: Id<"companies">, key: string, body: Record<string, unknown> = {}, kind: "one_time" | "recurring" = "one_time") {
  const customerId = await as.mutation(api.customers.create, { companyId, name: "Dana Whitfield", kind: "home", email: "dana@example.com" });
  const propertyId = await as.mutation(api.properties.create, { companyId, customerId, kind: "home", address: { line1: "12 Elm St", city: "Austin", region: "TX", postalCode: "78701" } });
  const draftId = await as.mutation(api.sales.startDraft, { companyId, mode: "booking", customerId, propertyId, bookingKind: kind });
  const { revision } = await as.mutation(api.sales.saveDraft, {
    companyId,
    draftId,
    revision: 0,
    body: { service: { key, input: { bedrooms: 3, bathrooms: 2 } }, schedule: { date: "2027-03-02", arrivalMinute: 9 * 60, windowMinutes: 60 }, payment: { policy: "deposit", depositCents: 5000 }, ...body },
  });
  return { customerId, propertyId, draftId, revision };
}

/** What the signing provider records when every signer signs: a completed request naming the current version and its hash. */
async function signAtCurrentVersion(t: T, agreementId: Id<"agreements">) {
  await t.run(async (ctx) => {
    const agreement = (await ctx.db.get(agreementId))!;
    const version = (await ctx.db
      .query("agreementVersions")
      .withIndex("by_company_agreement_version", (q) => q.eq("companyId", agreement.companyId).eq("agreementId", agreementId).eq("version", agreement.currentVersion))
      .unique())!;
    const member = (await ctx.db.query("members").first())!;
    await ctx.db.insert("agreementSignatureRequests", { companyId: agreement.companyId, agreementId, version: version.version, hash: version.hash, provider: "selestial", status: "completed", signers: [{ role: "customer", name: "Dana Whitfield", email: "dana@example.com", order: 1, status: "signed", signedAt: Date.now() }], expiresAt: Date.now() + 86_400_000, sentBy: member._id, createdAt: Date.now(), completedAt: Date.now(), reminders: 0 });
    await ctx.db.patch(agreementId, { workflow: "signed", signedVersion: version.version, provenance: "provider_signed" });
  });
}

describe("bookings", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  async function setup(cleaners = 2) {
    const t = start();
    const owner = await company(t, "owner-a", "Alpha Cleaning");
    const key = await publish(owner.as, owner.companyId, homeSpec());
    for (let i = 0; i < cleaners; i += 1) await dispatchCleaner(owner.as, owner.companyId, `Cleaner ${i + 1}`);
    return { t, ...owner, key };
  }

  it("voids an unpaid booking's invoice on cancel, and leaves a paid one for the Owner to refund", async () => {
    const { t, as, companyId, key } = await setup();
    const { draftId, revision } = await readyDraft(as, companyId, key);
    const { bookingId } = await as.mutation(api.bookings.request, { companyId, draftId, revision, sendLinks: false });
    const invoiceId = (await as.query(api.bookings.get, { companyId, bookingId })).booking.invoiceId!;
    expect((await t.run((ctx) => ctx.db.get(invoiceId)))?.status).toBe("open");
    expect(await as.mutation(api.bookings.cancel, { companyId, bookingId, reason: "Customer changed their mind" })).toEqual({ invoiceStillOpen: false, invoiceVoided: true, paidCents: 0 });
    const voided = await t.run((ctx) => ctx.db.get(invoiceId));
    expect(voided).toMatchObject({ status: "void", voided: { reason: "The booking was cancelled: Customer changed their mind" } });

    // With part of the deposit already paid, nothing is voided: the money is the Owner's to refund.
    const again = await as.query(api.sales.draft, { companyId, draftId });
    const saved = await as.mutation(api.sales.saveDraft, { companyId, draftId, revision: again.draft.revision, body: again.draft.body });
    const second = await as.mutation(api.bookings.request, { companyId, draftId, revision: saved.revision, sendLinks: false });
    expect(second.repeated).toBe(false);
    const paidInvoice = (await as.query(api.bookings.get, { companyId, bookingId: second.bookingId })).booking.invoiceId!;
    await as.mutation(api.finance.recordPayment, { companyId, invoiceId: paidInvoice, amountCents: 2000, method: "cash", receivedOn: "2027-03-01", reference: null, note: null, confirmedReceived: true, clientKey: "deposit-0002" });
    await settle(t);
    expect(await as.mutation(api.bookings.cancel, { companyId, bookingId: second.bookingId, reason: "No longer needed" })).toEqual({ invoiceStillOpen: true, invoiceVoided: false, paidCents: 2000 });
    expect((await t.run((ctx) => ctx.db.get(paidInvoice)))?.status).toBe("open");
  });

  it("tells a person when a confirmed booking can't be put on the schedule, once", async () => {
    const { t, as, companyId, key } = await setup();
    const { draftId, revision } = await readyDraft(as, companyId, key);
    const { bookingId } = await as.mutation(api.bookings.request, { companyId, draftId, revision, sendLinks: false });
    // Confirmed and waiting for its handoff, with something that makes the handoff fail every time.
    await t.run(async (ctx) => {
      await ctx.db.patch(bookingId, { status: "confirmed", handoff: { state: "pending", attempts: 0 } });
      const booking = (await ctx.db.get(bookingId))!;
      await ctx.db.delete(booking.versionId);
    });
    const tasks = () => t.run((ctx) => ctx.db.query("tasks").withIndex("by_company_key", (q) => q.eq("companyId", companyId).eq("key", `booking-handoff:${bookingId}`)).collect());
    for (let i = 0; i < 2; i += 1) await t.mutation(internal.bookings.handoff, { bookingId });
    expect((await t.run((ctx) => ctx.db.get(bookingId)))?.handoff).toMatchObject({ state: "failed", attempts: 2 });
    expect(await tasks()).toHaveLength(0);
    for (let i = 0; i < 3; i += 1) await t.mutation(internal.bookings.handoff, { bookingId });
    const raised = await tasks();
    expect(raised).toHaveLength(1);
    expect(raised[0]).toMatchObject({ status: "open", title: "A confirmed booking isn't on the schedule" });
    // The sweep keeps trying, and stops at the limit without raising it again.
    for (let i = 0; i < 12; i += 1) {
      vi.setSystemTime(Date.now() + 5 * 60_000);
      await t.mutation(internal.bookings.sweep, {});
      await settle(t);
    }
    expect((await t.run((ctx) => ctx.db.get(bookingId)))?.handoff.attempts).toBe(10);
    expect(await tasks()).toHaveLength(1);
  });

  it("goes on putting a confirmed booking on the schedule past the ones that never made it there", async () => {
    const { t, as, companyId, key } = await setup();
    const { draftId, revision } = await readyDraft(as, companyId, key);
    const { bookingId } = await as.mutation(api.bookings.request, { companyId, draftId, revision, sendLinks: false });
    // 50 bookings that never made it there and were cancelled since, and one whose first try has just failed.
    await t.run(async (ctx) => {
      const { _id, _creationTime, ...row } = (await ctx.db.get(bookingId))!;
      void [_id, _creationTime];
      for (let i = 0; i < 50; i += 1) await ctx.db.insert("bookings", { ...row, status: "cancelled", handoff: { state: "failed", attempts: 10, problem: "This service is no longer offered." }, updatedAt: NOW - 86_400_000 });
      await ctx.db.patch(bookingId, { status: "confirmed", handoff: { state: "failed", attempts: 1, problem: "Try again." }, updatedAt: NOW - 120_000 });
    });
    await t.mutation(internal.bookings.sweep, {});
    await settle(t);
    const booking = (await t.run((ctx) => ctx.db.get(bookingId)))!;
    expect(booking.handoff).toMatchObject({ state: "done", attempts: 2 });
    expect(booking.jobId).toBeDefined();
  });

  it("takes an existing customer from quote to deposit to a confirmed visit handed to Dispatch", async () => {
    const { t, as, companyId, key } = await setup();
    const { draftId, revision } = await readyDraft(as, companyId, key);
    await as.mutation(api.sales.saveQuoteFromDraft, { companyId, draftId, revision });
    const { bookingId } = await as.mutation(api.bookings.request, { companyId, draftId, revision, sendLinks: false });
    // Asking again for the same revision is the same booking.
    expect((await as.mutation(api.bookings.request, { companyId, draftId, revision, sendLinks: false })).bookingId).toBe(bookingId);
    let view = await as.query(api.bookings.get, { companyId, bookingId });
    expect(view.booking.status).toBe("awaiting");
    expect(view.booking.requirements.payment.state).toBe("awaiting");
    expect(view.blockers.join(" ")).toMatch(/deposit of \$50\.00/);
    // Choosing a payment method is not payment, and a person cannot confirm before the deposit is in.
    expect(await refusal(as.mutation(api.bookings.confirmNow, { companyId, bookingId }))).toMatch(/deposit/);
    const invoiceId = view.booking.invoiceId!;
    await as.mutation(api.finance.recordPayment, { companyId, invoiceId, amountCents: 5000, method: "cash", receivedOn: "2027-03-01", reference: null, note: null, confirmedReceived: true, clientKey: "deposit-0001" });
    await settle(t);
    view = await as.query(api.bookings.get, { companyId, bookingId });
    expect(view.booking.status).toBe("confirmed");
    expect(view.booking.handoff.state).toBe("done");
    const job = await t.run((ctx) => ctx.db.get(view.booking.jobId!));
    expect(job?.priceCents).toBe(18500);
    expect(job?.serviceSnapshot?.priceSource).toBe("quote");
    // Dispatch looked at the visit in the same step it was made.
    const task = await t.run((ctx) => ctx.db.query("tasks").withIndex("by_company_key", (q) => q.eq("companyId", companyId).eq("key", `dispatch.cover:${job!._id}`)).first());
    expect(task).not.toBeNull();
    const invoice = await t.run((ctx) => ctx.db.get(invoiceId));
    expect(invoice?.jobId).toBe(job?._id);
    expect(invoice?.status).toBe("open");
  });

  it("holds the last crew for one booking and refuses a second booking at the same time", async () => {
    const { as, companyId, key } = await setup(1);
    const a = await readyDraft(as, companyId, key);
    await as.mutation(api.bookings.request, { companyId, draftId: a.draftId, revision: a.revision, sendLinks: false });
    const b = await readyDraft(as, companyId, key);
    expect(await refusal(as.mutation(api.bookings.request, { companyId, draftId: b.draftId, revision: b.revision, sendLinks: false }))).toMatch(/No cleaners are free/);
    // A proposed time holds nothing and is not refused.
    const c = await readyDraft(as, companyId, key, { schedule: { date: "2027-03-02", arrivalMinute: 9 * 60, proposed: true } });
    const { bookingId } = await as.mutation(api.bookings.request, { companyId, draftId: c.draftId, revision: c.revision, sendLinks: false });
    const view = await as.query(api.bookings.get, { companyId, bookingId });
    expect(view.booking.requirements.schedule.state).toBe("proposed");
    expect(view.blockers.join(" ")).toMatch(/only proposed/);
  });

  it("keeps a late payment on the invoice and tells staff when the time was taken meanwhile", async () => {
    const { t, as, companyId, key } = await setup(1);
    const a = await readyDraft(as, companyId, key);
    const { bookingId } = await as.mutation(api.bookings.request, { companyId, draftId: a.draftId, revision: a.revision, sendLinks: false });
    // The hold lapses and someone else books the time.
    await t.run(async (ctx) => {
      const holds = await ctx.db.query("capacityHolds").withIndex("by_company_booking", (q) => q.eq("companyId", companyId).eq("bookingId", bookingId)).take(5);
      for (const hold of holds) await ctx.db.patch(hold._id, { expiresAt: NOW - 1 });
    });
    const b = await readyDraft(as, companyId, key, { payment: { policy: "after_service" } });
    const other = await as.mutation(api.bookings.request, { companyId, draftId: b.draftId, revision: b.revision, sendLinks: false });
    await as.mutation(api.bookings.confirmNow, { companyId, bookingId: other.bookingId });
    await settle(t);
    const view = await as.query(api.bookings.get, { companyId, bookingId });
    await as.mutation(api.finance.recordPayment, { companyId, invoiceId: view.booking.invoiceId!, amountCents: 5000, method: "check", receivedOn: "2027-03-01", reference: null, note: null, confirmedReceived: true, clientKey: "late-pay-0001" });
    await settle(t);
    const after = await as.query(api.bookings.get, { companyId, bookingId });
    expect(after.booking.status).toBe("awaiting");
    expect(after.booking.requirements.schedule.state).toBe("conflict");
    expect(after.booking.problem).toMatch(/no longer available/);
    expect(after.payment.paidCents).toBe(5000);
    expect(after.booking.jobId).toBeUndefined();
  });

  it("lets Office take a booking but sends the payment link only after an Owner or Manager approves", async () => {
    const { t, as, companyId, key } = await setup();
    const office = await addMember(t, as, companyId, "office-1", "office");
    const manager = await addMember(t, as, companyId, "manager-1", "manager");
    const { draftId } = await readyDraft(as, companyId, key);
    const draft = await office.query(api.sales.draft, { companyId, draftId });
    const { bookingId } = await office.mutation(api.bookings.request, { companyId, draftId, revision: draft.draft.revision, sendLinks: true });
    let booking = (await office.query(api.bookings.get, { companyId, bookingId })).booking;
    expect(booking.requirements.payment.state).toBe("approval_needed");
    expect(booking.invoiceId).toBeUndefined();
    await manager.mutation(api.approvals.decide, { companyId, approvalId: booking.requirements.payment.approvalId!, decision: "approved" });
    booking = (await office.query(api.bookings.get, { companyId, bookingId })).booking;
    expect(booking.requirements.payment.state).toBe("awaiting");
    expect(booking.invoiceId).toBeDefined();
    const invoice = await t.run((ctx) => ctx.db.get(booking.invoiceId!));
    expect(invoice?.depositCents).toBe(5000);
    expect(invoice?.createdBy).toBe(booking.createdBy);
  });

  it("needs the Owner for a changed price, and never treats telling them afterward as approval", async () => {
    const { t, as, companyId, key } = await setup();
    const manager = await addMember(t, as, companyId, "manager-1", "manager");
    const { draftId } = await readyDraft(as, companyId, key, { override: { priceCents: 15000, reason: "Returning customer" } });
    const draft = await manager.query(api.sales.draft, { companyId, draftId });
    const { bookingId } = await manager.mutation(api.bookings.request, { companyId, draftId, revision: draft.draft.revision, sendLinks: false });
    let booking = (await manager.query(api.bookings.get, { companyId, bookingId })).booking;
    expect(booking.override?.state).toBe("waiting");
    expect(booking.invoiceId).toBeUndefined();
    expect(await refusal(manager.mutation(api.approvals.decide, { companyId, approvalId: booking.override!.approvalId!, decision: "approved" }))).toMatch(/Only the Owner/);
    await as.mutation(api.approvals.decide, { companyId, approvalId: booking.override!.approvalId!, decision: "approved" });
    booking = (await manager.query(api.bookings.get, { companyId, bookingId })).booking;
    expect(booking.override?.state).toBe("approved");
    const invoice = await t.run((ctx) => ctx.db.get(booking.invoiceId!));
    expect(invoice?.totals.totalCents).toBe(15000);
  });

  it("waits for the customer's own signature on a required agreement", async () => {
    const { t, as, companyId, key } = await setup();
    const { draftId, revision } = await readyDraft(as, companyId, key, { payment: { policy: "after_service" }, agreement: { required: true, docType: "one_time_residential" } });
    const { bookingId } = await as.mutation(api.bookings.request, { companyId, draftId, revision, sendLinks: false });
    const view = await as.query(api.bookings.get, { companyId, bookingId });
    expect(view.booking.requirements.agreement.state).toBe("to_send");
    expect(view.agreement.id).not.toBeNull();
    expect(await refusal(as.mutation(api.bookings.confirmNow, { companyId, bookingId }))).toMatch(/hasn't signed/);
    // Signing is recorded by the agreement module; a staff note can't stand in for it. Marked signed with no
    // completed signature for the current version, it still waits.
    await t.run(async (ctx) => {
      await ctx.db.patch(view.agreement.id!, { workflow: "signed" });
    });
    await t.mutation(internal.bookings.agreementChanged, { agreementId: view.agreement.id! });
    expect((await as.query(api.bookings.get, { companyId, bookingId })).booking.status).not.toBe("confirmed");
    await signAtCurrentVersion(t, view.agreement.id!);
    await t.mutation(internal.bookings.agreementChanged, { agreementId: view.agreement.id! });
    await settle(t);
    expect((await as.query(api.bookings.get, { companyId, bookingId })).booking.status).toBe("confirmed");
  });

  it("refuses payment on the pay link until the exact agreement version is signed", async () => {
    process.env.ACTION_LINK_SECRET = "test-only-secret-for-action-links-0123456789";
    try {
      const { t, as, companyId, key } = await setup();
      const { draftId, revision } = await readyDraft(as, companyId, key, { agreement: { required: true, docType: "one_time_residential" } });
      const { bookingId } = await as.mutation(api.bookings.request, { companyId, draftId, revision, sendLinks: false });
      const view = await as.query(api.bookings.get, { companyId, bookingId });
      const agreementId = view.agreement.id!;
      const invoice = (await t.run((ctx) => ctx.db.get(view.booking.invoiceId!)))!;
      const token = (await payToken(invoice))!;
      const unsigned = await t.query(api.pay.view, { token });
      expect(unsigned).toMatchObject({ canPayByCard: false });
      expect(unsigned!.agreementNeeded).toMatch(/sign the service agreement first, from the separate link/);
      expect(await refusal(t.mutation(api.pay.start, { token, amountCents: 5000, clientKey: "gate-key-0001" }))).toMatch(/sign the service agreement first/);

      // Signed at the current version: the gate opens (online payments themselves are not set up in this test).
      await signAtCurrentVersion(t, agreementId);
      expect((await t.query(api.pay.view, { token }))!.agreementNeeded).toBeNull();
      expect(await refusal(t.mutation(api.pay.start, { token, amountCents: 5000, clientKey: "gate-key-0002" }))).not.toMatch(/agreement/);

      // Changed after signing: the signature was for another version, so payment waits for the new one.
      await t.run(async (ctx) => {
        const row = (await ctx.db.get(agreementId))!;
        await ctx.db.patch(agreementId, { currentVersion: row.currentVersion + 1 });
      });
      expect((await t.query(api.pay.view, { token }))!.agreementNeeded).toMatch(/changed after it was signed/);
      expect(await refusal(t.mutation(api.pay.start, { token, amountCents: 5000, clientKey: "gate-key-0003" }))).toMatch(/changed after it was signed/);

      // An invoice for a booking with no agreement required is never gated.
      const plain = await readyDraft(as, companyId, key);
      const second = await as.mutation(api.bookings.request, { companyId, draftId: plain.draftId, revision: plain.revision, sendLinks: false });
      const otherInvoice = (await t.run(async (ctx) => ctx.db.get((await ctx.db.get(second.bookingId))!.invoiceId!)))!;
      expect((await t.query(api.pay.view, { token: (await payToken(otherInvoice))! }))!.agreementNeeded).toBeNull();
    } finally {
      delete process.env.ACTION_LINK_SECRET;
    }
  });

  it("keeps bookings to their own company", async () => {
    const { t, as, companyId, key } = await setup();
    const { draftId, revision } = await readyDraft(as, companyId, key, { payment: { policy: "after_service" } });
    const { bookingId } = await as.mutation(api.bookings.request, { companyId, draftId, revision, sendLinks: false });
    const other = await company(t, "owner-b", "Beta Cleaning");
    expect(await refusal(other.as.query(api.bookings.get, { companyId: other.companyId, bookingId }))).toMatch(/not found/i);
    expect(await refusal(other.as.mutation(api.bookings.confirmNow, { companyId: other.companyId, bookingId }))).toMatch(/not found/i);
  });
});

describe("recurring plans", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  async function confirmedPlan(cadence: Record<string, unknown> = { kind: "every_2_weeks", weekday: 2 }) {
    const t = start();
    const owner = await company(t, "owner-a", "Alpha Cleaning");
    const key = await publish(owner.as, owner.companyId, homeSpec({ modifiers: { ...homeSpec().modifiers, recurring: { enabled: true, options: [{ schedule: "every_14_days", discount: { kind: "percent", value: 10 } }] } } }));
    const deepKey = await publish(owner.as, owner.companyId, homeSpec({ name: "Deep clean", pricing: { method: "bed_bath", baseCents: 20000, includedBedrooms: 1, includedBathrooms: 1, perBedroomCents: 3000, perBathroomCents: 3000, perHalfBathCents: 1000, baseLaborMinutes: 200, perBedroomMinutes: 40, perBathroomMinutes: 40, perHalfBathMinutes: 20 } }));
    await dispatchCleaner(owner.as, owner.companyId, "Ana", { shareBps: null });
    await dispatchCleaner(owner.as, owner.companyId, "Bo", { shareBps: null });
    const { draftId, revision } = await readyDraft(owner.as, owner.companyId, key, { payment: { policy: "after_service" }, firstVisit: { mode: "different", service: { key: deepKey, input: { bedrooms: 3, bathrooms: 2 } } }, recurring: { cadence, billing: "per_visit" } }, "recurring");
    const { bookingId } = await owner.as.mutation(api.bookings.request, { companyId: owner.companyId, draftId, revision, sendLinks: false });
    await owner.as.mutation(api.bookings.confirmNow, { companyId: owner.companyId, bookingId });
    await settle(t);
    const booking = (await owner.as.query(api.bookings.get, { companyId: owner.companyId, bookingId })).booking;
    return { t, ...owner, planId: booking.planId!, bookingId };
  }

  it("shows a Sales plan on the client's profile and files the client under recurring, not one-time", async () => {
    const { as, companyId, planId, bookingId } = await confirmedPlan();
    const booking = (await as.query(api.bookings.get, { companyId, bookingId })).booking;
    const customerId = booking.customerId;
    const inView = async (view: "residential_recurring" | "residential_one_time") => (await as.query(api.clients.directory, { companyId, view, paginationOpts: { numItems: 10, cursor: null } })).page.map((row) => row.customerId);
    expect(await inView("residential_recurring")).toEqual([customerId]);
    // Every visit so far was made by the plan, so none of them makes this a one-time client.
    expect(await inView("residential_one_time")).toEqual([]);
    const sales = await as.query(api.clientSales.forClient, { companyId, customerId });
    expect(sales.plans).toEqual([expect.objectContaining({ id: planId, status: "active", statusWords: "Running", href: `/app/agents/sales/plans/${planId}` })]);
    expect(sales.plans[0]!.cadence).toMatch(/Every 2 weeks/);
    expect(sales.bookings[0]).toMatchObject({ id: bookingId, status: "confirmed", statusWords: "Confirmed", kind: "recurring" });
    // Confirmed is about the booking; staffing stays Dispatch's and is not claimed here.
    expect(JSON.stringify(sales.bookings[0])).not.toMatch(/staffed|covered/);
  });

  it("makes the deep first visit, then the ongoing visits at the recurring price, each date once", async () => {
    const { t, as, companyId, planId } = await confirmedPlan();
    let plan = await as.query(api.plans.get, { companyId, planId });
    const visits = plan.upcoming;
    expect(visits[0]!.first).toBe(true);
    expect(visits[0]!.job?.service).toBe("Deep clean");
    // Deep first: 200 + 2×30 + 1×30 = 290. Ongoing standard: 185 less 10% for every 2 weeks = 166.50.
    expect(visits[0]!.job?.priceCents).toBe(29000);
    expect(visits[1]!.job?.priceCents).toBe(16650);
    expect(visits.map((v) => v.date).slice(0, 3)).toEqual(["2027-03-02", "2027-03-16", "2027-03-30"]);
    // Live Jobs says how often the visit comes round, from the plan that made it.
    const drawer = await as.query(api.fieldOps.visit, { companyId, jobId: visits[0]!.job!._id });
    expect(drawer.visit.repeats).toMatch(/^Every 2 weeks on Tuesday/);
    // Staffing is Dispatch's: a planned visit is not claimed as covered.
    expect(visits[1]!.staffing).not.toBe("covered");
    // Running the sweep again makes nothing twice.
    const before = await t.run((ctx) => ctx.db.query("planVisits").withIndex("by_plan_date", (q) => q.eq("planId", planId)).collect());
    await t.mutation(internal.plans.generateOne, { planId });
    await t.mutation(internal.plans.generateOne, { planId });
    const after = await t.run((ctx) => ctx.db.query("planVisits").withIndex("by_plan_date", (q) => q.eq("planId", planId)).collect());
    expect(after.length).toBe(before.length);
    const jobs = await t.run((ctx) => ctx.db.query("jobs").withIndex("by_company_start", (q) => q.eq("companyId", companyId)).collect());
    expect(jobs.length).toBe(before.length);
    plan = await as.query(api.plans.get, { companyId, planId });
    expect(plan.current?.cadenceWords).toMatch(/Every 2 weeks/);
  });

  it("skips one visit, pauses and resumes, without touching the rest", async () => {
    const { t, as, companyId, planId } = await confirmedPlan();
    let plan = await as.query(api.plans.get, { companyId, planId });
    const second = plan.upcoming[1]!;
    await as.mutation(api.plans.skipVisit, { companyId, visitId: second._id, reason: "Customer away" });
    const job = await t.run((ctx) => ctx.db.get(second.job!._id));
    expect(job?.status).toBe("cancelled");
    await as.mutation(api.plans.pause, { companyId, planId, from: "2027-03-20", until: "2027-04-05", reason: "Renovation" });
    plan = await as.query(api.plans.get, { companyId, planId });
    expect(plan.upcoming.find((v) => v.date === "2027-03-30")?.state).toBe("skipped");
    expect(plan.upcoming.find((v) => v.date === "2027-04-13")?.state).toBe("scheduled");
    expect(plan.upcoming.find((v) => v.date === "2027-03-02")?.state).toBe("scheduled");
  });

  it("holds on to a pause when another is asked for, and lets it go once it is over", async () => {
    const { as, companyId, planId } = await confirmedPlan({ kind: "weekly", weekdays: [2] });
    const pause = (from: string, until?: string) => as.mutation(api.plans.pause, { companyId, planId, from, ...(until ? { until } : {}), reason: "Away" });
    const shown = async () => (await as.query(api.plans.get, { companyId, planId })).plan.pause;
    await pause("2027-04-06", "2027-04-12");
    expect(await refusal(pause("2027-03-09", "2027-03-15"))).toMatch(/already paused from 2027-04-06 until 2027-04-13/);
    await pause("2027-04-10", "2027-04-26");
    expect(await shown()).toMatchObject({ from: "2027-04-06", until: "2027-04-26" });
    // Over: the plan is not shown as having a pause ahead of it, and there is nothing to resume.
    vi.setSystemTime(Date.UTC(2027, 3, 28, 15));
    expect(await shown()).toBeUndefined();
    expect(await refusal(as.mutation(api.plans.resume, { companyId, planId, from: "2027-04-28" }))).toMatch(/isn't paused/);
  });

  it("makes the visits before a pause that starts past the horizon", async () => {
    const { t, as, companyId, planId } = await confirmedPlan({ kind: "weekly", weekdays: [2] });
    await as.mutation(api.plans.pause, { companyId, planId, from: "2027-06-01", reason: "Closing for the summer" });
    vi.setSystemTime(Date.UTC(2027, 4, 3, 15));
    await t.mutation(internal.plans.generateOne, { planId });
    const plan = await as.query(api.plans.get, { companyId, planId });
    const scheduled = plan.upcoming.filter((v) => v.state === "scheduled").map((v) => v.date);
    expect(scheduled).toEqual(["2027-05-04", "2027-05-11", "2027-05-18", "2027-05-25"]);
    expect(plan.plan.status).toBe("paused");
  });

  it.each(["paused", "ended"] as const)("still drafts the last month's invoice of a monthly plan that is %s", async (how) => {
    const { t, as, companyId, planId } = await confirmedPlan({ kind: "weekly", weekdays: [2] });
    await t.run((ctx) => ctx.db.patch(planId, { billing: "monthly_consolidated" }));
    const done = (await as.query(api.plans.get, { companyId, planId })).upcoming.slice(0, 2);
    for (const visit of done) await t.run((ctx) => ctx.db.patch(visit.job!._id, { status: "completed" }));
    vi.setSystemTime(Date.UTC(2027, 2, 10, 15));
    if (how === "paused") await as.mutation(api.plans.pause, { companyId, planId, from: "2027-03-11", reason: "Away" });
    else await as.mutation(api.plans.end, { companyId, planId, lastDate: "2027-03-10", reason: "Moving" });
    vi.setSystemTime(Date.UTC(2027, 3, 2, 15));
    for (let i = 0; i < 2; i += 1) {
      await t.mutation(internal.plans.sweep, {});
      await t.finishAllScheduledFunctions(vi.runAllTimers);
    }
    const drafts = await t.run(async (ctx) => (await ctx.db.query("invoices").collect()).filter((invoice) => invoice.monthly?.planId === planId));
    expect(drafts.map((invoice) => [invoice.status, invoice.monthly!.month, invoice.lines.length])).toEqual([["draft", "2027-03", 2]]);
  });

  it("changes the future price only with the Owner's approval and keeps earlier visits as they were", async () => {
    const { t, as, companyId, planId } = await confirmedPlan();
    const manager = await addMember(t, as, companyId, "manager-1", "manager");
    const preview = await manager.query(api.plans.changePreview, { companyId, planId, effectiveFrom: "2027-03-29", quoteInput: { bedrooms: 4, bathrooms: 2 } });
    expect(preview.priceChanges).toBe(true);
    expect(preview.needsApproval).toBe(true);
    const result = await manager.mutation(api.plans.changeFuture, { companyId, planId, effectiveFrom: "2027-03-29", quoteInput: { bedrooms: 4, bathrooms: 2 }, reason: "Added a bedroom" });
    expect(result.waitingForApproval).toBe(true);
    let plan = await as.query(api.plans.get, { companyId, planId });
    expect(plan.upcoming.find((v) => v.date === "2027-03-30")?.job?.priceCents).toBe(16650);
    const approval = await t.run((ctx) => ctx.db.query("approvals").withIndex("by_company_status_decideBy", (q) => q.eq("companyId", companyId).eq("status", "pending")).first());
    await as.mutation(api.approvals.decide, { companyId, approvalId: approval!._id, decision: "approved" });
    plan = await as.query(api.plans.get, { companyId, planId });
    // 205 less 10% = 184.50 from the 29th; the 16th keeps its price.
    expect(plan.upcoming.find((v) => v.date === "2027-03-30")?.job?.priceCents).toBe(18450);
    expect(plan.upcoming.find((v) => v.date === "2027-03-16")?.job?.priceCents).toBe(16650);
  });

  it("stops saying a new price waits for the Owner once nobody approved it in time", async () => {
    const { t, as, companyId, planId } = await confirmedPlan();
    const manager = await addMember(t, as, companyId, "manager-1", "manager");
    await manager.mutation(api.plans.changeFuture, { companyId, planId, effectiveFrom: "2027-03-29", quoteInput: { bedrooms: 4, bathrooms: 2 }, reason: "Added a bedroom" });
    expect((await as.query(api.plans.get, { companyId, planId })).pendingVersions).toHaveLength(1);
    vi.setSystemTime(Date.now() + 4 * 86_400_000);
    await t.mutation(internal.approvals.expireDue, {});
    const plan = await as.query(api.plans.get, { companyId, planId });
    expect(plan.pendingVersions).toEqual([]);
    expect(plan.upcoming.find((v) => v.date === "2027-03-30")?.job?.priceCents).toBe(16650);
  });

  it("ends the plan and cancels only the visits after the last date", async () => {
    const { as, companyId, planId } = await confirmedPlan({ kind: "weekly", weekdays: [2] });
    const result = await as.mutation(api.plans.end, { companyId, planId, lastDate: "2027-03-16", reason: "Moving away" });
    expect(result.cancelled).toBeGreaterThan(0);
    const plan = await as.query(api.plans.get, { companyId, planId });
    expect(plan.upcoming.filter((v) => v.state === "scheduled").every((v) => v.date <= "2027-03-16")).toBe(true);
  });

  it("puts the time on the company's clock across the daylight-saving change", async () => {
    const { as, companyId, planId } = await confirmedPlan({ kind: "weekly", weekdays: [2] });
    const plan = await as.query(api.plans.get, { companyId, planId });
    const before = plan.upcoming.find((v) => v.date === "2027-03-09")!;
    const after = plan.upcoming.find((v) => v.date === "2027-03-16")!;
    expect(before.job!.startsAt).toBe(localInstant("2027-03-09", 9 * 60, "America/Chicago"));
    expect(after.job!.startsAt).toBe(localInstant("2027-03-16", 9 * 60, "America/Chicago"));
    expect(after.job!.startsAt - before.job!.startsAt).toBe(7 * 86_400_000 - 3_600_000);
  });
});
