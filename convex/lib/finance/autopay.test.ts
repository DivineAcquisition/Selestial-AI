import { describe, expect, it } from "vitest";

import { cutoffFor, payday, paydayAfter, paydayBefore, type Calendar } from "./autopay";
import { addDays, daysBetween, localMoment } from "./release";

const weekday = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay();
const run = (c: Calendar, count: number) => {
  const out = [];
  for (let on = paydayAfter(c, cutoffFor(c.firstOn)); on && out.length < count; on = paydayAfter(c, on)) out.push(on);
  return out;
};

describe("Paydays", () => {
  it("104 weeks of Fridays: every one, once, still Friday, across both clock changes each year", () => {
    const days = run({ firstOn: "2027-03-12", cadence: "weekly" }, 104);
    expect(days).toHaveLength(104);
    expect(new Set(days).size).toBe(104);
    expect(days.every((d) => weekday(d) === 5)).toBe(true);
    expect(days.every((d, i) => i === 0 || daysBetween(days[i - 1], d) === 7)).toBe(true);
    expect(days.at(-1)).toBe(addDays("2027-03-12", 7 * 103));
  });

  it("every two weeks keeps its fortnight", () => {
    const days = run({ firstOn: "2027-03-12", cadence: "biweekly" }, 60);
    expect(days.every((d, i) => i === 0 || daysBetween(days[i - 1], d) === 14)).toBe(true);
  });

  it("the 31st uses a short month's last day and comes back, leap years too", () => {
    expect(run({ firstOn: "2027-12-31", cadence: "monthly" }, 15)).toEqual(["2027-12-31", "2028-01-31", "2028-02-29", "2028-03-31", "2028-04-30", "2028-05-31", "2028-06-30", "2028-07-31", "2028-08-31", "2028-09-30", "2028-10-31", "2028-11-30", "2028-12-31", "2029-01-31", "2029-02-28"]);
    expect(run({ firstOn: "2027-01-30", cadence: "monthly" }, 3)).toEqual(["2027-01-30", "2027-02-28", "2027-03-30"]);
  });

  it("is the same payday whichever day it is asked from, and never one already past", () => {
    for (const cadence of ["weekly", "biweekly", "monthly"] as const) {
      const c = { firstOn: "2027-01-31", cadence };
      const all = run(c, 60);
      for (let day = "2027-01-20"; day < "2028-03-01"; day = addDays(day, 1)) expect(paydayAfter(c, day), `${cadence} after ${day}`).toBe(all.find((d) => d > day));
    }
  });

  it("stops after the last payday, and not before it", () => {
    expect(run({ firstOn: "2027-03-12", cadence: "weekly", endOn: "2027-03-26" }, 10)).toEqual(["2027-03-12", "2027-03-19", "2027-03-26"]);
    expect(run({ firstOn: "2027-03-12", cadence: "weekly", endOn: "2027-03-25" }, 10)).toEqual(["2027-03-12", "2027-03-19"]);
  });

  it("names the days a payday covers", () => {
    expect(payday("2027-03-12", "weekly", 0)).toBe("2027-03-12");
    expect(cutoffFor("2027-03-01")).toBe("2027-02-28");
    expect(paydayBefore({ firstOn: "2027-03-12", cadence: "weekly" }, "2027-03-12")).toBe("2027-03-05");
    expect(paydayBefore({ firstOn: "2027-01-31", cadence: "monthly" }, "2027-01-31")).toBe("2026-12-31");
    expect(paydayBefore({ firstOn: "2027-01-31", cadence: "monthly" }, "2027-03-31")).toBe("2027-02-28");
  });

  it("keeps its hour on the company's clock when the clocks change", () => {
    const tz = "America/Chicago";
    // Clocks go forward on March 14 and back on November 7, 2027: 9 AM is 15:00 UTC in winter and 14:00 in summer.
    expect(localMoment("2027-03-12", "09:00", tz)).toBe(Date.UTC(2027, 2, 12, 15));
    expect(localMoment("2027-03-19", "09:00", tz)).toBe(Date.UTC(2027, 2, 19, 14));
    expect(localMoment("2027-11-05", "09:00", tz)).toBe(Date.UTC(2027, 10, 5, 14));
    expect(localMoment("2027-11-12", "09:00", tz)).toBe(Date.UTC(2027, 10, 12, 15));
    // 2:30 doesn't happen that night: the moment just after the jump, not an hour early. 1:30 happens twice: the first.
    expect(localMoment("2027-03-14", "02:30", tz)).toBe(Date.UTC(2027, 2, 14, 8, 30));
    expect(localMoment("2027-11-07", "01:30", tz)).toBe(Date.UTC(2027, 10, 7, 6, 30));
    expect(localMoment("2027-11-07", "02:30", tz)).toBe(Date.UTC(2027, 10, 7, 8, 30));
  });
});
