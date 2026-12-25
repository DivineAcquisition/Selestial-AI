/**
 * @vitest-environment edge-runtime
 *
 * Objectives phase 6: the team working together. A growth plan brings in Retention and Marketing only where the
 * records call for them, measured once from the recurring plans. A duplicate objective is refused and a tension is
 * said plainly. An objective behind its pace gets one concrete suggested change that is never applied until a person
 * confirms it. "Why is it here?" changes nothing. "Pause until Monday" resumes by itself. Nothing here calls a model
 * or sends anything.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dispatchCleaner, NOW, type T } from "../tests/harness";
import { cleaner, request, setup } from "../tests/objectivesHarness";
import { homeSpec, publish } from "../tests/salesHarness";
import { api, internal } from "./_generated/api";
import { duplicates } from "./lib/objectives/conflicts";
import { explainWhy, recommend } from "./lib/objectives/reassess";

const DAY = 24 * 60 * 60 * 1000;
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const count = (value: number) => String(value);

describe("Reassessment and explanations: the rules", () => {
  const base = { kind: "recruiter.ready_cleaners", type: "target" as const, health: "behind", actual: 1, target: 4, startedAt: NOW, deadlineAt: NOW + 21 * DAY, now: NOW + 15 * DAY, timezone: "America/Chicago", amount: count };

  it("suggests the date the pace so far reaches, and nothing when it's on pace", () => {
    const behind = recommend(base);
    expect(behind?.change?.deadline?.kind).toBe("date");
    // One in fifteen days: three more take about forty-five, so around day sixty.
    const date = Date.parse(`${behind!.change!.deadline!.date}T12:00:00Z`);
    expect(Math.round((date - NOW) / DAY)).toBeGreaterThanOrEqual(59);
    expect(Math.round((date - NOW) / DAY)).toBeLessThanOrEqual(61);
    expect(recommend({ ...base, health: "on_track" })).toBeNull();
    expect(recommend({ ...base, type: "standard" })).toBeNull();
    // Too slow to reach within a year: said, with nothing to apply.
    expect(recommend({ ...base, actual: 0.01, target: 400 })).toMatchObject({ change: null });
  });

  it("offers discounts inside the rules only for Sales with nothing counted, and never widens anything else", () => {
    expect(recommend({ ...base, kind: "sales.net_recurring", actual: 0, allowDiscounts: false })).toMatchObject({ change: { allowDiscounts: true } });
    expect(recommend({ ...base, kind: "sales.net_recurring", actual: 0, allowDiscounts: true })).toMatchObject({ change: null });
    expect(recommend({ ...base, actual: 0 })).toMatchObject({ change: null });
  });

  it("explains where it stands in plain lines", () => {
    expect(explainWhy({ ...base, state: "draft", recent: [] })).toEqual(["It hasn't started: nothing runs until someone reviews the plan and presses Start."]);
    const lines = explainWhy({ ...base, state: "active", blocker: "Approve the offer to Ana.", recent: [{ type: "missed", words: "Visit Mon wasn't covered." }, { type: "milestone", words: "x" }], recommendation: "Move the date." });
    expect(lines).toEqual([
      "71% of the time has passed and 1 of 4 is verified (25%).",
      "That's behind an even pace to the date.",
      "Waiting on a person: Approve the offer to Ana.",
      "Recently: Visit Mon wasn't covered.",
      "Suggested: Move the date.",
    ]);
    expect(explainWhy({ ...base, type: "standard", state: "active", health: "behind", actual: 60, target: 90, standing: { counted: 3, eligible: 5, excluded: 1, exceptions: 1 }, recent: [] })[0]).toBe("The level is 60% against a 90% standard, from 3 of 5 checks met in the window (1 left out, with why).");
  });

  it("treats hiring objectives as duplicates only when they share a role or a ZIP code", () => {
    expect(duplicates({ kind: "recruiter.ready_cleaners", zips: ["21201"] }, { kind: "recruiter.ready_cleaners", zips: ["21202", "21201"] })).toBe(true);
    expect(duplicates({ kind: "recruiter.ready_cleaners", zips: ["21201"] }, { kind: "recruiter.ready_cleaners", zips: ["90210"] })).toBe(false);
    expect(duplicates({ kind: "dispatch.coverage" }, { kind: "dispatch.coverage" })).toBe(true);
    expect(duplicates({ kind: "dispatch.coverage" }, { kind: "care.first_response" })).toBe(false);
  });
});

describe("The team working together: end to end", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  type S = Awaited<ReturnType<typeof setup>>;

  async function recurringCustomer(s: S, key: string, name: string) {
    const customerId = await s.as.mutation(api.customers.create, { companyId: s.companyId, name, kind: "home", email: `${name.split(" ")[0].toLowerCase()}@example.com` });
    const propertyId = await s.as.mutation(api.properties.create, { companyId: s.companyId, customerId, kind: "home", address: { line1: "12 Elm St", city: "Austin", region: "TX", postalCode: "78701" } });
    const draftId = await s.as.mutation(api.sales.startDraft, { companyId: s.companyId, mode: "booking", customerId, propertyId, bookingKind: "recurring" });
    const { revision } = await s.as.mutation(api.sales.saveDraft, {
      companyId: s.companyId,
      draftId,
      revision: 0,
      body: { service: { key, input: { bedrooms: 3, bathrooms: 2 } }, schedule: { date: "2027-03-02", arrivalMinute: 9 * 60, windowMinutes: 60 }, payment: { policy: "after_service" }, recurring: { cadence: { kind: "every_2_weeks", weekday: 2 }, billing: "per_visit" } },
    });
    const { bookingId } = await s.as.mutation(api.bookings.request, { companyId: s.companyId, draftId, revision, sendLinks: false });
    await s.as.mutation(api.bookings.confirmNow, { companyId: s.companyId, bookingId });
    await settle(s.t);
  }

  it("a growth plan brings in Retention and Marketing where the records call for them, and measures once", async () => {
    const s = await setup({ plan: "operate" });
    const key = await publish(s.as, s.companyId, homeSpec());
    await dispatchCleaner(s.as, s.companyId, "Ana", { shareBps: null });
    await dispatchCleaner(s.as, s.companyId, "Bo", { shareBps: null });
    await recurringCustomer(s, key, "Dana Whitfield");

    const growth = { kind: "sales.net_recurring" as const, mode: "add" as const, amountCents: 300_000, deadline: { kind: "days" as const, days: 90 }, team: true };
    const preview = await s.as.query(api.objectives.preview, { companyId: s.companyId, request: growth });
    expect(preview.ok).toBe(true);
    if (!preview.ok) throw new Error("no plan");
    expect(preview.card.steps.map((step) => step.key)).toEqual(["grow", "protect", "demand", "capacity", "launch"]);
    // Marketing prepares now; what it may carry out waits on Dispatch's room check, a checkpoint and an open gap.
    const launch = preview.card.steps.find((step) => step.key === "launch")!;
    expect(launch).toMatchObject({ agent: "marketing", dependsOn: ["capacity"], startWhen: [{ kind: "checkpoint", afterDays: 14 }, { kind: "gap_open" }] });
    expect(launch.allowedActions.some((action) => /activate|resume|adjust_budget/.test(action))).toBe(false);
    expect(preview.card.steps.find((step) => step.key === "capacity")).toMatchObject({ agent: "dispatch", maxRuns: 0, completeWhen: { kind: "capacity", days: 14 } });
    // Retention keeps current customers: no return offers or discounts in its part.
    const protect = preview.card.steps.find((step) => step.agent === "retention")!;
    expect(protect.allowedActions).not.toContain("retention.reactivation_offer");
    expect(protect.allowedActions).not.toContain("retention.offer_recurring_plan");
    // No open quotes for the customers needed: Marketing prepares demand, and never launches.
    expect(preview.card.steps.find((step) => step.key === "demand")!.words).toMatch(/0 open quotes and inquiries/);
    expect(preview.card.scopeWords.join(" ")).toMatch(/Dispatch's capacity is read, not run/);
    // Without asking for the team, Sales works alone.
    const alone = await s.as.query(api.objectives.preview, { companyId: s.companyId, request: { ...growth, team: undefined } });
    expect(alone.ok && alone.card.steps.map((step) => step.agent)).toEqual(["sales"]);

    const { objectiveId } = await s.as.mutation(api.objectives.saveDraft, { companyId: s.companyId, request: growth, requestKey: "team-1" });
    await s.as.mutation(api.objectives.start, { companyId: s.companyId, objectiveId, revision: 1 });
    await s.t.mutation(internal.objectives.evaluateNow, { objectiveId, reason: "test" });
    const runs = (await s.t.run((ctx) => ctx.db.query("agentRuns").collect())).filter((run) => run.objective?.objectiveId === objectiveId);
    // Independent steps start together; the launch step doesn't, and says why once.
    expect(runs.map((run) => run.agent).sort()).toEqual(["marketing", "retention", "sales"]);
    expect(runs.find((run) => run.agent === "marketing")!.objective?.step).toBe("demand");
    const order = await s.t.run((ctx) => ctx.db.query("objectiveStepStates").collect());
    // Ana and Bo have free time over the next two weeks, so Dispatch's check confirms room; launch still waits on the checkpoint.
    expect(Object.fromEntries(order.map((row) => [row.key, row.state]))).toMatchObject({ grow: "ready", protect: "ready", demand: "ready", capacity: "completed", launch: "waiting" });
    expect(order.find((row) => row.key === "capacity")!.why).toMatch(/Dispatch confirmed \d+ hours of open cleaner time/);
    const waits = (await s.t.run((ctx) => ctx.db.query("objectiveEvents").collect())).filter((e) => e.type === "step_waiting");
    await s.t.mutation(internal.objectives.evaluateNow, { objectiveId, reason: "test" });
    expect((await s.t.run((ctx) => ctx.db.query("objectiveEvents").collect())).filter((e) => e.type === "step_waiting")).toHaveLength(waits.length);
    expect(runs.find((run) => run.agent === "retention")!.goal).toMatch(/team growth plan led by Sales/);
    expect(runs.find((run) => run.agent === "marketing")!.goal).toMatch(/never launch, pause or spend/);

    // One measure from the plans: a new recurring customer is counted once, whoever helped.
    await recurringCustomer(s, key, "Eli Moreno");
    await s.t.mutation(internal.objectives.evaluateNow, { objectiveId, reason: "test" });
    const view = await s.as.query(api.objectives.detail, { companyId: s.companyId, objectiveId });
    expect(view.evidence.filter((row) => row.active && row.role === "counted")).toHaveLength(1);
    expect(view.stages).toEqual([
      { label: "Gained a month", value: view.actual, unit: "cents" },
      { label: "Lost a month", value: 0, unit: "cents" },
    ]);

    // A second growth objective would steer the same work: refused, pointing at the first.
    const again = await s.as.query(api.objectives.preview, { companyId: s.companyId, request: { ...growth, amountCents: 100_000 } });
    expect(again).toMatchObject({ ok: true, card: { canStart: false } });
    expect(again.ok && again.card.needs.find((need) => need.kind === "locked")?.words).toMatch(/a revenue objective already measures this and is active/);
    // Two real recurring bookings through the full booking flow: longer than the default limit.
  }, 30_000);

  it("notes a tension without blocking, and refuses a duplicate hiring objective", async () => {
    const s = await setup({ plan: "operate" });
    // Visit coverage is under its standard: more bookings are noted against it, not refused.
    const { objectiveId: coverage } = await s.as.mutation(api.objectives.saveDraft, { companyId: s.companyId, request: { kind: "dispatch.coverage", target: 95 }, requestKey: "cov-1" });
    await s.as.mutation(api.objectives.start, { companyId: s.companyId, objectiveId: coverage, revision: 1 });
    await settle(s.t);
    await s.t.run((ctx) => ctx.db.patch(coverage, { health: "behind" }));
    const demand = await s.as.query(api.objectives.preview, { companyId: s.companyId, request: { kind: "marketing.campaign_bookings", target: 3, deadline: { kind: "days", days: 30 } } });
    expect(demand).toMatchObject({ ok: true, card: { canStart: true } });
    expect(demand.ok && demand.card.needs).toEqual([expect.objectContaining({ kind: "note", words: expect.stringMatching(/Visit coverage is under its standard right now/) })]);
    // A second coverage objective is a duplicate.
    const twice = await s.as.query(api.objectives.preview, { companyId: s.companyId, request: { kind: "dispatch.coverage", target: 90 } });
    expect(twice).toMatchObject({ ok: true, card: { canStart: false } });

    // Hiring for the same role twice is refused at start, even if the draft was saved.
    const first = await s.as.mutation(api.objectives.saveDraft, { companyId: s.companyId, request: request(s.needId), requestKey: "hire-1" });
    await s.as.mutation(api.objectives.start, { companyId: s.companyId, objectiveId: first.objectiveId, revision: 1 });
    const second = await s.as.mutation(api.objectives.saveDraft, { companyId: s.companyId, request: request(s.needId, { target: 2 }), requestKey: "hire-2" });
    await expect(s.as.mutation(api.objectives.start, { companyId: s.companyId, objectiveId: second.objectiveId, revision: 1 })).rejects.toThrow(/already measures this/);
    // Changing the running one isn't a conflict with itself.
    const dry = await s.as.mutation(api.objectives.revise, { companyId: s.companyId, objectiveId: first.objectiveId, revision: 1, change: { target: 2 }, reason: "Two now" });
    expect(dry).toMatchObject({ confirmed: false, changes: ["Target 1 → 2"] });
  });

  it("suggests a change when behind, applies nothing until a person confirms, and explains with no side effects", async () => {
    const s = await setup();
    const { objectiveId } = await s.as.mutation(api.objectives.saveDraft, { companyId: s.companyId, request: request(s.needId, { target: 4 }), requestKey: "behind-1" });
    await s.as.mutation(api.objectives.start, { companyId: s.companyId, objectiveId, revision: 1 });
    await settle(s.t);
    vi.setSystemTime(NOW + 15 * DAY);
    await cleaner(s, "New Nia", { ready: true });
    await s.t.mutation(internal.objectives.evaluateNow, { objectiveId, reason: "test" });
    let view = await s.as.query(api.objectives.detail, { companyId: s.companyId, objectiveId });
    expect(view).toMatchObject({ actual: 1, health: "behind", revision: 1 });
    expect(view.recommendation?.change?.deadline?.kind).toBe("date");
    expect(view.why).toContain("That's behind an even pace to the date.");
    expect(view.activity.some((row) => row.type === "suggestion")).toBe(true);
    const deadlineBefore = (await s.t.run((ctx) => ctx.db.get(objectiveId)))!.deadlineAt;

    // Reading it, twice, writes nothing.
    const before = await s.t.run(async (ctx) => [(await ctx.db.query("objectiveEvents").collect()).length, (await ctx.db.query("objectiveEvidence").collect()).length, (await ctx.db.query("objectiveRevisions").collect()).length]);
    await s.as.query(api.objectives.detail, { companyId: s.companyId, objectiveId });
    await s.as.query(api.objectives.detail, { companyId: s.companyId, objectiveId });
    const after = await s.t.run(async (ctx) => [(await ctx.db.query("objectiveEvents").collect()).length, (await ctx.db.query("objectiveEvidence").collect()).length, (await ctx.db.query("objectiveRevisions").collect()).length]);
    expect(after).toEqual(before);
    // Nothing applied on its own.
    expect((await s.t.run((ctx) => ctx.db.get(objectiveId)))!.deadlineAt).toBe(deadlineBefore);

    // A person previews the suggestion and confirms it: a new version, the suggestion cleared.
    const change = view.recommendation!.change!;
    const preview = await s.as.mutation(api.objectives.revise, { companyId: s.companyId, objectiveId, revision: 1, change, reason: "Suggested" });
    expect(preview.changes[0]).toMatch(/^Deadline → /);
    await s.as.mutation(api.objectives.revise, { companyId: s.companyId, objectiveId, revision: 1, change, reason: "Suggested", confirm: true });
    view = await s.as.query(api.objectives.detail, { companyId: s.companyId, objectiveId });
    expect(view.revision).toBe(2);
    expect(view.recommendation).toBeNull();
    expect((await s.t.run((ctx) => ctx.db.get(objectiveId)))!.deadlineAt).toBeGreaterThan(deadlineBefore!);
  });

  it("pauses until a date and resumes by itself then, on the company's clock", async () => {
    const s = await setup();
    const { objectiveId } = await s.as.mutation(api.objectives.saveDraft, { companyId: s.companyId, request: request(s.needId, { target: 2 }), requestKey: "pause-1" });
    await s.as.mutation(api.objectives.start, { companyId: s.companyId, objectiveId, revision: 1 });
    await settle(s.t);
    await expect(s.as.mutation(api.objectives.pause, { companyId: s.companyId, objectiveId, until: "2027-02-01" })).rejects.toThrow(/in the future/);
    // NOW is Monday 1 March 2027; pause until Thursday the 4th.
    const paused = await s.as.mutation(api.objectives.pause, { companyId: s.companyId, objectiveId, until: "2027-03-04" });
    expect(paused.resumeAt).toBe(Date.parse("2027-03-04T06:00:00Z"));
    let view = await s.as.query(api.objectives.detail, { companyId: s.companyId, objectiveId });
    expect(view).toMatchObject({ state: "paused", resumeAt: Date.parse("2027-03-04T06:00:00Z") });
    expect(view.activity[0].words).toMatch(/^Paused until Thursday, Mar 4/);
    // The sweep before the date leaves it paused; after, it resumes and the check runs.
    vi.setSystemTime(Date.parse("2027-03-03T12:00:00Z"));
    await s.t.mutation(internal.objectives.sweep, {});
    expect((await s.t.run((ctx) => ctx.db.get(objectiveId)))!.state).toBe("paused");
    vi.setSystemTime(Date.parse("2027-03-04T06:05:00Z"));
    await s.t.mutation(internal.objectives.sweep, {});
    view = await s.as.query(api.objectives.detail, { companyId: s.companyId, objectiveId });
    expect(view).toMatchObject({ state: "active", resumeAt: null });
    expect(view.activity.some((row) => row.words === "Resumed on the date set when it was paused.")).toBe(true);
  });
});
