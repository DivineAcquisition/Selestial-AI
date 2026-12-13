import { describe, expect, it } from "vitest";

import { backoffMs, bindHash, healthOf, MAX_ATTEMPTS, neededGain, resolveDeadline, resultAtClose, targetTotal, targetWords } from "./metrics";

const DAY = 24 * 60 * 60 * 1000;
const CHICAGO = "America/Chicago";
// Monday March 1, 2027, 9:00 in Chicago.
const NOW = Date.UTC(2027, 2, 1, 15, 0);

describe("targets keep 'add' and 'reach' apart", () => {
  it("adds to the baseline, or reaches a total", () => {
    expect(targetTotal({ mode: "add", amount: 3, unit: "cleaner" }, 2)).toBe(5);
    expect(targetTotal({ mode: "reach", amount: 5, unit: "cleaner" }, 2)).toBe(5);
    expect(neededGain({ mode: "add", amount: 3, unit: "cleaner" }, 2)).toBe(3);
    expect(neededGain({ mode: "reach", amount: 5, unit: "cleaner" }, 2)).toBe(3);
  });
  it("needs nothing more when a total is already passed", () => {
    expect(neededGain({ mode: "reach", amount: 2, unit: "cleaner" }, 4)).toBe(0);
  });
  it("words say which", () => {
    expect(targetWords({ mode: "add", amount: 5000, unit: "dollar" }, "dollars")).toBe("5000 more dollars");
    expect(targetWords({ mode: "reach", amount: 5000, unit: "dollar" }, "dollars")).toBe("5000 dollars in total");
  });
});

describe("deadlines resolve on the company's clock", () => {
  it("'within 21 days' ends at the end of the 21st local day", () => {
    const resolved = resolveDeadline({ days: 21 }, NOW, CHICAGO);
    expect(resolved).toMatchObject({ ok: true, day: "2027-03-22" });
    if (!resolved.ok) throw new Error();
    // 23:59:59.999 Chicago on March 22 is 04:59:59.999 UTC March 23 (CDT, after the March 14 change).
    expect(resolved.deadline).toBe(Date.UTC(2027, 2, 23, 5, 0) - 1);
  });
  it("a date is the end of that local day, across a daylight-saving change", () => {
    const resolved = resolveDeadline({ date: "2027-03-21" }, NOW, CHICAGO);
    expect(resolved).toMatchObject({ ok: true, day: "2027-03-21", deadline: Date.UTC(2027, 2, 22, 5, 0) - 1 });
  });
  it("late in the evening, 'tomorrow' is still the company's tomorrow", () => {
    // 11:30 PM Chicago on Feb 28 is 05:30 UTC March 1.
    expect(resolveDeadline({ days: 1 }, Date.UTC(2027, 2, 1, 5, 30), CHICAGO)).toMatchObject({ ok: true, day: "2027-03-01" });
  });
  it("refuses today, the past, nonsense and more than a year", () => {
    expect(resolveDeadline({ date: "2027-03-01" }, NOW, CHICAGO)).toMatchObject({ ok: false });
    expect(resolveDeadline({ date: "2027-02-30" }, NOW, CHICAGO)).toMatchObject({ ok: false });
    expect(resolveDeadline({ date: "March 3" }, NOW, CHICAGO)).toMatchObject({ ok: false });
    expect(resolveDeadline({ days: 0 }, NOW, CHICAGO)).toMatchObject({ ok: false });
    expect(resolveDeadline({ days: 400 }, NOW, CHICAGO)).toMatchObject({ ok: false });
    expect(resolveDeadline({}, NOW, CHICAGO)).toMatchObject({ ok: false });
  });
});

describe("health is said only when it can be supported", () => {
  const base = { startedAt: NOW, deadline: NOW + 20 * DAY, needed: 3, complete: true, pipeline: 5 as number | null, blocked: false };
  it("incomplete records are never shown as certain", () => {
    expect(healthOf({ ...base, now: NOW + DAY, gained: 3, complete: false }).health).toBe("insufficient_data");
  });
  it("met beats everything else", () => {
    expect(healthOf({ ...base, now: NOW + DAY, gained: 3, blocked: true }).health).toBe("met");
  });
  it("a blocker shows as needing the owner", () => {
    expect(healthOf({ ...base, now: NOW + DAY, gained: 0, blocked: true }).health).toBe("blocked");
  });
  it("on track early only when enough is in progress", () => {
    expect(healthOf({ ...base, now: NOW + DAY, gained: 0 }).health).toBe("on_track");
    expect(healthOf({ ...base, now: NOW + DAY, gained: 0, pipeline: 1 }).health).toBe("at_risk");
  });
  it("too early to tell without a forecast", () => {
    expect(healthOf({ ...base, now: NOW + DAY, gained: 0, pipeline: null }).health).toBe("insufficient_data");
  });
  it("behind late in the window with too little in progress", () => {
    expect(healthOf({ ...base, now: NOW + 15 * DAY, gained: 1, pipeline: 0 }).health).toBe("behind");
  });
  it("behind on pace late in the window, at risk earlier", () => {
    expect(healthOf({ ...base, now: NOW + 18 * DAY, gained: 0, needed: 8, pipeline: 20 }).health).toBe("behind");
    expect(healthOf({ ...base, now: NOW + 8 * DAY, gained: 0, needed: 8, pipeline: 20 }).health).toBe("at_risk");
  });
  it("a standard with no end date is on track while nothing blocks it", () => {
    expect(healthOf({ ...base, deadline: undefined, now: NOW + DAY, gained: 0 }).health).toBe("on_track");
  });
});

describe("the result at the end", () => {
  it("achieved, partly met, missed, or unverified", () => {
    expect(resultAtClose(3, 3, true)).toBe("achieved");
    expect(resultAtClose(3, 1, true)).toBe("partially_met");
    expect(resultAtClose(3, 0, true)).toBe("missed");
    expect(resultAtClose(3, 3, false)).toBe("unverified");
  });
});

describe("retries and binding", () => {
  it("backs off and is bounded", () => {
    expect(backoffMs(1)).toBe(15 * 60 * 1000);
    expect(backoffMs(2)).toBe(30 * 60 * 1000);
    expect(backoffMs(20)).toBe(DAY);
    expect(MAX_ATTEMPTS).toBeLessThanOrEqual(10);
  });
  it("a hash changes with the definition and not with key order", () => {
    expect(bindHash({ a: 1, b: { c: 2 } })).toBe(bindHash({ b: { c: 2 }, a: 1 }));
    expect(bindHash({ a: 1 })).not.toBe(bindHash({ a: 2 }));
  });
});
