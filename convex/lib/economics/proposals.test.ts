/** The proposed offers: judged by the margin rules, sold nowhere, and changing nothing that exists. */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { describe, expect, test } from "vitest";

import { dryRunCatalog, proposedCatalog, proposedPlans } from "../../../billing/proposed.plan";
import { plannedCatalog } from "../../../billing/catalog.plan";
import { APPROVED_INCLUDED_CREDITS, PLANS } from "../billing/catalog";
import { RATE_CARDS, type RateCard } from "../billing/rateCards";
import { BASELINE_CARD } from "../billing/creditEconomics";
import { DELIVERY } from "./delivery";
import { CHURNS, forecast, mostCacUsd, paybackMonths, STEP_UP_LOSS } from "./forecast";
import { dryRun, EXISTING_PLAN_IDS, judge, LIMIT_WORDS, newPlanIds, packChecks, PROPOSED_CARD, PROPOSED_OFFERS, SUBSIDY_LIMITS } from "./proposals";
import { basisOf, demandOf } from "./delivery";

const ENV = { SELESTIAL_OPERATE_CREDITS: "5000" };
const cardOn: RateCard = RATE_CARDS.find((card) => card.version === BASELINE_CARD)!;

describe("offers", () => {
  test("no limit passes the operating ceiling, and a company at its limit still clears the floor", () => {
    for (const row of PROPOSED_OFFERS.map((offer) => judge(offer))) {
      expect(row.limitUsd, row.id).toBeLessThanOrEqual(45);
      expect(row.marginAtLimit, row.id).toBeGreaterThanOrEqual(DELIVERY.floor - 1e-9);
    }
  });
  test("the recommended ones deliver an ordinary month at 75% or more with the levers on; Expand stays held", () => {
    for (const row of PROPOSED_OFFERS.filter((offer) => offer.role === "recommended")) expect(judge(row), row.id).toMatchObject({ verdict: "ready" });
    expect(judge(PROPOSED_OFFERS.find((row) => row.id === "expand_699")!).verdict).toBe("hold");
  });
  test("at today's routing an ordinary Operate month doesn't fit, so the levers come first", () => {
    expect(judge(PROPOSED_OFFERS.find((row) => row.id === "help")!, { basis: basisOf("today") }).verdict).toBe("hold");
  });
  test("each free offer's limit covers the ordinary use it says it does", () => {
    for (const row of SUBSIDY_LIMITS.filter((offer) => offer.id !== "founding_partner")) expect(demandOf(row.id).reduce((sum, task) => sum + task.usd, 0), row.id).toBeLessThanOrEqual(row.limitUsd);
  });
  test("packs: fine on an ordinary mix, and a loss when all of one goes on the dearest work under today's card", () => {
    const today = packChecks(cardOn);
    expect(today.every((row) => row.mixMargin > 0.5)).toBe(true);
    expect(today.at(-1)!.worst.margin).toBeLessThan(0);
    expect(today.at(-1)!.fitsBesideOrdinaryOperate).toBe(false);
    expect(packChecks(PROPOSED_CARD).every((row) => row.losing.length === 0)).toBe(true);
  });
});

describe("nothing is live", () => {
  test("no product code reads the proposals", () => {
    const files = (dir: string): string[] => readdirSync(dir).flatMap((name) => (name === "node_modules" || name === "_generated" ? [] : statSync(path.join(dir, name)).isDirectory() ? files(path.join(dir, name)) : /\.tsx?$/.test(name) && !/\.test\./.test(name) ? [path.join(dir, name)] : []));
    const readers = [...files("convex"), ...files("src"), ...files("billing")].filter((file) => (file.startsWith("convex/lib/economics/") ? /["']\.\/proposals["']|proposed\.plan/ : /economics\/proposals|proposed\.plan/).test(readFileSync(file, "utf8")));
    expect(readers).toEqual(["billing/proposed.plan.ts"]);
  });
  test("prices and credits on sale are the ones approved", () => {
    expect([PLANS.recruiter.monthlyCents, PLANS.essentials.monthlyCents, PLANS.operate.monthlyCents, PLANS.expand.monthlyCents]).toEqual([6_900, 14_900, 34_900, 69_900]);
    expect(APPROVED_INCLUDED_CREDITS).toEqual({ recruiter: 500, essentials: 1_500, operate: 5_000, expand: 7_500 });
  });
  test("every new price is a new plan, priced as the page would show it", () => {
    const planned = plannedCatalog(ENV);
    for (const id of newPlanIds()) expect(EXISTING_PLAN_IDS.has(id)).toBe(false);
    for (const plan of proposedPlans(planned)) expect(plan.monthlyCents).toBe(PROPOSED_OFFERS.find((row) => row.autumnPlanId === plan.id)!.path.startUsd * 100);
  });
  test("applying it in a sandbox only adds, and taking it back leaves the catalog as it was", () => {
    const { apply, rollBack } = dryRunCatalog(ENV);
    expect(apply.blocking).toEqual([]);
    expect(apply.warnings).toEqual([]);
    expect(apply.additions).toHaveLength(newPlanIds().length);
    expect(rollBack.archive.sort()).toEqual(newPlanIds().sort());
    expect(rollBack.drift).toEqual({ blocking: [], warnings: [], additions: [] });
    expect(() => proposedCatalog({ ...ENV, AUTUMN_SECRET_KEY: "am_sk_live_x" })).toThrow("sandbox only");
  });
  test("a company that already pays keeps its plan, its price and its credits", () => {
    const held = [{ companyId: "a", autumnPlanId: "operate_early", priceCents: 19_900, renewsCents: 34_900, purchasedCredits: 480 }, { companyId: "b", autumnPlanId: "recruiter", priceCents: 6_900, purchasedCredits: 0 }];
    expect(dryRun(held)).toEqual(held.map((row) => ({ ...row, action: "keep", newPriceCents: row.priceCents, changes: [] })));
  });
  test("the words about the limit give no amount and don't say credits raise it", () => {
    const words = Object.values(LIMIT_WORDS).join(" ");
    expect(words).not.toMatch(/\$|provider|margin|ceiling|budget/i);
    expect(words).toContain("Extra credits don't raise it");
  });
});

describe("36 months", () => {
  const run = (path: Parameters<typeof forecast>[0]["path"], churn: number, stepUpLoss = 0) => forecast({ path, aiUsd: 39, offerId: "operate", churn, stepUpLoss });
  test("the first months, by hand", () => {
    const { months } = run({ startUsd: 199, startMonths: 3, thenUsd: 349 }, 0.05, STEP_UP_LOSS);
    expect(months).toHaveLength(36);
    expect(months.map((row) => row.priceUsd).slice(0, 5)).toEqual([199, 199, 199, 349, 349]);
    expect(months[2]!.surviving).toBeCloseTo(0.95 ** 2, 12);
    expect(months[3]!.surviving).toBeCloseTo(0.95 ** 3 * 0.85, 12);
    expect(months[0]!.contributionUsd).toBeCloseTo(199 - (199 * 0.036 + 0.3) - 12 - 0.05 - 39, 10);
  });
  test("no churn is 36 payments, and more churn is always worth less", () => {
    expect(run({ startUsd: 349 }, 0).revenueUsd).toBeCloseTo(349 * 36, 6);
    const values = CHURNS.map((churn) => run({ startUsd: 349 }, churn).contributionUsd);
    expect(values).toEqual([...values].sort((a, b) => b - a));
  });
  test("what may be spent on winning a customer meets both goals at once", () => {
    const result = run({ startUsd: 349, setupUsd: 75 }, 0.05);
    const cac = mostCacUsd(result);
    expect(paybackMonths(result, cac.usd)).toBeLessThanOrEqual(3);
    expect(result.contributionUsd / cac.usd).toBeGreaterThanOrEqual(5 - 1e-9);
    expect(paybackMonths(result, 1e9)).toBeNull();
  });
});
