import { describe, expect, it } from "vitest";

import { bankDaysAfter, bankHolidays, isBankDay } from "./bankDays";

describe("bank days", () => {
  it("knows the Federal Reserve's 2027 holidays", () => {
    // July 4 is a Sunday in 2027, so Monday the 5th is closed. Juneteenth and Christmas fall on Saturdays and close no weekday.
    expect([...bankHolidays(2027)].sort()).toEqual(["2027-01-01", "2027-01-18", "2027-02-15", "2027-05-31", "2027-06-19", "2027-07-05", "2027-09-06", "2027-10-11", "2027-11-11", "2027-11-25", "2027-12-25"]);
    expect([...bankHolidays(2028)].filter((d) => d.endsWith("-01-01") || d.startsWith("2028-11"))).toEqual(["2028-01-01", "2028-11-11", "2028-11-23"]);
  });
  it("skips weekends and holidays, and counts from the day in New York", () => {
    const after = (from: string, n: number) => new Date(bankDaysAfter(Date.parse(from), n)).toISOString();
    expect(after("2027-03-09T15:00:00Z", 2)).toBe("2027-03-11T14:00:00.000Z");
    // Friday before Memorial Day: Tuesday and Wednesday.
    expect(after("2027-05-28T15:00:00Z", 2)).toBe("2027-06-02T13:00:00.000Z");
    // 11 pm Thursday in New York is already Friday in UTC, and still counts as Thursday.
    expect(after("2027-03-12T04:00:00Z", 1)).toBe("2027-03-12T14:00:00.000Z");
    // Over the day the clocks change (March 14, 2027).
    expect(after("2027-03-12T15:00:00Z", 1)).toBe("2027-03-15T13:00:00.000Z");
    expect(after("2027-12-30T15:00:00Z", 2)).toBe("2028-01-03T14:00:00.000Z");
  });
  it("is closed on weekends", () => {
    expect(["2027-03-12", "2027-03-13", "2027-03-14", "2027-03-15"].map(isBankDay)).toEqual([true, false, false, true]);
  });
});
