/**
 * The measurement library against the owner dashboard's fixtures (docs/performance/00-architecture.md, "Proving the
 * figures"). The example clock is December 18, 2026, 8:05 AM in New York.
 */
import { describe, expect, it } from "vitest";

import type { CapacityDay } from "../../intelligence/capacity";
import { computeChange } from "./change";
import { cohortOf, cumulativeConversion, observation, type Inquiry } from "./conversion";
import { attributedOutcomes, campaignEconomics, capacityTotals, laborTime } from "./operations";
import { comparisonWindow, daysOf, resolvePeriod, shiftDay, windowLabel } from "./periods";
import { aging, breakdown, cashBetween, explainRevenue, summarizeRevenue, type RevenueJob } from "./revenue";
import { cohortCurve, retentionBetween, type PlanHistory } from "./retention";

const TZ = "America/New_York";
const NOW = Date.UTC(2026, 11, 18, 13, 5); // 8:05 AM EST
const HOUR = 3_600_000;

function job(i: number, cents: number | null, extra: Partial<RevenueJob> = {}): RevenueJob {
  return { id: `j${i}`, startsAt: Date.UTC(2026, 10, 1 + (i % 30), 15), priceCents: cents, correction: false, held: false, service: "Standard clean", segment: "residential_recurring", area: "10001", recurring: true, ...extra };
}

describe("periods", () => {
  it("Nov 1–30 against Oct 2–31 on the company's calendar, half-open, across the DST change", () => {
    const nov = resolvePeriod({ preset: "custom", from: "2026-11-01", to: "2026-11-30" }, NOW, TZ);
    expect(nov).toMatchObject({ fromDay: "2026-11-01", lastDay: "2026-11-30", days: 30, partial: false });
    expect(nov.from).toBe(Date.UTC(2026, 10, 1, 4)); // midnight EDT
    expect(nov.to).toBe(Date.UTC(2026, 11, 1, 5)); // midnight EST
    const oct = comparisonWindow(nov, "previous_period", "custom", TZ, NOW)!;
    expect(oct).toMatchObject({ fromDay: "2026-10-02", lastDay: "2026-10-31", days: 30, partial: false });
    expect(windowLabel(nov)).toBe("Nov 1 – Nov 30, 2026");
    // November 1 is 25 hours long; every day is still one day.
    const days = daysOf(nov, TZ);
    expect(days).toHaveLength(30);
    expect(days[0]!.to - days[0]!.from).toBe(25 * HOUR);
  });

  it("defaults to the last 30 completed days", () => {
    const w = resolvePeriod({ preset: "last_30" }, NOW, TZ);
    expect(w).toMatchObject({ fromDay: "2026-11-18", lastDay: "2026-12-17", days: 30, partial: false });
  });

  it("compares a period still running with the same elapsed time", () => {
    const mtd = resolvePeriod({ preset: "mtd" }, NOW, TZ);
    expect(mtd).toMatchObject({ fromDay: "2026-12-01", lastDay: "2026-12-18", partial: true });
    expect(mtd.to).toBe(NOW);
    const prev = comparisonWindow(mtd, "previous_period", "mtd", TZ, NOW)!;
    expect(prev).toMatchObject({ fromDay: "2026-11-01", lastDay: "2026-11-18", partial: true });
    expect(prev.to).toBe(Date.UTC(2026, 10, 18, 13, 5)); // Nov 18 8:05 AM EST
    // March 31 into a month is compared with no more than all of February.
    const mar31 = Date.UTC(2027, 2, 31, 16);
    const marMtd = resolvePeriod({ preset: "mtd" }, mar31, TZ);
    const feb = comparisonWindow(marMtd, "previous_period", "mtd", TZ, mar31)!;
    expect(feb).toMatchObject({ fromDay: "2027-02-01", lastDay: "2027-02-28" });
  });

  it("a leap day a year later lands on February 28; month ends keep their lengths", () => {
    expect(shiftDay("2028-02-29", { years: -1 })).toBe("2027-02-28");
    expect(shiftDay("2026-03-31", { months: -1 })).toBe("2026-02-28");
    const leap = resolvePeriod({ preset: "custom", from: "2028-02-01", to: "2028-02-29" }, Date.UTC(2028, 3, 1), TZ);
    expect(leap.days).toBe(29);
    const prior = comparisonWindow(leap, "prior_year", "custom", TZ, Date.UTC(2028, 3, 1))!;
    expect(prior).toMatchObject({ fromDay: "2027-02-01", lastDay: "2027-02-28", days: 28 });
    expect(() => resolvePeriod({ preset: "custom", from: "2026-11-30", to: "2026-11-01" }, NOW, TZ)).toThrow("before the start");
  });
});

describe("completed service revenue", () => {
  // 108 × $210, 36 × $230, 24 × $190 and 16 × $195: 184 visits, $38,640.
  const mixOf = (i: number): [string, number] => (i < 108 ? ["Standard clean", 21000] : i < 144 ? ["Deep clean", 23000] : i < 168 ? ["Move-out clean", 19000] : ["Office clean", 19500]);
  const jobs = [...Array(184)].map((_, i) => job(i, mixOf(i)[1], { service: mixOf(i)[0] }));

  it("184 priced visits: $38,640, $210 average, +$4,140 and +12.0% on $34,500, and the mix sums to the total", () => {
    const now = summarizeRevenue(jobs);
    expect(now).toMatchObject({ completedVisits: 184, pricedVisits: 184, revenueCents: 3_864_000 });
    expect(now.revenueCents / now.pricedVisits).toBe(21000);
    const before = summarizeRevenue([...Array(150)].map((_, i) => job(i, 23000)));
    expect(before.revenueCents).toBe(3_450_000);
    const change = computeChange("cents", "up_good", { value: now.revenueCents, numerator: null, denominator: null }, { value: before.revenueCents, numerator: null, denominator: null });
    expect(change).toMatchObject({ kind: "relative", absolute: 414_000, tone: "good" });
    expect(change.kind === "relative" && change.value.toFixed(1)).toBe("12.0");
    const mix = breakdown(jobs, "service");
    expect(mix.map((b) => b.cents)).toEqual([2_268_000, 828_000, 456_000, 312_000]);
    expect(mix.reduce((s, b) => s + b.cents, 0)).toBe(now.revenueCents);
  });

  it("an unpriced visit and a correction leave revenue unchanged and are counted apart", () => {
    const more = [...jobs, job(900, null), job(901, 10000, { correction: true })];
    const s = summarizeRevenue(more);
    expect(s).toMatchObject({ revenueCents: 3_864_000, pricedVisits: 184, completedVisits: 186, unpricedVisits: 1, correctionVisits: 1, correctionPayBasisCents: 10000 });
    // A priced $0 visit is a valid priced visit.
    expect(summarizeRevenue([job(1, 0)])).toMatchObject({ pricedVisits: 1, revenueCents: 0 });
    // Unclassified is explicit and last.
    expect(breakdown([job(1, 500, { service: "" }), job(2, 100)], "service").map((b) => b.key)).toEqual(["Standard clean", "unclassified"]);
  });

  it("explains a change as volume and value effects that sum exactly", () => {
    const current = summarizeRevenue(jobs);
    const previous = summarizeRevenue([...Array(150)].map((_, i) => job(i, 23000)));
    const d = explainRevenue(current, previous);
    if (!d.available) throw new Error(d.reason);
    expect(d.volumeCents).toBe(34 * 23000);
    expect(d.valueCents).toBe(184 * -2000);
    expect(d.volumeCents + d.valueCents + d.roundingCents).toBe(d.totalCents);
    expect(explainRevenue(current, summarizeRevenue([]))).toMatchObject({ available: false });
  });
});

describe("cash", () => {
  it("$1,000 received, $80 refunded, a $50 credit and $200 pending: $920 net", () => {
    const at = Date.UTC(2026, 10, 10);
    const cash = cashBetween(
      [
        { id: "p1", amountCents: 100_000, status: "succeeded", succeededAt: at },
        { id: "p2", amountCents: 20_000, status: "processing", succeededAt: null },
      ],
      [{ id: "r1", amountCents: 8_000, status: "succeeded", settledAt: at + HOUR }],
      Date.UTC(2026, 10, 1),
      Date.UTC(2026, 11, 1),
    );
    expect(cash).toMatchObject({ grossCents: 100_000, refundCents: 8_000, netCents: 92_000, pendingCents: 20_000 });
    // The $50 credit lowers an invoice's balance (aging reads balances); it never appears in cash.
    expect(aging([{ balanceCents: 15_000, dueAt: at - 40 * 24 * HOUR }, { balanceCents: 5_000, dueAt: at + HOUR }], at)).toMatchObject({ current: 5_000, d31_60: 15_000 });
  });
});

describe("inquiry conversion", () => {
  const nov = resolvePeriod({ preset: "custom", from: "2026-11-01", to: "2026-11-30" }, NOW, TZ);
  const inquiry = (i: number, extra: Partial<Inquiry> = {}): Inquiry => ({ id: `o${i}`, createdAt: nov.from + i * HOUR, source: "form", dedupeKey: `k${i}`, lostReason: null, open: false, booking: null, ...extra });
  const booked = (i: number) => inquiry(i, { booking: { confirmedAt: nov.from + (i + 48) * HOUR, cancelled: false } });

  it("125 valid inquiries with 40 confirmed bookings: 32.0%, +4 pp on 28%", () => {
    const rows = [...[...Array(40)].map((_, i) => booked(i)), ...[...Array(85)].map((_, i) => inquiry(100 + i))];
    // Inflaters that must not count: a manual deal, a spam inquiry and a repeated intake key.
    rows.push(inquiry(300, { source: "manual", booking: { confirmedAt: nov.from, cancelled: false } }), inquiry(301, { lostReason: "spam" }), inquiry(302, { dedupeKey: "k0", booking: { confirmedAt: nov.from + HOUR, cancelled: false } }));
    const c = cohortOf(rows, NOW);
    expect(c).toMatchObject({ eligible: 125, booked: 40, excluded: { manual: 1, spam: 1, duplicate: 1 } });
    expect(((c.booked / c.eligible) * 100).toFixed(1)).toBe("32.0");
    const change = computeChange("rate", "up_good", { value: null, numerator: 40, denominator: 125 }, { value: null, numerator: 28, denominator: 100 });
    expect(change.kind === "pp" && change.value.toFixed(1)).toBe("4.0");
    // A quote accepted without a booking is not a conversion.
    expect(cohortOf([inquiry(1, { open: true })], NOW)).toMatchObject({ eligible: 1, booked: 0, open: 1 });
    // A booking confirmed after the cutoff does not count yet.
    expect(cohortOf([booked(1)], nov.from)).toMatchObject({ booked: 0 });
    // A cancelled booking is an initial conversion, and is not still booked.
    expect(cohortOf([inquiry(1, { booking: { confirmedAt: nov.from, cancelled: true } })], NOW)).toMatchObject({ booked: 1, stillBooked: 0, cancelled: 1 });
    const curve = cumulativeConversion(rows, NOW, daysOf(nov, TZ));
    expect(curve.at(-1)).toMatchObject({ eligible: 125, booked: 40 });
  });

  it("a cohort still open withholds its change", () => {
    const recent = resolvePeriod({ preset: "last_7" }, NOW, TZ);
    expect(observation(recent, NOW).mature).toBe(false);
    expect(observation(nov, NOW).mature).toBe(true);
    const withheld = computeChange("rate", "up_good", { value: null, numerator: 3, denominator: 10 }, { value: null, numerator: 2, denominator: 10 }, "Still open");
    expect(withheld.kind).toBe("none");
    // No denominator: no rate and no change.
    expect(computeChange("rate", "up_good", { value: null, numerator: 0, denominator: 0 }, { value: null, numerator: 1, denominator: 4 }).kind).toBe("none");
  });
});

describe("recurring client retention", () => {
  const plan = (id: string, customer: string, extra: Partial<PlanHistory> = {}): PlanHistory => ({ id, customerId: customer, system: "service_plan", startDay: "2026-01-01", endDay: null, notStarted: false, ended: false, pauses: [], monthlyCents: 40000, ...extra });

  it("100 at the start, 94 retained, 4 ended, 2 paused, 12 new: 94%, 4%, 2%, 106 active", () => {
    const plans: PlanHistory[] = [];
    for (let i = 0; i < 94; i += 1) plans.push(plan(`p${i}`, `c${i}`));
    // A retained client with a plan in each system counts once.
    plans.push(plan("dup", "c0", { system: "recurring_plan" }));
    for (let i = 94; i < 98; i += 1) plans.push(plan(`p${i}`, `c${i}`, { endDay: "2026-11-15", ended: true }));
    for (let i = 98; i < 100; i += 1) plans.push(plan(`p${i}`, `c${i}`, { pauses: [{ from: "2026-11-20", until: null }] }));
    for (let i = 0; i < 12; i += 1) plans.push(plan(`n${i}`, `new${i}`, { startDay: "2026-11-10" }));
    const r = retentionBetween(plans, "2026-11-01", "2026-11-30");
    expect(r).toMatchObject({ cohort: 100, retained: 94, ended: 4, paused: 2, unknown: 0, newClients: 12, activeAtEnd: 106 });
    expect(r.activePlansAtEnd).toBe(107);
    expect(r.lostMonthlyCents).toBe(4 * 40000);
    const change = computeChange("rate", "up_good", { value: null, numerator: 94, denominator: 100 }, { value: null, numerator: 96, denominator: 100 });
    expect(change.kind === "pp" && change.value.toFixed(1)).toBe("-2.0");
    expect(change).toMatchObject({ tone: "bad" });
    const curve = cohortCurve(plans, "2026-11-01", ["2026-11-01", "2026-11-16", "2026-11-30"]);
    expect(curve.map((c) => c.retained)).toEqual([100, 96, 94]);
  });

  it("an end without a date is unresolved, and a return from before the period is not new", () => {
    const plans = [plan("a", "c1", { ended: true }), plan("b", "c2", { startDay: "2025-01-01", endDay: "2025-06-01", ended: true }), plan("c", "c2", { startDay: "2026-11-10" })];
    const r = retentionBetween(plans, "2026-11-01", "2026-11-30");
    expect(r).toMatchObject({ cohort: 0, unresolvedAtOpening: 1, newClients: 0, returning: 1 });
    // Active at the opening with no end date recorded since: unknown at the close.
    const later = retentionBetween([plan("a", "c1")], "2026-11-01", "2026-11-30");
    expect(later.retained).toBe(1);
  });
});

describe("capacity and labor", () => {
  const days = (available: number[], committed: number[], open: number[]): CapacityDay[] =>
    available.map((a, i) => ({ day: `2026-12-${18 + i}`, availableMinutes: a * 60, committedMinutes: committed[i]! * 60, openMinutes: open[i]! * 60, openVisits: open[i]! > 0 ? 1 : 0, utilization: null, shortMinutes: 0 }));

  it("400 available, 328 committed, 12 open: 82%, 85%, 60 hours left, no daily deficit", () => {
    const t = capacityTotals(days([60, 60, 60, 60, 60, 50, 50], [50, 48, 50, 48, 50, 42, 40], [2, 2, 2, 2, 2, 1, 1]));
    expect(t.availableMinutes / 60).toBe(400);
    expect(t.committedMinutes / 60).toBe(328);
    expect(t.openMinutes / 60).toBe(12);
    expect(Math.round(t.committedShare! * 100)).toBe(82);
    expect(Math.round(t.demandShare! * 100)).toBe(85);
    expect(t.aggregateBalanceMinutes / 60).toBe(60);
    expect(t.shortDays).toEqual([]);
    expect(t.openVisits).toBeGreaterThan(0);
  });

  it("moving supply so Wednesday is 6 hours short keeps the weekly totals and shows the shortfall", () => {
    const t = capacityTotals(days([60, 60, 46, 74, 60, 50, 50], [50, 48, 50, 48, 50, 42, 40], [2, 2, 2, 2, 2, 1, 1]));
    expect(t.availableMinutes / 60).toBe(400);
    expect(t.aggregateBalanceMinutes / 60).toBe(60);
    expect(t.shortDays).toEqual(["2026-12-20"]);
    expect(t.shortMinutes / 60).toBe(6);
    expect(t.spareMinutes / 60).toBe(66);
  });

  it("two cleaners for 90 minutes: 180 cleaner-minutes, 3 cleaner-hours, 90 elapsed", () => {
    const start = Date.UTC(2026, 11, 18, 14);
    const t = laborTime([
      { person: "a", startsAt: start, endsAt: start + 90 * 60_000 },
      { person: "b", startsAt: start, endsAt: start + 90 * 60_000 },
      // A duplicate check-in for the same person never counts twice.
      { person: "a", startsAt: start + 30 * 60_000, endsAt: start + 60 * 60_000 },
    ]);
    expect(t).toEqual({ cleanerMinutes: 180, elapsedMinutes: 90, people: 2 });
  });
});

describe("marketing", () => {
  it("$1,019, 65 leads and 2 bookings: $15.68 a lead, $509.50 a booking, 3.08%", () => {
    const e = campaignEconomics({ spendCents: 101_900, leads: 65, bookings: 2 });
    expect((e.costPerLeadCents! / 100).toFixed(2)).toBe("15.68");
    expect(e.costPerBookingCents! / 100).toBe(509.5);
    expect((e.leadToBooking! * 100).toFixed(2)).toBe("3.08");
    expect(e.realizedReturn).toBeNull();
    expect(e.label).toBe("Ad spend");
  });

  it("duplicate callbacks and one customer reported twice are one outcome; provider figures stay apart", () => {
    const r = attributedOutcomes([
      { key: "booking:1", customerKey: "cust:1", origin: "selestial" },
      { key: "booking:1", customerKey: "cust:1", origin: "selestial" },
      { key: "form:9", customerKey: "cust:1", origin: "selestial" },
      { key: "meta:conv:1", customerKey: null, origin: "provider" },
      { key: "meta:conv:1", customerKey: null, origin: "provider" },
    ]);
    expect(r).toEqual({ confirmed: 1, providerReported: 1 });
  });
});
