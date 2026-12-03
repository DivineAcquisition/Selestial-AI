/**
 * Platform review P3-051: a plan visit's clock time for companies east of UTC+12. `localInstant` started from noon UTC,
 * which is already the next day in Auckland (UTC+13 in January), so a 9:00 AM visit on January 15 was booked on
 * January 16. Before the repair: 2027-01-15T20:00:00.000Z.
 */
import { describe, expect, it } from "vitest";

import { localInstant } from "./cadence";

describe("localInstant", () => {
  it("puts a 9:00 AM visit on its own date in a zone ahead of UTC+12", () => {
    expect(new Date(localInstant("2027-01-15", 9 * 60, "Pacific/Auckland")).toISOString()).toBe("2027-01-14T20:00:00.000Z");
    expect(new Date(localInstant("2027-01-15", 9 * 60, "Pacific/Kiritimati")).toISOString()).toBe("2027-01-14T19:00:00.000Z");
  });

  it("keeps the date and time everywhere else, including across a clock change", () => {
    expect(new Date(localInstant("2027-01-15", 9 * 60, "America/Chicago")).toISOString()).toBe("2027-01-15T15:00:00.000Z");
    expect(new Date(localInstant("2027-01-15", 9 * 60, "Pacific/Pago_Pago")).toISOString()).toBe("2027-01-15T20:00:00.000Z");
    expect(new Date(localInstant("2027-03-14", 9 * 60, "America/New_York")).toISOString()).toBe("2027-03-14T13:00:00.000Z");
    expect(new Date(localInstant("2027-11-07", 9 * 60, "America/Los_Angeles")).toISOString()).toBe("2027-11-07T17:00:00.000Z");
    expect(new Date(localInstant("2027-01-15", 0, "Asia/Tokyo")).toISOString()).toBe("2027-01-14T15:00:00.000Z");
  });
});

// The same start of a date, everywhere a date becomes a day on the company's clock (platform review P3-051).
describe("a date's day east of UTC+12", () => {
  const AUCKLAND_JAN_15 = Date.UTC(2027, 0, 14, 11); // Midnight starting January 15 in Auckland (UTC+13).

  it("is the right day for a cleaner's time away, Chat's day lookups and drive times", async () => {
    const { daySpan } = await import("../cleaners/schedule");
    const { localDay } = await import("../chat/localDay");
    const { dayBounds } = await import("../../googleRoutes");
    expect(daySpan("2027-01-15", "Pacific/Auckland").startsAt).toBe(AUCKLAND_JAN_15);
    expect(localDay("2027-01-15", "Pacific/Auckland")).toBe(AUCKLAND_JAN_15);
    expect(dayBounds("2027-01-15", "Pacific/Auckland").start).toBe(AUCKLAND_JAN_15);
    // Unchanged in the United States.
    expect(daySpan("2027-01-15", "America/Chicago").startsAt).toBe(Date.UTC(2027, 0, 15, 6));
    expect(localDay("2027-03-14", "America/New_York")).toBe(Date.UTC(2027, 2, 14, 5));
  });
});
