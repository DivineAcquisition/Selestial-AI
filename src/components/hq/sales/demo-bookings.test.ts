import { describe, expect, it } from "vitest";

import { when } from "./demo-bookings";

describe("when a booked call is", () => {
  const at = Date.UTC(2026, 11, 5, 17);

  it("is said in the person's own time zone, by name", () => {
    expect(when(at, "America/Chicago")).toBe("Sat, Dec 5, 11:00 AM CST");
    expect(when(at, "America/New_York")).toBe("Sat, Dec 5, 12:00 PM EST");
  });

  it("still names a zone when theirs isn't known, and says nothing without a time", () => {
    expect(when(at, "Not/AZone")).toMatch(/Dec 5, \d+:00 [AP]M \S+/);
    expect(when(null, "America/Chicago")).toBe("—");
  });
});
