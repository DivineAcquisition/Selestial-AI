/**
 * @vitest-environment edge-runtime
 *
 * Agents' shared work on three real workflows, from the records up: a staffing shortage, a service recovery, and one
 * objective several agents answer about. The model and every outside service are stood in for; the forecast, the send
 * policy, the case and the plan are the product's own.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { agentIn, calledBefore, collabEnv, DAY, goalOf, HOUR, lastTools, MINUTE, play, requestIn, soon, switchOn, until, withhold, world, type Shown, type World } from "../../tests/collabHarness";
import { careSetup } from "../../tests/careHarness";
import { flush } from "../../tests/dispatchHarness";
import { addMember, company, dispatchCleaner, dispatchJob, dispatchPlace, JOB_START, NOW as MONDAY, start, type T } from "../../tests/harness";
import { CUSTOMER_PHONE, qualitySetup } from "../../tests/qualityHarness";
import { studio } from "../../tests/workflowHarness";
import { api, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { observeCapacity } from "../intelligence/situations";
import { mockChat } from "../lib/chat/model";
import { recordEvent } from "../lib/events";
import { checkSend } from "../lib/messaging/policy";
import { raiseSignal } from "../lib/retention/signals";
import type { Agent } from "../lib/statuses";
import { templateOf } from "../lib/workflows/custom/templates";
import type { Definition } from "../lib/workflows/custom/types";
import { mockAgentLLM, type MockTurn } from "./runtime/providers/mock";

const LONG = 60_000;
let restore: () => void;
beforeEach(() => {
  restore = collabEnv();
  vi.setSystemTime(MONDAY);
  process.env.CHAT_MODEL = "mock";
  mockChat.script = [];
});
afterEach(() => {
  restore();
  delete process.env.CHAT_MODEL;
});

const all = <K extends "agentConversations" | "agentConversationMessages" | "agentRequests" | "agentSubscriptions" | "agentRuns" | "agentHandoffs" | "tasks" | "hiringNeeds" | "messages" | "approvals" | "objectiveEvents" | "objectiveStepStates">(t: T, table: K) => t.run(async (ctx) => (await ctx.db.query(table).collect()) as Doc<K>[]);
/** What Selestial AI's own tool found, as it is kept with the chat. */
const chatResult = (t: T, tool: string) => t.run(async (ctx) => JSON.parse((await ctx.db.query("chatActionSteps").collect()).filter((row) => row.tool === tool).at(-1)!.result!) as Record<string, unknown>);
const said = async (t: T) => (await all(t, "agentConversationMessages")).sort((a, b) => a.seq - b.seq);

describe("Dispatch and Recruiter: a staffing shortage", () => {
  /** One ready cleaner on Tuesdays and seven four-hour visits on each of the next two: 38 hours nobody can work. */
  async function shortage(options: { visits?: number; agents?: boolean } = {}) {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    await t.run((ctx) => ctx.db.patch(companyId, { plan: "expand" }));
    await switchOn(t, companyId);
    if (options.agents) for (const agent of ["dispatch", "recruiter"] as const) await t.run((ctx) => ctx.db.insert("agentRuntimeSettings", { companyId, agent, enabled: true, updatedAt: Date.now() }));
    const place = await dispatchPlace(as, companyId);
    await dispatchCleaner(as, companyId, "Rosa");
    for (const week of [0, 1]) for (let i = 0; i < (options.visits ?? 7); i += 1) await dispatchJob(as, companyId, place, { startsAt: JOB_START + week * 7 * DAY, endsAt: JOB_START + week * 7 * DAY + 4 * HOUR });
    return { t, as, companyId, place, look: () => t.run((ctx) => observeCapacity(ctx, companyId)), ready: async (name: string) => dispatchCleaner(as, companyId, name) };
  }

  it("asks for 38 hours, tells ready time from people who might be ready later, and invents no number of hires", async () => {
    const s = await shortage({ agents: true });
    play({
      Recruiter: (shown) => {
        const seen = shown.messages.map((row) => (row.role === "user" ? row.text : "")).join("\n");
        const requestId = requestIn(seen);
        const last = lastTools(shown)[0];
        if (!calledBefore(shown, "assess_staffing")) return { toolCalls: [{ name: "assess_staffing", input: {} }] };
        if (!calledBefore(shown, "reply_to_agent")) return { toolCalls: [{ name: "reply_to_agent", input: { requestId, answer: `${(last.result as { readyCleaners: number }).readyCleaners} ready now; nobody else can be offered work yet.`, findings: [{ metric: "uncoveredLaborHours", value: String((last.result as { uncoveredLaborHours: number }).uncoveredLaborHours) }], unknowns: (last.result as { notKnown: string[] }).notKnown } }] };
        return { text: "Reported to Dispatch." };
      },
    });
    // Three people are onboarding: two said when they work, and none of them can be offered a visit.
    for (const [name, hours] of [["Ana", true], ["Bo", true], ["Cy", false]] as const) {
      const cleanerId = await s.as.mutation(api.cleaners.create, { companyId: s.companyId, name, engagement: "contractor", serviceAreas: ["78701"], skills: [] });
      if (hours) await s.as.mutation(api.availability.setWeek, { companyId: s.companyId, cleanerId, windows: [{ weekday: 2, startMinute: 480, endMinute: 960 }] });
    }
    await s.look();
    await soon(s.t, 10 * MINUTE);
    const [conversation] = await all(s.t, "agentConversations");
    expect(conversation).toMatchObject({ audience: "managers", participants: ["dispatch", "recruiter"] });
    const [question, reply] = (await said(s.t)).filter((row) => ["question", "answer"].includes(row.kind));
    expect(question.text).toContain("38 labor hours in the next 14 days have nobody to work them");
    expect(question.text).toContain("Tue, Mar 2: 19; Tue, Mar 9: 19");
    expect(reply).toMatchObject({ findings: [{ metric: "uncoveredLaborHours", value: 38, support: "verified" }] });
    expect(reply.unknowns!.join(" ")).toContain("a number of hires can't be worked out");
    const run = (await all(s.t, "agentRuns")).find((row) => row.agent === "recruiter")!;
    const step = await s.t.run(async (ctx) => (await ctx.db.query("agentRunSteps").withIndex("by_run_index", (q) => q.eq("runId", run._id)).collect()).find((row) => row.tool === "assess_staffing")!);
    const found = JSON.parse(step.output!).result;
    expect(found).toMatchObject({ uncoveredLaborHours: 38, readyCleaners: 1, hoursPerHire: null, maybeLater: { inOnboarding: 3, whoSaidWhenTheyWork: 2, hoursAWeekTheyStated: 16 } });
    // Reporting is all it did: no role opened, no applicant contacted, and one task for the need.
    expect(await all(s.t, "hiringNeeds")).toEqual([]);
    expect((await all(s.t, "messages")).filter((row) => row.applicationId !== undefined)).toEqual([]);
    expect((await all(s.t, "tasks")).filter((row) => row.agent === "recruiter")).toHaveLength(1);
  }, LONG);

  it("works it out again once per change, ignores what doesn't change readiness, and closes when someone else fills it", async () => {
    const s = await shortage();
    await s.look();
    await soon(s.t, MINUTE);
    const count = async () => (await said(s.t)).filter((row) => row.kind === "update").length;
    // An applicant moving, a cleaner in another area and a cleaner who isn't ready change nothing here.
    const elsewhere = await s.as.mutation(api.cleaners.create, { companyId: s.companyId, name: "Far", engagement: "contractor", serviceAreas: ["99501"], skills: [] });
    await s.as.mutation(api.cleaners.setStatus, { companyId: s.companyId, cleanerId: elsewhere, status: "ready" });
    await s.as.mutation(api.availability.setWeek, { companyId: s.companyId, cleanerId: elsewhere, windows: [{ weekday: 2, startMinute: 480, endMinute: 1020 }] });
    const notReady = await s.as.mutation(api.cleaners.create, { companyId: s.companyId, name: "Later", engagement: "contractor", serviceAreas: ["78701"], skills: [] });
    await s.as.mutation(api.availability.setWeek, { companyId: s.companyId, cleanerId: notReady, windows: [{ weekday: 2, startMinute: 480, endMinute: 1020 }] });
    await s.t.run((ctx) => recordEvent(ctx, { companyId: s.companyId, type: "application.stage_changed", actor: { kind: "system" }, subject: { table: "companies", id: s.companyId } }));
    await soon(s.t, 5 * MINUTE);
    expect(await count()).toBe(0);

    // One becomes ready: told once, however many of their records change, and counted from the schedule.
    const ann = await s.ready("Ann");
    await soon(s.t, 5 * MINUTE);
    expect((await said(s.t)).filter((row) => row.kind === "update").map((row) => row.text)).toEqual(["Ann can be offered work now.", expect.stringMatching(/^Checked again: 20 labor hours .* It was 38\.$/)]);
    await s.as.mutation(api.availability.setWeek, { companyId: s.companyId, cleanerId: ann, windows: [{ weekday: 2, startMinute: 480, endMinute: 1020 }] });
    await soon(s.t, 5 * MINUTE);
    expect(await count()).toBe(2);

    // The gap is filled by people nobody recruited for it: it closes, and nothing more is asked of Recruiter.
    await s.ready("Bea");
    await s.ready("Cal");
    await soon(s.t, 5 * MINUTE);
    expect((await all(s.t, "agentConversations"))[0]).toMatchObject({ status: "resolved", outcome: "A later capacity check shows no short day." });
    expect((await all(s.t, "agentSubscriptions")).every((row) => row.status !== "active")).toBe(true);
    expect((await all(s.t, "agentRequests"))[0].state).toBe("resolved");
    expect((await all(s.t, "tasks")).filter((row) => row.agent === "recruiter").map((row) => row.status)).toEqual(["cancelled"]);
    const before = await count();
    await s.ready("Dee");
    await s.look();
    await soon(s.t, DAY);
    expect(await count()).toBe(before);
    expect(await all(s.t, "hiringNeeds")).toEqual([]);
    expect(await all(s.t, "agentConversations")).toHaveLength(1);
  }, LONG);

  it("keeps one account of one shortage however often it is looked at, and gives another figure for another schedule", async () => {
    const s = await shortage({ visits: 5 });
    for (let i = 0; i < 4; i += 1) await s.look();
    await soon(s.t, MINUTE);
    expect(await all(s.t, "agentConversations")).toHaveLength(1);
    expect(await all(s.t, "agentRequests")).toHaveLength(1);
    // Five four-hour visits on each day leave 11 hours short, not 19.
    expect((await said(s.t))[0].text).toContain("22 labor hours");
  }, LONG);
});

describe("Care, Quality, Retention and Dispatch: a service recovery", () => {
  const SCOPE = "A full clean of the home.\n- Bathroom: Clean the shower\n- Kitchen: Wipe kitchen counters";
  async function complaint(checklist: { label: string; state: "done" | "skipped"; skipReason?: string }[] = [{ label: "Clean the shower", state: "skipped", skipReason: "Not done" }, { label: "Wipe kitchen counters", state: "done" }]) {
    const s = await qualitySetup();
    await switchOn(s.t, s.companyId);
    await s.publishCompany();
    const visit = await s.submitted({ scope: SCOPE, checklist, after: 3 });
    await s.as.mutation(api.jobs.reviewCompletion, { companyId: s.companyId, jobId: visit, decision: "close" });
    await flush(s.t);
    const text = async (body: string, eventId: string) => {
      await s.t.mutation(internal.inbound.telnyx, { eventId, to: s.smsNumber, from: CUSTOMER_PHONE, body, receivedAt: Date.now() });
      await flush(s.t);
      await flush(s.t);
    };
    await text("The shower still looks dirty from the last visit", "evt-1");
    const shared = async () => (await all(s.t, "agentConversations")).find((row) => row.key?.startsWith("retentionCases:"))!;
    const view = async () => (await s.as.query(api.agentCollab.get, { companyId: s.companyId, conversationId: (await shared())._id }))!;
    const promotion = (agent: Agent) => s.t.run((ctx) => checkSend(ctx, { companyId: s.companyId, channel: "sms", to: CUSTOMER_PHONE, recipient: { kind: "customer", id: s.place.customerId }, category: "marketing", origin: "agent", agent, now: Date.now() }));
    return { ...s, visit, text, shared, view, promotion };
  }

  it("keeps one account across the agents, with the report, the record, the promise and the visit apart, to the customer's answer", async () => {
    const s = await complaint();
    const texts = () => all(s.t, "messages").then((rows) => rows.filter((row) => row.customerId === s.place.customerId && row.purpose !== "member_notice"));
    const firstTexts = await texts();
    let shown = await s.view();
    expect(shown.participants).toEqual(["quality", "customer-care", "retention"]);
    // What the customer said is a report; what Care promised is on record with its time.
    const care = shown.messages.find((row) => row.from.agent === "customer-care")!;
    expect(care.evidence.map((row) => row.kind)).toEqual(["reported", "verified"]);
    expect(care.text).toMatch(/^The customer reported a problem: .* Care told them they would hear back by Wed, Mar 3 at/);
    expect(shown.dueAt).toBeLessThan(Date.now() + 25 * HOUR);
    expect(shown.milestones.map((row) => row.state)).toEqual(["waiting", "waiting", "waiting"]);
    // Dispatch isn't in it until there is a visit to staff, and no agent promotes to this customer meanwhile.
    expect(shown.messages.some((row) => row.to?.agent === "dispatch")).toBe(false);
    for (const agent of ["marketing", "retention", "sales"] as const) expect(await s.promotion(agent)).toMatchObject({ ok: false });

    // A second message about the same thing joins it.
    await s.text("Any news about the shower?", "evt-2");
    expect((await all(s.t, "agentConversations")).filter((row) => row.key?.startsWith("retentionCases:"))).toHaveLength(1);

    // A manager confirms the finding, and the Owner sets the pay: one visit is booked, and Dispatch hears what it needs.
    const qcase = (await s.qcases()).find((row) => row.jobId === s.visit)!;
    const finding = (await s.findings()).find((row) => row.caseId === qcase._id && row.category === "service_miss")!;
    await s.as.mutation(api.quality.reviewFindingAction, { companyId: s.companyId, findingId: finding._id, action: "confirm" });
    await s.as.mutation(api.quality.proposeCorrectionAction, { companyId: s.companyId, caseId: qcase._id, findingIds: [finding._id], areas: ["shower"], scope: "targeted", afterPhotos: 1, checklistLabels: ["shower"], inspection: false });
    await s.setPay(5000);
    await s.later(11 * MINUTE);
    shown = await s.view();
    const quality = shown.messages.find((row) => row.from.agent === "quality")!;
    expect(quality.text).toBe('The visit\'s own record shows: "Clean the shower" was marked skipped ("Not done").');
    expect(quality.evidence[0]).toMatchObject({ kind: "verified", withheld: false });
    const dispatch = shown.messages.find((row) => row.to?.agent === "dispatch")!;
    expect(dispatch.text).toMatch(/^A correction visit is on the schedule: Tue, Mar 9 at 10:00 AM, 45 minutes, 1 cleaner, for the shower\. It needs an accepted crew\.$/);
    expect(shown.participants).toContain("dispatch");
    const booked = (await all(s.t, "agentConversationMessages")).length;
    const jobId = (await s.corrections())[0].correctionJobId!;

    // The crew's report is the visit's milestone only.
    await s.t.run(async (ctx) => {
      await ctx.db.insert("checklistItems", { companyId: s.companyId, jobId, order: 1, label: "Clean the shower", requiresPhoto: false, state: "done" });
      const assignmentId = await ctx.db.insert("assignments", { companyId: s.companyId, jobId, cleanerId: s.cleaners.Rosa, status: "cancelled", scope: "Correction", payCents: 0, offeredAt: Date.now(), respondBy: Date.now() });
      await ctx.db.insert("evidence", { companyId: s.companyId, jobId, assignmentId, cleanerId: s.cleaners.Rosa, kind: "after", storageId: await ctx.storage.store(new Blob(["c"], { type: "image/jpeg" })), clientKey: "c1", uploadedAt: Date.now() });
    });
    await s.finish(jobId);
    await s.later(11 * MINUTE);
    shown = await s.view();
    expect(shown.milestones.map((row) => [row.key, row.state])).toEqual([["visit", "done"], ["evidence", "done"], ["customer", "waiting"]]);
    expect(shown.status).not.toBe("resolved");
    expect(await s.promotion("marketing")).toMatchObject({ ok: false });

    // Only the customer's own answer ends it.
    const episode = (await s.cases()).find((row) => row.kind === "recovery")!;
    await s.as.mutation(api.retentionAgent.recordAnswer, { companyId: s.companyId, caseId: episode._id, answer: "resolved", note: "They called to say it's fine." });
    await flush(s.t);
    shown = await s.view();
    expect(shown.milestones.every((row) => row.state === "done")).toBe(true);
    expect(shown).toMatchObject({ status: "resolved", outcome: "The customer confirmed it is put right, and the case is closed." });
    expect((await all(s.t, "agentConversationMessages")).length).toBeGreaterThan(booked);
    // None of it wrote to the customer or started a model: what they got is Care's own thread, each text once.
    const after = await texts();
    expect([...new Set(after.map((row) => row.purpose))]).toEqual(["client_care_reply"]);
    expect(new Set(after.map((row) => row.body)).size).toBe(after.length);
    expect(firstTexts.length).toBeGreaterThan(0);
    expect(await all(s.t, "agentRuns")).toEqual([]);
  }, LONG);

  it("says the record can't tell when the checklist only says done", async () => {
    const s = await complaint([{ label: "Clean the shower", state: "done" }, { label: "Wipe kitchen counters", state: "done" }]);
    const shown = await s.view();
    const quality = shown.messages.find((row) => row.from.agent === "quality");
    if (quality) {
      expect(quality.text).toBe("The visit's record doesn't show what was missed. The report stands as a report until a person reviews it.");
      expect(quality.unknowns.join(" ")).toContain("the record alone can't show how well");
    }
    expect(shown.messages.some((row) => row.text.includes("was marked skipped"))).toBe(false);
    expect(shown.milestones[1]).toMatchObject({ key: "evidence", state: "waiting" });
  }, LONG);

  /** The crew has reported the visit done and nobody has closed it yet when the customer writes. */
  async function early(options: { off?: boolean; between?: boolean } = {}) {
    const s = await qualitySetup();
    if (options.off) await withhold(s.t, s.companyId);
    await s.publishCompany();
    const visit = await s.submitted({ scope: SCOPE, checklist: [{ label: "Clean the shower", state: "skipped", skipReason: "Not done" }, { label: "Wipe kitchen counters", state: "done" }], after: 3 });
    // A second visit since, so the report could be about either.
    if (options.between) await s.submitted({ startsAt: (await s.t.run((ctx) => ctx.db.get(visit)))!.startsAt + 30 * MINUTE, scope: SCOPE, after: 1 });
    const text = async (body: string, eventId: string) => {
      await s.t.mutation(internal.inbound.telnyx, { eventId, to: s.smsNumber, from: CUSTOMER_PHONE, body, receivedAt: Date.now() });
      await flush(s.t);
      await flush(s.t);
    };
    await text("The shower still looks dirty from the last visit", "evt-early");
    const recoveries = async () => (await s.cases()).filter((row) => row.kind === "recovery");
    const shared = async () => (await all(s.t, "agentConversations")).filter((row) => row.key?.startsWith("retentionCases:"));
    const opened = await recoveries();
    const close = async () => {
      await s.as.mutation(api.jobs.reviewCompletion, { companyId: s.companyId, jobId: visit, decision: "close" });
      await flush(s.t);
    };
    /** A person confirms what the checklist shows, and proposes the correction. */
    const correct = async () => {
      if (!(await s.qcases()).some((row) => row.jobId === visit)) await s.as.mutation(api.quality.reportConcern, { companyId: s.companyId, jobId: visit, words: "The shower was marked skipped." });
      await flush(s.t);
      const qcase = (await s.qcases()).find((row) => row.jobId === visit)!;
      const finding = (await s.findings()).find((row) => row.caseId === qcase._id && row.category === "service_miss")!;
      await s.as.mutation(api.quality.reviewFindingAction, { companyId: s.companyId, findingId: finding._id, action: "confirm" });
      await s.as.mutation(api.quality.proposeCorrectionAction, { companyId: s.companyId, caseId: qcase._id, findingIds: [finding._id], areas: ["shower"], scope: "targeted", afterPhotos: 1, checklistLabels: ["shower"], inspection: false });
      await flush(s.t);
      return qcase._id;
    };
    return { ...s, visit, text, recoveries, shared, opened, close, correct };
  }

  it("keeps one case and one conversation when the customer writes before the visit is closed", async () => {
    const s = await early();
    expect(s.opened).toHaveLength(1);
    expect(s.opened[0].jobId).toBeUndefined();
    await s.close();
    const qcase = await s.correct();
    const cases = await s.recoveries();
    expect(cases).toHaveLength(1);
    expect(cases[0]).toMatchObject({ _id: s.opened[0]._id, jobId: s.visit });
    expect((await s.qcases()).find((row) => row._id === qcase)!.retentionCaseId).toBe(cases[0]._id);
    const shared = await s.shared();
    expect(shared).toHaveLength(1);
    // Seen from the visit too, and the correction is on this case.
    const links = await s.as.query(api.agentCollab.forRecord, { companyId: s.companyId, table: "jobs", id: s.visit });
    expect(JSON.stringify(links)).toContain(shared[0]._id);
    // Written again once it is closed: the same case still.
    await s.text("The shower is still dirty", "evt-again");
    expect(await s.recoveries()).toHaveLength(1);
    expect(await s.shared()).toHaveLength(1);
  }, LONG);

  it("joins the early report when the office writes the same concern down after the visit is closed, and Quality looks at it once", async () => {
    const s = await early();
    await s.close();
    for (const words of ["They called: the shower was missed.", "They called again about the shower."]) {
      await s.as.mutation(api.retentionAgent.openCase, { companyId: s.companyId, customerId: s.place.customerId, jobId: s.visit, description: words, origin: "staff" });
      await flush(s.t);
    }
    const cases = await s.recoveries();
    expect(cases).toHaveLength(1);
    expect(cases[0]).toMatchObject({ _id: s.opened[0]._id, jobId: s.visit });
    expect((await s.qcases()).filter((row) => row.jobId === s.visit && row.retentionCaseId === cases[0]._id)).toHaveLength(1);
    expect(await s.shared()).toHaveLength(1);
  }, LONG);

  it("ties nothing when the report could be about a later visit, or while agents don't work together", async () => {
    const two = await early({ between: true });
    await two.close();
    await two.correct();
    expect((await two.recoveries()).find((row) => row._id === two.opened[0]._id)!.jobId).not.toBe(two.visit);
    const off = await early({ off: true });
    await off.close();
    await off.correct();
    expect((await off.recoveries()).find((row) => row._id === off.opened[0]._id)!.jobId).toBeUndefined();
    expect(await off.recoveries()).toHaveLength(2);
  }, LONG);

  it("tells the responsible person once when the promise is past its time", async () => {
    const s = await complaint();
    const row = await s.shared();
    vi.setSystemTime(row.dueAt! + MINUTE);
    for (let i = 0; i < 3; i += 1) await s.t.mutation(internal.agents.collab.deliver.sweep, {});
    const tasks = (await all(s.t, "tasks")).filter((task) => task.key === `collab.overdue:${row._id}`);
    expect(tasks).toHaveLength(1);
    expect(tasks[0].title).toMatch(/^Overdue: /);
    expect((await said(s.t)).filter((message) => message.text.startsWith("The promised response is past its time"))).toHaveLength(1);
  }, LONG);

  it("repeats nothing of a restricted case where managers read", async () => {
    const s = await complaint();
    const own = (await s.qcases())[0];
    await s.t.run((ctx) => ctx.db.patch(own._id, { restricted: true, happened: "Alleged theft." } as never));
    await s.t.run((ctx) => recordEvent(ctx, { companyId: s.companyId, type: "quality_case.opened", actor: { kind: "agent", agent: "quality" }, subject: { table: "qualityCases", id: own._id } }));
    expect(JSON.stringify(await said(s.t))).not.toContain("theft");
  }, LONG);
});

describe("Selestial AI: one objective, several agents", () => {
  const ASK = "Add $10,000 in monthly recurring revenue over 90 days without lowering service quality";
  async function objective() {
    const s = await world({ plan: "expand" });
    const request = { kind: "sales.net_recurring" as const, mode: "add" as const, amountCents: 1_000_000, deadline: { kind: "days" as const, days: 90 }, team: true };
    const { objectiveId } = await s.as.mutation(api.objectives.saveDraft, { companyId: s.companyId, request, requestKey: "grow-1" });
    await s.as.mutation(api.objectives.start, { companyId: s.companyId, objectiveId, revision: 1 });
    await soon(s.t, MINUTE);
    const parts = [
      { agent: "sales", question: "How many open recurring quotes do we have?" },
      { agent: "dispatch", question: "How much room does the schedule have?" },
      { agent: "quality", question: "Are complaints steady enough to grow?" },
      { agent: "marketing", question: "What demand could we bring in?", required: false },
    ];
    const ask = async (input: Record<string, unknown> = {}) => {
      mockChat.script = [{ toolCalls: [{ name: "ask_team", input: { question: ASK, parts, objectiveId, ...input } }] }, { text: "I asked them. The answers come together below." }];
      const { conversationId } = await s.as.mutation(api.chat.send, { companyId: s.companyId, text: `${ASK}. Don't contact customers or spend anything yet.`, clientKey: `ask-${Math.random()}` });
      return conversationId as Id<"conversations">;
    };
    const shared = async () => (await s.conversations()).filter((row) => row.origin.kind === "selestial");
    const questions = async () => (await s.requests()).filter((row) => row.from === undefined);
    return { ...s, objectiveId, ask, shared, questions, world: s as World };
  }
  const look = { name: "look_up", input: { tool: "list_jobs", arguments: JSON.stringify({ from: "2027-03-05", to: "2027-03-05" }) } };
  const says = (answer: string, more: Record<string, unknown> = {}) => (shown: Shown): MockTurn => {
    if (!goalOf(shown).includes("requestId")) return { text: "Step noted." };
    return calledBefore(shown, "reply_to_agent") ? { text: "Sent." } : { toolCalls: [look, { name: "reply_to_agent", input: { requestId: requestIn(goalOf(shown)), answer, ...more } }] };
  };

  it("puts the answers together from records, says what is missing and where they disagree, and starts none of the plan again", async () => {
    const s = await objective();
    const stepRuns = (await s.runs()).filter((run) => run.objective?.objectiveId === s.objectiveId).length;
    play({
      Sales: says("Room for about 20 weekly clients.", { findings: [{ metric: "weeklyClientsWeCanAdd", value: "20" }] }),
      Dispatch: says("Room for about 8 weekly clients.", { findings: [{ metric: "weeklyClientsWeCanAdd", value: "8" }], unknowns: ["Summer time off isn't in yet."] }),
      Quality: says("No open complaints.", {}),
      // The optional one never answers.
      Marketing: (shown) => (goalOf(shown).includes("requestId") ? { text: "" } : { text: "Noted." }),
    });
    await s.ask();
    await soon(s.t, 10 * MINUTE);
    const [conversation] = await s.shared();
    expect(conversation).toMatchObject({ audience: "member", memberId: s.owner._id, objective: { objectiveId: s.objectiveId, revision: 1 }, restrictions: ["no_contact"] });
    const result = (await s.messages(conversation._id)).find((row) => row.kind === "resolution")!;
    expect(result.from).toEqual({ kind: "selestial" });
    for (const line of ["Sales: Room for about 20 weekly clients.", "Dispatch: Room for about 8 weekly clients.", "Quality: No open complaints.", "Nothing was started, sent, published or spent."]) expect(result.text).toContain(line);
    expect(result.text).toContain("They don't agree on weekly clients we can add (Sales says 20, Dispatch says 8).");
    expect(result.text).toContain("Not answered: Marketing.");
    expect(result.unknowns!.join(" ")).toContain("Dispatch: Summer time off isn't in yet.");
    expect(result.unknowns!.join(" ")).toContain("Marketing: ");
    // Every question was a look-up under the person's limits, and none of the plan's steps ran for it.
    const asked = (await s.runs()).filter((run) => run.collab?.conversationId === conversation._id);
    expect(asked.every((run) => run.collab!.readOnly === true && run.restrictions?.includes("no_contact") && run.objective?.step === "question")).toBe(true);
    expect((await s.runs()).filter((run) => run.objective?.objectiveId === s.objectiveId && run.objective.step !== "question")).toHaveLength(stepRuns);
    const states = await all(s.t, "objectiveStepStates");
    expect(states.some((row) => row.key === "question")).toBe(false);
    expect(await s.outbound()).toEqual([]);
    // It counts against the objectives' daily limit, and shows in the objective's own history.
    expect((await all(s.t, "objectiveEvents")).filter((row) => row.type === "dispatched" && row.words.includes("was asked a question"))).toHaveLength(4);
  }, LONG);

  it("gives what it has at the deadline and names who didn't answer", async () => {
    const s = await objective();
    play({ Sales: says("Four open recurring quotes."), Dispatch: (shown) => (goalOf(shown).includes("requestId") ? { error: "overloaded" } : { text: "Noted." }), Quality: says("Steady."), Marketing: says("Two offers are ready to review.") });
    await s.ask({ dueInHours: 1 });
    await soon(s.t, 2 * HOUR);
    const [conversation] = await s.shared();
    const result = (await s.messages(conversation._id)).filter((row) => row.kind === "resolution");
    expect(result).toHaveLength(1);
    expect(result[0].text).toContain("Sales: Four open recurring quotes.");
    expect(result[0].unknowns!.some((row) => row.startsWith("Dispatch: "))).toBe(true);
    // Read later, it says the same, and that it's finished.
    mockChat.script = [{ toolCalls: [{ name: "read_team_answer", input: { conversationId: conversation._id } }] }, { text: "Dispatch never answered." }];
    await s.as.mutation(api.chat.send, { companyId: s.companyId, text: "What did they say?", clientKey: "read-1" });
    await soon(s.t, MINUTE);
    expect(await chatResult(s.t, "read_team_answer")).toMatchObject({ finished: true, parts: expect.arrayContaining([expect.objectContaining({ agent: "dispatch", answer: null })]) });
  }, LONG);

  it("asks again when the plan changes while the question is out, and never mixes the two", async () => {
    const s = await objective();
    let version = 1;
    const part = (shown: Shown) => says(`Answer for version ${version}.`)(shown);
    play({ Sales: part, Dispatch: part, Quality: part, Marketing: part });
    await s.ask();
    await until(s.t, async () => (await s.questions()).filter((row) => row.state === "answered").length >= 2);
    await s.as.mutation(api.objectives.revise, { companyId: s.companyId, objectiveId: s.objectiveId, revision: 1, change: { target: 800_000 }, reason: "A smaller first step", confirm: true });
    version = 2;
    await soon(s.t, 10 * MINUTE);
    const [conversation] = await s.shared();
    expect(conversation.objective!.revision).toBe(2);
    const results = (await s.messages(conversation._id)).filter((row) => row.kind === "resolution");
    expect(results).toHaveLength(1);
    expect(results[0].text).toContain("Answer for version 2.");
    expect(results[0].text).not.toContain("Answer for version 1.");
  }, LONG);

  it("won't go past the objectives' daily limit, and needs a person who may use each agent", async () => {
    process.env.OBJECTIVES_DAILY_RUN_CAP = "4";
    try {
      const s = await objective();
      play({});
      await s.ask();
      await soon(s.t, MINUTE);
      expect(await s.shared()).toEqual([]);
      const office = await addMember(s.t, s.as, s.companyId, "office-b", "office");
      mockChat.script = [{ toolCalls: [{ name: "ask_team", input: { question: "x", parts: [{ agent: "sales", question: "a" }, { agent: "dispatch", question: "b" }] } }] }, { text: "I can't." }];
      await office.mutation(api.chat.send, { companyId: s.companyId, text: "Ask them all", clientKey: "office-1" });
      await soon(s.t, MINUTE);
      expect(await s.shared()).toEqual([]);
    } finally {
      delete process.env.OBJECTIVES_DAILY_RUN_CAP;
    }
  }, LONG);
});

describe("Work a company's own workflow starts", () => {
  it("asks, waits and goes on by itself, for the people who run the company, and never twice", async () => {
    const s = await careSetup();
    const w = studio(s);
    await w.enable();
    await s.t.run((ctx) => ctx.db.patch(s.companyId, { plan: "expand" }));
    await switchOn(s.t, s.companyId);
    for (const agent of ["marketing", "dispatch"] as const) await s.t.run((ctx) => ctx.db.insert("agentRuntimeSettings", { companyId: s.companyId, agent, enabled: true, updatedAt: Date.now() }));
    const row = templateOf("reengage");
    if (row?.status !== "ready") throw new Error("no template");
    const quiet: Definition = {
      ...row.definition,
      steps: [
        { id: "ask", kind: "action", action: "team.ask_agent", title: "Ask Marketing", inputs: { agent: "marketing", note: "Prepare one campaign for quiet clients, only if the schedule has room. Don't start it." }, control: "automatic", onFailure: "person", next: "done" },
        row.definition.steps.find((step) => step.id === "done")!,
      ],
      start: "ask",
    };
    play({
      Marketing: (shown) => {
        if (goalOf(shown).includes("was waiting for")) return { text: `Room confirmed: ${/answered: <said by="Dispatch">([^<]*)</.exec(goalOf(shown))?.[1]}` };
        return calledBefore(shown, "ask_agent") ? { text: "Asked Dispatch about room first." } : { toolCalls: [{ name: "ask_agent", input: { agent: "dispatch", needAnswer: true, task: "Does the schedule have room for more visits next week?" } }] };
      },
      Dispatch: (shown) => (calledBefore(shown, "reply_to_agent") ? { text: "Sent." } : { toolCalls: [{ name: "look_up", input: { tool: "list_jobs", arguments: JSON.stringify({ from: "2027-03-08", to: "2027-03-12" }) } }, { name: "reply_to_agent", input: { requestId: requestIn(goalOf(shown)), answer: "Yes, most of it is open." } }] }),
    });
    await w.live("Fill quiet weeks", quiet);
    const signal = () => s.t.run((ctx) => raiseSignal(ctx as never, { companyId: s.companyId, kind: "plan_missing_visit", key: "test:quiet", basis: "fact", customerId: s.place.customerId, segment: "residential_recurring", what: "Their weekly plan has no visit booked.", source: { table: "customers", id: s.place.customerId, label: "Dana" }, occurredAt: Date.now(), suggestedAction: "Check in." }));
    await signal();
    await flush(s.t);
    await soon(s.t, 10 * MINUTE);
    const runs = (await all(s.t, "agentRuns")).filter((run) => run.agent === "marketing");
    expect(runs.map((run) => [run.trigger.name, run.status])).toEqual([["workflow.step", "done"], ["agent.reply", "done"]]);
    expect(runs[1].result).toBe("Room confirmed: Yes, most of it is open.");
    expect(runs[1].requestedBy).toBeUndefined();
    const [conversation] = await all(s.t, "agentConversations");
    expect(conversation).toMatchObject({ audience: "managers", status: "resolved", outcome: runs[1].result });
    // The workflow's own step was done when Marketing took it, as always; nobody got a second task for it.
    expect((await w.runs()).map((run) => run.status)).toEqual(["completed"]);
    expect((await all(s.t, "tasks")).filter((task) => task.key?.startsWith("collab:"))).toEqual([]);
    const outside = await s.t.run((ctx) => ctx.db.query("agentThreadMessages").collect());
    expect(outside.filter((message) => message.role === "user")).toEqual([]);
  }, LONG);
});

describe("What the others know, are doing, and will be told", () => {
  it("answers what Care promised and what changed since yesterday, with where each line comes from", async () => {
    const s = await qualitySetup();
    await switchOn(s.t, s.companyId);
    await s.submitted({ scope: "Clean the shower", after: 1 });
    await s.t.mutation(internal.inbound.telnyx, { eventId: "evt-9", to: s.smsNumber, from: CUSTOMER_PHONE, body: "The shower still looks dirty from the last visit", receivedAt: Date.now() });
    await flush(s.t);
    await flush(s.t);
    const about = `customers:${s.place.customerId}`;
    play({ Sales: (shown) => (calledBefore(shown, "get_shared_context") ? { text: "Noted." } : { toolCalls: [{ name: "get_shared_context", input: { about, sinceHours: 24 } }] }) });
    await s.as.mutation(api.agentChat.send, { companyId: s.companyId, agent: "sales", text: "What has Care already promised this customer?" });
    await soon(s.t, MINUTE);
    const known = (lastTools(mockAgentLLM.seen.filter((shown) => agentIn(shown) === "Sales").at(-1)!)[0].result as { known: { topic: string; says: string; kind: string; asOf: string }[] }).known;
    expect(known.find((row) => row.topic === "promise")).toMatchObject({ says: expect.stringMatching(/^Care promised: ".+", by Wed, Mar 3 at/), kind: "verified" });
    expect(known.find((row) => row.topic === "constraint")!.says).toMatch(/open issue|concern/);
    expect(known.every((row) => !Number.isNaN(Date.parse(row.asOf)))).toBe(true);

    mockChat.script = [{ toolCalls: [{ name: "read_shared_context", input: { about, sinceHours: 24 } }] }, { text: "Care promised a call back." }];
    await s.as.mutation(api.chat.send, { companyId: s.companyId, text: "What changed for Dana since yesterday?", clientKey: "since-1" });
    await soon(s.t, MINUTE);
    const data = (await chatResult(s.t, "read_shared_context")) as { known: { topic: string; says: string }[] };
    expect(data.known.filter((row) => row.topic === "change").length).toBeGreaterThan(0);
  }, LONG);

  it("says who can take work, and tells an agent once about the change it asked for, never about its own act", async () => {
    const s = await world();
    const cleanerId = await s.cleaner("Maya");
    const jobId = await s.as.mutation(api.jobs.create, { companyId: s.companyId, customerId: s.customerId, propertyId: s.propertyId, serviceType: "standard", scope: "Clean", startsAt: MONDAY + 4 * DAY + 2 * HOUR, endsAt: MONDAY + 4 * DAY + 5 * HOUR, priceCents: 20000 });
    await s.t.run((ctx) => ctx.db.patch(s.companyId, { pausedAgents: ["marketing"] }));
    const heard: string[] = [];
    play({
      Retention: (shown) => {
        if (goalOf(shown).includes("Something you asked to hear about happened")) return (heard.push(goalOf(shown)), { text: "Noted." });
        if (!calledBefore(shown, "subscribe_to_event")) return { toolCalls: [{ name: "get_agent_status", input: {} }, { name: "subscribe_to_event", input: { change: "visit_crew_changed", about: `jobs:${jobId}`, purpose: "Tell the customer who is coming." } }, { name: "subscribe_to_event", input: { change: "visit_crew_changed", about: `jobs:${jobId}`, purpose: "Again." } }, { name: "subscribe_to_event", input: { change: "visit_crew_changed", about: "jobs:nope", purpose: "x" } }, { name: "list_subscriptions", input: {} }] };
        return { text: "I'll hear when it changes." };
      },
    });
    await s.chat("Tell me when the crew for Friday changes.", "retention");
    await soon(s.t, MINUTE);
    const steps = (await s.steps((await s.runs())[0]._id)).filter((step) => step.kind === "tool");
    const status = JSON.parse(steps[0].output!).result.agents as { agent: string; canTakeWork: boolean; why?: string }[];
    expect(status.find((row) => row.agent === "marketing")).toMatchObject({ canTakeWork: false, why: expect.stringMatching(/paused/) });
    expect(status.find((row) => row.agent === "dispatch")).toMatchObject({ canTakeWork: true });
    expect(steps[2].output).toContain("Already watching for that");
    expect(steps[3].why).toContain("no such record");
    expect((await s.subscriptions()).filter((row) => row.status === "active")).toHaveLength(1);

    const assignmentId = await s.t.run((ctx) => ctx.db.insert("assignments", { companyId: s.companyId, jobId, cleanerId, status: "offered", scope: "Clean", payCents: 8000, offeredAt: Date.now(), respondBy: Date.now() + DAY }));
    const crewEvent = (type: string, actor: Parameters<typeof recordEvent>[1]["actor"]) => s.t.run((ctx) => recordEvent(ctx, { companyId: s.companyId, type, actor, subject: { table: "assignments", id: assignmentId }, data: { jobId } }));
    // Its own act wakes nobody.
    await crewEvent("assignment.cancelled", { kind: "agent", agent: "retention" });
    await soon(s.t, 5 * MINUTE);
    expect(heard).toEqual([]);
    // Two changes close together are one message, and it was asked for once.
    await crewEvent("assignment.declined", { kind: "system" });
    await crewEvent("assignment.accepted", { kind: "system" });
    await soon(s.t, 5 * MINUTE);
    await crewEvent("assignment.cancelled", { kind: "system" });
    await soon(s.t, 5 * MINUTE);
    expect(heard).toHaveLength(1);
    expect(heard[0]).toContain("Tell the customer who is coming.");
    expect((await s.subscriptions())[0]).toMatchObject({ status: "done", timesFired: 1 });
  }, LONG);
});
