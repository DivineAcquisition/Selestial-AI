/**
 * Credit economics: net revenue per credit, the allowable cost per credit, whole-credit rate advice, and the rule that a
 * proposed card can never be put in force by a setting.
 */
import { afterEach, describe, expect, test } from "vitest";

import { allowableCostPerCreditCentiCents, CREDIT_SOURCES, netPerCreditCentiCents, PRICED_TASKS, PROPOSED_RATE_CARDS, rateAdvice, taskCost, worstTaskMarginBps, BASELINE_CARD } from "./creditEconomics";
import { activeRateCard, RATE_CARDS, rateCard, TASK_IDS } from "./rateCards";
import { optimizedAdjust } from "../economics/levers";

const original = process.env.BILLING_RATE_CARD;
afterEach(() => {
  if (original === undefined) delete process.env.BILLING_RATE_CARD;
  else process.env.BILLING_RATE_CARD = original;
});

describe("proposed rate cards", () => {
  test("are not in RATE_CARDS, so BILLING_RATE_CARD can never select one", () => {
    for (const card of PROPOSED_RATE_CARDS) {
      expect(RATE_CARDS.some((live) => live.version === card.version)).toBe(false);
      expect(rateCard(card.version)).toBeNull();
      process.env.BILLING_RATE_CARD = card.version;
      expect(activeRateCard()).toBeNull();
    }
  });

  test("price every task the baseline card prices, in whole credits, never below the baseline", () => {
    const baseline = rateCard(BASELINE_CARD)!;
    for (const card of PROPOSED_RATE_CARDS) {
      for (const task of TASK_IDS) {
        const rate = card.rates[task];
        if (baseline.rates[task] !== null) expect(rate).not.toBeNull();
        if (rate !== null) expect(Number.isInteger(rate) && rate >= 1).toBe(true);
        if (rate !== null && baseline.rates[task] !== null) expect(rate).toBeGreaterThanOrEqual(baseline.rates[task]!);
      }
    }
  });

  test("leave no priced task below the target on the cheapest credits at its expected cost", () => {
    const costs = optimizedAdjust().costs;
    const card = PROPOSED_RATE_CARDS[0];
    const pack = CREDIT_SOURCES.find((source) => source.id === "credit_pack_100")!;
    const allowable = allowableCostPerCreditCentiCents(pack, 7_500) / 100;
    for (const task of PRICED_TASKS) {
      const cost = taskCost(task, "routed", costs);
      if (!cost.meanUsd || !card.rates[task]) continue;
      expect((cost.meanUsd * 100) / card.rates[task]!).toBeLessThanOrEqual(allowable + 1e-9);
    }
  });
});

describe("credit economics", () => {
  test("net revenue per credit is after card fees and below the gross price per credit", () => {
    for (const source of CREDIT_SOURCES) {
      const gross = (source.revenueCents * 100) / source.credits;
      expect(netPerCreditCentiCents(source)).toBeLessThan(gross);
      expect(Number.isInteger(netPerCreditCentiCents(source))).toBe(true);
    }
  });

  test("a higher target always allows less cost per credit", () => {
    for (const source of CREDIT_SOURCES) expect(allowableCostPerCreditCentiCents(source, 8_500)).toBeLessThan(allowableCostPerCreditCentiCents(source, 7_000));
  });

  test("percentiles rise and an unmodeled task is unknown, never free", () => {
    for (const task of PRICED_TASKS) {
      const cost = taskCost(task, "legacy");
      if (!cost.usd) continue;
      expect(cost.usd.p50).toBeLessThanOrEqual(cost.usd.p75);
      expect(cost.usd.p75).toBeLessThanOrEqual(cost.usd.p90);
      expect(cost.usd.p90).toBeLessThanOrEqual(cost.usd.p99);
    }
    expect(taskCost("prospector_email_lookup", "legacy")).toMatchObject({ usd: null, label: "UNKNOWN" });
  });

  test("a cheap reading keeps 1 credit and could be grouped; an expensive one needs more", () => {
    const reading = rateAdvice("hiring_message_reading", "legacy");
    expect(reading.floor).toBe(1);
    expect(reading.groupOf).toBeGreaterThan(1);
    expect(rateAdvice("agent_run", "legacy").floor).toBeGreaterThan(1);
  });

  test("adverse selection is reported for the in-force card", () => {
    const worst = worstTaskMarginBps(rateCard(BASELINE_CARD)!, "legacy");
    expect(worst).not.toBeNull();
    expect(worst!.marginBps).toBeLessThan(0);
  });
});
