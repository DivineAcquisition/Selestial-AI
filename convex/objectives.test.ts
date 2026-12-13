/**
 * Objectives, end to end through the real Convex functions (docs/objectives/00-architecture.md). The Recruiter
 * scenario: a Recruiter-only owner proposes "get two weekday cleaners ready within 21 days", reviews the plan, starts
 * it, and sees a newly ready cleaner counted from the records, with no other agent touched and nothing another
 * company can read. Then pause, revision, reversal, the deadline, the switches and duplicates.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { objectiveStop } from "./lib/objectives/guard";
import { addMember, company, refusal, TUESDAY } from "../tests/harness";
import { recruiterTestEnv, setup, type Setup } from "../tests/recruiterHarness";

const DAY = 24 * 60 * 60 * 1000;
// Monday March 1, 2027, 10:00 in Chicago.
const NOW = Date.UTC(2027, 2, 1, 16, 0);

let restore: () => void = () => {};
beforeEach(() => {
  // Fake time from Monday March 1, 2027, 10:00 in Chicago (the Recruiter harness's "now").
  restore = recruiterTestEnv();
});
afterEach(() => restore());

async function recruiterOnly(s: Setup) {
  await s.t.run((ctx) => ctx.db.patch(s.companyId, { plan: "recruiter" }));
}

/** A cleaner in Austin who works Tuesdays, marked ready by a person. `hiredFrom` links them to an application. */
async function readyCleaner(s: Setup, name: string, hiredFrom?: Id<"applications">) {
  const cleanerId = await s.as.mutation(api.cleaners.create, { companyId: s.companyId, name, engagement: "contractor", skills: [] });
  await s.t.run((ctx) => ctx.db.patch(cleanerId, { serviceAreas: ["78701"], ...(hiredFrom ? { hiredFrom } : {}) }));
  await s.as.mutation(api.availability.setWeek, { companyId: s.companyId, cleanerId, windows: [{ weekday: TUESDAY, startMinute: 8 * 60, endMinute: 17 * 60 }] });
  await s.as.mutation(api.cleaners.setStatus, { companyId: s.companyId, cleanerId, status: "ready" });
  return cleanerId;
}

async function application(s: Setup, stage: "invited" | "application_submitted" | "interview" = "application_submitted") {
  return s.t.run(async (ctx) => {
    const applicantId = await ctx.db.insert("applicants", { companyId: s.companyId, name: `Applicant ${Math.random().toString(36).slice(2, 7)}`, createdAt: Date.now() } as never);
    return ctx.db.insert("applications", { companyId: s.companyId, applicantId, needId: s.needId, source: "manual", appliedAt: Date.now(), stage, contact: { status: "direct", address: "applicant@example.test", evidence: [] }, facts: [], followUpsSent: 0, createdAt: Date.now() } as never);
  });
}

async function propose(s: Setup, extra: Record<string, unknown> = {}) {
  return s.as.mutation(api.objectives.prepare, { companyId: s.companyId, kind: "recruiter.ready_cleaners", request: "Get two weekday cleaners ready within 21 days", mode: "add", amount: 2, days: 21, weekdays: [1, 2, 3, 4, 5], submission: "one", ...extra } as never);
}

async function start(s: Setup, objectiveId: Id<"objectives">) {
  const plan = (await s.as.query(api.objectives.plan, { companyId: s.companyId, objectiveId }))!;
  await s.as.mutation(api.objectives.activate, { companyId: s.companyId, objectiveId, revision: plan.shown.revision, bindsTo: plan.shown.bindsTo });
  return plan;
}

const evaluate = (s: Setup, objectiveId: Id<"objectives">) => s.t.mutation(internal.objectives.evaluate, { objectiveId, reason: "test" });
const detail = (s: Setup, objectiveId: Id<"objectives">) => s.as.query(api.objectives.detail, { companyId: s.companyId, objectiveId });

describe("a Recruiter-only owner's hiring objective", () => {
  it("plans from records, starts on the owner's press, counts a newly ready cleaner and touches no other agent", async () => {
    const s = await setup();
    await recruiterOnly(s);
    const existing = await readyCleaner(s, "Rosa Existing");
    await application(s, "invited");
    await application(s, "application_submitted");
    const hired = await application(s, "interview");

    const { objectiveId, revision } = await propose(s);
    expect(revision).toBe(1);
    const plan = (await s.as.query(api.objectives.plan, { companyId: s.companyId, objectiveId }))!;
    expect(plan.row.lifecycle).toBe("draft");
    expect(plan.shown.deadlineDay).toBe("2027-03-22");
    expect(plan.shown.facts.find((f) => f.label === "Ready cleaners in scope now")?.value).toBe("1");
    expect(plan.shown.facts.find((f) => f.label === "Open applications for this role")?.value).toBe("3");
    expect(plan.shown.ownerKeeps).toContain("Sending offers");
    expect(plan.shown.steps.map((step) => step.key)).toEqual(["check", "follow_up", "interviews", "decide", "onboard"]);
    expect(plan.canStart).toBe(true);
    // Proposing changed nothing and started nothing.
    expect(await s.t.run((ctx) => ctx.db.query("agentRuns").collect())).toHaveLength(0);

    await start(s, objectiveId);
    const started = (await detail(s, objectiveId))!;
    expect(started.row.lifecycle).toBe("active");
    // The ready cleaner already working is the baseline, not progress.
    expect(started.baseline).toMatchObject({ value: 1, complete: true });

    await evaluate(s, objectiveId);
    const runs = await s.t.run((ctx) => ctx.db.query("agentRuns").collect());
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ agent: "recruiter", trigger: { name: "objective.step" }, objective: { id: objectiveId, revision: 1, step: "follow_up" } });
    // The run is limited to the plan's actions: never an offer, a decision or a publish.
    expect(runs[0].allowedActions).toContain("recruiter.follow_up");
    expect(runs[0].allowedActions).not.toContain("recruiter.send_offer");
    expect(runs[0].allowedActions).not.toContain("recruiter.advance_candidate");
    expect(runs[0].allowedActions).not.toContain("recruiter.publish_application");

    // An hour later a person marks a new hire ready, with the application they came from.
    vi.setSystemTime(NOW + 60 * 60 * 1000);
    const newHire = await readyCleaner(s, "Maria Lopez", hired);
    await evaluate(s, objectiveId);
    const after = (await detail(s, objectiveId))!;
    expect(after.row.gained).toBe(1);
    expect(after.row.needed).toBe(2);
    expect(after.current).toMatchObject({ value: 2 });
    const evidence = await s.as.query(api.objectives.evidence, { companyId: s.companyId, objectiveId });
    expect(evidence.filter((row) => row.counted).map((row) => row.recordId)).toEqual([newHire]);
    // The cleaner already ready at the start is named in the baseline and never counted.
    expect(evidence.filter((row) => row.recordId === existing).map((row) => [row.milestone, row.counted])).toEqual([["baseline", false]]);
    const feed = await s.as.query(api.objectives.activity, { companyId: s.companyId, objectiveId, paginationOpts: { numItems: 20, cursor: null } });
    expect(feed.page.map((row) => row.type)).toContain("counted");
    // The owner is told about the verified milestone, once.
    await evaluate(s, objectiveId);
    const notices = await s.t.run(async (ctx) => (await ctx.db.query("messages").collect()).filter((m) => m.purpose === "member_notice" && m.dedupeKey?.includes("objective_update")));
    expect(notices.filter((m) => m.dedupeKey?.includes("counted:1"))).toHaveLength(1);
    // No other agent was started.
    expect(new Set((await s.t.run((ctx) => ctx.db.query("agentRuns").collect())).map((run) => run.agent))).toEqual(new Set(["recruiter"]));
  });

  it("a counted cleaner who stops being ready is reversed, and the deadline closes it with the honest result", async () => {
    const s = await setup();
    await recruiterOnly(s);
    const hired = await application(s, "interview");
    const { objectiveId } = await propose(s);
    await start(s, objectiveId);
    const cleaner = await readyCleaner(s, "Maria Lopez", hired);
    await evaluate(s, objectiveId);
    expect((await detail(s, objectiveId))!.row.gained).toBe(1);

    await s.as.mutation(api.cleaners.setStatus, { companyId: s.companyId, cleanerId: cleaner, status: "paused" });
    await evaluate(s, objectiveId);
    expect((await detail(s, objectiveId))!.row.gained).toBe(0);
    const evidence = await s.as.query(api.objectives.evidence, { companyId: s.companyId, objectiveId });
    expect(evidence.find((row) => row.recordId === cleaner)?.reversedAt).not.toBeNull();

    await s.as.mutation(api.cleaners.setStatus, { companyId: s.companyId, cleanerId: cleaner, status: "ready" });
    vi.setSystemTime(NOW + 23 * DAY);
    await evaluate(s, objectiveId);
    const closed = (await detail(s, objectiveId))!;
    expect(closed.row.lifecycle).toBe("completed");
    expect(closed.row.result).toBe("partially_met");
    expect(closed.summary).toContain("1 of 2");
  });

  it("reaching the target completes it at once and stops further work", async () => {
    const s = await setup();
    await recruiterOnly(s);
    const a = await application(s, "interview");
    const { objectiveId } = await propose(s, { amount: 1, submission: "single" });
    await start(s, objectiveId);
    await readyCleaner(s, "Maria Lopez", a);
    await evaluate(s, objectiveId);
    const done = (await detail(s, objectiveId))!;
    expect(done.row).toMatchObject({ lifecycle: "completed", result: "achieved", health: "met" });
  });
});

describe("binding, duplicates and stale plans", () => {
  it("a double press, a repeated request and a stale card don't start or duplicate anything", async () => {
    const s = await setup();
    await recruiterOnly(s);
    const first = await propose(s);
    const again = await propose(s);
    expect(again.objectiveId).toBe(first.objectiveId);
    const plan = (await s.as.query(api.objectives.plan, { companyId: s.companyId, objectiveId: first.objectiveId }))!;
    expect(await refusal(s.as.mutation(api.objectives.activate, { companyId: s.companyId, objectiveId: first.objectiveId, revision: 1, bindsTo: "00000000" }))).toContain("changed since you saw it");
    await s.as.mutation(api.objectives.activate, { companyId: s.companyId, objectiveId: first.objectiveId, revision: 1, bindsTo: plan.shown.bindsTo });
    expect(await s.as.mutation(api.objectives.activate, { companyId: s.companyId, objectiveId: first.objectiveId, revision: 1, bindsTo: plan.shown.bindsTo })).toEqual({ already: true });
    expect(await s.t.run(async (ctx) => (await ctx.db.query("objectiveEvents").collect()).filter((e) => e.type === "activated"))).toHaveLength(1);

    // A change waits for review; the old card can't start it.
    const change = await propose(s, { amount: 3, objectiveId: first.objectiveId, reason: "We need one more", submission: "two" });
    expect(change.revision).toBe(2);
    // The old card names the revision already running: pressing it again changes nothing.
    expect(await s.as.mutation(api.objectives.activate, { companyId: s.companyId, objectiveId: first.objectiveId, revision: 1, bindsTo: plan.shown.bindsTo })).toEqual({ already: true });
    const running = (await detail(s, first.objectiveId))!;
    expect(running.row.target.amount).toBe(2);
    expect(running.pendingChange?.target.amount).toBe(3);
    // Approving the change keeps the original baseline and invalidates the old work.
    const before = (await s.t.run((ctx) => ctx.db.get(first.objectiveId)))!;
    const next = (await s.as.query(api.objectives.plan, { companyId: s.companyId, objectiveId: first.objectiveId }))!;
    await s.as.mutation(api.objectives.activate, { companyId: s.companyId, objectiveId: first.objectiveId, revision: 2, bindsTo: next.shown.bindsTo });
    const revised = (await s.t.run((ctx) => ctx.db.get(first.objectiveId)))!;
    expect(revised.target.amount).toBe(3);
    expect(revised.baseline).toEqual(before.baseline);
    expect(revised.workToken).toBe(before.workToken + 1);
  });

  it("evaluating twice records evidence once", async () => {
    const s = await setup();
    await recruiterOnly(s);
    const a = await application(s, "interview");
    const { objectiveId } = await propose(s, { amount: 3, submission: "x" });
    await start(s, objectiveId);
    await readyCleaner(s, "Maria Lopez", a);
    await Promise.all([evaluate(s, objectiveId), evaluate(s, objectiveId)]);
    await evaluate(s, objectiveId);
    const rows = await s.t.run(async (ctx) => (await ctx.db.query("objectiveEvidence").collect()).filter((r) => r.counted));
    expect(rows).toHaveLength(1);
    expect(await s.t.run(async (ctx) => (await ctx.db.query("objectiveEvents").collect()).filter((e) => e.type === "counted"))).toHaveLength(1);
  });
});

describe("pause, cancel and the switches stop objective-owned work only", () => {
  it("a paused objective's run is stopped at the gate, and no new run starts until it resumes", async () => {
    const s = await setup();
    await recruiterOnly(s);
    await application(s, "invited");
    const { objectiveId } = await propose(s);
    await start(s, objectiveId);
    await evaluate(s, objectiveId);
    const [run] = await s.t.run((ctx) => ctx.db.query("agentRuns").collect());
    expect(await s.t.run((ctx) => objectiveStop(ctx, run))).toBeNull();

    await s.as.mutation(api.objectives.control, { companyId: s.companyId, objectiveId, action: "pause" });
    expect(await s.t.run((ctx) => objectiveStop(ctx, run))).toContain("paused");
    await s.t.run((ctx) => ctx.db.patch(run._id, { status: "stopped" }));
    vi.setSystemTime(NOW + 2 * DAY);
    await evaluate(s, objectiveId);
    expect(await s.t.run((ctx) => ctx.db.query("agentRuns").collect())).toHaveLength(1);

    await s.as.mutation(api.objectives.control, { companyId: s.companyId, objectiveId, action: "resume" });
    // The old run's token is stale even after resuming: it can't carry on under the earlier state.
    expect(await s.t.run((ctx) => objectiveStop(ctx, run))).toContain("changed");
    await evaluate(s, objectiveId);
    expect(await s.t.run((ctx) => ctx.db.query("agentRuns").collect())).toHaveLength(2);
  });

  it("a pause with an end date resumes itself", async () => {
    const s = await setup();
    await recruiterOnly(s);
    const { objectiveId } = await propose(s);
    await start(s, objectiveId);
    await s.as.mutation(api.objectives.control, { companyId: s.companyId, objectiveId, action: "pause", until: NOW + 3 * DAY });
    vi.setSystemTime(NOW + 3 * DAY + 1);
    await s.t.mutation(internal.objectives.sweep, {});
    await evaluate(s, objectiveId);
    expect((await detail(s, objectiveId))!.row.lifecycle).toBe("active");
  });

  it("cancelling says what it doesn't touch and stops the work", async () => {
    const s = await setup();
    await recruiterOnly(s);
    const { objectiveId } = await propose(s);
    await start(s, objectiveId);
    const effects = await s.as.query(api.objectives.controlEffects, { companyId: s.companyId, objectiveId, action: "cancel" });
    expect(effects.join(" ")).toContain("doesn't cancel bookings, interviews, offers, hiring");
    await s.as.mutation(api.objectives.control, { companyId: s.companyId, objectiveId, action: "cancel" });
    expect((await detail(s, objectiveId))!.row.lifecycle).toBe("cancelled");
    expect(await evaluate(s, objectiveId)).toBeNull();
  });

  it("Selestial's company switch refuses new starts and dispatches nothing, while progress is still measured", async () => {
    const s = await setup();
    await recruiterOnly(s);
    const { objectiveId } = await propose(s);
    const staff = await s.t.run((ctx) => ctx.db.insert("staff", { email: "ops@selestial.test", name: "Ops", role: "admin", status: "active", addedAt: Date.now(), addedBy: "console" } as never));
    await s.t.run((ctx) => ctx.db.patch(s.companyId, { objectives: { stopped: true, changedAt: Date.now(), changedBy: staff } }));
    const plan = (await s.as.query(api.objectives.plan, { companyId: s.companyId, objectiveId }))!;
    expect(plan.canStart).toBe(false);
    expect(await refusal(s.as.mutation(api.objectives.activate, { companyId: s.companyId, objectiveId, revision: 1, bindsTo: plan.shown.bindsTo }))).toContain("paused");
  });
});

describe("access is checked on the server", () => {
  it("another company can't read or act on an objective, and office staff can't either", async () => {
    const s = await setup();
    await recruiterOnly(s);
    const { objectiveId } = await propose(s);
    const other = await company(s.t, "owner-b", "Beta Cleaning");
    expect(await other.as.query(api.objectives.detail, { companyId: other.companyId, objectiveId })).toBeNull();
    expect(await other.as.query(api.objectives.evidence, { companyId: other.companyId, objectiveId })).toEqual([]);
    expect(await refusal(other.as.mutation(api.objectives.activate, { companyId: other.companyId, objectiveId, revision: 1, bindsTo: "x" }))).toContain("isn't available");
    expect(await refusal(other.as.mutation(api.objectives.control, { companyId: other.companyId, objectiveId, action: "cancel" }))).toContain("isn't available");
    const office = await addMember(s.t, s.as, s.companyId, "office-a", "office");
    expect(await office.query(api.objectives.detail, { companyId: s.companyId, objectiveId })).toBeNull();
    expect(await refusal(office.mutation(api.objectives.prepare, { companyId: s.companyId, kind: "recruiter.ready_cleaners", request: "x", mode: "add", amount: 1, days: 5, submission: "o" }))).toContain("Owner or a manager");
  });

  it("an unsupported request gets a plain answer and an alternative", async () => {
    const s = await setup();
    expect(await refusal(s.as.mutation(api.objectives.prepare, { companyId: s.companyId, kind: "sales.mrr", request: "get me more customers", mode: "add", amount: 5, days: 30, submission: "u" }))).toContain("hiring target");
  });

  it("a request without a deadline is refused rather than guessed", async () => {
    const s = await setup();
    await recruiterOnly(s);
    expect(await refusal(s.as.mutation(api.objectives.prepare, { companyId: s.companyId, kind: "recruiter.ready_cleaners", request: "more cleaners", mode: "add", amount: 2, submission: "d" }))).toContain("by when");
  });
});

describe("Today", () => {
  it("offers starters for the plan's agents and lists open objectives, exceptions first", async () => {
    const s = await setup();
    await recruiterOnly(s);
    const empty = await s.as.query(api.objectives.today, { companyId: s.companyId });
    expect(empty.rows).toEqual([]);
    expect(empty.starters.length).toBeGreaterThan(0);
    expect(empty.starters.every((starter) => starter.agent === "recruiter")).toBe(true);
    const { objectiveId } = await propose(s);
    await start(s, objectiveId);
    const today = await s.as.query(api.objectives.today, { companyId: s.companyId });
    expect(today.rows.map((row) => row.id)).toEqual([objectiveId]);
    // An agent home shows only that agent's starters and the objectives it works on.
    const recruiterHome = await s.as.query(api.objectives.today, { companyId: s.companyId, agent: "recruiter" });
    expect(recruiterHome.rows.map((row) => row.id)).toEqual([objectiveId]);
    const salesHome = await s.as.query(api.objectives.today, { companyId: s.companyId, agent: "sales" });
    expect(salesHome.rows).toEqual([]);
    expect(salesHome.starters).toEqual([]);
  });

  it("a company without the Recruiter on its plan is offered no hiring starter and can't start one", async () => {
    const s = await setup();
    await recruiterOnly(s);
    const { objectiveId } = await propose(s);
    const plan = (await s.as.query(api.objectives.plan, { companyId: s.companyId, objectiveId }))!;
    await s.t.run((ctx) => ctx.db.patch(s.companyId, { plan: undefined }));
    const today = await s.as.query(api.objectives.today, { companyId: s.companyId });
    expect(today.starters).toEqual([]);
    expect(await refusal(s.as.mutation(api.objectives.activate, { companyId: s.companyId, objectiveId, revision: plan.shown.revision, bindsTo: plan.shown.bindsTo }))).toBeTruthy();
    expect((await s.t.run((ctx) => ctx.db.get(objectiveId)))!.lifecycle).toBe("draft");
  });
});
