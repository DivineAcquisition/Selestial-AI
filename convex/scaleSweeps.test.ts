/**
 * @vitest-environment edge-runtime
 *
 * Sweeps that run for every company reach every company, however many there are (platform review P5-001,
 * P5-002). Retention's reconcile used to stop at the first 500 companies; the Business Profile sweep at the first
 * 2,000 resource rows across all companies. Past the cap, work was silently skipped.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { start } from "../tests/harness";
import { internal } from "./_generated/api";

describe("company-wide sweeps", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  it("queues Retention's reconcile for every company, past the first 500, once per window", async () => {
    const t = start();
    await t.run(async (ctx) => {
      for (let i = 0; i < 520; i += 1) await ctx.db.insert("companies", { name: `Company ${i}`, timezone: "America/Chicago", pausedAgents: i === 7 ? ["retention"] : [], createdBy: `user-${i}`, createdAt: 0 } as never);
    });
    await t.mutation(internal.retentionWork.sweep, {});
    // Only the sweep's own later pages: the reconcile runs themselves are not carried out here.
    for (let i = 0; i < 5; i += 1) {
      const pending = await t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((row) => row.name === "retentionWork:sweep" && row.state.kind === "pending"));
      if (!pending.length) break;
      for (const job of pending) await t.mutation(internal.retentionWork.sweep, job.args[0] as never);
      await t.run(async (ctx) => {
        for (const job of pending) await ctx.scheduler.cancel(job._id);
      });
    }
    const runs = await t.run(async (ctx) => (await ctx.db.query("retentionRuns").collect()).filter((row) => row.kind === "reconcile"));
    // 519: everyone but the company that paused Retention, each once.
    expect(new Set(runs.map((row) => row.companyId)).size).toBe(519);
    expect(runs).toHaveLength(519);
  });
});
