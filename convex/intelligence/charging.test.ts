/**
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, NOW, start, type T } from "../../tests/harness";
import { billing } from "../../tests/setupBilling";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { rateCard } from "../lib/billing/rateCards";
import { chargeKey, openRunCharge, reserveRunCharge, settleRunCharge } from "./charging";

const RUN = "k57run0000000000000000000000000" as Id<"agentRuns">;
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

async function world(plan: "operate" | "recruiter" | null = "operate") {
  const t = start();
  const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
  billing.seed(companyId, { plan });
  await t.action(internal.billing.syncCompany, { companyId });
  return { t, companyId };
}

describe("credits for agent runtime runs", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it("prices a run at the card's agent_run rate, holds it, and charges it once when the run finishes", async () => {
    const { t, companyId } = await world();
    const charge = await t.run((ctx) => openRunCharge(ctx, { runId: RUN, companyId, agent: "recruiter" }));
    expect(charge).toMatchObject({ ok: true, credits: 1, unchecked: false });
    const executionId = charge.ok && charge.executionId ? charge.executionId : null;
    expect(executionId).not.toBeNull();

    // Asking again for the same run opens nothing new.
    const again = await t.run((ctx) => openRunCharge(ctx, { runId: RUN, companyId, agent: "recruiter" }));
    expect(again).toMatchObject({ ok: true, executionId });

    expect(await t.action(internal.billing.reserve, { executionId: executionId! })).toBe(true);
    await t.run((ctx) => settleRunCharge(ctx, executionId, "done"));
    await t.run((ctx) => settleRunCharge(ctx, executionId, "done"));
    await settle(t);
    const row = await t.run((ctx) => ctx.db.get(executionId!));
    expect(row).toMatchObject({ key: chargeKey(RUN), task: "agent_run", agent: "recruiter", autonomous: true, origin: "automatic", state: "completed", charged: 1, source: { table: "agentRuns", id: RUN } });
  });

  it("charges nothing for a run that fails or is stopped", async () => {
    const { t, companyId } = await world();
    for (const [i, end] of (["failed", "stopped"] as const).entries()) {
      const runId = `${RUN.slice(0, -1)}${i}` as Id<"agentRuns">;
      const charge = await t.run((ctx) => openRunCharge(ctx, { runId, companyId, agent: "dispatch" }));
      const executionId = charge.ok ? charge.executionId : null;
      expect(await t.action(internal.billing.reserve, { executionId: executionId! })).toBe(true);
      await t.run((ctx) => settleRunCharge(ctx, executionId, end));
      await settle(t);
      expect(await t.run((ctx) => ctx.db.get(executionId!))).toMatchObject({ state: end === "stopped" ? "canceled" : "failed", charged: 0 });
    }
  });

  it("runs uncharged and marked unchecked only when billing isn't connected; any other refusal stops the run", async () => {
    const { t, companyId } = await world();
    delete process.env.AUTUMN_SECRET_KEY;
    const unchecked = await t.run((ctx) => openRunCharge(ctx, { runId: RUN, companyId, agent: "recruiter" }));
    expect(unchecked).toMatchObject({ ok: true, executionId: null, unchecked: true });
    expect(await reserveRunCharge({} as never, unchecked)).toEqual({ ok: true });
    await t.run((ctx) => settleRunCharge(ctx, null, "done"));
    expect(await t.run((ctx) => ctx.db.query("aiExecutions").collect())).toHaveLength(0);

    process.env.AUTUMN_SECRET_KEY = "am_sk_test_fake_key_for_tests";
    process.env.BILLING_RATE_CARD = "2026-12k";
    const unpriced = await t.run((ctx) => openRunCharge(ctx, { runId: RUN, companyId, agent: "recruiter" }));
    expect(unpriced).toMatchObject({ ok: false, block: "not_approved" });
    expect(await reserveRunCharge({} as never, unpriced)).toMatchObject({ ok: false, block: "not_approved" });
  });

  it("keeps every approved card's rates and adds the agent run only on 2026-12r", () => {
    const k = rateCard("2026-12k")!;
    const r = rateCard("2026-12r")!;
    expect(r.fixture).toBe(false);
    expect(r.rates.agent_run).toBe(1);
    expect(k.rates.agent_run).toBeNull();
    expect({ ...r.rates, agent_run: null }).toEqual(k.rates);
    // The proposed Prospector card carries every 2026-12r rate, so approving it keeps agent runs charged.
    const p = rateCard("2026-12p")!;
    for (const [task, rate] of Object.entries(r.rates)) {
      if (rate !== null) expect(p.rates[task as keyof typeof p.rates]).toBe(rate);
    }
  });
});
