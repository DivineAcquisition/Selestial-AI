// @vitest-environment edge-runtime
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, dispatchCleaner, NOW, refusal, start } from "../tests/harness";
import { homeSpec, publish } from "../tests/salesHarness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { checkDetails, checkinDeadline, mergedDetails, placeLines, requiredDetails, segmentOfKind, withDetails, withoutSampleSize } from "./lib/properties/requirements";
import { localInstant } from "./lib/sales/cadence";

type As = Awaited<ReturnType<typeof company>>["as"];

describe("what a booking must know about the place", () => {
  it("blocks only on what the price or schedule depends on, by kind", () => {
    expect(requiredDetails("residential")).toEqual(["bedrooms", "bathrooms"]);
    expect(requiredDetails("residential", { pricing: { method: "per_area" } as never })).toEqual(["bedrooms", "bathrooms", "squareFeet"]);
    expect(requiredDetails("office")).toEqual(["squareFeet", "serviceWindow"]);
    expect(requiredDetails("commercial")).toEqual(["squareFeet", "serviceWindow"]);
    expect(requiredDetails("str")).toEqual(["bedrooms", "bathrooms", "checkoutTime", "checkinTime"]);
    expect(segmentOfKind("short_term_rental")).toBe("str");
    expect(segmentOfKind("home")).toBe("residential");
    const check = checkDetails("str", { bedrooms: 2, bathrooms: 1, checkoutTime: "10:00" });
    expect(check.missing).toEqual(["checkinTime"]);
    expect(check.warnings).toContain("beds");
    // A half-filled service window is not a window.
    expect(checkDetails("office", { squareFeet: 4000, serviceWindow: { from: "18:00", to: "" } }).missing).toEqual(["serviceWindow"]);
  });

  it("lets a visit change a detail without changing the property", () => {
    expect(mergedDetails({ bedrooms: 3, checkinTime: "16:00" }, { checkinTime: "14:00" })).toEqual({ bedrooms: 3, checkinTime: "14:00" });
    expect(mergedDetails({ bedrooms: 3 }, { bedrooms: undefined })).toEqual({ bedrooms: 3 });
  });

  it("fills pricing answers from the property, never over a typed one, and drops sample sizes", () => {
    const perArea = { pricing: { method: "per_area", unit: "sq_ft" } as never };
    expect(withDetails({ bedrooms: 4 }, { bedrooms: 2, bathrooms: 2, squareFeet: 1800 }, perArea)).toEqual({ bedrooms: 4, bathrooms: 2, area: 1800 });
    expect(withDetails({}, { squareFeet: 1800 }, { pricing: { method: "per_area", unit: "sq_m" } as never })).toEqual({});
    expect(withoutSampleSize({ bedrooms: 2, bathrooms: 1, area: 900, crewSize: 2 })).toEqual({ crewSize: 2 });
    expect(withoutSampleSize({ area: 90 }, { pricing: { method: "per_area", unit: "sq_m" } as never })).toEqual({ area: 90 });
  });

  it("makes an STR's next check-in the visit's deadline, and never guesses one", () => {
    const tz = "America/Chicago";
    const startsAt = localInstant("2027-03-02", 11 * 60, tz);
    expect(checkinDeadline("short_term_rental", { checkinTime: "16:00" }, startsAt, tz, localInstant)).toBe(localInstant("2027-03-02", 16 * 60, tz));
    expect(checkinDeadline("short_term_rental", { checkinTime: "09:00" }, startsAt, tz, localInstant)).toBeUndefined();
    expect(checkinDeadline("home", { checkinTime: "16:00" }, startsAt, tz, localInstant)).toBeUndefined();
    expect(checkinDeadline("short_term_rental", {}, startsAt, tz, localInstant)).toBeUndefined();
  });

  it("describes the place for the crew without access information", () => {
    expect(placeLines({ bedrooms: 3, bathrooms: 2, squareFeet: 1800, checkoutTime: "10:00", checkinTime: "16:00", pets: "One cat" })).toEqual(["3 beds, 2 baths", "1,800 sq ft", "Checkout 10:00 AM, next check-in 4:00 PM", "Pets: One cat"]);
    expect(placeLines(undefined)).toEqual([]);
  });
});

describe("property details in the internal booking", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  async function setup() {
    const t = start();
    const owner = await company(t, "owner-a", "Alpha Cleaning");
    const key = await publish(owner.as, owner.companyId, homeSpec());
    await dispatchCleaner(owner.as, owner.companyId, "Cleaner 1");
    return { t, ...owner, key };
  }

  async function draftWithoutSizes(as: As, companyId: Id<"companies">, key: string) {
    const customerId = await as.mutation(api.customers.create, { companyId, name: "Dana Whitfield", kind: "home", email: "dana@example.com" });
    const propertyId = await as.mutation(api.properties.create, { companyId, customerId, kind: "home", address: { line1: "12 Elm St", city: "Austin", region: "TX", postalCode: "78701" } });
    const draftId = await as.mutation(api.sales.startDraft, { companyId, mode: "booking", customerId, propertyId, bookingKind: "one_time" });
    const body = { service: { key, input: {} }, schedule: { date: "2027-03-02", arrivalMinute: 9 * 60, windowMinutes: 60 }, payment: { policy: "after_service" } };
    const { revision } = await as.mutation(api.sales.saveDraft, { companyId, draftId, revision: 0, body });
    return { customerId, propertyId, draftId, revision, body };
  }

  it("asks for bedrooms and bathrooms before booking, and checks again on the server", async () => {
    const { as, companyId, key } = await setup();
    const { draftId, revision } = await draftWithoutSizes(as, companyId, key);
    const summary = await as.query(api.sales.price, { companyId, draftId });
    if (summary.mode !== "booking") throw new Error("booking expected");
    expect(summary.details?.missing).toEqual(["bedrooms", "bathrooms"]);
    expect(summary.needs.find((n) => n.key === "details")).toMatchObject({ blocking: true, label: "Add the property's bedrooms, bathrooms" });
    expect(await refusal(as.mutation(api.bookings.request, { companyId, draftId, revision, sendLinks: false }))).toMatch(/Add the property's bedrooms, bathrooms before booking/);
  });

  it("prices with this visit's details, keeps them on the booking and the visit, and leaves the property alone", async () => {
    const { t, as, companyId, key } = await setup();
    const { draftId, propertyId, revision, body } = await draftWithoutSizes(as, companyId, key);
    const saved = await as.mutation(api.sales.saveDraft, { companyId, draftId, revision, body: { ...body, visitDetails: { bedrooms: 3, bathrooms: 2, pets: "One cat" }, visitPropertyId: propertyId } });
    const summary = await as.query(api.sales.price, { companyId, draftId });
    if (summary.mode !== "booking") throw new Error("booking expected");
    expect(summary.details?.missing).toEqual([]);
    // 3 bedrooms and 2 bathrooms on the published bed-and-bath price: $120 + 2 x $20 + 1 x $25.
    expect(summary.visit?.totalCents).toBe(18500);
    const { bookingId } = await as.mutation(api.bookings.request, { companyId, draftId, revision: saved.revision, sendLinks: false });
    const booking = await t.run((ctx) => ctx.db.get(bookingId));
    expect(booking?.visitDetails).toEqual({ bedrooms: 3, bathrooms: 2, pets: "One cat" });
    expect((await t.run((ctx) => ctx.db.get(propertyId)))?.details).toBeUndefined();
  });

  it("ignores visit details entered for a different property", async () => {
    const { as, companyId, key } = await setup();
    const { draftId, revision, body, customerId } = await draftWithoutSizes(as, companyId, key);
    const other = await as.mutation(api.properties.create, { companyId, customerId, kind: "home", address: { line1: "9 Oak Ave", city: "Austin", region: "TX", postalCode: "78701" } });
    await as.mutation(api.sales.saveDraft, { companyId, draftId, revision, body: { ...body, visitDetails: { bedrooms: 3, bathrooms: 2 }, visitPropertyId: other } });
    const summary = await as.query(api.sales.price, { companyId, draftId });
    if (summary.mode !== "booking") throw new Error("booking expected");
    expect(summary.details?.missing).toEqual(["bedrooms", "bathrooms"]);
  });

  it("saves details to the property for the next booking, and keeps them to the company", async () => {
    const { t, as, companyId, key } = await setup();
    const { draftId, propertyId } = await draftWithoutSizes(as, companyId, key);
    await as.mutation(api.sales.savePropertyDetails, { companyId, draftId, details: { bedrooms: 2, bathrooms: 1 } });
    expect((await t.run((ctx) => ctx.db.get(propertyId)))?.details).toEqual({ bedrooms: 2, bathrooms: 1 });
    const summary = await as.query(api.sales.price, { companyId, draftId });
    if (summary.mode !== "booking") throw new Error("booking expected");
    expect(summary.details?.missing).toEqual([]);
    expect(summary.visit?.totalCents).toBe(14000);
    expect(await refusal(as.mutation(api.sales.savePropertyDetails, { companyId, draftId, details: { bedrooms: -1 } }))).toMatch(/Bedrooms must be a number/);
    const other = await company(t, "owner-b", "Beta Cleaning");
    expect(await refusal(other.as.mutation(api.sales.savePropertyDetails, { companyId: other.companyId, draftId, details: { bedrooms: 9 } }))).toMatch(/Not found/);
  });
});
