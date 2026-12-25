import { describe, expect, it } from "vitest";

import { atLocal, localClock, localDay, plusDays, weekdayOf } from "./clock.mjs";

const NY = "America/New_York";

describe("the sample business's clock", () => {
  it("keeps the wall clock across both changes of the hour", () => {
    // March 14 and November 7, 2027: the days New York's clocks change.
    for (const day of ["2027-03-13", "2027-03-14", "2027-03-15", "2027-11-06", "2027-11-07", "2027-11-08"]) {
      const at = atLocal(day, 8 * 60, NY);
      expect([localDay(at, NY), localClock(at, NY)]).toEqual([day, 480]);
    }
    expect(atLocal("2027-03-15", 480, NY) - atLocal("2027-03-14", 480, NY)).toBe(24 * 3_600_000);
    expect(atLocal("2027-03-14", 480, NY) - atLocal("2027-03-13", 480, NY)).toBe(23 * 3_600_000);
    expect(atLocal("2027-11-07", 480, NY) - atLocal("2027-11-06", 480, NY)).toBe(25 * 3_600_000);
  });

  it("takes an hour that doesn't exist as the next one that does", () => {
    const at = atLocal("2027-03-14", 2 * 60 + 30, NY);
    expect([localDay(at, NY), localClock(at, NY)]).toEqual(["2027-03-14", 210]);
  });

  it("changes the day at the company's midnight, not at UTC's", () => {
    expect(localDay(Date.UTC(2026, 11, 25, 4, 59), NY)).toBe("2026-12-24");
    expect(localDay(Date.UTC(2026, 11, 25, 5, 0), NY)).toBe("2026-12-25");
    expect(localClock(Date.UTC(2026, 11, 25, 5, 0), NY)).toBe(0);
    expect(atLocal("2026-12-25", 0, NY)).toBe(Date.UTC(2026, 11, 25, 5, 0));
  });

  it("counts days on the calendar", () => {
    expect(plusDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(plusDays("2027-03-15", -1)).toBe("2027-03-14");
    expect(weekdayOf("2026-12-24")).toBe(4);
  });
});
