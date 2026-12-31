import { describe, expect, test } from "vitest";

import { companyFigures, customerCohorts, dearest, portfolioTotals, unitEconomics, type CompanyFacts } from "./portfolio";

const DAY = 86_400_000;
const facts = (id: string, over: Partial<CompanyFacts> = {}): CompanyFacts => ({ id, revenue: 349, mrr: 349, aiSettled: 40, aiOutstanding: 2.5, messaging: 0, support: 12, usage: 0.05, shared: 85.55 / 25, uncostedCalls: 0, ...over });

describe("one company", () => {
  test("AI nobody knows the cost of counts as cost, so the margin is the fixture's", () => {
    const row = companyFigures(facts("a"));
    expect(row.deliveryMargin).toBeCloseTo((8_725 - 1_770.9) / 8_725, 10);
    expect(row).toMatchObject({ band: "target", loss: 0 });
    expect(row.contribution! - row.shared).toBeCloseTo(row.revenue! - row.cost, 10);
  });
  test("a free month is a cost, unknown revenue is unknown, and neither is a percentage", () => {
    expect(companyFigures(facts("free", { revenue: 0 }))).toMatchObject({ deliveryMargin: null, grossMargin: null, band: "subsidy", fees: 0 });
    expect(companyFigures(facts("free", { revenue: 0 })).loss).toBeGreaterThan(50);
    expect(companyFigures(facts("dark", { revenue: null }))).toMatchObject({ deliveryMargin: null, contribution: null, band: "unknown", loss: 0 });
  });
});

describe("everyone", () => {
  test("is weighted by money, keeps losses apart, and leaves out companies whose revenue isn't known", () => {
    const rows = [companyFigures(facts("big", { revenue: 1_000, mrr: 1_000 })), companyFigures(facts("small", { revenue: 10, mrr: 10 })), companyFigures(facts("dark", { revenue: null, mrr: null }))];
    const all = portfolioTotals(rows);
    expect(all.deliveryMargin).toBeCloseTo((1_010 - rows[0]!.cost - rows[1]!.cost) / 1_010, 12);
    expect(all).toMatchObject({ companies: 3, unknownRevenue: 1, losing: 1, revenue: 1_010 });
    expect(all.losses).toBeCloseTo(rows[1]!.cost - 10, 12);
    expect(portfolioTotals([]).deliveryMargin).toBeNull();
  });
  test("the dearest tenth is at least one company and never one that spent nothing", () => {
    expect([...dearest([facts("a", { aiSettled: 1 }), facts("b", { aiSettled: 9 }), facts("c", { aiSettled: 0, aiOutstanding: 0 })])]).toEqual(["b"]);
    expect(dearest([facts("c", { aiSettled: 0, aiOutstanding: 0 })]).size).toBe(0);
  });
});

describe("customers over time", () => {
  const now = Date.UTC(2026, 11, 30);
  const ago = (days: number) => now - days * DAY;
  const change = (companyId: string, days: number, fromCents: number, toCents: number, kind = "new") => ({ companyId, at: ago(days), fromCents, toCents, kind });
  const customer = (companyId: string, days: number, over = {}) => ({ companyId, signedUpAt: ago(days), trialAt: null, firstOutcomeAt: null, contribution: 100, ...over });
  const changes = [change("stays", 100, 0, 10_000), change("grows", 95, 0, 10_000), change("grows", 5, 10_000, 20_000, "expansion"), change("leaves", 98, 0, 10_000), change("leaves", 20, 10_000, 0, "churn"), change("new", 5, 0, 10_000)];
  const result = customerCohorts([customer("stays", 101, { firstOutcomeAt: ago(99) }), customer("grows", 110, { trialAt: ago(103), firstOutcomeAt: ago(106) }), customer("leaves", 99), customer("new", 14, { trialAt: ago(13) }), customer("trial", 5, { trialAt: ago(4) }), customer("lapsed", 40, { trialAt: ago(39) })], changes, now);

  test("churn, growth and revenue kept over the last 30 days", () => {
    expect(result.last30).toEqual({ payingAtStart: 3, left: 1, churn: 1 / 3, expansion: 1 / 3, netRevenueRetention: 1 });
  });
  test("a customer too new for a question isn't counted against it", () => {
    const old = result.cohorts.filter((row) => row.month < "2026-12");
    expect(old.reduce((sum, row) => sum + row.customers, 0)).toBe(3);
    expect(result.cohorts.find((row) => row.month === "2026-12")).toMatchObject({ customers: 1, day30: null, day60: null, day90: null, payingNow: 1 });
    expect(result.trials).toEqual({ started: 4, decided: 3, paid: 2, conversion: 2 / 3 });
    expect(result.firstOutcome).toEqual({ companies: 2, of: 6, medianDays: 3 });
  });
  test("with nothing recorded there is no figure, whatever the goals say", () => {
    const empty = customerCohorts([], [], now);
    expect(empty.last30).toEqual({ payingAtStart: 0, left: 0, churn: null, expansion: null, netRevenueRetention: null });
    expect(empty.trials.conversion).toBeNull();
    expect(unitEconomics({ cacUsd: null, contributionEach: 200, churn: 0.05 })).toEqual({ paybackMonths: null, lifetimeUsd: 4_000, ltvToCac: null });
    expect(unitEconomics({ cacUsd: 400, contributionEach: 200, churn: 0 })).toEqual({ paybackMonths: 2, lifetimeUsd: null, ltvToCac: null });
  });
});
