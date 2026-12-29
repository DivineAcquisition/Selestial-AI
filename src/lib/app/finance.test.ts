import { describe, expect, it } from "vitest";

import { bookingLines, type UnfinishedBooking } from "./finance";

const NOW = Date.UTC(2027, 2, 1, 15);
const NINE = Date.UTC(2027, 2, 2, 14);
const booking = (patch: Partial<UnfinishedBooking> = {}): UnfinishedBooking => ({ neededCents: 7000, times: [NINE], detailsMissing: false, ...patch });
const lines = (cents: number | null, patch: Partial<UnfinishedBooking> = {}) => bookingLines(booking(patch), cents, "America/New_York", NOW).slice(1).join(" ");

describe("recording a payment for a booking somebody left at its payment", () => {
  it("says what the amount does before it is recorded", () => {
    expect(lines(null)).toBe("It is booked once $70.00 is recorded. With less, it waits for the rest.");
    expect(lines(6999)).toContain("waits for the rest");
    expect(lines(7000)).toBe("This books their visit on Mar 2, 9:00 AM, and sends them the confirmation. If that time was taken meanwhile, you'll get a task to agree another.");
    expect(lines(7000, { times: [NINE, NINE + 7 * 86_400_000] })).toContain("books their visits on Mar 2, 9:00 AM and Mar 9, 9:00 AM");
    expect(lines(7000, { times: [NOW - 1] })).toContain("no visit is made yet");
    expect(lines(7000, { detailsMissing: true })).toBe("Their visit is booked as soon as they add the details that are still missing.");
  });
});
