import { describe, expect, it } from "vitest";

import { priceOf, rateCard } from "../billing/rateCards";
import { REGISTRY } from "./registry";
import { enabledPolicies, escalationSignal, POLICIES, routeFor, SIGNALS, tierModel, type PolicyId } from "./routing";
import { TaskBudget } from "./taskBudget";
import type { MeteredCall } from "./meter";

const on = (...ids: PolicyId[]) => new Set<PolicyId>(ids);

describe("routing flags", () => {
  it("is off unless named, and AI_ROUTING=off turns everything off", () => {
    expect(enabledPolicies(undefined).size).toBe(0);
    expect(enabledPolicies("off").size).toBe(0);
    expect([...enabledPolicies("quality_review, nonsense")]).toEqual(["quality_review"]);
    expect(enabledPolicies("all").size).toBe(Object.keys(POLICIES).length);
  });

  it("with the flag off, a task runs exactly as before: its legacy tier, no escalation", () => {
    const route = routeFor("quality_review", { complex: true }, on());
    expect(route.routed).toBe(false);
    expect(route.model).toEqual(REGISTRY.reasoning.primary);
    expect(route.escalateTo).toBeNull();
    expect(escalationSignal(route, ["conflicting_evidence"])).toBeNull();
    expect(routeFor("applicant_document_text", {}, on()).model?.model).toBe("claude-opus-5-5");
  });

  it("with the flag on, Quality starts on the balanced model and escalates only on listed objective signals", () => {
    const route = routeFor("quality_review", {}, on("quality_review"));
    expect(route.model?.model).toBe("claude-sonnet-5-5");
    expect(route.escalateTo).toBe("advanced");
    expect(escalationSignal(route, ["conflicting_evidence"])).toBe("conflicting_evidence");
    expect(escalationSignal(route, ["missing_required"])).toBeNull();
    expect(escalationSignal(route, [])).toBeNull();
  });

  it("a predefined complexity starts on the higher tier and does not escalate again", () => {
    const route = routeFor("quality_review", { complex: true }, on("quality_review"));
    expect(route.model?.model).toBe("claude-opus-5-5");
    expect(route.startedHigher).toBe(true);
    expect(escalationSignal(route, ["schema_failure"])).toBeNull();
  });

  it("has no self-reported confidence signal", () => {
    expect(SIGNALS as readonly string[]).not.toContain("low_confidence");
    for (const policy of Object.values(POLICIES)) for (const signal of policy.routed.escalateOn) expect(SIGNALS).toContain(signal);
  });

  it("tiers are the registry's own models", () => {
    expect(tierModel("economical")).toBe(REGISTRY.classify.primary);
    expect(tierModel("balanced")).toBe(REGISTRY.chat.primary);
    expect(tierModel("advanced")).toBe(REGISTRY.reasoning.primary);
  });

  it("never changes what the customer is charged: the price depends on the task, not the route", () => {
    const card = rateCard("2026-12k")!;
    for (const id of Object.keys(POLICIES) as PolicyId[]) {
      const task = POLICIES[id].task;
      const legacy = routeFor(id, {}, on());
      const routed = routeFor(id, { complex: true }, on(id));
      expect(legacy.policy).toBe(routed.policy);
      expect(priceOf(card, task, 1)).toBe(card.rates[task] === null ? null : card.rates[task]);
    }
  });
});

describe("task budget", () => {
  const call = (over: Partial<MeteredCall> = {}): MeteredCall => ({ provider: "anthropic", model: "claude-sonnet-5-5", inputTokens: 1_000, outputTokens: 200, cacheReadTokens: 0, cacheWriteTokens: 0, ok: true, status: 200, ...over });

  it("counts every call, retry and escalation against one total that never resets", () => {
    const budget = new TaskBudget({ ...POLICIES.quality_review.limits, inputTokens: 3_000, retries: 1 });
    const calls = [call(), call({ ok: false, status: 529, inputTokens: 0, outputTokens: 0 })];
    budget.absorb(calls);
    budget.absorb(calls); // reading the same meter twice counts nothing twice
    expect(budget.used.calls).toBe(1);
    expect(budget.used.retries).toBe(1);
    expect(budget.used.inputTokens).toBe(1_000);
    expect(budget.allowsCall({ inputTokens: 1_500, maxOutputTokens: 100, escalation: true }).ok).toBe(true);
    budget.spend({ escalations: 1 });
    const verdict = budget.allowsCall({ inputTokens: 2_500, maxOutputTokens: 100, escalation: true });
    expect(verdict.ok).toBe(false);
    if (!verdict.ok) expect(["inputTokens", "escalations"]).toContain(verdict.limit);
  });

  it("stops on time too, and says nothing unfinished was marked done", () => {
    let now = 0;
    const budget = new TaskBudget({ ...POLICIES.quality_review.limits, durationMs: 1_000 }, () => now);
    now = 2_000;
    const verdict = budget.allows();
    expect(verdict.ok).toBe(false);
    if (!verdict.ok) {
      expect(verdict.limit).toBe("durationMs");
      expect(verdict.words).toMatch(/Nothing unfinished was marked as done/);
    }
  });

  it("starts counting again when the meter was emptied by recording", () => {
    const budget = new TaskBudget(POLICIES.quality_review.limits);
    const calls = [call(), call()];
    budget.absorb(calls);
    calls.splice(0, 2);
    calls.push(call());
    budget.absorb(calls);
    expect(budget.used.calls).toBe(3);
  });
});
