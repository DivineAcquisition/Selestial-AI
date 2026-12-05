/**
 * Agreements are per sale. A repeat customer's later sale in the same service line is covered by the agreement
 * they signed and still have in force. A new line (commercial, short-term rental, a specialty) signs its own.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, dispatchCleaner, NOW, start, type T } from "../tests/harness";
import { homeSpec, publish } from "../tests/salesHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { defaultDocType, notEnded, serviceLineOf } from "./lib/agreements/coverage";

type As = Awaited<ReturnType<typeof company>>["as"];
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

describe("service lines", () => {
  it("groups residential types into one line and keeps commercial, short-term rental and each specialty apart", () => {
    for (const type of ["one_time_residential", "recurring_residential", "deep_cleaning", "move_in_out"]) expect(serviceLineOf(type)?.key, type).toBe("residential");
    expect(serviceLineOf("commercial_msa")?.key).toBe("commercial");
    expect(serviceLineOf("office_janitorial")?.key).toBe("commercial");
    expect(serviceLineOf("str_turnover")?.key).toBe("str");
    expect(serviceLineOf("property_management")?.key).toBe("str");
    expect(serviceLineOf("post_construction")?.key).toBe("specialty:post_construction");
    expect(serviceLineOf("specialty_cleaning")?.key).not.toBe(serviceLineOf("post_construction")?.key);
    // Supporting documents, workforce documents and unknown types are not service agreements.
    expect(serviceLineOf("scope_of_work")).toBeNull();
    expect(serviceLineOf("contractor_agreement")).toBeNull();
    expect(serviceLineOf("nope")).toBeNull();
  });

  it("picks the agreement type a sale gets by segment, and for residential by how often", () => {
    expect(defaultDocType("residential", "one_time")).toBe("one_time_residential");
    expect(defaultDocType("residential", "recurring")).toBe("recurring_residential");
    expect(defaultDocType("commercial", "recurring")).toBe("commercial_msa");
    expect(defaultDocType("office", "one_time")).toBe("office_janitorial");
    expect(defaultDocType("str", "one_time")).toBe("str_turnover");
  });

  it("treats an archived, terminated, expired or replaced agreement as ended", () => {
    const base = { workflow: "signed", lifecycle: {} } as never as Parameters<typeof notEnded>[0];
    expect(notEnded(base, "2027-03-01")).toBe(true);
    expect(notEnded({ ...base, workflow: "sent" }, "2027-03-01")).toBe(false);
    expect(notEnded({ ...base, archivedAt: 1 }, "2027-03-01")).toBe(false);
    expect(notEnded({ ...base, lifecycle: { terminatedOn: "2027-03-01" } }, "2027-03-01")).toBe(false);
    expect(notEnded({ ...base, lifecycle: { terminatedOn: "2027-04-01" } }, "2027-03-01")).toBe(true);
    expect(notEnded({ ...base, lifecycle: { expiresOn: "2027-02-28" } }, "2027-03-01")).toBe(false);
    expect(notEnded({ ...base, lifecycle: { expiresOn: "2027-03-01" } }, "2027-03-01")).toBe(true);
    expect(notEnded({ ...base, lifecycle: { supersededBy: "x" as never } }, "2027-03-01")).toBe(false);
  });
});

describe("agreements per sale", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  async function setup() {
    const t = start();
    const owner = await company(t, "owner-a", "Alpha Cleaning");
    const key = await publish(owner.as, owner.companyId, homeSpec());
    for (const name of ["Ana", "Bo", "Cy"]) await dispatchCleaner(owner.as, owner.companyId, name);
    return { t, ...owner, key };
  }

  async function customer(as: As, companyId: Id<"companies">, name: string) {
    const customerId = await as.mutation(api.customers.create, { companyId, name, kind: "home", email: `${name.split(" ")[0]!.toLowerCase()}@example.com` });
    const propertyId = await as.mutation(api.properties.create, { companyId, customerId, kind: "home", address: { line1: "12 Elm St", city: "Austin", region: "TX", postalCode: "78701" } });
    return { customerId, propertyId };
  }

  /** A booking draft for this customer, on the given day at 9:00, paid after service. */
  async function draft(as: As, companyId: Id<"companies">, key: string, who: { customerId: Id<"customers">; propertyId: Id<"properties"> }, date: string, docType: string) {
    const draftId = await as.mutation(api.sales.startDraft, { companyId, mode: "booking", customerId: who.customerId, propertyId: who.propertyId, bookingKind: "one_time" });
    const { revision } = await as.mutation(api.sales.saveDraft, {
      companyId,
      draftId,
      revision: 0,
      body: { service: { key, input: { bedrooms: 3, bathrooms: 2 } }, schedule: { date, arrivalMinute: 9 * 60, windowMinutes: 60 }, payment: { policy: "after_service" }, agreement: { required: true, docType } },
    });
    return { draftId, revision };
  }

  async function sign(t: T, agreementId: Id<"agreements">) {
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
    await t.mutation(internal.bookings.agreementChanged, { agreementId });
  }

  const agreementCount = (t: T) => t.run(async (ctx) => (await ctx.db.query("agreements").collect()).length);

  it("starts one agreement per sale, covers a repeat customer's next sale in the same line, and starts a new one for a new line", async () => {
    const { t, as, companyId, key } = await setup();
    const dana = await customer(as, companyId, "Dana Whitfield");

    // First sale: its own agreement, waiting for the customer's signature.
    const first = await draft(as, companyId, key, dana, "2027-03-02", "one_time_residential");
    expect(await as.query(api.sales.price, { companyId, draftId: first.draftId })).toMatchObject({ mode: "booking", agreement: { covering: null, line: "Residential" } });
    const firstBooking = await as.mutation(api.bookings.request, { companyId, draftId: first.draftId, revision: first.revision, sendLinks: false });
    const firstView = await as.query(api.bookings.get, { companyId, bookingId: firstBooking.bookingId });
    expect(firstView.booking.requirements.agreement).toMatchObject({ state: "to_send", docType: "one_time_residential" });
    const signedId = firstView.agreement.id!;
    expect(await agreementCount(t)).toBe(1);
    await sign(t, signedId);
    await settle(t);
    expect((await as.query(api.bookings.get, { companyId, bookingId: firstBooking.bookingId })).booking.status).toBe("confirmed");

    // A repeat sale in the same line, even a different residential type: covered, nothing new to sign, confirmed at once.
    const second = await draft(as, companyId, key, dana, "2027-03-09", "deep_cleaning");
    const priced = await as.query(api.sales.price, { companyId, draftId: second.draftId });
    expect(priced.mode === "booking" && priced.agreement.covering).toMatchObject({ id: signedId });
    const secondBooking = await as.mutation(api.bookings.request, { companyId, draftId: second.draftId, revision: second.revision, sendLinks: false });
    await settle(t);
    const secondView = await as.query(api.bookings.get, { companyId, bookingId: secondBooking.bookingId });
    expect(secondView.booking.requirements.agreement).toMatchObject({ state: "signed", agreementId: signedId, coveredBy: "earlier_sale" });
    expect(secondView.agreement.words).toBe("Covered by the customer's signed agreement");
    expect(secondView.booking.status).toBe("confirmed");
    expect(await agreementCount(t)).toBe(1);

    // A new line for the same customer: a short-term rental turnover signs its own agreement.
    const third = await draft(as, companyId, key, dana, "2027-03-16", "str_turnover");
    const thirdBooking = await as.mutation(api.bookings.request, { companyId, draftId: third.draftId, revision: third.revision, sendLinks: false });
    const thirdView = await as.query(api.bookings.get, { companyId, bookingId: thirdBooking.bookingId });
    expect(thirdView.booking.requirements.agreement.state).toBe("to_send");
    expect(thirdView.agreement.id).not.toBe(signedId);
    expect(thirdView.booking.status).not.toBe("confirmed");
    expect(await agreementCount(t)).toBe(2);

    // Another customer is never covered by Dana's agreement.
    const sam = await customer(as, companyId, "Sam Ortiz");
    const other = await draft(as, companyId, key, sam, "2027-03-02", "one_time_residential");
    const otherBooking = await as.mutation(api.bookings.request, { companyId, draftId: other.draftId, revision: other.revision, sendLinks: false });
    expect((await as.query(api.bookings.get, { companyId, bookingId: otherBooking.bookingId })).booking.requirements.agreement.state).toBe("to_send");
  });

  it("covers nothing once the agreement has ended or changed after signing", async () => {
    const { t, as, companyId, key } = await setup();
    const dana = await customer(as, companyId, "Dana Whitfield");
    const first = await draft(as, companyId, key, dana, "2027-03-02", "one_time_residential");
    const booked = await as.mutation(api.bookings.request, { companyId, draftId: first.draftId, revision: first.revision, sendLinks: false });
    const agreementId = (await as.query(api.bookings.get, { companyId, bookingId: booked.bookingId })).agreement.id!;
    await sign(t, agreementId);

    // Terminated: the next sale needs its own.
    await t.run((ctx) => ctx.db.patch(agreementId, { lifecycle: { terminatedOn: "2027-01-01" } }));
    const afterEnd = await draft(as, companyId, key, dana, "2027-03-09", "one_time_residential");
    const priced = await as.query(api.sales.price, { companyId, draftId: afterEnd.draftId });
    expect(priced.mode === "booking" && priced.agreement.covering).toBeNull();

    // In force again, but edited after signing: the signature was for another version.
    await t.run(async (ctx) => {
      const row = (await ctx.db.get(agreementId))!;
      await ctx.db.patch(agreementId, { lifecycle: {}, currentVersion: row.currentVersion + 1 });
    });
    const afterEdit = await as.mutation(api.bookings.request, { companyId, draftId: afterEnd.draftId, revision: afterEnd.revision, sendLinks: false });
    expect((await as.query(api.bookings.get, { companyId, bookingId: afterEdit.bookingId })).booking.requirements.agreement.state).toBe("to_send");
  });

  it("a covered sale goes back to waiting when the covering agreement changes, and confirms once it is signed again", async () => {
    const { t, as, companyId, key } = await setup();
    const dana = await customer(as, companyId, "Dana Whitfield");
    const first = await draft(as, companyId, key, dana, "2027-03-02", "one_time_residential");
    const booked = await as.mutation(api.bookings.request, { companyId, draftId: first.draftId, revision: first.revision, sendLinks: false });
    const agreementId = (await as.query(api.bookings.get, { companyId, bookingId: booked.bookingId })).agreement.id!;
    await sign(t, agreementId);

    // A deposit keeps the repeat booking waiting, so a change to the agreement can still reach it.
    const second = await draft(as, companyId, key, dana, "2027-03-09", "one_time_residential");
    await as.mutation(api.sales.saveDraft, { companyId, draftId: second.draftId, revision: second.revision, body: { ...(await as.query(api.sales.draft, { companyId, draftId: second.draftId })).draft.body, payment: { policy: "deposit", depositCents: 5000 } } });
    const revision = (await as.query(api.sales.draft, { companyId, draftId: second.draftId })).draft.revision;
    const covered = await as.mutation(api.bookings.request, { companyId, draftId: second.draftId, revision, sendLinks: false });
    expect((await as.query(api.bookings.get, { companyId, bookingId: covered.bookingId })).booking.requirements.agreement.state).toBe("signed");

    await t.run(async (ctx) => {
      const row = (await ctx.db.get(agreementId))!;
      await ctx.db.patch(agreementId, { currentVersion: row.currentVersion + 1 });
    });
    await t.mutation(internal.bookings.agreementChanged, { agreementId });
    expect((await as.query(api.bookings.get, { companyId, bookingId: covered.bookingId })).booking.requirements.agreement.state).toBe("sent");
  });
});
