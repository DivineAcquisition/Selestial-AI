/**
 * @vitest-environment edge-runtime
 *
 * One company's trouble stays its own (docs/reliability/44-stress-pass.md). Undecided approvals of every company expire in
 * one scheduled run: a proposal whose follow-through fails must not keep all the others waiting for good.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, dispatchCleaner, dispatchJob, dispatchPlace, HOUR, NOW, start } from "../tests/harness";
import { api, internal } from "./_generated/api";

const broken = vi.hoisted(() => ({ companyId: null as string | null }));
// What follows an expired Dispatch proposal, failing for one company: a record it needs is not as it should be.
vi.mock("./lib/dispatch/workflow", async (original) => {
  const real = await original<typeof import("./lib/dispatch/workflow")>();
  return { ...real, afterExpiry: async (...args: Parameters<typeof real.afterExpiry>) => { if (args[1].companyId === broken.companyId) throw new Error("A record this needs is missing."); return real.afterExpiry(...args); } };
});

describe("approvals nobody decided in time", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
    broken.companyId = null;
  });

  it("expire for every other company when one company's can't be finished", { timeout: 60_000 }, async () => {
    const t = start();
    const made = [];
    for (const [owner, name] of [["owner-a", "Alpha Cleaning"], ["owner-b", "Bravo Cleaning"], ["owner-c", "Charlie Cleaning"]] as const) {
      const { as, companyId } = await company(t, owner, name);
      const place = await dispatchPlace(as, companyId);
      await dispatchCleaner(as, companyId, "Rosa");
      await dispatchJob(as, companyId, place, {});
      expect(await as.query(api.approvals.list, { companyId })).toHaveLength(1);
      made.push({ as, companyId });
    }
    broken.companyId = made[0]!.companyId;
    vi.setSystemTime(NOW + 48 * HOUR);
    await t.mutation(internal.approvals.expireDue, {});
    const left = async () => t.run(async (ctx) => (await ctx.db.query("approvals").collect()).filter((row) => row.status === "pending").map((row) => row.companyId));
    expect(await left()).toEqual([made[0]!.companyId]);
    // Its own failure is not swallowed: it is tried in a step of its own, where the failure is recorded for staff.
    vi.advanceTimersByTime(1);
    await t.finishInProgressScheduledFunctions().catch(() => undefined);
    const steps = await t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((row) => row.name === "approvals:expireOne"));
    expect(steps.map((row) => row.state.kind)).toEqual(["failed"]);
    // Once what it needs is right again, the next run finishes it.
    broken.companyId = null;
    await t.mutation(internal.approvals.expireDue, {});
    expect(await left()).toEqual([]);
  });
});
