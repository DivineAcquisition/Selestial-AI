import { describe, expect, it } from "vitest";

import { bidFor } from "../../../src/lib/resources/bid";
import { bidProblems, compareActual, compareBids, computeBid, loadedHourly, perVisitRate, type BidInput, type BidTask } from "./bid";

const quick = (patch: Partial<BidInput> = {}): BidInput => ({
  labor: { mode: "quick", people: 2, hoursPerVisit: 2 },
  visitsPerWeek: 3,
  rate: { kind: "loaded", loadedHourlyCents: 2_400 },
  costs: { suppliesCents: 15_200, equipmentCents: 0, travelCents: 0, subcontractCents: 0, overheadCents: 0 },
  targetMarginPercent: 30,
  roundToCents: 500,
  ...patch,
});
const costs = (patch: Partial<BidInput["costs"]>) => ({ ...quick().costs, ...patch });

describe("the commercial bid", () => {
  it("prices the reference contract", () => {
    const bid = computeBid(quick());
    expect(bid.visitsPerMonth).toBeCloseTo(13, 10);
    expect(bid.personHoursPerMonth).toBeCloseTo(52, 10);
    expect(bid.laborCents).toBe(124_800);
    expect(bid.directCents).toBe(140_000);
    expect(bid.onDirect).toMatchObject({ rawCents: 200_000, priceCents: 200_000, profitCents: 60_000, marginPercent: 30 });
    expect(perVisitRate(200_000, bid.visitsPerMonth)).toBe(15_385);
  });

  it("keeps direct profit the same when overhead is added, and shows the price that covers it beside it", () => {
    const bid = computeBid(quick({ costs: costs({ overheadCents: 10_000 }) }));
    expect(bid.onDirect).toMatchObject({ priceCents: 200_000, profitCents: 60_000, afterOverheadCents: 50_000 });
    expect(bid.coveringOverhead).toMatchObject({ rawCents: 214_286, priceCents: 214_500 });
  });

  it("gives the public calculator's price for the same inputs when overhead is covered", () => {
    const form = { people: "2", hours: "2", visits: "3", area: "", pay: "24", payroll: "0", supplies: "152", other: "0", overhead: "100", margin: "30" };
    expect(bidFor(form).answer!.priceCents).toBe(computeBid(quick({ costs: costs({ overheadCents: 10_000 }) })).coveringOverhead!.priceCents);
  });

  it("compares what happened with the bid", () => {
    const actual = compareActual({ directCents: 140_000, personHours: 52 }, { personHours: 65, hourlyCents: 2_400, otherDirectCents: 15_200, earnedCents: 200_000 })!;
    expect(actual).toEqual({ costCents: 171_200, profitCents: 28_800, marginPercent: 14.4, excessHours: 13, varianceCents: 31_200 });
    expect(compareActual({ directCents: 140_000, personHours: 52 }, { personHours: null, hourlyCents: 2_400, otherDirectCents: 15_200, earnedCents: 200_000 })).toBeNull();
    expect(compareActual({ directCents: 140_000, personHours: 52 }, { personHours: 65, hourlyCents: 2_400, otherDirectCents: null, earnedCents: 200_000 })).toBeNull();
  });

  const floors: BidTask = { id: "floors", label: "Floors", basis: "area", area: 6_000, areaPerPersonHour: 3_000, frequency: { per: "visit" } };
  const fixtures: BidTask = { id: "fixtures", label: "Restroom fixtures", basis: "fixture", quantity: 12, minutesEach: 5, frequency: { per: "visit" } };

  it("adds up tasks in person-hours, and uses the crew only for the length of the shift", () => {
    const two = computeBid(quick({ labor: { mode: "detailed", people: 2, tasks: [floors, fixtures] } }));
    expect(two.personHoursPerVisit).toBeCloseTo(3, 10);
    expect(two.shiftHours).toBeCloseTo(1.5, 10);
    // A bigger crew finishes sooner. It doesn't cost more hours.
    const three = computeBid(quick({ labor: { mode: "detailed", people: 3, tasks: [floors, fixtures] } }));
    expect(three.personHoursPerMonth).toBeCloseTo(two.personHoursPerMonth, 10);
    expect(three.laborCents).toBe(two.laborCents);
  });

  it("spreads monthly and quarterly work over the month, adds allowances, and says how long the longest visit is", () => {
    const carpet: BidTask = { id: "carpet", label: "Carpet", basis: "minutes", minutes: 360, frequency: { per: "quarter", times: 1 } };
    const bid = computeBid(quick({ labor: { mode: "detailed", people: 2, tasks: [floors, fixtures, carpet], setupMinutes: 20, travelMinutes: 10 } }));
    expect(bid.personHoursPerMonth).toBeCloseTo(13 * 3.5 + 2, 10);
    expect(bid.longestShiftHours).toBeCloseTo((3.5 + 6) / 2, 10);
    // An ordinary night is booked without the quarterly carpet work.
    expect(bid.regularShiftHours).toBeCloseTo(1.75, 10);
  });

  it("never prices from a cost nobody entered, and never calls it zero", () => {
    const noSupplies = computeBid(quick({ costs: costs({ suppliesCents: null }) }));
    expect(noSupplies).toMatchObject({ directCents: null, onDirect: null, coveringOverhead: null, missing: ["Supplies"], laborCents: 124_800 });
    expect(computeBid(quick({ rate: null }))).toMatchObject({ laborCents: null, onDirect: null, missing: ["What an hour of cleaning costs you"] });
    // Overhead only holds back the price that needs it.
    const noOverhead = computeBid(quick({ costs: costs({ overheadCents: null }) }));
    expect(noOverhead.onDirect).toMatchObject({ priceCents: 200_000, afterOverheadCents: null });
    expect(noOverhead.coveringOverhead).toBeNull();
    expect(noOverhead.missing).toEqual(["Overhead"]);
  });

  it("counts payroll costs once", () => {
    expect(loadedHourly({ kind: "wage", hourlyCents: 2_000, payrollPercent: 20 })).toBe(2_400);
    expect(loadedHourly({ kind: "wage", hourlyCents: 2_000, differentialCents: 100, payrollPercent: 10 })).toBe(2_310);
    expect(loadedHourly({ kind: "loaded", loadedHourlyCents: 2_400 })).toBe(2_400);
  });

  it("refuses numbers that can't make a price", () => {
    expect(bidProblems(quick({ targetMarginPercent: 100 }))[0]).toMatch(/no price is high enough/);
    expect(bidProblems(quick({ visitsPerWeek: 0 }))).toHaveLength(1);
    expect(bidProblems(quick({ rate: { kind: "loaded", loadedHourlyCents: 0 } }))).toHaveLength(1);
    expect(bidProblems(quick({ labor: { mode: "detailed", people: 2, tasks: [{ ...floors, areaPerPersonHour: 0 } as BidTask] } }))[0]).toMatch(/how much one person cleans/);
    expect(bidProblems(quick({ labor: { mode: "detailed", people: 2, tasks: [{ ...floors, frequency: { per: "week", times: 5 } } as BidTask] } }))[0]).toMatch(/more often than the crew visits/);
    expect(bidProblems(quick({ labor: { mode: "quick", people: 1.5, hoursPerVisit: Number.NaN } }))).toHaveLength(2);
    expect(() => computeBid(quick({ targetMarginPercent: 100 }))).toThrow(/no price/);
    expect(() => computeBid(quick({ labor: { mode: "quick", people: 60, hoursPerVisit: 24 }, visitsPerWeek: 7 }))).toThrow(/in parts/);
  });

  it("shows exactly what changes between three and five evenings a week", () => {
    const lines = compareBids(computeBid(quick()), computeBid(quick({ visitsPerWeek: 5 })));
    const by = Object.fromEntries(lines.map((line) => [line.key, line]));
    expect(by.hours!.to).toBeCloseTo(86.6667, 3);
    expect(by.labor).toMatchObject({ from: 124_800, to: 208_000, change: 83_200 });
    expect(by.price).toMatchObject({ from: 200_000, to: 319_000 });
  });
});
