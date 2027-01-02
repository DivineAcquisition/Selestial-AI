/**
 * @vitest-environment edge-runtime
 *
 * Selestial's own OpenAI account running out (lib/ai/account.ts): a refused request or the hourly one-word check opens
 * one staff incident and alerts staff once; a request that goes through closes it. OpenAI is stubbed.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { company, start, type T } from "../tests/harness";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { REGISTRY } from "./lib/ai/registry";
import { recordUsage } from "./lib/ai/usage";

const run = (t: T) => t.mutation(internal.operations.runCheck, { check: "provider_health" });
const incidents = (t: T) => t.run(async (ctx) => (await ctx.db.query("incidents").collect()).filter((row) => row.kind === "ai_account_exhausted"));
const alerts = (t: T) => t.run(async (ctx) => (await ctx.db.query("staffAlerts").collect()).length);
const signals = (t: T) => t.run(async (ctx) => (await ctx.db.query("opsSignals").collect()).filter((row) => row.kind === "ai_account"));
const image = (t: T, companyId: Id<"companies">, end: { outcome: "ok" | "error"; errorKind?: string }) =>
  t.run(async (ctx) => {
    await recordUsage(ctx, { companyId, feature: "image_generate", capability: "image_generate", model: REGISTRY.image_generate.primary, units: {}, ...end });
  });

let answer: () => Response = () => new Response("{}");
let asked = 0;
const empty = () => new Response(JSON.stringify({ error: { type: "insufficient_quota", code: "credit_balance_exhausted" } }), { status: 429 });
const pays = () => new Response(JSON.stringify({ data: [{ index: 0, embedding: Array(1536).fill(0) }], usage: { prompt_tokens: 1 } }), { status: 200 });

describe("the OpenAI account running out", () => {
  beforeEach(() => {
    process.env.OPENAI_API_KEY = "test";
    asked = 0;
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", async (url: string | URL) => {
      expect(String(url)).toBe("https://api.openai.com/v1/embeddings");
      asked += 1;
      return answer();
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    delete process.env.OPENAI_API_KEY;
    delete process.env.CONVEX_CLOUD_URL;
  });

  test("a customer's refused images alert staff once, and one that works closes it", async () => {
    const t = start();
    const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
    await image(t, companyId, { outcome: "error", errorKind: "rate_limited" });
    await run(t);
    expect(await incidents(t)).toEqual([]);

    await image(t, companyId, { outcome: "error", errorKind: "provider_account" });
    await image(t, companyId, { outcome: "error", errorKind: "provider_account" });
    await run(t);
    await run(t);
    const [open, ...more] = await incidents(t);
    expect(more).toEqual([]);
    expect(open).toMatchObject({ title: "OpenAI is out of credit or over a limit", severity: "high", state: "needs_staff", resolvedAt: 0 });
    // It is Selestial's own matter: no company is named or told.
    expect(open.companyId).toBeUndefined();
    expect(await alerts(t)).toBe(1);

    await image(t, companyId, { outcome: "ok" });
    await run(t);
    expect((await incidents(t))[0].resolvedAt).toBeGreaterThan(0);
    expect(await signals(t)).toHaveLength(1);
  });

  test("the hourly check finds it before a customer does, and clears it once credit is added", async () => {
    const t = start();
    answer = empty;
    await t.action(internal.providerHealth.probeAi, {});
    await run(t);
    expect(await incidents(t)).toMatchObject([{ resolvedAt: 0 }]);
    expect(asked).toBe(1);
    // Refused for another reason: that says nothing about the account, so it stays open.
    answer = () => new Response("{}", { status: 403 });
    await t.action(internal.providerHealth.probeAi, {});
    await run(t);
    expect(await incidents(t)).toMatchObject([{ resolvedAt: 0 }]);
    answer = pays;
    await t.action(internal.providerHealth.probeAi, {});
    await run(t);
    expect((await incidents(t))[0].resolvedAt).toBeGreaterThan(0);
  });

  test("a healthy account writes nothing down, and no test backend or missing key asks OpenAI", async () => {
    const t = start();
    answer = pays;
    await t.action(internal.providerHealth.probeAi, {});
    expect(asked).toBe(1);
    expect(await signals(t)).toEqual([]);
    process.env.CONVEX_CLOUD_URL = "https://some-test-backend.convex.cloud";
    await t.action(internal.providerHealth.probeAi, {});
    delete process.env.CONVEX_CLOUD_URL;
    delete process.env.OPENAI_API_KEY;
    await t.action(internal.providerHealth.probeAi, {});
    expect(asked).toBe(1);
  });
});
