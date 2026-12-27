import { describe, expect, it } from "vitest";

import { addMonth, amountFor, daysCovered, feeWords, monthsToCheck, readyToDraft, splitProblem } from "./fees";
import { reminderDue, reminderProblem, termEnd } from "./renewals";

describe("a fixed monthly fee", () => {
  const open = { from: "2027-04-15", to: null };
  it("bills a part month by the day, or in full, as agreed", () => {
    expect(amountFor(200_000, "days", "2027-04", open)).toEqual({ cents: 106_667, days: 16, of: 30 });
    expect(amountFor(200_000, "full", "2027-04", open)?.cents).toBe(200_000);
    expect(amountFor(200_000, "days", "2027-05", open)?.cents).toBe(200_000);
    expect(amountFor(200_000, "days", "2027-03", open)).toBeNull();
    expect(amountFor(200_000, "days", "2027-06", { from: "2027-04-15", to: "2027-06-10" })?.cents).toBe(66_667);
    expect(daysCovered("2028-02", { from: "2028-01-01", to: null })).toEqual({ days: 29, of: 29 });
  });
  it("is drafted from the first day of service, or once the month is over", () => {
    expect(["2027-04-14", "2027-04-15"].map((day) => readyToDraft("start", "2027-04", open, day))).toEqual([false, true]);
    expect(readyToDraft("start", "2027-05", open, "2027-04-30")).toBe(false);
    expect(["2027-04-30", "2027-05-01"].map((day) => readyToDraft("end", "2027-04", open, day))).toEqual([false, true]);
  });
  it("looks at this month and two before, across a year", () => {
    expect(monthsToCheck("2028-01-10")).toEqual(["2027-11", "2027-12", "2028-01"]);
    expect([addMonth("2027-12", 1), addMonth("2027-01", -1)]).toEqual(["2028-01", "2026-12"]);
  });
  it("says the whole promise in words", () => {
    expect(feeWords({ cents: 200_000, timing: "start", partMonth: "days" })).toBe("$2,000.00 a month, a fixed fee invoiced at the start of each month. A month with service for only part of it is billed by the day.");
  });
  it("accepts only a split that adds up, for exactly these sites", () => {
    expect(splitProblem(300, [{ siteKey: "a", cents: 100 }, { siteKey: "b", cents: 200 }], ["a", "b"])).toBeNull();
    expect(splitProblem(300, [{ siteKey: "a", cents: 100 }, { siteKey: "b", cents: 100 }], ["a", "b"])).toContain("$2.00");
    expect(splitProblem(300, [{ siteKey: "a", cents: 300 }], ["a", "b"])).toContain("Give each site");
    expect(splitProblem(300, [{ siteKey: "a", cents: 150 }, { siteKey: "a", cents: 150 }], ["a", "b"])).toContain("Give each site");
  });
});

describe("the end of a term", () => {
  it("ends the day before, and on a short month's last day", () => {
    expect(termEnd("2027-04-01", 12)).toBe("2028-03-31");
    expect(termEnd("2027-03-15", 6)).toBe("2027-09-14");
    expect(termEnd("2027-08-31", 6)).toBe("2028-02-29");
  });
  it("gives each reminder once, and one for a contract found late", () => {
    const days = [90, 60, 30];
    expect(reminderDue(days, [], "2027-12-31", "2027-10-01")).toBeNull(); // 91 days
    expect(reminderDue(days, [], "2027-12-31", "2027-10-02")).toEqual({ at: 90, all: [90] });
    expect(reminderDue(days, [90], "2027-12-31", "2027-10-20")).toBeNull();
    expect(reminderDue(days, [], "2027-12-31", "2027-11-21")).toEqual({ at: 60, all: [90, 60] });
    expect(reminderDue(days, [90, 60], "2027-12-31", "2027-12-10")).toEqual({ at: 30, all: [30] });
    expect(reminderDue(days, [90, 60], "2027-12-31", "2028-01-01")).toBeNull();
  });
  it("checks the days a person sets", () => {
    expect([reminderProblem([120, 45]), reminderProblem([30, 30]), reminderProblem([0]), reminderProblem([1, 2, 3, 4, 5, 6, 7])].map(Boolean)).toEqual([false, true, true, true]);
  });
});
