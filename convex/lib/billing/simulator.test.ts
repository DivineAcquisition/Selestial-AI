import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { AGENT_CATALOG, PLANS, PLANS_ON_SALE } from "./catalog";
import { auditProposal, PROPOSED_PLANS, SETUP_ALLOWANCE } from "./proposedPlans";
import { rateCard } from "./rateCards";
import { allLevers, economics, leverAdjust, renderReport, simulate, SIMULATION_CARD, sustainable, unitCost } from "./simulator";
import { AGENT_RUNS, EARLIER_TOTALS, HYPOTHETICAL_RATES, LEVERS, SCENARIOS, SUPPORT_USD, TARGET_RANGE } from "./simulatorAssumptions";

const REPORT = path.resolve(__dirname, "../../../docs/billing/07-plan-simulation.md");

describe("proposed plans", () => {
  it("is the live catalog now: Essentials exists but is not on sale by default; Operate's approved 4,000 credits kept", () => {
    expect(PLANS_ON_SALE).toEqual(["operate"]);
    expect(PLANS.essentials).toMatchObject({ name: "Launch", monthlyCents: 149_00 });
    const operate = PROPOSED_PLANS.find((plan) => plan.id === "operate")!;
    expect(operate).toMatchObject({ monthlyCredits: 4_000, creditsStatus: "approved", liveCredits: 4_000 });
    // Operate's agents are what it sells today, never a list made up to match the proposal.
    // Prospector moved to Expand (the Owner's decision of December 14, 2026): Operate's existing subscribers keep it as a grant.
    expect(operate.agents?.map((agent) => AGENT_CATALOG[agent].name)).toEqual(["Sales", "Retention", "Recruiter", "Dispatch", "Marketing", "Care"]);
  });

  it("takes entitlements from the live catalog: Essentials' three agents, Expand's eight with Prospector coming soon", () => {
    expect(PROPOSED_PLANS.find((plan) => plan.id === "essentials")!.agents?.map((agent) => AGENT_CATALOG[agent].name)).toEqual(["Sales", "Recruiter", "Dispatch"]);
    expect(PROPOSED_PLANS.find((plan) => plan.id === "expand")!.agents).toHaveLength(8);
    expect(PROPOSED_PLANS.find((plan) => plan.id === "expand")).toMatchObject({ monthlyCredits: 7_500, creditsStatus: "provisional", liveCredits: 7_500 });
  });

  it("reports only what still differs from the live catalog", () => {
    const rows = auditProposal();
    const words = rows.map((row) => `${row.plan}|${row.severity}|${row.words}`);
    // Absorbed by the live catalog: Essentials exists and its agents are decided; Expand's allowance is the live 10,000;
    // Operate counts six released agents and no longer lists Prospector; nothing says "four AI agents" any more.
    expect(rows.filter((row) => row.severity === "blocking")).toEqual([]);
    expect(rows.filter((row) => row.severity === "decision")).toEqual([]);
    expect(words.some((w) => w.includes("four AI agents"))).toBe(false);
    expect(words.some((w) => w.startsWith("operate|note") && w.includes("Prospector"))).toBe(false);
    expect(words.some((w) => w.startsWith("expand|note") && w.includes("Prospector, coming soon"))).toBe(true);
    expect(words.some((w) => w.startsWith("expand|note") && w.includes("kept provisionally"))).toBe(true);
    expect(words.some((w) => w.startsWith("essentials|note") && w.includes("not on sale by default"))).toBe(true);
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

  it("Scenario B's allowances: a normal month fits Essentials and Operate; 25% more activity runs Operate's 4,000 short, and Expand's 7,500 runs short even in a normal month", () => {
    expect(simulate("essentials", "headroom", "legacy").credits.fits).toBe(true);
    expect(simulate("operate", "normal", "legacy").credits.fits).toBe(true);
    // Findings to present, never hidden by lowering usage: beyond the allowance a company buys packs or AI work pauses.
    expect(simulate("operate", "headroom", "legacy").credits.fits).toBe(false);
    expect(simulate("expand", "normal", "legacy").credits.fits).toBe(false);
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

  it("keeps the $249 early-user price visible and shows referral commission apart from gross margin", () => {
    const month = simulate("operate", "normal", "routed");
    const early = economics(month, 249);
    const list = economics(month, 349);
    expect(early.grossMargin).toBeLessThan(list.grossMargin);
    expect(early.contributionAfterReferral).toBeLessThan(early.grossMargin);
    expect(renderReport()).toContain("Operate (early-user $249)");
  });

  it("measures against the Owner's 75–80% target and counts support and delivery in the margin", () => {
    expect(TARGET_RANGE).toEqual({ low: 0.75, high: 0.8 });
    const month = simulate("operate", "normal", "routed");
    const e = economics(month, 299);
    expect(e.supportUsd).toBe(SUPPORT_USD.operate.value);
    expect(e.grossMarginUsd).toBeCloseTo(299 - month.cost.providerUsd - e.deliveryUsd - e.supportUsd, 6);
    const room = sustainable(month, 299);
    expect(room.budgetUsd).toBeCloseTo(e.providerUsdForTarget, 6);
    expect(room.credits).toBeGreaterThan(0);
  });

  it("models agent runtime runs on their own: one credit each, priced at the assumed level mix", () => {
    const month = simulate("operate", "agents_normal", "routed");
    const runs = month.lines.find((line) => line.task === "agent_run")!;
    expect(runs).toMatchObject({ units: AGENT_RUNS.operate, rate: 1, rateBasis: "approved", credits: AGENT_RUNS.operate });
    expect(unitCost("agent_run", "routed")!.model).toBeGreaterThan(unitCost("chat_response_standard", "routed")!.model);
    expect(economics(month, 299).grossMargin).toBeLessThan(economics(simulate("operate", "normal", "routed"), 299).grossMargin);
    // The normal month predates agent runs and keeps reproducing the earlier totals.
    expect(simulate("operate", "normal", "legacy").lines.some((line) => line.task === "agent_run")).toBe(false);
  });

  it("costs client inbox triage on Essentials as reading only, and keeps Essentials in its decided agents", () => {
    const triage = simulate("essentials", "normal", "routed").lines.find((line) => line.task === "care_message_reading")!;
    expect(triage.units).toBe(150);
    expect(triage.providerUsd!).toBeLessThan(1);
  });

  it("improves Expand with the levers without touching its price or allowance", () => {
    const today = economics(simulate("expand", "normal", "routed"), 499).grossMargin;
    for (const lever of LEVERS) {
      if (lever.id === "multimodal" || lever.id === "scheduling") continue;
      expect(economics(simulate("expand", "normal", "routed", undefined, leverAdjust(lever.id)), 499).grossMargin, lever.id).toBeGreaterThan(today);
    }
    const combined = simulate("expand", "normal", "routed", undefined, allLevers());
    expect(economics(combined, 499).grossMargin).toBeGreaterThan(today);
    expect(combined.credits.allowance).toBe(7_500);
    // Credits charged are the same whatever the levers do to Selestial's cost.
    expect(combined.credits.total).toBe(simulate("expand", "normal", "routed").credits.total - 0.3 * 600 * 2);
  });

  it("the committed report is the simulator's current output", () => {
    const report = renderReport();
    if (process.env.WRITE_SIMULATION === "1") writeFileSync(REPORT, `${report}\n`);
    expect(readFileSync(REPORT, "utf8")).toBe(`${report}\n`);
  });
});
