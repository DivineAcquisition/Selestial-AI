/**
 * The cost governor: off by default, observation records what it would do and changes nothing, and no mode ever refuses
 * or degrades work a person asked for or paid for. Only discretionary sweeps can wait, and only when enforcing.
 */
import { afterEach, describe, expect, test } from "vitest";

import { internal } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import { company, start } from "../../../tests/harness";
import { sweepMayStart } from "../../agents/triggers/sweepGate";
import { routeRun } from "../../intelligence/router";
import { REGISTRY } from "../ai/registry";
import { recordUsage } from "../ai/usage";
import { decide, governorMode, monthlyBudgetCents, THRESHOLDS_BPS } from "./governor";
import { discretionaryAllowed, monthOf } from "./governorStore";
import { PAYMENT_FEES } from "./providerPrices";

const original = process.env.COST_GOVERNOR;
afterEach(() => {
  if (original === undefined) delete process.env.COST_GOVERNOR;
  else process.env.COST_GOVERNOR = original;
});

describe("governor decisions", () => {
  test("is off unless set to observe or enforce", () => {
    expect(governorMode({})).toBe("observe");
    expect(governorMode({ COST_GOVERNOR: "yes" })).toBe("observe");
    expect(governorMode({ COST_GOVERNOR: " OFF " })).toBe("off");
    expect(governorMode({ COST_GOVERNOR: "enforced" })).toBe("observe");
    expect(governorMode({ COST_GOVERNOR: "observe" })).toBe("observe");
    expect(governorMode({ COST_GOVERNOR: " Enforce " })).toBe("enforce");
  });

  test("never refuses or degrades requested or paid work, at any spend, in any mode", () => {
    for (const mode of ["off", "observe", "enforce"] as const)
      for (const work of ["requested", "paid"] as const)
        for (const spent of [0, 5_000, 50_000, 10_000_000]) expect(decide({ mode, spentCents: spent, budgetCents: 5_000, work })).toMatchObject({ action: "allow", applied: false });
  });

  test("acts at each threshold on discretionary work, and applies only when enforcing", () => {
    const budget = 10_000;
    const at = (share: number, mode: "observe" | "enforce") => decide({ mode, spentCents: Math.round(budget * share), budgetCents: budget, work: "discretionary" });
    expect(at(0.49, "enforce")).toMatchObject({ threshold: null, action: "allow" });
    expect(at(0.5, "enforce")).toMatchObject({ threshold: 5_000, action: "notify", applied: false });
    expect(at(0.7, "enforce")).toMatchObject({ threshold: 7_000, action: "notify" });
    expect(at(0.85, "enforce")).toMatchObject({ threshold: 8_500, action: "prefer_economical", applied: true });
    expect(at(0.95, "enforce")).toMatchObject({ threshold: 9_500, action: "defer_discretionary", applied: true });
    expect(at(1.2, "enforce")).toMatchObject({ threshold: 10_000, reason: "budget_reached", applied: true });
    expect(at(1.2, "observe")).toMatchObject({ action: "defer_discretionary", applied: false });
    expect(THRESHOLDS_BPS).toEqual([5_000, 7_000, 8_500, 9_500, 10_000]);
  });

  test("no paid plan means no margin budget: tracked as an acquisition subsidy", () => {
    expect(monthlyBudgetCents(null, 7_500, PAYMENT_FEES)).toBeNull();
    expect(monthlyBudgetCents(0, 7_500, PAYMENT_FEES)).toBeNull();
    expect(decide({ mode: "enforce", spentCents: 99_999, budgetCents: null, work: "discretionary" })).toMatchObject({ action: "allow", reason: "no_revenue" });
    expect(monthlyBudgetCents(29_900, 7_500, PAYMENT_FEES)).toBe(7_475 - 897);
  });
});

async function setup(subject: string) {
  const t = start();
  const { companyId } = await company(t, subject, "Governor Cleaning");
  await t.run((ctx) => ctx.db.patch(companyId as Id<"companies">, { plan: "operate" }));
  return { t, companyId: companyId as Id<"companies"> };
}

const sonnet = { provider: "anthropic" as const, model: REGISTRY.chat.primary.model, rates: REGISTRY.chat.primary.rates };

describe("governor records", () => {
  test("off: the cost record writes nothing for the governor", { timeout: 30_000 }, async () => {
    process.env.COST_GOVERNOR = "off";
    const { t, companyId } = await setup("user_gov_off");
    await t.run((ctx) => recordUsage(ctx, { companyId, feature: "chat", capability: "chat", model: sonnet, units: { inputTokens: 1_000_000, outputTokens: 0 }, outcome: "ok" }));
    expect(await t.run((ctx) => ctx.db.query("costGovernorMonths").collect())).toHaveLength(0);
  });

  test("observe: the month adds up, a crossed threshold is recorded once, unknown costs are counted apart, and sweeps still run", { timeout: 30_000 }, async () => {
    process.env.COST_GOVERNOR = "observe";
    const { t, companyId } = await setup("user_gov_observe");
    // Operate's budget at 75% (Scenario B, $349): $87.25 − $10.42 fees = $76.83. 33M Sonnet input tokens = $66, past 85%.
    for (let i = 0; i < 3; i += 1) await t.run((ctx) => recordUsage(ctx, { companyId, feature: "chat", capability: "chat", model: sonnet, units: { inputTokens: 11_000_000, outputTokens: 0 }, outcome: "ok" }));
    await t.run((ctx) => recordUsage(ctx, { companyId, feature: "agent_work", capability: "chat", model: { provider: "openrouter", model: "unknown/model", rates: { inputPerMTok: null, outputPerMTok: null } }, units: { inputTokens: 10, outputTokens: 10 }, outcome: "ok" }));
    const [row] = await t.run((ctx) => ctx.db.query("costGovernorMonths").collect());
    expect(row).toMatchObject({ month: monthOf(Date.now()), knownMicros: 66_000_000, unknownCalls: 1, revenueCents: 34_900, budgetCents: 7_683, highestThresholdBps: 8_500 });
    const events = await t.run((ctx) => ctx.db.query("costGovernorEvents").collect());
    expect(events.map((event) => event.thresholdBps)).toEqual([5_000, 8_500]);
    expect(events.every((event) => event.mode === "observe")).toBe(true);
    expect(await t.run((ctx) => sweepMayStart(ctx, companyId, "sales", Date.now(), { COST_GOVERNOR: "observe" }))).toBe(true);
  });

  test("enforce: a company past 95% has its sweeps wait, recorded once; observe would have let them run", { timeout: 30_000 }, async () => {
    process.env.COST_GOVERNOR = "enforce";
    const { t, companyId } = await setup("user_gov_enforce");
    await t.run((ctx) => recordUsage(ctx, { companyId, feature: "chat", capability: "chat", model: sonnet, units: { inputTokens: 38_000_000, outputTokens: 0 }, outcome: "ok" }));
    const env = { COST_GOVERNOR: "enforce" };
    expect(await t.run((ctx) => discretionaryAllowed(ctx, companyId, "sweep:sales", Date.now(), env))).toMatchObject({ allowed: false });
    expect(await t.run((ctx) => sweepMayStart(ctx, companyId, "sales", Date.now(), env))).toBe(false);
    expect(await t.run((ctx) => sweepMayStart(ctx, companyId, "sales", Date.now(), { COST_GOVERNOR: "observe" }))).toBe(true);
    const deferred = (await t.run((ctx) => ctx.db.query("costGovernorEvents").collect())).filter((event) => event.kind === "deferred");
    expect(deferred.filter((event) => event.mode === "enforce")).toHaveLength(1);
  });
});

describe("sweep precheck", () => {
  test("off by default: every sweep starts as before", { timeout: 30_000 }, async () => {
    const { t, companyId } = await setup("user_precheck_off");
    expect(await t.run((ctx) => sweepMayStart(ctx, companyId, "sales", Date.now(), {}))).toBe(true);
    expect(await t.run((ctx) => sweepMayStart(ctx, companyId, "retention", Date.now(), {}))).toBe(true);
  });

  test("on: no model run when nothing waits, and a run when an opportunity has gone quiet", { timeout: 30_000 }, async () => {
    const { t, companyId } = await setup("user_precheck_on");
    const env = { AGENT_SWEEP_PRECHECK: "on" };
    const now = Date.now();
    expect(await t.run((ctx) => sweepMayStart(ctx, companyId, "sales", now, env))).toBe(false);
    expect(await t.run((ctx) => sweepMayStart(ctx, companyId, "retention", now, env))).toBe(false);
    await t.run((ctx) => ctx.db.insert("salesOpportunities", { companyId, title: "Office clean", segment: "residential", stage: "quoting", followUps: "on", createdAt: now - 10 * 86_400_000, updatedAt: now - 5 * 86_400_000 } as never));
    expect(await t.run((ctx) => sweepMayStart(ctx, companyId, "sales", now, env))).toBe(true);
  });

  test("the daily sweep starts nothing for a company with no work when the precheck is on", { timeout: 30_000 }, async () => {
    const { t } = await setup("user_precheck_daily");
    process.env.AGENT_SWEEP_PRECHECK = "on";
    try {
      const started = await t.mutation(internal.agents.triggers.schedule.daily, {});
      expect(started).toBe(0);
    } finally {
      delete process.env.AGENT_SWEEP_PRECHECK;
    }
  });
});

describe("routine agent runs on the economical model", () => {
  const ENV = { AGENT_LLM_PROVIDER: "anthropic" };
  const routine = { agent: "sales" as const, trigger: { kind: "schedule" as const, name: "daily:sales" } };
  test("off by default: level 2 stays on the balanced model", () => {
    expect(routeRun(routine, ENV)).toMatchObject({ level: 2, tier: "balanced", model: REGISTRY.chat.primary.model });
  });
  test("on: level 2 runs on the economical model with the same limits; level 3 is unchanged", () => {
    const on = { ...ENV, AGENT_LEVEL2_ECONOMICAL: "on" };
    const off = routeRun(routine, ENV);
    expect(routeRun(routine, on)).toMatchObject({ level: 2, tier: "economical", model: REGISTRY.classify.primary.model, limits: off.limits });
    expect(routeRun({ agent: "sales", trigger: { kind: "event", name: "handoff.x" } }, on)).toMatchObject({ level: 3, tier: "balanced" });
  });
});
