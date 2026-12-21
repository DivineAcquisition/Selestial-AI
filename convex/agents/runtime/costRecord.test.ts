/**
 * The agent runtime's cost record: prompt-cache tokens priced at their own rates, an unknown rate kept unknown in
 * the cost record (never zero), and every real model turn written to aiUsage so staff economics sees runtime work.
 */
import { describe, expect, test } from "vitest";

import { internal } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import { estimateMicros, REGISTRY, type ModelEntry } from "../../lib/ai/registry";
import { costMicros, estimatedCostMicros, pricedUsage } from "./provider";
import { company, start } from "../../../tests/harness";

const SONNET = REGISTRY.chat.primary;

describe("prompt-cache pricing", () => {
  test("splits the total prompt into uncached input, cache reads and cache writes", () => {
    expect(pricedUsage({ inputTokens: 10_000, outputTokens: 500, cacheReadTokens: 6_000, cacheWriteTokens: 1_000 })).toEqual({ inputTokens: 3_000, outputTokens: 500, cacheReadTokens: 6_000, cacheWriteTokens: 1_000 });
    expect(pricedUsage({ inputTokens: 100, outputTokens: 0 })).toEqual({ inputTokens: 100, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 });
  });

  test("a cache read costs less than plain input and a cache write costs more", () => {
    const plain = costMicros(SONNET.rates, { inputTokens: 10_000, outputTokens: 0 });
    const read = costMicros(SONNET.rates, { inputTokens: 10_000, outputTokens: 0, cacheReadTokens: 10_000 });
    const write = costMicros(SONNET.rates, { inputTokens: 10_000, outputTokens: 0, cacheWriteTokens: 10_000 });
    expect(read).toBeLessThan(plain);
    expect(write).toBeGreaterThan(plain);
    // Sonnet 5.5: $2 input, $0.10 cache read, $2.50 cache write per million tokens (read December 16, 2026).
    expect(plain).toBe(20_000);
    expect(read).toBe(1_000);
    expect(write).toBe(25_000);
  });

  test("an unknown rate is unknown in the cost record, and the run budget counts only what is known", () => {
    const rates = { inputPerMTok: null, outputPerMTok: null };
    expect(estimatedCostMicros(rates, { inputTokens: 1_000, outputTokens: 1_000 })).toBeNull();
    expect(costMicros(rates, { inputTokens: 1_000, outputTokens: 1_000 })).toBe(0);
    const noWriteRate = { inputPerMTok: 2, outputPerMTok: 10 };
    expect(estimatedCostMicros(noWriteRate, { inputTokens: 1_000, outputTokens: 0, cacheWriteTokens: 500 })).toBeNull();
  });

  test("Haiku above 100,000 prompt tokens is priced at its long-context rates for the whole request", () => {
    const haiku = REGISTRY.classify.primary as ModelEntry;
    const small = estimateMicros(haiku, { inputTokens: 100_000, outputTokens: 0 });
    const large = estimateMicros(haiku, { inputTokens: 100_001, outputTokens: 0 });
    expect(small).toBe(10_000);
    expect(large).toBe(50_001);
  });
});

describe("runtime turns in the cost record", () => {
  test("a real model turn writes one aiUsage row for its agent, priced cache-aware; the stand-in model writes none", { timeout: 30_000 }, async () => {
    const t = start();
    const { companyId } = await company(t, "user_cost_record", "Cost Record Cleaning");
    const runId = await t.run((ctx) =>
      ctx.db.insert("agentRuns", {
        companyId: companyId as Id<"companies">,
        agent: "retention",
        trigger: { kind: "event", name: "test" },
        entityKey: "customers:1",
        dedupKey: "dedup:cost",
        goal: "Check quiet customers.",
        status: "running",
        transcript: "[]",
        steps: 0,
        turns: 0,
        inputTokens: 0,
        outputTokens: 0,
        costMicros: 0,
        limits: { maxSteps: 12, maxCostMicros: 500_000, timeoutMs: 600_000 },
        createdAt: Date.now(),
      } as never),
    );
    const usage = { inputTokens: 10_000, outputTokens: 400, cacheReadTokens: 8_000, cacheWriteTokens: 0 };
    const estimate = estimatedCostMicros(SONNET.rates, usage);
    await t.mutation(internal.agents.runtime.loop.recordTurn, { runId, transcript: "[]", text: "", toolCalls: [], ...usage, costMicros: costMicros(SONNET.rates, usage), estimatedMicros: estimate, provider: "anthropic", model: SONNET.model });
    await t.mutation(internal.agents.runtime.loop.recordTurn, { runId, transcript: "[]", text: "", toolCalls: [], inputTokens: 1_000, outputTokens: 100, costMicros: 3_000, provider: "mock", model: "mock" });
    const rows = await t.run((ctx) => ctx.db.query("aiUsage").collect());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ agent: "retention", task: "agent_run", feature: "agent_work", provider: "anthropic", model: SONNET.model, estimatedMicros: estimate, units: { inputTokens: 2_000, outputTokens: 400, cacheReadTokens: 8_000, cacheWriteTokens: 0 } });
    // 2,000 × $2 + 400 × $10 + 8,000 × $0.10 per million tokens.
    expect(estimate).toBe(4_000 + 4_000 + 800);
  });

  test("a turn on a model without a known rate is recorded with an unknown cost, never zero", { timeout: 30_000 }, async () => {
    const t = start();
    const { companyId } = await company(t, "user_cost_unknown", "Unknown Cost Cleaning");
    const runId = await t.run((ctx) =>
      ctx.db.insert("agentRuns", { companyId, agent: "sales", trigger: { kind: "event", name: "test" }, entityKey: "x", dedupKey: "dedup:unknown", goal: "g", status: "running", transcript: "[]", steps: 0, turns: 0, inputTokens: 0, outputTokens: 0, costMicros: 0, limits: { maxSteps: 12, maxCostMicros: 500_000, timeoutMs: 600_000 }, createdAt: Date.now() } as never),
    );
    await t.mutation(internal.agents.runtime.loop.recordTurn, { runId, transcript: "[]", text: "", toolCalls: [], inputTokens: 1_000, outputTokens: 100, costMicros: 0, estimatedMicros: null, provider: "openrouter", model: "openrouter:some/unknown-model" });
    const [row] = await t.run((ctx) => ctx.db.query("aiUsage").collect());
    expect(row).toMatchObject({ provider: "openrouter", model: "some/unknown-model", estimatedMicros: null });
  });
});
