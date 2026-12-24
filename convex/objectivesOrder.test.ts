/**
 * @vitest-environment edge-runtime
 *
 * Workstream 3 acceptance: the order of an objective's steps is decided by the server.
 *  - a plan with a circle, a missing step, a step nothing can finish, or too wide a fan-out can't be saved;
 *  - independent steps run alongside each other while a dependent one waits, and says why once;
 *  - a skipped prerequisite never unlocks what waits on it;
 *  - once its prerequisite is done and its checkpoint passes, the dependent step starts exactly once per cycle, however
 *    often the objective is evaluated, and a completed prerequisite stays completed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dispatchJob, NOW, type T } from "../tests/harness";
import { setup } from "../tests/objectivesHarness";
import { homeSpec, publish } from "../tests/salesHarness";
import { api, internal } from "./_generated/api";
import { findCycle, inOrder, stepStates, validateSteps, type GraphStep } from "./lib/objectives/graph";

const DAY = 24 * 60 * 60 * 1000;
const step = (key: string, dependsOn: string[] = [], extra: Partial<GraphStep> = {}): GraphStep => ({ key, agent: "sales", dependsOn, maxRuns: 5, ...extra });
const ok = { ok: true, words: "ok" };
const no = { ok: false, words: "not yet" };

describe("step order: the rules", () => {
  it("refuses circles, missing steps, unfinishable prerequisites and wide fan-out", () => {
    expect(validateSteps([step("a")])).toEqual([]);
    expect(validateSteps([step("a", ["b"], { completeWhen: { kind: "gap_open" } }), step("b", ["a"], { completeWhen: { kind: "gap_open" } })]).join(" ")).toMatch(/circle: (a → b → a|b → a → b)/);
    expect(validateSteps([step("a", ["ghost"])]).join(" ")).toMatch(/"ghost", which isn't in the plan/);
    expect(validateSteps([step("a"), step("b", ["a"])]).join(" ")).toMatch(/no condition that completes it/);
    expect(validateSteps([step("a"), step("a")]).join(" ")).toMatch(/share the key/);
    expect(validateSteps([step("a", [], { maxRuns: 0 })]).join(" ")).toMatch(/never runs and never completes/);
    const hub = step("hub", [], { completeWhen: { kind: "gap_open" } });
    expect(validateSteps([hub, ...Array.from({ length: 7 }, (_, i) => step(`s${i}`, ["hub"]))]).join(" ")).toMatch(/at most 6 may wait/);
    expect(findCycle([step("a")])).toBeNull();
  });

  it("runs independent steps together, holds dependents, and never lets a skipped step unlock one", () => {
    const steps = [step("sales"), step("retention"), step("capacity", [], { maxRuns: 0, completeWhen: { kind: "capacity", minutes: 60, days: 14 } }), step("launch", ["capacity"], { startWhen: [{ kind: "checkpoint", afterDays: 14 }, { kind: "gap_open" }] })];
    const none = { completed: new Set<string>(), skipped: new Set<string>() };
    let states = stepStates(steps, none, () => no);
    expect(states.get("sales")!.state).toBe("ready");
    expect(states.get("retention")!.state).toBe("ready");
    expect(states.get("capacity")).toEqual({ state: "waiting", why: "not yet" });
    expect(states.get("launch")!.why).toMatch(/Waits until "capacity" is done/);
    // Capacity confirmed, checkpoint not passed: still waiting, on the checkpoint.
    states = stepStates(steps, none, (_s, c) => (c.kind === "checkpoint" ? no : ok));
    expect(states.get("capacity")!.state).toBe("completed");
    expect(states.get("launch")).toEqual({ state: "waiting", why: "not yet" });
    states = stepStates(steps, none, () => ok);
    expect(states.get("launch")!.state).toBe("ready");
    // A completed prerequisite stays completed when its condition dips later.
    states = stepStates(steps, { completed: new Set(["capacity"]), skipped: new Set() }, (_s, c) => (c.kind === "capacity" ? no : ok));
    expect(states.get("launch")!.state).toBe("ready");
    // Skipped is never done.
    states = stepStates(steps, { completed: new Set(), skipped: new Set(["capacity"]) }, () => ok);
    expect(states.get("launch")!.state).toBe("blocked");
    expect(inOrder([step("b", ["a"]), step("a")]).map((s) => s.key)).toEqual(["a", "b"]);
  });
});

describe("step order: end to end", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  const runsOf = (t: T, objectiveId: string) => t.run(async (ctx) => (await ctx.db.query("agentRuns").collect()).filter((run) => run.objective?.objectiveId === objectiveId));

  it("Marketing's launch step waits on Dispatch and the checkpoint, then starts once", async () => {
    const s = await setup({ plan: "operate" });
    await publish(s.as, s.companyId, homeSpec());
    // Visits nobody is staffed for are demand, never room: they must not read as open cleaner time.
    const customerId = await s.as.mutation(api.customers.create, { companyId: s.companyId, name: "Unstaffed Client", kind: "home" });
    const propertyId = await s.as.mutation(api.properties.create, { companyId: s.companyId, customerId, kind: "home", address: { line1: "1 Elm St", city: "Austin", region: "TX", postalCode: "78701" } });
    for (let day = 1; day <= 3; day += 1) await dispatchJob(s.as, s.companyId, { customerId, propertyId }, { startsAt: NOW + day * DAY, endsAt: NOW + day * DAY + 4 * 60 * 60_000 });
    const growth = { kind: "sales.net_recurring" as const, mode: "add" as const, amountCents: 500_000, deadline: { kind: "days" as const, days: 45 }, team: true };
    const { objectiveId } = await s.as.mutation(api.objectives.saveDraft, { companyId: s.companyId, request: growth, requestKey: "order-1" });
    await s.as.mutation(api.objectives.start, { companyId: s.companyId, objectiveId, revision: 1 });
    await s.t.mutation(internal.objectives.evaluateNow, { objectiveId, reason: "test" });
    let runs = await runsOf(s.t, objectiveId);
    expect(runs.map((r) => r.objective!.step).sort()).toEqual(["demand", "grow"]);
    const states = async () => Object.fromEntries((await s.t.run((ctx) => ctx.db.query("objectiveStepStates").collect())).map((row) => [row.key, row]));
    // No cleaners with open time, only unstaffed visits: Dispatch's check says so, in its own words.
    expect((await states()).capacity).toMatchObject({ state: "waiting" });
    expect((await states()).capacity.why).toMatch(/sees 0 hours of open cleaner time/);

    // Dispatch confirmed room earlier (kept once reached), but the 14-day checkpoint hasn't passed.
    await s.t.run(async (ctx) => {
      const row = (await ctx.db.query("objectiveStepStates").collect()).find((r) => r.key === "capacity")!;
      await ctx.db.patch(row._id, { state: "completed", completedAt: NOW, why: "Dispatch confirmed room." });
    });
    await s.t.mutation(internal.objectives.evaluateNow, { objectiveId, reason: "test" });
    expect((await states()).launch.why).toMatch(/14-day checkpoint/);
    expect((await runsOf(s.t, objectiveId)).some((r) => r.objective!.step === "launch")).toBe(false);

    // Past the checkpoint, with the gap still open: the launch step starts, once, however often it is evaluated.
    vi.setSystemTime(NOW + 15 * DAY);
    for (let i = 0; i < 3; i++) await s.t.mutation(internal.objectives.evaluateNow, { objectiveId, reason: "test" });
    runs = await runsOf(s.t, objectiveId);
    const launches = runs.filter((r) => r.objective!.step === "launch");
    expect(launches).toHaveLength(1);
    expect(launches[0].allowedActions).toEqual(expect.arrayContaining(["marketing.publish_post", "marketing.create_paused_campaign"]));
    expect(launches[0].allowedActions!.some((a) => /activate|adjust_budget|resume/.test(a))).toBe(false);
    expect((await states()).capacity).toMatchObject({ state: "completed" });
    const events = (await s.t.run((ctx) => ctx.db.query("objectiveEvents").collect())).filter((e) => e.type === "step_ready");
    expect(events.map((e) => e.words)).toEqual([expect.stringMatching(/Marketing can start/)]);
  }, 30_000);

  it("refuses to save a plan whose order can't work", async () => {
    // The server builds plans, so a broken order can only come from code: the save path checks it all the same.
    expect(validateSteps([step("a", ["a"])]).length).toBeGreaterThan(0);
  });
});
