/** The margin arithmetic of creative sets. Every dollar figure here is a test scenario, not a price or a measured cost. */
import { describe, expect, it } from "vitest";

import { CREDIT_PACKS } from "../billing/catalog";
import { capacityOf, centsToMicros, COMPONENT_COSTS, formatAdvice, formatCost, fundingSources, marginAt, minimumCredits, realizedMarginBps, simulateRates, SIMULATED_COMPANIES, sumCosts, universalCredits, untilItWorks, withReserve, type Cost, type FundingSource } from "./creativePricing";
import { feeCents, TARGETS } from "./margin";
import { PAYMENT_FEES } from "./providerPrices";

const usd = (dollars: number) => Math.round(dollars * 1_000_000);
const source = (over: Partial<FundingSource>): FundingSource => ({ id: "x", name: "X", revenueCents: 0, credits: 0, feesCents: 0, nonCreditCents: 0, ...over });
const known = (dollars: number): Cost => ({ micros: usd(dollars), label: "SIMULATED", source: "test" });
const SET = usd(15.67);
const pack25 = source({ id: "p25", revenueCents: 2_500, credits: 480, feesCents: 103 });
const pack10 = source({ id: "p10", revenueCents: 1_000, credits: 185, feesCents: 59 });
const operate = source({ id: "operate", revenueCents: 34_900, credits: 5_000, feesCents: 1_042, nonCreditCents: 2_000 });
const discounted = source({ id: "early", revenueCents: 19_900, credits: 5_000, feesCents: 607, nonCreditCents: 2_000 });

describe("the twelve-item scenario", () => {
  it("adds up to $12.05 before risk and $15.67 with a simulated 30% reserve", () => {
    const mix: [number, number][] = [[4, 0.2], [3, 3], [2, 0.5], [2, 0.25], [1, 0.75]];
    expect(mix.reduce((sum, [n]) => sum + n, 0)).toBe(12);
    const total = sumCosts(mix.flatMap(([n, each]) => Array.from({ length: n }, () => known(each))));
    expect(total.micros).toBe(usd(12.05));
    expect(withReserve(total.micros!, 3_000)).toBe(SET);
  });

  it.each([
    ["$25 pack", pack25, 5.0, 3.97, 1_895],
    ["$10 pack", pack10, 2.0, 1.41, 2_056],
    ["$349 Operate", operate, 69.8, 39.38, 1_990],
    ["$199 Operate", discounted, 39.8, 13.73, 5_707],
  ])("%s", (_, funding, delivery, left, credits) => {
    const capacity = capacityOf(funding, 8_000);
    expect(capacity).toMatchObject({ ok: true, deliveryBudgetMicros: usd(delivery), creditBudgetMicros: usd(left) });
    expect(minimumCredits(SET, funding, 8_000)).toBe(credits);
  });

  it("uses the fees the payment terms give, so the scenario matches the catalog's own arithmetic", () => {
    expect([1_000, 2_500, 19_900, 34_900].map((cents) => feeCents(cents, PAYMENT_FEES))).toEqual([59, 103, 607, 1_042]);
  });

  it("on the discounted plan, costs $41.74 and keeps 79.03%: under 80%, over the floor", () => {
    const costs = [607, 2_000, 1_567];
    expect(costs.reduce((a, b) => a + b)).toBe(4_174);
    const bps = realizedMarginBps(19_900, costs)!;
    expect(bps).toBe(7_903);
    expect(bps).toBeLessThan(TARGETS.targetHighBps);
    expect(bps).toBeGreaterThan(TARGETS.floorBps);
    // And a full set needs more than the plan's included credits at 80%, so a smaller one is offered.
    expect(minimumCredits(SET, discounted, 8_000)!).toBeGreaterThan(discounted.credits);
  });
});

describe("a rate any source can pay", () => {
  it("is set by the weakest source, not the $25 pack", () => {
    const { credits, limitedBy } = universalCredits(SET, [pack25, pack10], 8_000);
    expect({ credits, limitedBy }).toEqual({ credits: 2_056, limitedBy: "p10" });
  });

  it("covers every pack in the catalog, bonus credits included", () => {
    const rows = universalCredits(SET, fundingSources(), 8_000).bySource;
    for (const pack of CREDIT_PACKS) expect(rows.find((row) => row.id === pack.planId)!.credits).toBeGreaterThan(0);
    expect(rows.find((row) => row.id === "credit_pack_50")!.credits).toBe(1_900);
    expect(rows.find((row) => row.id === "credit_pack_100")!.credits).toBe(1_950);
  });

  it("changes when a discount ends", () => {
    expect(minimumCredits(SET, discounted, 8_000)! - minimumCredits(SET, operate, 8_000)!).toBe(3_717);
  });

  it("names free, unknown and loss-making sources instead of leaving them out", () => {
    const unresolved = universalCredits(SET, [pack25, source({ id: "free", name: "Free", credits: 5_000 }), source({ id: "fees", name: "Fees?", revenueCents: 1_000, credits: 100, feesCents: null }), source({ id: "loss", name: "Loss", revenueCents: 1_000, credits: 100, feesCents: 300 })], 8_000);
    expect(unresolved.credits).toBe(1_895);
    expect(unresolved.unresolved.map((row) => row.id)).toEqual(["free", "fees", "loss"]);
    expect(universalCredits(SET, [source({ id: "free", credits: 10 })], 8_000).credits).toBeNull();
    expect(fundingSources().some((row) => row.revenueCents === 0)).toBe(true);
  });
});

describe("costs", () => {
  it("keeps an unknown part unknown", () => {
    expect(sumCosts([known(1), { micros: null, label: "UNKNOWN", source: "a picture" }])).toEqual({ micros: null, label: "UNKNOWN", source: "a picture" });
    expect(formatAdvice("static", { costs: { ...COMPONENT_COSTS, image: { micros: null, label: "UNKNOWN", source: "no price" } } })).toMatchObject({ recommendedCredits: null, releasable: false, status: "Unknown: a cost is missing" });
  });

  it("tells a 30% reserve from a 30% chance of trying again until it works", () => {
    expect(withReserve(usd(10), 3_000)).toBe(usd(13));
    expect(untilItWorks(usd(10), 3_000)).toBe(14_285_715);
    expect(untilItWorks(usd(10), 10_000)).toBeNull();
  });

  it("raises the credits when a provider raises its price, and never lowers a published rate by itself", () => {
    const dearer = { ...COMPONENT_COSTS, clip_second: { ...COMPONENT_COSTS.clip_second, micros: COMPONENT_COSTS.clip_second.micros! * 2 } };
    expect(formatAdvice("narrated", { costs: dearer }).recommendedCredits!).toBeGreaterThan(formatAdvice("narrated").recommendedCredits!);
  });

  it("counts every generated second, the voice and the render of a reel", () => {
    expect(formatCost("narrated").micros).toBe(94_000 + 6 * 197_000 + 600 * 80 + 1_000 + 30 * 500 + 1_000);
  });
});

describe("advice", () => {
  it("clears 80% on the source that decides it, and is never released on assumed costs", () => {
    for (const format of ["static", "carousel", "animated", "narrated", "cinematic"] as const) {
      const advice = formatAdvice(format);
      expect(advice.expectedMarginBps!, format).toBeGreaterThanOrEqual(7_990);
      expect(advice.stressMarginBps!, format).toBeLessThan(advice.expectedMarginBps!);
      expect(advice.floorCredits!, format).toBeLessThan(advice.recommendedCredits!);
      expect(advice.releasable).toBe(false);
      expect(advice.blockers.length).toBeGreaterThan(0);
    }
  });

  it("uses measured cost once there is enough of it, without a reserve on top", () => {
    const measured = { delivered: 25, costPerDelivered: { micros: usd(1), label: "MEASURED" as const, source: "jobs" } };
    expect(formatAdvice("narrated", { measured })).toMatchObject({ plannedMicros: usd(1), releasable: true });
    expect(formatAdvice("narrated", { measured: { ...measured, delivered: 3 } }).plannedMicros).not.toBe(usd(1));
  });

  it("gives margin back when credits go unused", () => {
    const rate = formatAdvice("narrated");
    const all = marginAt(operate, rate.recommendedCredits!, rate.plannedMicros!)!;
    const half = marginAt({ ...operate, credits: 2_500 }, rate.recommendedCredits!, rate.plannedMicros!)!;
    expect(half).toBeGreaterThan(all);
  });
});

describe("the simulator", () => {
  const input = { mix: { operate: 7_000, operate_early: 3_000 }, usageBps: 10_000, creativeShareBps: 4_000, creativeMicrosPerCredit: 2_700, otherMicrosPerCredit: 4_000, retryBps: 1_000, overheadCents: 500_000 };
  it("covers 10 to 150 companies with whole companies, and keeps overhead out of gross margin", () => {
    const rows = simulateRates(input);
    expect(rows.map((row) => row.companies)).toEqual([...SIMULATED_COMPANIES]);
    expect(rows[0].revenueCents).toBe(7 * 34_900 + 3 * 24_900);
    for (const row of rows) {
      expect(row.grossProfitCents).toBe(row.revenueCents - row.feesCents - row.nonCreditCents - row.creativeCents - row.otherCents);
      expect(row.operatingResultCents).toBe(row.grossProfitCents - 500_000);
    }
    expect(rows[0].operatingResultCents).toBeLessThan(0);
    expect(rows[0].grossMarginBps!).toBeGreaterThan(0);
  });
  it("shows what heavier use by other agents does to the same revenue", () => {
    const quiet = simulateRates({ ...input, otherMicrosPerCredit: 1_000 })[3];
    const busy = simulateRates({ ...input, otherMicrosPerCredit: 9_000 })[3];
    expect(busy.grossMarginBps!).toBeLessThan(quiet.grossMarginBps!);
  });
  it("has no margin with no revenue", () => {
    expect(realizedMarginBps(0, [500])).toBeNull();
    expect(centsToMicros(1)).toBe(10_000);
  });
});
