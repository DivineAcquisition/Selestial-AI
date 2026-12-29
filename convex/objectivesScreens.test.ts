/**
 * @vitest-environment edge-runtime
 *
 * The answers Objectives' screens read, built through the real backend (convex-test): a Recruiter-plan company with
 * an open House Cleaner role asks for two weekday cleaners ready within 21 days, reviews the draft, starts it, and a
 * cleaner a person marks ready is counted. The test checks what the screens' queries return; with
 * OBJECTIVES_SCREENS_OUT set it also writes those answers to that file, which the browser checks
 * (tests/objectives/run.mjs) render.
 */
import { writeFileSync } from "node:fs";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { NOW } from "../tests/harness";
import { cleaner, request, setup } from "../tests/objectivesHarness";
import { api, internal } from "./_generated/api";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

describe("Objectives' screens", () => {
  it("read a real draft, a started objective with a counted cleaner, and claim nothing else", async () => {
    const s = await setup();
    const args = { companyId: s.companyId };
    await cleaner(s, "Rosa Alvarez", { ready: true });
    await cleaner(s, "Maria Lopez", { ready: false });
    const { objectiveId } = await s.as.mutation(api.objectives.saveDraft, { ...args, request: request(s.needId, { target: 2, request: "Get two weekday cleaners ready in Baltimore within 21 days" }) });

    const draft = {
      "objectives:status": await s.as.query(api.objectives.status, args),
      "objectives:starters": await s.as.query(api.objectives.starters, args),
      "objectives:list": await s.as.query(api.objectives.list, { ...args, limit: 20 }),
      "objectives:plan": await s.as.query(api.objectives.plan, { ...args, objectiveId }),
    };
    expect(draft["objectives:plan"]).toMatchObject({ result: { ok: true, card: { canStart: true } } });

    await s.as.mutation(api.objectives.start, { ...args, objectiveId, revision: 1 });
    await s.t.mutation(internal.objectives.evaluateNow, { objectiveId, reason: "test" });
    // An hour later a person marks Maria ready; she is counted against the starting point, Rosa is not.
    await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
    await s.t.run(async (ctx) => {
      const maria = (await ctx.db.query("cleaners").collect()).find((row) => row.name === "Maria Lopez")!;
      await ctx.db.patch(maria._id, { status: "ready", statusChangedAt: Date.now() });
    });
    await s.t.mutation(internal.objectives.evaluateNow, { objectiveId, reason: "test" });
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000);

    const detail = await s.as.query(api.objectives.detail, { ...args, objectiveId });
    expect(detail).toMatchObject({ state: "active", actual: 1, target: 2 });
    expect(detail.evidence.filter((row) => row.active && row.role === "counted").map((row) => row.words)).toEqual([expect.stringContaining("Maria")]);
    const started = {
      "objectives:status": await s.as.query(api.objectives.status, args),
      "objectives:starters": await s.as.query(api.objectives.starters, args),
      "objectives:list": await s.as.query(api.objectives.list, { ...args, limit: 20 }),
      "objectives:plan": await s.as.query(api.objectives.plan, { ...args, objectiveId }),
      "objectives:detail": detail,
      // Nothing was asked between agents about it, so the page shows no section for that.
      "agentCollab:forRecord": await s.as.query(api.agentCollab.forRecord, { ...args, table: "objectives", id: objectiveId }),
    };
    expect(started["objectives:list"].map((row) => row.id)).toEqual([objectiveId]);

    const out = process.env.OBJECTIVES_SCREENS_OUT;
    if (out) writeFileSync(out, `${JSON.stringify({ now: Date.now(), objectiveId, draft, started }, null, 2)}\n`);
  });
});
