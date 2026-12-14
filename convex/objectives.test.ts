/**
 * @vitest-environment edge-runtime
 *
 * Objectives, end to end on the Recruiter slice (convex/objectives.ts): a plan read from the records, a draft saved
 * once, a start bound to the exact revision, the starting point read at the start, the agent woken under the
 * objective's own contract, a newly ready cleaner counted once with evidence, pause and stop reaching the agent's
 * next step, and tenancy. Nothing here calls a model or sends anything: runs are left queued and inspected.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, NOW, person, refusal, staffWith, type T } from "../tests/harness";
import { cleaner, request, setup, ZIP } from "../tests/objectivesHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { mockChat } from "./lib/chat/model";
import { requestApproval } from "./lib/approvalQueue";
import { recordEvent } from "./lib/events";
import { objectiveStopReason } from "./lib/objectives/guard";
import { RECRUITER_ACTIONS } from "./lib/objectives/recruiter";

describe("Objectives: Recruiter", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it("previews a plan from the records, writing nothing, and asks what it can't know", async () => {
    const s = await setup();
    await cleaner(s, "Already Ready", { ready: true });
    await cleaner(s, "Elsewhere", { ready: true, zip: "90210" });
    const asked = await s.as.query(api.objectives.preview, { companyId: s.companyId, request: { ...request(s.needId), minWeekdays: undefined } });
    expect(asked.ok && asked.card.needs.map((n) => n.kind === "question" && n.key)).toContain("minWeekdays");
    const plan = await s.as.query(api.objectives.preview, { companyId: s.companyId, request: request(s.needId) });
    if (!plan.ok) throw new Error(plan.why);
    expect(plan.card.canStart).toBe(true);
    // The card's scope is a union by kind; this one is the Recruiter measure.
    expect(plan.card.scope.kind === "recruiter.ready_cleaners" && plan.card.scope.zips).toEqual([ZIP, "21202"]);
    expect(plan.card.facts[0]).toMatchObject({ value: 1, source: "Cleaners" });
    expect(plan.card.steps[0].allowedActions).not.toContain("recruiter.send_offer");
    expect(plan.card.steps[0].allowedActions).not.toContain("recruiter.decline_fixed_requirement");
    expect(plan.card.withYou.join(" ")).toMatch(/offers/);
    expect(plan.card.deadline?.words).toBe("Mar 22, 2027");
    expect(await s.t.run((ctx) => ctx.db.query("objectives").collect())).toHaveLength(0);
  });

  it("saves one draft for a doubled request, starts only the reviewed revision, and counts a newly ready cleaner once", async () => {
    const s = await setup();
    await cleaner(s, "Baseline Bea", { ready: true });
    const first = await s.as.mutation(api.objectives.saveDraft, { companyId: s.companyId, request: request(s.needId), requestKey: "chat-msg-1" });
    const again = await s.as.mutation(api.objectives.saveDraft, { companyId: s.companyId, request: request(s.needId), requestKey: "chat-msg-1" });
    expect(again).toMatchObject({ objectiveId: first.objectiveId, duplicate: true });
    // Nothing runs from a draft.
    expect(await s.t.run((ctx) => ctx.db.query("agentRuns").collect())).toHaveLength(0);

    // A stale revision is refused.
    expect(await refusal(s.as.mutation(api.objectives.start, { companyId: s.companyId, objectiveId: first.objectiveId, revision: 2 }))).toMatch(/plan changed/);
    await s.as.mutation(api.objectives.start, { companyId: s.companyId, objectiveId: first.objectiveId, revision: 1 });
    // Double-clicked start: harmless.
    expect(await s.as.mutation(api.objectives.start, { companyId: s.companyId, objectiveId: first.objectiveId, revision: 1 })).toMatchObject({ already: true });
    await s.t.mutation(internal.objectives.evaluateNow, { objectiveId: first.objectiveId, reason: "test" });

    let view = await s.as.query(api.objectives.detail, { companyId: s.companyId, objectiveId: first.objectiveId });
    expect(view).toMatchObject({ state: "active", actual: 0, baseline: { value: 1 } });
    // Recruiter was woken once, under the objective's contract, for the person who started it.
    const runs = await s.t.run((ctx) => ctx.db.query("agentRuns").collect());
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ agent: "recruiter", objective: { objectiveId: first.objectiveId, revision: 1, step: "recruit" } });
    expect(runs[0].allowedActions).toEqual([...RECRUITER_ACTIONS]);
    // Evaluating again in the same cycle starts nothing more.
    await s.t.mutation(internal.objectives.evaluateNow, { objectiveId: first.objectiveId, reason: "test" });
    expect(await s.t.run((ctx) => ctx.db.query("agentRuns").collect())).toHaveLength(1);

    // An out-of-area cleaner and one with too few weekdays don't count; a weekday cleaner in the area does.
    await cleaner(s, "Far Away", { ready: true, zip: "90210" });
    await cleaner(s, "Weekends Only", { ready: true, weekdays: [0, 6] });
    const newbie = await cleaner(s, "New Nia", { ready: false });
    await s.t.mutation(internal.objectives.evaluateNow, { objectiveId: first.objectiveId, reason: "test" });
    expect((await s.as.query(api.objectives.detail, { companyId: s.companyId, objectiveId: first.objectiveId })).actual).toBe(0);

    // A person marks her ready; the event checks the objective at once.
    await s.t.run(async (ctx) => {
      await ctx.db.patch(newbie, { status: "ready", statusChangedAt: Date.now() });
      await recordEvent(ctx, { companyId: s.companyId, type: "cleaner.status_changed", actor: { kind: "system" } as never, subject: { table: "cleaners", id: newbie }, data: { from: "onboarding", to: "ready" } });
    });
    await s.t.finishInProgressScheduledFunctions();
    await vi.advanceTimersByTimeAsync(1);
    await s.t.finishInProgressScheduledFunctions();
    view = await s.as.query(api.objectives.detail, { companyId: s.companyId, objectiveId: first.objectiveId });
    expect(view).toMatchObject({ state: "closed", result: "achieved", actual: 1 });
    expect(view.evidence.filter((row) => row.role === "counted" && row.active)).toHaveLength(1);
    expect(view.evidence[0]).toMatchObject({ source: { table: "cleaners", id: newbie }, via: "Added by a person" });
    expect(view.activity.map((row) => row.type)).toEqual(expect.arrayContaining(["drafted", "started", "dispatched", "milestone", "closed"]));
    // Owners and Managers were told once, in the notification center, with a link to the objective.
    const notices = await s.t.run((ctx) => ctx.db.query("memberNotices").collect());
    expect(notices.filter((row) => row.target?.table === "objectives")).toHaveLength(1);
    expect(notices[0]).toMatchObject({ kind: "task_completed", target: { href: `/app/objectives/${first.objectiveId}` } });
    // The end also goes out under each person's own email preferences, once, written from the objective when it goes.
    const mail = await s.t.run((ctx) => ctx.db.query("messages").collect());
    expect(mail.filter((row) => row.purpose === "member_notice" && row.notice?.event === "objective_result" && row.notice.ref === first.objectiveId)).toHaveLength(1);
    // The queued run now meets the objective's stop at its next step.
    expect(await s.t.run((ctx) => objectiveStopReason(ctx, runs[0]))).toMatch(/has ended/);
  });

  it("names the objective on an approval its work asked for, and never another company's", async () => {
    const s = await setup();
    const { objectiveId } = await s.as.mutation(api.objectives.saveDraft, { companyId: s.companyId, request: request(s.needId), requestKey: "approval-1" });
    await s.as.mutation(api.objectives.start, { companyId: s.companyId, objectiveId, revision: 1 });
    // The runtime's gate passes the run's objective when a step waits for a person (agents/runtime/gate.ts).
    const approvalId = await s.t.run((ctx) =>
      requestApproval(ctx, { companyId: s.companyId, action: RECRUITER_ACTIONS[0], summary: "Invite Nia to an interview", reason: "She finished her application.", decideBy: NOW + 24 * 60 * 60 * 1000, objective: { objectiveId, revision: 1 } }),
    );
    const decisions = await s.as.query(api.overview.decisions, { companyId: s.companyId, asOf: NOW });
    const row = decisions.find((item) => item.ref.kind === "approval" && item.ref.id === approvalId);
    expect(row?.objective).toEqual({ id: objectiveId, title: expect.stringContaining("House Cleaner") });
    // An approval can never point at another company's objective.
    const other = await company(s.t, "owner-other", "Other Co");
    expect(
      await s.t
        .run((ctx) => requestApproval(ctx, { companyId: other.companyId, action: RECRUITER_ACTIONS[0], summary: "x", reason: "y", decideBy: NOW + 60_000, objective: { objectiveId, revision: 1 } }))
        .then(() => "accepted", (error: Error) => error.message),
    ).not.toBe("accepted");
    // Office sees no approvals, so no objective either.
    const office = await addMember(s.t, s.as, s.companyId, "office-approvals", "office");
    expect((await office.query(api.overview.decisions, { companyId: s.companyId, asOf: NOW })).some((item) => item.ref.kind === "approval")).toBe(false);
  });

  it("offers back what the owner said in setup they want done first, until the company has an objective", async () => {
    const s = await setup();
    await s.as.mutation(api.setup.begin, { companyId: s.companyId });
    const first = await s.as.query(api.setup.state, { companyId: s.companyId });
    const words = "I need three weekday cleaners in Baltimore within 21 days";
    const saved = await s.as.mutation(api.setup.save, { companyId: s.companyId, expectedRevision: first.setup!.revision, step: "outcome", firstRequest: `  ${words}  ` });
    expect((await s.as.query(api.setup.state, { companyId: s.companyId })).setup?.firstRequest).toBe(words);
    // Offered back, editable, on Today; nothing was drafted or started from it.
    expect((await s.as.query(api.objectives.starters, { companyId: s.companyId })).firstRequest).toBe(words);
    expect(await s.t.run((ctx) => ctx.db.query("objectives").collect())).toHaveLength(0);
    expect(await s.t.run((ctx) => ctx.db.query("agentRuns").collect())).toHaveLength(0);
    // Once the company has an objective it is no longer a first request, so it can't lead to a second draft.
    await s.as.mutation(api.objectives.saveDraft, { companyId: s.companyId, request: request(s.needId), requestKey: "from-setup" });
    expect((await s.as.query(api.objectives.starters, { companyId: s.companyId })).firstRequest).toBeNull();
    // An empty answer clears it; too long is refused.
    await s.as.mutation(api.setup.save, { companyId: s.companyId, expectedRevision: saved.revision, step: "outcome", firstRequest: "" });
    expect((await s.as.query(api.setup.state, { companyId: s.companyId })).setup?.firstRequest).toBeNull();
    const now = (await s.as.query(api.setup.state, { companyId: s.companyId })).setup!.revision;
    expect(await refusal(s.as.mutation(api.setup.save, { companyId: s.companyId, expectedRevision: now, step: "outcome", firstRequest: "x".repeat(501) }))).toMatch(/accomplished/);
  });

  it("reconciles a counted cleaner who stops being ready, keeping the history", async () => {
    const s = await setup();
    const { objectiveId } = await s.as.mutation(api.objectives.saveDraft, { companyId: s.companyId, request: request(s.needId, { target: 2 }) });
    await s.as.mutation(api.objectives.start, { companyId: s.companyId, objectiveId, revision: 1 });
    const one = await cleaner(s, "Ready Rae", { ready: true });
    await s.t.mutation(internal.objectives.evaluateNow, { objectiveId, reason: "test" });
    expect((await s.as.query(api.objectives.detail, { companyId: s.companyId, objectiveId })).actual).toBe(1);
    await s.t.run((ctx) => ctx.db.patch(one, { status: "paused" }));
    await vi.advanceTimersByTimeAsync(3 * 60 * 1000);
    await s.t.mutation(internal.objectives.evaluateNow, { objectiveId, reason: "test" });
    const view = await s.as.query(api.objectives.detail, { companyId: s.companyId, objectiveId });
    expect(view.actual).toBe(0);
    expect(view.evidence[0]).toMatchObject({ active: false, correction: { words: expect.stringMatching(/no longer counts/) } });
  });

  it("pauses and stops objective work at the agent's next step without touching other work", async () => {
    const s = await setup();
    const { objectiveId } = await s.as.mutation(api.objectives.saveDraft, { companyId: s.companyId, request: request(s.needId, { target: 3 }) });
    await s.as.mutation(api.objectives.start, { companyId: s.companyId, objectiveId, revision: 1 });
    await s.t.mutation(internal.objectives.evaluateNow, { objectiveId, reason: "test" });
    const [run] = await s.t.run((ctx) => ctx.db.query("agentRuns").collect());
    expect(await s.t.run((ctx) => objectiveStopReason(ctx, run))).toBeNull();
    await s.as.mutation(api.objectives.pause, { companyId: s.companyId, objectiveId });
    expect(await s.t.run((ctx) => objectiveStopReason(ctx, run))).toMatch(/paused/);
    // While paused, a check starts nothing.
    await vi.advanceTimersByTimeAsync(25 * 60 * 60 * 1000);
    await s.t.mutation(internal.objectives.evaluateNow, { objectiveId, reason: "test" });
    expect(await s.t.run((ctx) => ctx.db.query("agentRuns").collect())).toHaveLength(1);
    await s.as.mutation(api.objectives.resume, { companyId: s.companyId, objectiveId });
    expect(await s.t.run((ctx) => objectiveStopReason(ctx, run))).toBeNull();
    // A revision invalidates work started for the old one.
    const preview = await s.as.mutation(api.objectives.revise, { companyId: s.companyId, objectiveId, revision: 1, change: { target: 2 }, reason: "Only need two now" });
    expect(preview).toMatchObject({ confirmed: false, changes: ["Target 3 → 2 (lower)"] });
    await s.as.mutation(api.objectives.revise, { companyId: s.companyId, objectiveId, revision: 1, change: { target: 2 }, reason: "Only need two now", confirm: true });
    expect(await s.t.run((ctx) => objectiveStopReason(ctx, run))).toMatch(/plan changed/);
    // The company stop halts objective work only.
    await s.as.mutation(api.objectives.setStopped, { companyId: s.companyId, stopped: true });
    expect(await s.t.run((ctx) => objectiveStopReason(ctx, { ...run, objective: { ...run.objective!, revision: 2 } }))).toMatch(/stopped/);
    expect(await s.t.run((ctx) => objectiveStopReason(ctx, { companyId: s.companyId, objective: undefined }))).toBeNull();
    await s.as.mutation(api.objectives.cancel, { companyId: s.companyId, objectiveId });
    const view = await s.as.query(api.objectives.detail, { companyId: s.companyId, objectiveId });
    expect(view).toMatchObject({ state: "closed", result: "cancelled", revisions: [{ revision: 1, target: 3 }, { revision: 2, target: 2 }] });
  });

  it("is on for a company nobody has configured, and the Owner can stop it without a settings row", async () => {
    const s = await setup();
    expect(await s.t.run((ctx) => ctx.db.query("objectiveSettings").collect())).toEqual([]);
    expect(await s.as.query(api.objectives.status, { companyId: s.companyId })).toMatchObject({ enabled: true, stopped: false, off: null, canStop: true });
    const plan = await s.as.query(api.objectives.preview, { companyId: s.companyId, request: request(s.needId) });
    expect(plan.ok && plan.card.canStart).toBe(true);
    await s.as.mutation(api.objectives.setStopped, { companyId: s.companyId, stopped: true });
    expect((await s.as.query(api.objectives.status, { companyId: s.companyId })).off).toMatch(/stopped/);
    const { objectiveId } = await s.as.mutation(api.objectives.saveDraft, { companyId: s.companyId, request: request(s.needId) });
    expect(await refusal(s.as.mutation(api.objectives.start, { companyId: s.companyId, objectiveId, revision: 1 }))).toMatch(/stopped/);
  });

  it("lets only a Selestial staff admin switch it off for one company, with a reason, and records it", async () => {
    const s = await setup();
    const admin = person("staff-ada");
    await staffWith(s.t, admin, []);
    const staffAs = s.t.withIdentity(admin);
    const helper = person("staff-sam");
    await s.t.run((ctx) => ctx.db.insert("staff", { userId: helper.subject, email: helper.email, name: helper.name, role: "support", status: "active", addedAt: Date.now(), addedBy: "console" }));
    expect(await refusal(s.t.withIdentity(helper).mutation(api.objectives.setAvailability, { companyId: s.companyId, enabled: false }))).toBeTruthy();
    expect(await staffAs.query(api.objectives.staffStatus, { companyId: s.companyId })).toMatchObject({ enabled: true, stopped: false, changedAt: null, active: 0 });

    await staffAs.mutation(api.objectives.setAvailability, { companyId: s.companyId, enabled: false, note: "A bad run in the pilot" });
    expect(await staffAs.query(api.objectives.staffStatus, { companyId: s.companyId })).toMatchObject({ enabled: false, note: "A bad run in the pilot", by: admin.name });
    expect((await s.as.query(api.objectives.status, { companyId: s.companyId })).off).toMatch(/turned objectives off/);
    const events = await s.t.run(async (ctx) => (await ctx.db.query("events").collect()).filter((row) => row.type.startsWith("objectives.")));
    expect(events.map((row) => row.type)).toEqual(["objectives.disabled"]);

    await staffAs.mutation(api.objectives.setAvailability, { companyId: s.companyId, enabled: true, note: "Fixed" });
    expect((await s.as.query(api.objectives.status, { companyId: s.companyId })).off).toBeNull();
  });

  it("is off where Selestial switched it off, and the plan says so", async () => {
    const s = await setup({ enabled: false });
    const plan = await s.as.query(api.objectives.preview, { companyId: s.companyId, request: request(s.needId) });
    expect(plan.ok && plan.card.canStart).toBe(false);
    expect(plan.ok && plan.card.needs.some((n) => n.kind === "off")).toBe(true);
    const { objectiveId } = await s.as.mutation(api.objectives.saveDraft, { companyId: s.companyId, request: request(s.needId) });
    expect(await refusal(s.as.mutation(api.objectives.start, { companyId: s.companyId, objectiveId, revision: 1 }))).toMatch(/turned objectives off/);
    // The Owner's stop can't switch it back on.
    expect(await refusal(s.as.mutation(api.objectives.setStopped, { companyId: s.companyId, stopped: false }))).toMatch(/turned objectives off/);
  });

  it("works for a Recruiter-only company, and keeps other companies and Office out", async () => {
    const s = await setup({ plan: "recruiter" });
    const plan = await s.as.query(api.objectives.preview, { companyId: s.companyId, request: request(s.needId) });
    if (!plan.ok) throw new Error(plan.why);
    expect(plan.card.canStart).toBe(true);
    expect(plan.card.steps.every((step) => step.agent === "recruiter")).toBe(true);
    const { objectiveId } = await s.as.mutation(api.objectives.saveDraft, { companyId: s.companyId, request: request(s.needId) });
    await s.as.mutation(api.objectives.start, { companyId: s.companyId, objectiveId, revision: 1 });
    await s.t.mutation(internal.objectives.evaluateNow, { objectiveId, reason: "test" });
    const runs = await s.t.run((ctx) => ctx.db.query("agentRuns").collect());
    expect(runs.map((run) => run.agent)).toEqual(["recruiter"]);

    // Another company can't read or act on it, even with its id.
    const other = await company(s.t, "owner-other", "Other Co");
    expect(await refusal(other.as.query(api.objectives.detail, { companyId: other.companyId, objectiveId }))).toMatch(/not found|no longer available|Not found/i);
    expect(await refusal(other.as.mutation(api.objectives.pause, { companyId: other.companyId, objectiveId }))).toMatch(/not found|no longer available|Not found/i);
    // Office can't start or read objectives; a Manager can (owner decision D8), but can't switch them on.
    const office = await addMember(s.t, s.as, s.companyId, "office-1", "office");
    expect(await refusal(office.query(api.objectives.list, { companyId: s.companyId }))).toBeTruthy();
    const manager = await addMember(s.t, s.as, s.companyId, "manager-1", "manager");
    expect(await manager.query(api.objectives.list, { companyId: s.companyId })).toHaveLength(1);
    expect(await refusal(manager.mutation(api.objectives.setStopped, { companyId: s.companyId, stopped: true }))).toBeTruthy();
    // Nobody in the company can make objectives available: that is Selestial staff's switch.
    expect(await refusal(s.as.mutation(api.objectives.setAvailability, { companyId: s.companyId, enabled: false }))).toBeTruthy();
  });
});

describe("Objectives in Company Chat", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    process.env.CHAT_MODEL = "mock";
    mockChat.script = [];
    mockChat.seen = [];
    mockChat.onRespond = null;
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.CHAT_MODEL;
  });

  const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
  let n = 0;
  async function ask(s: Awaited<ReturnType<typeof setup>>, text: string, conversationId?: string) {
    const sent = await s.as.mutation(api.chat.send, { companyId: s.companyId, text, clientKey: `k-${(n += 1)}`, conversationId });
    await settle(s.t);
    return s.as.query(api.chat.thread, { companyId: s.companyId, conversationId: sent.conversationId });
  }
  const stepsOf = (view: { steps: Record<string, unknown> }) => Object.values(view.steps) as { tool: string; status: string; summary: string | null }[];

  it("asks one question, then saves a draft card that runs nothing; questions about progress change nothing", async () => {
    const s = await setup({ plan: "operate" });
    mockChat.script = [{ toolCalls: [{ name: "plan_objective", input: { kind: "recruiter.ready_cleaners", target: 3, days: 21, request: "three weekday cleaners in Baltimore" } }] }, { text: "How many weekdays?" }];
    let view = await ask(s, "I need three weekday cleaners in Baltimore within 21 days");
    expect(stepsOf(view)[0]).toMatchObject({ tool: "plan_objective", summary: "One question before the plan" });
    expect(JSON.stringify(mockChat.seen.at(-1)?.messages)).toContain("minWeekdays");
    expect(await s.t.run((ctx) => ctx.db.query("objectives").collect())).toHaveLength(0);

    mockChat.script = [{ toolCalls: [{ name: "plan_objective", input: { kind: "recruiter.ready_cleaners", target: 3, days: 21, minWeekdays: 3 } }] }, { text: "Here's the plan." }];
    view = await ask(s, "At least 3 weekdays", view.conversation.conversationId);
    const part = view.messages.flatMap((message) => message.parts).find((row) => row.kind === "objective") as { objectiveId: Id<"objectives">; revision: number } | undefined;
    expect(part).toBeTruthy();
    const [objective] = await s.t.run((ctx) => ctx.db.query("objectives").collect());
    expect(objective).toMatchObject({ _id: part!.objectiveId, state: "draft", target: 3 });
    expect(await s.t.run((ctx) => ctx.db.query("agentRuns").collect())).toHaveLength(0);

    // "Why are we behind?" reads; it starts nothing and changes nothing.
    mockChat.script = [{ toolCalls: [{ name: "explain_objective", input: { objectiveId: objective._id } }] }, { text: "It hasn't started yet." }];
    await ask(s, "Why are we behind?");
    expect((await s.t.run((ctx) => ctx.db.get(objective._id)))!.state).toBe("draft");
    // Starting from chat waits for the person's approval.
    mockChat.script = [{ toolCalls: [{ name: "start_objective", input: { objectiveId: objective._id } }] }];
    view = await ask(s, "Start it");
    expect(stepsOf(view).at(-1)).toMatchObject({ tool: "start_objective", status: "awaiting_approval" });
    expect((await s.t.run((ctx) => ctx.db.get(objective._id)))!.state).toBe("draft");
  });
});


describe("Objectives: Dispatch coverage standard", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  const H = 60 * 60 * 1000;

  /** A visit as the schedule would hold one, written directly so no Dispatch workflow sends offers in the test. */
  async function visit(s: { t: T; companyId: Id<"companies"> }, template: Id<"jobs">, startsAt: number) {
    return s.t.run(async (ctx) => {
      const { _id, _creationTime, ...doc } = (await ctx.db.get(template))!;
      void _id;
      void _creationTime;
      return ctx.db.insert("jobs", { ...doc, startsAt, endsAt: startsAt + 2 * H, status: "scheduled" });
    });
  }
  const accept = (s: { t: T; companyId: Id<"companies"> }, jobId: Id<"jobs">, cleanerId: Id<"cleaners">) =>
    s.t.run((ctx) => ctx.db.insert("assignments", { companyId: s.companyId, jobId, cleanerId, status: "accepted", scope: "Standard clean", payCents: 8000, offeredAt: Date.now(), respondBy: Date.now() + H, respondedAt: Date.now() }));

  it("records each visit once at its mark, keeps a miss after a late recovery, keeps late bookings out, and wakes Dispatch only for visits with no offer", async () => {
    const s = await setup({ plan: "operate" });
    const place = await s.as.mutation(api.customers.create, { companyId: s.companyId, name: "Dana Whitfield", kind: "home" });
    const propertyId = await s.as.mutation(api.properties.create, { companyId: s.companyId, customerId: place, kind: "home", address: { line1: "12 Elm St", city: "Baltimore", region: "MD", postalCode: ZIP } });
    const template = await s.as.mutation(api.jobs.create, { companyId: s.companyId, customerId: place, propertyId, serviceType: "standard", scope: "Standard clean", startsAt: NOW + 30 * 24 * H, endsAt: NOW + 30 * 24 * H + 2 * H });
    const rosa = await cleaner(s, "Rosa", { ready: true });
    const a = await visit(s, template, NOW + 50 * H); // mark at +2h
    const b = await visit(s, template, NOW + 52 * H); // mark at +4h
    await accept(s, a, rosa);

    const plan = await s.as.query(api.objectives.preview, { companyId: s.companyId, request: { kind: "dispatch.coverage", target: 98 } });
    if (!plan.ok) throw new Error(plan.why);
    expect(plan.card).toMatchObject({ type: "standard", canStart: true, scope: { leadHours: 48, windowDays: 7 }, title: "Keep 98% of visits covered 48 hours ahead" });
    const { objectiveId } = await s.as.mutation(api.objectives.saveDraft, { companyId: s.companyId, request: { kind: "dispatch.coverage", target: 98 } });
    await s.as.mutation(api.objectives.start, { companyId: s.companyId, objectiveId, revision: 1 });
    await s.t.mutation(internal.objectives.evaluateNow, { objectiveId, reason: "test" });
    // The next check is set for the first visit's 48-hour mark exactly.
    expect((await s.t.run((ctx) => ctx.db.get(objectiveId)))!.nextCheckAt).toBe(NOW + 2 * H);

    // Five hours on: A was covered at its mark, B was not. B is inside 48 hours with no offer: Dispatch is woken once.
    vi.setSystemTime(NOW + 5 * H);
    const late = await visit(s, template, NOW + 20 * H); // booked inside 48 hours
    await s.t.mutation(internal.objectives.evaluateNow, { objectiveId, reason: "test" });
    let view = await s.as.query(api.objectives.detail, { companyId: s.companyId, objectiveId });
    const byJob = (id: Id<"jobs">) => view.evidence.find((row) => row.source.id === id);
    expect(byJob(a)).toMatchObject({ role: "counted", words: expect.stringMatching(/covered 48 hours ahead/) });
    expect(byJob(b)).toMatchObject({ role: "counted", words: expect.stringMatching(/not covered/) });
    expect(byJob(late)).toMatchObject({ role: "excluded", words: expect.stringMatching(/booked less than 48 hours/) });
    expect(view).toMatchObject({ actual: 50, health: "insufficient_data", blocker: { words: expect.stringMatching(/no cleaner and no offer out/) } });
    const runs = await s.t.run((ctx) => ctx.db.query("agentRuns").collect());
    expect(runs.map((run) => [run.agent, run.objective?.step])).toEqual([["dispatch", "cover"]]);

    // B is covered later, A is cancelled: the results at their marks stand, and nothing is counted twice.
    await accept(s, b, rosa);
    await s.t.run((ctx) => ctx.db.patch(a, { status: "cancelled" }));
    vi.setSystemTime(NOW + 6 * H);
    await s.t.mutation(internal.objectives.evaluateNow, { objectiveId, reason: "test" });
    view = await s.as.query(api.objectives.detail, { companyId: s.companyId, objectiveId });
    expect(view.actual).toBe(50);
    expect(view.evidence.filter((row) => row.source.id === b)).toHaveLength(1);
    expect(view.activity.filter((row) => row.type === "missed")).toHaveLength(1);
  });

  it("keeps Dispatch coverage off a Recruiter-only plan, and says what the owner can still do", async () => {
    const s = await setup();
    const plan = await s.as.query(api.objectives.preview, { companyId: s.companyId, request: { kind: "dispatch.coverage", target: 98 } });
    if (!plan.ok) throw new Error(plan.why);
    expect(plan.card.canStart).toBe(false);
    expect(plan.card.needs.find((need) => need.kind === "locked")?.words).toMatch(/Schedule/);
    const { objectiveId } = await s.as.mutation(api.objectives.saveDraft, { companyId: s.companyId, request: { kind: "dispatch.coverage", target: 98 } });
    expect(await refusal(s.as.mutation(api.objectives.start, { companyId: s.companyId, objectiveId, revision: 1 }))).toBeTruthy();
    expect(await s.t.run((ctx) => ctx.db.query("agentRuns").collect())).toHaveLength(0);
  });
});
