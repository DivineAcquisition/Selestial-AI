// @vitest-environment edge-runtime
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, dispatchCleaner, NOW, refusal, start } from "../tests/harness";
import { homeSpec, publish } from "../tests/salesHarness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { localInstant } from "./lib/sales/cadence";
import { candidates, dayState, sampleTimes } from "./lib/sales/times";

type As = Awaited<ReturnType<typeof company>>["as"];

describe("arrival times to offer", () => {
  const hours = [{ weekday: 2, startMinute: 8 * 60, endMinute: 17 * 60 }];

  it("offers only starts where the whole visit ends by closing, and none on a closed day", () => {
    expect(candidates(hours, "2027-03-02", 180).map((c) => c.minute)).toEqual([480, 540, 600, 660, 720, 780, 840]);
    expect(candidates(hours, "2027-03-03", 180)).toEqual([]);
    // With no operating hours set, 8 AM to 5 PM is offered (and the screen says so).
    expect(candidates([], "2027-03-03", 480).map((c) => c.minute)).toEqual([480, 540]);
  });

  it("samples the morning, middle and last start for the overview, and names a day by its best time", () => {
    expect(sampleTimes(candidates(hours, "2027-03-02", 180)).map((c) => c.minute)).toEqual([480, 660, 840]);
    expect(dayState(["full", "tight"])).toBe("limited");
    expect(dayState(["full", "fits"])).toBe("open");
    expect(dayState(["full", "full"])).toBe("full");
    expect(dayState([])).toBe("closed");
    expect(dayState(["unknown", "full"])).toBe("unknown");
  });

  it("keeps the business's clock across a daylight-saving change", () => {
    // March 14, 2027 is the US spring-forward Sunday: 9:00 the day before and the day after are both 9:00 local.
    const before = localInstant("2027-03-13", 9 * 60, "America/Chicago");
    const after = localInstant("2027-03-15", 9 * 60, "America/Chicago");
    expect((after - before) / 3_600_000).toBe(47);
  });
});

describe("times in the internal booking", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  async function draft(as: As, companyId: Id<"companies">, key: string | null) {
    const customerId = await as.mutation(api.customers.create, { companyId, name: "Dana Whitfield", kind: "home", email: "dana@example.com" });
    const propertyId = await as.mutation(api.properties.create, { companyId, customerId, kind: "home", address: { line1: "12 Elm St", city: "Austin", region: "TX", postalCode: "78701" } });
    const draftId = await as.mutation(api.sales.startDraft, { companyId, mode: "booking", customerId, propertyId, bookingKind: "one_time" });
    if (key) await as.mutation(api.sales.saveDraft, { companyId, draftId, revision: 0, body: { service: { key, input: { bedrooms: 3, bathrooms: 2 } } } });
    return draftId;
  }

  it("checks each arrival time against cleaners' real availability, not operating hours alone", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const key = await publish(as, companyId, homeSpec());
    const draftId = await draft(as, companyId, key);
    // No cleaner has availability yet: nothing is called available.
    let day = await as.query(api.salesTimes.day, { companyId, draftId, date: "2027-03-02" });
    if (!day.ready) throw new Error("ready expected");
    expect(day.slots.length).toBeGreaterThan(0);
    expect(day.slots.every((slot) => slot.state !== "fits" && slot.state !== "tight")).toBe(true);
    // Two cleaners work Tuesdays 8 to 5 in the property's ZIP: the times inside their day have a crew; Wednesday has none.
    await dispatchCleaner(as, companyId, "Cleaner 1");
    await dispatchCleaner(as, companyId, "Cleaner 2");
    day = await as.query(api.salesTimes.day, { companyId, draftId, date: "2027-03-02" });
    if (!day.ready) throw new Error("ready expected");
    expect(day.minutes).toBeGreaterThan(0);
    expect(day.slots.some((slot) => slot.state === "fits")).toBe(true);
    for (const slot of day.slots) expect(slot.endsAt - slot.startsAt).toBe(day.minutes * 60_000);
    const wednesday = await as.query(api.salesTimes.day, { companyId, draftId, date: "2027-03-03" });
    if (!wednesday.ready) throw new Error("ready expected");
    expect(wednesday.slots.some((slot) => slot.state === "fits" || slot.state === "tight")).toBe(false);
    const overview = await as.query(api.salesTimes.overview, { companyId, draftId, from: "2027-03-01", days: 7 });
    expect(overview.days.find((d) => d.date === "2027-03-02")?.state).toBe("open");
    expect(overview.days.find((d) => d.date === "2027-03-03")?.state).not.toBe("open");
  });

  it("asks for a service first, and keeps another company's draft out", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const draftId = await draft(as, companyId, null);
    expect(await as.query(api.salesTimes.day, { companyId, draftId, date: "2027-03-02" })).toMatchObject({ ready: false });
    const other = await company(t, "owner-b", "Beta Cleaning");
    expect(await refusal(other.as.query(api.salesTimes.day, { companyId: other.companyId, draftId, date: "2027-03-02" }))).toMatch(/Not found/);
    expect(await refusal(as.query(api.salesTimes.day, { companyId, draftId, date: "next week" }))).toMatch(/Choose a date/);
  });
});
