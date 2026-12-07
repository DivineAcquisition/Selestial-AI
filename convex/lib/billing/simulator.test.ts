import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { AGENT_CATALOG, PLANS, PLANS_ON_SALE } from "./catalog";
import { auditProposal, PROPOSED_PLANS, SETUP_ALLOWANCE } from "./proposedPlans";
import { rateCard } from "./rateCards";
import { economics, renderReport, simulate, SIMULATION_CARD, unitCost } from "./simulator";
import { EARLIER_TOTALS, HYPOTHETICAL_RATES, SCENARIOS } from "./simulatorAssumptions";

const REPORT = path.resolve(__dirname, "../../../docs/billing/07-plan-simulation.md");

describe("proposed plans", () => {
  it("leaves the live catalog alone: nothing new on sale, Operate's approved 5,000 credits kept", () => {
    expect(PLANS_ON_SALE).toEqual(["operate"]);
    expect(Object.keys(PLANS)).not.toContain("essentials");
    const operate = PROPOSED_PLANS.find((plan) => plan.id === "operate")!;
    expect(operate).toMatchObject({ monthlyCredits: 5_000, creditsStatus: "approved", liveCredits: 5_000 });
    // Operate's agents are what it sells today, never a list made up to match the proposal.
    expect(operate.agents?.map((agent) => AGENT_CATALOG[agent].name)).toEqual(["Sales", "Retention", "Recruiter", "Dispatch", "Marketing", "Care", "Prospector"]);
  });

  it("does not invent entitlements: Essentials' agents stay undecided; Expand's are the live catalog's", () => {
    expect(PROPOSED_PLANS.find((plan) => plan.id === "essentials")!.agents).toBeNull();
    expect(PROPOSED_PLANS.find((plan) => plan.id === "expand")!.agents).toHaveLength(8);
  });

  it("reports every discrepancy with the live catalog", () => {
    const words = auditProposal().map((row) => `${row.plan}|${row.severity}|${row.words}`);
    expect(words.some((w) => w.startsWith("essentials|blocking") && w.includes("not a plan in the live catalog"))).toBe(true);
    expect(words.some((w) => w.startsWith("essentials|blocking") && w.includes("not decided"))).toBe(true);
    expect(words.some((w) => w.startsWith("expand|decision") && w.includes("10,000") && w.includes("12,000"))).toBe(true);
    // Prospector made Operate seven agents and Expand eight in the catalog. It is coming soon (December 7, 2026), so
    // seven are released and Expand's eight can't all be given yet.
    expect(words.some((w) => w.startsWith("operate|decision") && w.includes("7 agents") && w.includes("the proposal says 6"))).toBe(true);
    expect(words.some((w) => w.startsWith("expand|decision") && w.includes("agents"))).toBe(false);
    expect(words.some((w) => w.startsWith("expand|blocking") && w.includes("8 agents, but only 7 are released"))).toBe(true);
    expect(words.some((w) => w.startsWith("operate|note") && w.includes("four AI agents"))).toBe(true);
  });

  it("keeps the setup allowance off and unset until approved", () => {
    expect(SETUP_ALLOWANCE).toMatchObject({ enabled: false, credits: null });
  });
});

describe("workload simulator", () => {
  it("reproduces the earlier illustrative totals, and keeps hypothetical rates apart from approved ones", () => {
    for (const plan of PROPOSED_PLANS) {
      const month = simulate(plan.id, "normal", "legacy");
      expect(month.credits.total).toBe(EARLIER_TOTALS[plan.id]);
      expect(month.credits.approved + month.credits.hypothetical).toBe(month.credits.total);
    }
    const card = rateCard(SIMULATION_CARD)!;
    for (const task of Object.keys(HYPOTHETICAL_RATES)) expect(card.rates[task as keyof typeof card.rates]).toBeNull();
    expect(simulate("expand", "normal", "legacy").credits.hypothetical).toBeGreaterThan(0);
  });

  it("25% more activity still fits each proposed allowance", () => {
    for (const plan of PROPOSED_PLANS) expect(simulate(plan.id, "headroom", "legacy").credits.fits).toBe(true);
  });

  it("charges the same credits whichever route runs: routing only changes Selestial's cost", () => {
    for (const plan of PROPOSED_PLANS) for (const scenario of SCENARIOS) expect(simulate(plan.id, scenario.id, "routed").credits).toEqual(simulate(plan.id, scenario.id, "legacy").credits);
  });

  it("matches the worked Quality example: 600 reviews cost about $42 on Opus and $29.40 routed", () => {
    const legacy = unitCost("quality_review", "legacy")!;
    const routed = unitCost("quality_review", "routed")!;
    expect(600 * legacy.model).toBeCloseTo(42, 5);
    expect(600 * (routed.model + routed.escalation)).toBeCloseTo(29.4, 5);
    expect(simulate("expand", "normal", "routed").cost.providerUsd).toBeLessThan(simulate("expand", "normal", "legacy").cost.providerUsd);
  });

  it("counts retries, failures and escalations in the provider cost", () => {
    const month = simulate("expand", "normal", "routed");
    expect(month.cost.retryAndFailureUsd).toBeGreaterThan(0);
    expect(month.cost.escalationUsd).toBeGreaterThan(0);
    expect(month.cost.complete).toBe(true);
  });

  it("keeps the $199 early-user price visible and shows referral commission apart from gross margin", () => {
    const month = simulate("operate", "normal", "routed");
    const early = economics(month, 199);
    const list = economics(month, 299);
    expect(early.grossMargin).toBeLessThan(list.grossMargin);
    expect(early.contributionAfterReferral).toBeLessThan(early.grossMargin);
    expect(renderReport()).toContain("Operate (early-user $199)");
  });

  it("the committed report is the simulator's current output", () => {
    const report = renderReport();
    if (process.env.WRITE_SIMULATION === "1") writeFileSync(REPORT, `${report}\n`);
    expect(readFileSync(REPORT, "utf8")).toBe(`${report}\n`);
  });
});
