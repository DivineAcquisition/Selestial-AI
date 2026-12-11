/**
 * @vitest-environment edge-runtime
 *
 * How agent runtime runs are funded (charging.ts, router.ts mayRun): production never runs agent work it cannot
 * meter; any other deployment runs it as test work and says so.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, NOW, start } from "../../tests/harness";
import { billing } from "../../tests/setupBilling";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { openRunCharge } from "./charging";
import { mayRun } from "./router";
import { detectorFor } from "../lib/operations/detectors";

const RUN = "k57run0000000000000000000000000" as Id<"agentRuns">;
const LIVE = "https://stoic-gazelle-731.convex.cloud";
const TEST = "https://juniper-test-123.convex.cloud";

async function world(card: string) {
  vi.stubEnv("BILLING_RATE_CARD", card);
  const t = start();
  const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
  billing.seed(companyId, { plan: "operate" });
  await t.action(internal.billing.syncCompany, { companyId });
  return { t, companyId };
}

describe("funding for agent runtime runs", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("is paid when the card prices agent_run, in production too", async () => {
    vi.stubEnv("CONVEX_CLOUD_URL", LIVE);
    const { t, companyId } = await world("2026-12r");
    const charge = await t.run((ctx) => openRunCharge(ctx, { runId: RUN, companyId, agent: "dispatch" }));
    expect(charge).toMatchObject({ ok: true, funding: "paid", credits: 1 });
    expect(await t.run((ctx) => mayRun(ctx, companyId, "dispatch"))).toEqual({ ok: true, checked: "billing" });
  });

  it("runs unpriced work as test work on a deployment that is not production", async () => {
    vi.stubEnv("CONVEX_CLOUD_URL", TEST);
    const { t, companyId } = await world("2026-11");
    const charge = await t.run((ctx) => openRunCharge(ctx, { runId: RUN, companyId, agent: "dispatch" }));
    expect(charge).toMatchObject({ ok: true, funding: "test", executionId: null });
    expect(charge.ok && charge.funding === "test" ? charge.why : "").toMatch(/^Test work/);
    expect(await t.run((ctx) => mayRun(ctx, companyId, "dispatch"))).toMatchObject({ ok: true, checked: "billing" });
  });

  it("blocks unpriced work in production, at the charge and again before every model call", async () => {
    vi.stubEnv("CONVEX_CLOUD_URL", LIVE);
    const { t, companyId } = await world("2026-11");
    const charge = await t.run((ctx) => openRunCharge(ctx, { runId: RUN, companyId, agent: "dispatch" }));
    expect(charge).toMatchObject({ ok: false, funding: "blocked", block: "not_approved" });
    const may = await t.run((ctx) => mayRun(ctx, companyId, "dispatch"));
    expect(may.ok).toBe(false);
    expect(may.ok ? "" : may.why).toMatch(/^Agent work is paused/);
  });

  it("blocks production work when billing is not connected or no balance is on file", async () => {
    vi.stubEnv("CONVEX_CLOUD_URL", LIVE);
    const { t, companyId } = await world("2026-12r");
    // A company billing has never synced: no balance on file.
    const fresh = await company(t, "owner-b", "Beta Cleaning");
    await t.run(async (ctx) => ctx.db.patch(fresh.companyId, { plan: "operate" }));
    const unsynced = await t.run((ctx) => mayRun(ctx, fresh.companyId, "dispatch"));
    expect(unsynced.ok).toBe(false);
    vi.stubEnv("AUTUMN_SECRET_KEY", "");
    const off = await t.run((ctx) => mayRun(ctx, companyId, "dispatch"));
    expect(off).toMatchObject({ ok: false, why: "Agent work is paused: billing is not connected, so it can't be metered." });
    // The same deployment state elsewhere is test work, said as such.
    vi.stubEnv("CONVEX_CLOUD_URL", TEST);
    expect(await t.run((ctx) => mayRun(ctx, companyId, "dispatch"))).toMatchObject({ ok: true, checked: "unchecked" });
  });
});

describe("the production alert for unmetered agent work", () => {
  afterEach(() => vi.unstubAllEnvs());

  async function seedRun(t: ReturnType<typeof start>, companyId: Id<"companies">, fields: { executionId?: Id<"aiExecutions">; turns: number }) {
    return t.run((ctx) =>
      ctx.db.insert("agentRuns", {
        companyId,
        agent: "dispatch",
        trigger: { kind: "event", name: "job.created" },
        entityKey: "jobs:1",
        dedupKey: `d:${fields.turns}:${fields.executionId ?? "none"}`,
        goal: "Cover the visit",
        status: "done",
        transcript: "[]",
        steps: fields.turns,
        turns: fields.turns,
        inputTokens: 0,
        outputTokens: 0,
        costMicros: 1200,
        limits: { maxSteps: 8, maxCostMicros: 150_000, timeoutMs: 300_000 },
        createdAt: NOW - 60_000,
        startedAt: NOW - 60_000,
        heartbeatAt: NOW - 30_000,
        chargeOpenedAt: NOW - 60_000,
        ...(fields.executionId ? { executionId: fields.executionId } : {}),
      }),
    );
  }

  it("raises one incident per company for a production run that called a model with no charge, and none elsewhere", async () => {
    const t = start();
    const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const unmetered = await seedRun(t, companyId, { turns: 2 });
    await seedRun(t, companyId, { turns: 0 });
    const detector = detectorFor("ai_billing");

    vi.stubEnv("CONVEX_CLOUD_URL", TEST);
    expect((await t.run((ctx) => detector.scan(ctx, NOW))).filter((row) => row.table === "agentRuns")).toEqual([]);

    vi.stubEnv("CONVEX_CLOUD_URL", LIVE);
    const found = (await t.run((ctx) => detector.scan(ctx, NOW))).filter((row) => row.table === "agentRuns");
    expect(found).toEqual([{ table: "agentRuns", id: unmetered }]);
    const finding = await t.run(async (ctx) => {
      const row = await detector.evaluate(ctx, found[0]!, NOW);
      return row ? { kind: row.kind, key: row.key, severity: row.severity, companyId: row.companyId } : null;
    });
    expect(finding).toMatchObject({ kind: "agent_run_unmetered", key: `agent_run_unmetered:${companyId}`, severity: "high", companyId });
  });
});
