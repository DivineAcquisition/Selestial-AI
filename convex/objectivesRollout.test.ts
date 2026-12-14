/**
 * @vitest-environment edge-runtime
 *
 * Objectives phase 7: cost control and health for rollout. A company's objectives start at most a capped number of
 * agent runs in any 24 hours, across every objective, on top of each step's own budget; checking progress carries on
 * regardless. Staff see what's running, runs against the cap, and checks running late. Nothing here calls a model.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { NOW, person, staffWith, type T } from "../tests/harness";
import { request, setup } from "../tests/objectivesHarness";
import { api, internal } from "./_generated/api";
import { DAILY_RUN_CAP, dailyRunCap } from "./lib/objectives/engine";

const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

describe("Objectives rollout: cost control and health", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.OBJECTIVES_DAILY_RUN_CAP;
  });

  it("reads the daily cap from the deployment, within bounds", () => {
    expect(dailyRunCap({})).toBe(DAILY_RUN_CAP);
    expect(dailyRunCap({ OBJECTIVES_DAILY_RUN_CAP: "10" })).toBe(10);
    expect(dailyRunCap({ OBJECTIVES_DAILY_RUN_CAP: "0" })).toBe(DAILY_RUN_CAP);
    expect(dailyRunCap({ OBJECTIVES_DAILY_RUN_CAP: "100000" })).toBe(DAILY_RUN_CAP);
    expect(dailyRunCap({ OBJECTIVES_DAILY_RUN_CAP: "lots" })).toBe(DAILY_RUN_CAP);
  });

  it("stops starting agent runs at the company's daily cap, says so once, and keeps checking progress", async () => {
    process.env.OBJECTIVES_DAILY_RUN_CAP = "2";
    const s = await setup();
    const { objectiveId } = await s.as.mutation(api.objectives.saveDraft, { companyId: s.companyId, request: request(s.needId, { target: 2 }), requestKey: "cap-1" });
    // Two runs already started by objectives today (one each, as the activity log records them).
    await s.t.run(async (ctx) => {
      for (const at of [NOW - 3 * 60 * 60 * 1000, NOW - 60 * 60 * 1000]) {
        await ctx.db.insert("objectiveEvents", { companyId: s.companyId, objectiveId, at, actor: { kind: "agent", agent: "recruiter" }, type: "dispatched", words: "Recruiter picked up the next round of work.", dedupKey: `old:${at}` });
      }
    });
    await s.as.mutation(api.objectives.start, { companyId: s.companyId, objectiveId, revision: 1 });
    await settle(s.t);
    await s.t.mutation(internal.objectives.evaluateNow, { objectiveId, reason: "test" });
    const runs = await s.t.run((ctx) => ctx.db.query("agentRuns").collect());
    expect(runs.filter((run) => run.objective?.objectiveId === objectiveId)).toHaveLength(0);
    const view = await s.as.query(api.objectives.detail, { companyId: s.companyId, objectiveId });
    expect(view.activity.filter((row) => row.type === "daily_cap")).toHaveLength(1);
    expect(view.activity.find((row) => row.type === "daily_cap")!.words).toMatch(/started 2 agent runs in the last 24 hours/);
    // Progress was still read.
    expect(view.measuredAt).toBeDefined();

    // A day later there's room again: the next round starts.
    vi.setSystemTime(NOW + 25 * 60 * 60 * 1000);
    await s.t.mutation(internal.objectives.evaluateNow, { objectiveId, reason: "test" });
    const after = await s.t.run((ctx) => ctx.db.query("agentRuns").collect());
    expect(after.filter((run) => run.objective?.objectiveId === objectiveId)).toHaveLength(1);
  });

  it("shows staff what's running, runs against the cap and checks running late", async () => {
    const s = await setup();
    const admin = person("staff-ada");
    await staffWith(s.t, admin, []);
    const staffAs = s.t.withIdentity(admin);
    const { objectiveId } = await s.as.mutation(api.objectives.saveDraft, { companyId: s.companyId, request: request(s.needId, { target: 2 }), requestKey: "health-1" });
    await s.as.mutation(api.objectives.start, { companyId: s.companyId, objectiveId, revision: 1 });
    await settle(s.t);
    let status = await staffAs.query(api.objectives.staffStatus, { companyId: s.companyId });
    expect(status).toMatchObject({ active: 1, health: { byKind: [{ kind: "recruiter.ready_cleaners", count: 1 }], dailyCap: DAILY_RUN_CAP, lateChecks: 0, pausedCount: 0 } });
    expect(status.health.runsToday).toBe(1);
    // The sweep falling behind shows as a late check.
    await s.t.run((ctx) => ctx.db.patch(objectiveId, { nextCheckAt: Date.now() - 2 * 60 * 60 * 1000 }));
    status = await staffAs.query(api.objectives.staffStatus, { companyId: s.companyId });
    expect(status.health.lateChecks).toBe(1);
  });
});
