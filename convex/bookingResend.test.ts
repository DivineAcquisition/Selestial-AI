/**
 * "Send again" on a booking (bookings.resend), for every state a booking can be in when a person presses it.
 * Phase 3 of the platform review (docs/platform-review/README.md, P3-001): no customer message may carry an
 * unfilled placeholder, ask for a payment that isn't due, or point at an invoice that can no longer be paid.
 *
 * Runs on the mock email and texting services; nothing leaves the test.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, dispatchCleaner, NOW, readyMessaging, refusal, start, type T } from "../tests/harness";
import { homeSpec, publish } from "../tests/salesHarness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { mockEmails } from "./lib/messaging/email";
import { mockOutbox } from "./lib/messaging/provider";
import { mockEmailOutbox } from "./lib/email/provider";

type As = Awaited<ReturnType<typeof company>>["as"];
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

async function setup() {
  const t = start();
  const owner = await company(t, "owner-a", "Alpha Cleaning");
  // Email is ready to send from the company's own address, so every reminder that is queued really goes out.
  await readyMessaging(t, owner.companyId, "Alpha Cleaning");
  await t.run(async (ctx) => {
    const profile = (await ctx.db.query("complianceProfiles").collect()).find((row) => row.companyId === owner.companyId)!;
    await ctx.db.patch(profile._id, { messaging: { ...profile.messaging, emailFromAddress: "hello@alpha.example" } });
  });
  const key = await publish(owner.as, owner.companyId, homeSpec());
  for (let i = 0; i < 2; i += 1) await dispatchCleaner(owner.as, owner.companyId, `Cleaner ${i + 1}`);
  return { t, ...owner, key };
}

async function book(as: As, companyId: Id<"companies">, key: string, body: Record<string, unknown> = {}) {
  const customerId = await as.mutation(api.customers.create, { companyId, name: "Dana Whitfield", kind: "home", email: "dana@example.com" });
  const propertyId = await as.mutation(api.properties.create, { companyId, customerId, kind: "home", address: { line1: "12 Elm St", city: "Austin", region: "TX", postalCode: "78701" } });
  const draftId = await as.mutation(api.sales.startDraft, { companyId, mode: "booking", customerId, propertyId, bookingKind: "one_time" });
  const { revision } = await as.mutation(api.sales.saveDraft, {
    companyId,
    draftId,
    revision: 0,
    body: { service: { key, input: { bedrooms: 3, bathrooms: 2 } }, schedule: { date: "2027-03-02", arrivalMinute: 9 * 60, windowMinutes: 60 }, payment: { policy: "deposit", depositCents: 5000 }, ...body },
  });
  const { bookingId } = await as.mutation(api.bookings.request, { companyId, draftId, revision, sendLinks: false });
  // Dana agreed to work emails when she booked, as the booking form records it.
  await as.mutation(api.consent.record, { companyId, recipient: { kind: "customer", id: customerId }, channel: "email", category: "operational", status: "granted", source: "web_form", evidence: "Booking form." });
  return { bookingId, customerId };
}

const clearOutboxes = () => {
  mockEmails.length = 0;
  mockEmailOutbox.length = 0;
  mockOutbox.length = 0;
};

/** Every message to the customer, as the customer received it (after links were filled in). */
const received = () => [...mockEmails, ...mockEmailOutbox, ...mockOutbox].map((row) => String((row as { text?: string; body?: string }).text ?? (row as { body?: string }).body ?? ""));

describe("sending a booking reminder again", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    process.env.EMAIL_PROVIDER = "mock";
    process.env.MESSAGING_PROVIDER = "mock";
    process.env.ACTION_LINK_SECRET = "test-link-secret-0123456789abcdef0123456789";
    mockEmails.length = 0;
    mockEmailOutbox.length = 0;
    mockOutbox.length = 0;
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.EMAIL_PROVIDER;
    delete process.env.MESSAGING_PROVIDER;
    delete process.env.ACTION_LINK_SECRET;
  });

  it("reminds about a deposit that is due with a working payment link and the amount", async () => {
    const { t, as, companyId, key } = await setup();
    const { bookingId } = await book(as, companyId, key);
    await settle(t);
    clearOutboxes();
    await as.mutation(api.bookings.resend, { companyId, bookingId });
    await settle(t);
    const sent = received();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("$50.00");
    expect(sent[0]).toMatch(/https?:\/\/\S+/);
    expect(sent[0]).not.toMatch(/\{[a-z]+\}/);
  });

  it("sends one reminder when the same click is retried, and a new one for a later click", async () => {
    const { t, as, companyId, key } = await setup();
    const { bookingId } = await book(as, companyId, key);
    await settle(t);
    clearOutboxes();
    // The answer to the first try was lost; the retry carries the same key.
    await as.mutation(api.bookings.resend, { companyId, bookingId, clientKey: "resend-a" });
    await as.mutation(api.bookings.resend, { companyId, bookingId, clientKey: "resend-a" });
    await settle(t);
    expect(received()).toHaveLength(1);
    await as.mutation(api.bookings.resend, { companyId, bookingId, clientKey: "resend-b" });
    await settle(t);
    expect(received()).toHaveLength(2);
  });

  it("sends nothing for a booking with nothing to pay or sign, and says why", async () => {
    const { t, as, companyId, key } = await setup();
    const { bookingId } = await book(as, companyId, key, { payment: { policy: "after_service" } });
    // Whatever the booking itself sent when it was made is not what this test is about.
    await settle(t);
    clearOutboxes();
    expect(await refusal(as.mutation(api.bookings.resend, { companyId, bookingId }))).toMatch(/nothing left for the customer to do|confirmed/i);
    await settle(t);
    expect(received()).toEqual([]);
  });

  it("never sends a payment placeholder for a booking that only waits for a signature", async () => {
    const { t, as, companyId, key } = await setup();
    const { bookingId } = await book(as, companyId, key, { payment: { policy: "after_service" }, agreement: { required: true, docType: "one_time_residential" } });
    await settle(t);
    clearOutboxes();
    expect(await refusal(as.mutation(api.bookings.resend, { companyId, bookingId }))).toMatch(/agreement/i);
    await settle(t);
    for (const text of received()) expect(text).not.toMatch(/\{[a-z]+\}/);
    expect(received()).toEqual([]);
  });

  it("does not ask for a deposit that was already paid", async () => {
    const { t, as, companyId, key } = await setup();
    const { bookingId } = await book(as, companyId, key);
    const invoiceId = (await as.query(api.bookings.get, { companyId, bookingId })).booking.invoiceId!;
    await as.mutation(api.finance.recordPayment, { companyId, invoiceId, amountCents: 5000, method: "cash", receivedOn: "2027-03-01", reference: null, note: null, confirmedReceived: true, clientKey: "deposit-resend-1" });
    await settle(t);
    clearOutboxes();
    expect(await refusal(as.mutation(api.bookings.resend, { companyId, bookingId }))).toMatch(/nothing left for the customer to do|confirmed/i);
    await settle(t);
    expect(received()).toEqual([]);
  });

  it("refuses a cancelled booking", async () => {
    const { as, companyId, key } = await setup();
    const { bookingId } = await book(as, companyId, key);
    await as.mutation(api.bookings.cancel, { companyId, bookingId, reason: "Customer changed their mind" });
    expect(await refusal(as.mutation(api.bookings.resend, { companyId, bookingId }))).toBe("This booking was cancelled.");
  });

  it("says plainly when the payment link can no longer be paid, instead of sending one", async () => {
    const { t, as, companyId, key } = await setup();
    const { bookingId } = await book(as, companyId, key);
    const invoiceId = (await as.query(api.bookings.get, { companyId, bookingId })).booking.invoiceId!;
    await t.run((ctx) => ctx.db.patch(invoiceId, { status: "void" }));
    await settle(t);
    clearOutboxes();
    expect(await refusal(as.mutation(api.bookings.resend, { companyId, bookingId }))).toMatch(/invoice/i);
    await settle(t);
    expect(received()).toEqual([]);
  });

  it("never reaches another company's booking", async () => {
    const { t, as, companyId, key } = await setup();
    const { bookingId } = await book(as, companyId, key);
    const other = await company(t, "owner-b", "Beta Cleaning");
    expect(await refusal(other.as.mutation(api.bookings.resend, { companyId: other.companyId, bookingId }))).toMatch(/not found/i);
  });
});
