import { describe, expect, it } from "vitest";

import { orderByRank, tooClose, type Candidate } from "./eligibility";
import { weigh, type RankingFacts } from "./ranking";
import { driveMinutes, milesApart } from "./travel";

const WEIGHTS = { proximity: 30, rating: 25, workload: 25, reliability: 20 };
const none: RankingFacts = { milesFromOtherVisit: null, rating: null, weekMinutes: 0, offers: null, onTime: null };
const rank = (rows: Record<string, Partial<RankingFacts>>, weights = WEIGHTS) => weigh(Object.entries(rows).map(([id, facts]) => ({ id, facts: { ...none, ...facts } })), weights, 40);
const candidate = (id: string, over: Partial<Candidate> = {}): Candidate => ({ cleanerId: id, name: id, reasons: [], priorVisitsForCustomer: 0, otherVisitsThatDay: 0, pay: { ok: true, payCents: 1, basis: "" } as never, ...over });

describe("the weighted order", () => {
  it("gives full points for next door, five stars, an empty week and a clean record", () => {
    const best = rank({ a: { milesFromOtherVisit: 0, rating: { average: 5, count: 9 }, offers: { accepted: 8, counted: 8 }, onTime: { onTime: 8, counted: 8 } } }).get("a")!;
    expect(best.points).toBe(100);
    expect(best.parts.map((part) => [part.key, part.points])).toEqual([["proximity", 30], ["rating", 25], ["workload", 25], ["reliability", 20]]);
  });

  it("splits reliability equally between accepting offers and arriving on time", () => {
    const part = rank({ a: { offers: { accepted: 5, counted: 10 }, onTime: { onTime: 10, counted: 10 } } }).get("a")!.parts.find((row) => row.key === "reliability")!;
    expect(part).toMatchObject({ value: 0.75, points: 15, words: "Accepted 5 of 10 offers, on time for 10 of 10 check-ins" });
  });

  it("treats what isn't known as the average of the others, never as zero miles or a bad record", () => {
    const ranks = rank({ known: { milesFromOtherVisit: 10, rating: { average: 4, count: 5 } }, far: { milesFromOtherVisit: 20, rating: { average: 5, count: 5 } }, unknown: {} });
    const part = (id: string, key: string) => ranks.get(id)!.parts.find((row) => row.key === key)!;
    expect(part("known", "proximity").points).toBe(18);
    expect(part("far", "proximity").points).toBe(6);
    expect(part("unknown", "proximity")).toMatchObject({ value: null, points: 12 });
    expect(part("unknown", "proximity").words).toBe("How close they'd be isn't known: no other mapped visit that day, so the average of the others is used");
    expect(part("unknown", "rating").value).toBeNull();
    // Known for nobody: the part says nothing about anyone.
    expect(part("unknown", "reliability")).toMatchObject({ points: 0, words: "No answered offers or check-ins yet, so this part is left out" });
  });

  it("does not count a record too short to say anything", () => {
    const parts = rank({ a: { rating: { average: 1, count: 2 }, offers: { accepted: 0, counted: 4 } }, b: { rating: { average: 4, count: 3 } } }).get("a")!.parts;
    expect(parts.map((part) => [part.key, part.value])).toEqual([["proximity", null], ["rating", null], ["workload", 1], ["reliability", null]]);
    expect(parts[1].words).toContain("2 customer ratings, too few to count");
    expect(parts[3].words).toContain("Accepted 0 of 4 offers (too few to count)");
  });

  it("orders only cleaners alike in what a person or the customer already settled", () => {
    const ranks = rank({ star: { rating: { average: 5, count: 9 } }, usual: { rating: { average: 2, count: 9 } }, regular: { rating: { average: 1, count: 9 } }, plain: { rating: { average: 3, count: 9 } } });
    const order = orderByRank([candidate("plain"), candidate("star"), candidate("usual", { preferred: true }), candidate("regular", { priorVisitsForCustomer: 2 })], ranks);
    expect(order.map((row) => row.cleanerId)).toEqual(["usual", "regular", "star", "plain"]);
    // One past visit or five is the same group: the weights decide between them.
    expect(orderByRank([candidate("plain", { priorVisitsForCustomer: 5 }), candidate("star", { priorVisitsForCustomer: 1 })], ranks).map((row) => row.cleanerId)).toEqual(["star", "plain"]);
  });
});

describe("the time between two visits", () => {
  const MINUTE = 60_000;
  const span = { startsAt: 600 * MINUTE, endsAt: 720 * MINUTE };
  const gap = (minutes: number, more: object = {}) => [{ startsAt: 720 * MINUTE + minutes * MINUTE, endsAt: 1200 * MINUTE, ...more }];

  it("adds the drive where both are on the map, and only the base time where one isn't", () => {
    const rule = { span, travelBufferMinutes: 60, driveTime: true };
    expect(tooClose(gap(75, { driveMinutes: 20 }), rule)).toBe("has another job within 80 minutes of this one: 60 kept between jobs and about 20 to drive there");
    expect(tooClose(gap(80, { driveMinutes: 20 }), rule)).toBeNull();
    expect(tooClose(gap(59, { driveMinutes: null }), rule)).toContain("The drive isn't counted, because an address isn't on the map");
    expect(tooClose(gap(60, { driveMinutes: null }), rule)).toBeNull();
  });

  it("needs no time between two visits at one place, and leaves the usual rule exactly as it was", () => {
    expect(tooClose(gap(0, { samePlace: true }), { span, travelBufferMinutes: 60, driveTime: true })).toBeNull();
    expect(tooClose(gap(0, { samePlace: true }), { span, travelBufferMinutes: 60 })).toBe("has another job within 60 minutes of this one");
    expect(tooClose(gap(59, { driveMinutes: 45 }), { span, travelBufferMinutes: 30 })).toBeNull();
  });

  it("never calls an unknown distance zero", () => {
    const here = { lat: 30.2672, lng: -97.7431 };
    expect([milesApart(here, null), driveMinutes(null, here)]).toEqual([null, null]);
    expect(milesApart(here, { lat: 30.2672 + 5 / 69, lng: -97.7431 })).toBeCloseTo(5, 0);
    expect(driveMinutes(here, { lat: 30.2672 + 5 / 69, lng: -97.7431 })).toBe(20);
  });
});
