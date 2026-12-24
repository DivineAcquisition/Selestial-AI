/**
 * @vitest-environment edge-runtime
 *
 * A published workflow owns the work it covers (docs/workflows/16-workspace-build.md, "One owner for each action").
 *
 * In production the agent runtime takes events and schedules by default (agents/runtime/takeover.ts), and the older
 * paths stand down for the actions its tools carry out. The other workflow tests run with that default off
 * (tests/setupBilling.ts), so these hold the same journeys with it ON: the reminder, the cover offers and the check-ins
 * a published revision schedules still go, on the revision's timing, and the runtime's own tools leave those records
 * alone. A company with nothing published keeps the runtime's behavior, unchanged.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { careSetup, HOUR } from "../tests/careHarness";
import { dispatchTestEnv, linkFor } from "../tests/dispatchHarness";
import { AREA, person, staffWith, type T } from "../tests/harness";
import { emailsTo, flush as recruiterFlush, indeedApplication, later, recruiterTestEnv, setup as recruiterSetup } from "../tests/recruiterHarness";
import { agentSetup, agentTestEnv, flush, PROSPECT } from "../tests/salesHarness";
import { oakStreet, DROP, PHONE } from "../tests/oakStreetHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { authorityFor } from "./lib/authority";
import type { Agent } from "./lib/statuses";
import { atLocalMinute, startOfDate } from "./lib/time";
import { resetMockAgentLLM } from "./agents/runtime/providers/mock";
import { enqueueAgentRun } from "./agents/runtime/runs";

const TZ = "America/Chicago";
const local = (date: string, hour: number, minute = 0) => atLocalMinute(startOfDate(date, TZ), hour * 60 + minute, TZ);
const MARIA = "maria.lopez@example.test";

/** Production's default: agents take events and schedules by themselves. */
function runtimeOn() {
  process.env.AGENT_EVENTS_DEFAULT = "on";
  process.env.AGENT_LLM_PROVIDER = "mock";
  resetMockAgentLLM();
}

async function enableWorkflows(t: T, companyId: Id<"companies">, enabled = true) {
  const staff = person("staff-ada");
  await staffWith(t, staff, []);
  await t.withIdentity(staff).mutation(api.workflows.setEnabled, { companyId, enabled });
}

/** One use of a runtime tool, on a run nobody asked for (an event) or one a person asked for. */
async function runTool(t: T, companyId: Id<"companies">, agent: Agent, entityKey: string, name: string, input: unknown, key = name) {
  const queued = await t.run((ctx) => enqueueAgentRun(ctx as unknown as MutationCtx, { companyId, agent, trigger: { kind: "manual", name: "test" }, entityKey, dedupKey: key, goal: "Handle it." }));
  if (!queued || !("runId" in queued)) throw new Error("The runtime did not start a run.");
  return t.mutation(internal.agents.runtime.loop.callTool, { runId: queued.runId, call: { id: `call-${key}`, name, input } });
}

const takenOver = (t: T, companyId: Id<"companies">, action: string) => t.run(async (ctx) => (await authorityFor(ctx as unknown as MutationCtx, companyId, action)).kind);

let undo = () => {};
afterEach(() => {
  undo();
  delete process.env.AGENT_LLM_PROVIDER;
  delete process.env.EMAIL_PROVIDER;
});

describe("with the agent runtime on, Recruiter's published reminders", { timeout: 20_000 }, () => {
  beforeEach(() => {
    undo = recruiterTestEnv();
  });

  async function invited(publish: boolean) {
    const s = await recruiterSetup();
    if (publish) {
      await enableWorkflows(s.t, s.companyId);
      const { version } = await s.as.mutation(api.workflowsRecruiter.saveDraft, { companyId: s.companyId, settings: { hours: [24] }, expectedVersion: null });
      await s.as.mutation(api.workflowsRecruiter.testRun, { companyId: s.companyId, draftVersion: version });
      await s.as.mutation(api.workflowsRecruiter.publish, { companyId: s.companyId, draftVersion: version });
    }
    await s.as.mutation(api.recruiterAutomation.set, { companyId: s.companyId, key: "application_links", on: true });
    await s.as.mutation(api.recruiterAutomation.set, { companyId: s.companyId, key: "reminders", on: true });
    await s.receive(indeedApplication());
    const { applicationId } = (await s.applications()).find((row) => row.contact.address === MARIA)!;
    expect(emailsTo(MARIA)).toHaveLength(1);
    runtimeOn();
    return { ...s, applicationId };
  }
  const reminders = () => emailsTo(MARIA).filter((email) => /^Reminder: /.test(email.subject));
  /** Reminders handed to the outbox, which may hold them for the company's sending hours. */
  const planned = async (t: T) => (await t.run((ctx) => ctx.db.query("messages").collect())).filter((row) => row.purpose === "application_follow_up").length;

  it("go on the revision's schedule, once, and the runtime's own reminder tool leaves the applicant alone", async () => {
    const s = await invited(true);
    // The runtime does take this action over for work no revision covers.
    expect(await takenOver(s.t, s.companyId, "recruiter.follow_up")).toBe("paused");
    await later(s.t, 23 * HOUR);
    const early = await runTool(s.t, s.companyId, "recruiter", `applications:${s.applicationId}`, "send_application_reminder", { applicationId: s.applicationId });
    expect(early.isError).toBe(true);
    expect(JSON.stringify(early)).toMatch(/revision 1/);
    expect(reminders()).toHaveLength(0);
    await later(s.t, 90 * 60_000);
    expect(reminders()).toHaveLength(1);
    await later(s.t, 3 * 24 * HOUR);
    await recruiterFlush(s.t);
    expect(reminders()).toHaveLength(1);
  });

  it("go at the Playbook's times when nothing is published and no run of Recruiter's is on the applicant, one at a time", async () => {
    const s = await invited(false);
    expect(await takenOver(s.t, s.companyId, "recruiter.follow_up")).toBe("paused");
    await later(s.t, 47 * HOUR);
    expect(await planned(s.t)).toBe(0);
    await later(s.t, 2 * HOUR);
    expect(await planned(s.t)).toBe(1);
    for (let i = 0; i < 6; i += 1) await later(s.t, HOUR);
    expect(await planned(s.t)).toBe(1);
    // The second is due at 120 hours, and goes once.
    await later(s.t, 67 * HOUR);
    expect(await planned(s.t)).toBe(2);
    await later(s.t, 2 * 24 * HOUR);
    expect(await planned(s.t)).toBe(2);
  });

  it("wait while a run is on the applicant", async () => {
    const s = await invited(false);
    await later(s.t, 47 * HOUR);
    await s.t.run((ctx) => enqueueAgentRun(ctx as unknown as MutationCtx, { companyId: s.companyId, agent: "recruiter", trigger: { kind: "event", name: "application.reply_answered" }, entityKey: `applications:${s.applicationId}`, dedupKey: "reply", goal: "Read it.", delayMs: 3 * HOUR }));
    await s.t.run(async (ctx) => {
      const run = (await ctx.db.query("agentRuns").collect()).find((row) => row.dedupKey === "reply")!;
      await ctx.db.patch(run._id, { status: "running", heartbeatAt: Date.now() });
    });
    await later(s.t, 2 * HOUR);
    expect(await planned(s.t)).toBe(0);
  });

  it("don't go to applicants from weeks ago, or two together after one went late", async () => {
    const old = await invited(false);
    // Nothing looked at reminders for eight days: both were due long ago.
    vi.advanceTimersByTime(8 * 24 * HOUR);
    await later(old.t, HOUR);
    expect(await planned(old.t)).toBe(0);
    expect((await old.ready()).map((row) => row.prepared?.kind)).toEqual(["reminder"]);
  });

  it("count the next one from when the last really went, so two never go together", async () => {
    const s = await invited(false);
    // The first was due at 48 hours, is looked at after 94, and is then held for the company's sending hours.
    vi.advanceTimersByTime(90 * HOUR);
    for (let i = 0; i < 50 && (await planned(s.t)) < 2; i += 1) await later(s.t, 4 * HOUR);
    const [first, second] = (await s.t.run((ctx) => ctx.db.query("messages").collect())).filter((row) => row.purpose === "application_follow_up");
    // The Playbook's gap between the two: 120 hours less 48.
    expect(second.queuedAt - first.sentAt!).toBeGreaterThanOrEqual(72 * HOUR);
    expect(second.queuedAt - first.sentAt!).toBeLessThan(80 * HOUR);
  });

  it("keep the next one's own time when a person skips one", async () => {
    const s = await invited(false);
    await s.t.run((ctx) => ctx.db.patch(s.applicationId, { remindersSkipped: 1 }));
    await later(s.t, 100 * HOUR);
    expect(await planned(s.t)).toBe(0);
    await later(s.t, 21 * HOUR);
    expect(await planned(s.t)).toBe(1);
  });

  it("wait for a person where reminders are not switched on, and keep to Recruiter's daily limit", async () => {
    const s = await invited(false);
    await s.as.mutation(api.agentRuntime.setAgent, { companyId: s.companyId, agent: "recruiter", enabled: true, dailySendCap: 0 });
    await later(s.t, 49 * HOUR);
    expect(await planned(s.t)).toBe(0);
    await s.as.mutation(api.agentRuntime.setAgent, { companyId: s.companyId, agent: "recruiter", dailySendCap: null });
    await s.as.mutation(api.recruiterAutomation.set, { companyId: s.companyId, key: "reminders", on: false });
    await later(s.t, HOUR);
    expect(await planned(s.t)).toBe(0);
    await s.as.mutation(api.recruiterAutomation.set, { companyId: s.companyId, key: "reminders", on: true });
    await later(s.t, HOUR);
    expect(await planned(s.t)).toBe(1);
  });

  it("stop with everything else under the owner's emergency stop", async () => {
    const s = await invited(true);
    await s.as.mutation(api.agentRuntime.setKillSwitch, { companyId: s.companyId, killed: true });
    await later(s.t, 25 * HOUR);
    expect(reminders()).toHaveLength(0);
  });
});

describe("with the agent runtime on, Sales' published quote follow-ups", () => {
  beforeEach(() => {
    undo = agentTestEnv();
  });

  it("go when the revision says, and the runtime neither sends nor plans one of its own", async () => {
    const s = await agentSetup({ autonomous: true });
    await enableWorkflows(s.t, s.companyId);
    const { version } = await s.as.mutation(api.workflowsSales.saveDraft, { companyId: s.companyId, settings: { kinds: ["residential"], steps: [{ wait: 1, unit: "business_days" }] }, expectedVersion: null });
    await s.as.mutation(api.workflowsSales.testRun, { companyId: s.companyId, draftVersion: version });
    await s.as.mutation(api.workflowsSales.publish, { companyId: s.companyId, draftVersion: version });
    vi.setSystemTime(local("2027-03-05", 16));
    await s.text(PROSPECT.phone, `House cleaning please, 3 bed 2 bath, ${AREA}`, "evt-ownership");
    await flush(s.t);
    const opportunity = (await s.opportunities()).at(-1)!;
    const [first] = (await s.followUps()).filter((row) => row.status === "scheduled");
    expect(first).toMatchObject({ purpose: "quote", rule: { revision: 1 } });
    runtimeOn();
    expect(await takenOver(s.t, s.companyId, "sales.follow_up")).toBe("paused");

    const body = "Hi Maria, checking in on your quote. Any questions?";
    const sent = await runTool(s.t, s.companyId, "sales", `salesOpportunities:${opportunity._id}`, "send_follow_up", { opportunityId: opportunity._id, body });
    expect(JSON.stringify(sent)).toMatch(/revision 1/);
    const planned = await runTool(s.t, s.companyId, "sales", `salesOpportunities:${opportunity._id}`, "schedule_follow_up", { opportunityId: opportunity._id, purpose: "quote", attempt: 1, reason: "No answer", preview: body }, "plan");
    expect(JSON.stringify(planned)).toMatch(/revision 1/);

    vi.setSystemTime(first.dueAt + 1000);
    await s.t.mutation(internal.salesFollowUps.due, { followUpId: first._id });
    await flush(s.t);
    expect(s.textsTo(PROSPECT.phone).filter((text) => /Checking in on your/.test(text))).toHaveLength(1);
  });
});

describe("with the agent runtime on, Dispatch's published call-out cover", () => {
  beforeEach(() => {
    undo = dispatchTestEnv();
    process.env.EMAIL_PROVIDER = "mock";
  });

  it("asks cleaners on the revision's window and limit, and the runtime places no offer of its own", async () => {
    const s = await oakStreet();
    runtimeOn();
    expect(await takenOver(s.t, s.companyId, "dispatch.run_backup_coverage")).toBe("paused");
    await s.drop();
    let offers = await s.offers();
    expect(offers.map((row) => [s.nameOf(row.cleanerId), row.status, row.respondBy])).toEqual([["Priya", "offered", DROP + 5 * 60_000]]);
    await s.t.mutation(api.links.declineOffer, { token: linkFor(PHONE.Priya, "offer") });
    const offered = await runTool(s.t, s.companyId, "dispatch", `jobs:${s.jobId}`, "offer_backup_cover", { jobId: s.jobId, cleanerId: s.cleaners.Sam });
    expect(JSON.stringify(offered)).toMatch(/revision 2/);
    await s.advance(1000);
    offers = await s.offers();
    // The revision's own next ask: Mia, who knows the home, not the cleaner the runtime named.
    expect(offers.map((row) => [s.nameOf(row.cleanerId), row.status])).toEqual([["Priya", "declined"], ["Mia", "offered"]]);
  });
});

describe("with the agent runtime on, Care's published complaint handling", () => {
  beforeEach(() => {
    undo = dispatchTestEnv();
  });

  it("acknowledges, checks in and comes to a person on the revision's schedule, with one responder", async () => {
    const s = await careSetup();
    await s.allow("care.send_update");
    await enableWorkflows(s.t, s.companyId);
    const { version } = await s.as.mutation(api.workflowsCare.saveDraft, { companyId: s.companyId, settings: { waits: [2, 6], seriousHours: 1 }, expectedVersion: null });
    await s.as.mutation(api.workflowsCare.testRun, { companyId: s.companyId, draftVersion: version });
    await s.as.mutation(api.workflowsCare.publish, { companyId: s.companyId, draftVersion: version });
    await s.completed({ scope: "A full clean." });
    runtimeOn();
    expect(await takenOver(s.t, s.companyId, "care.complaint_intake")).toBe("paused");
    await s.text("The kitchen counters weren't wiped at all");
    const [request] = await s.requests();
    expect(request).toMatchObject({ category: "complaint", status: "waiting_team", complaintRule: { revision: 1 } });
    expect(s.replies().at(-1)).toMatch(/I've passed it to our team to review/);
    const before = s.replies().length;

    for (const [name, input] of [
      ["escalate_complaint", { requestId: request._id, summary: "Counters", body: "So sorry, we're on it." }],
      ["send_client_update", { requestId: request._id, body: "A quick update from us." }],
    ] as const) {
      const used = await runTool(s.t, s.companyId, "customer-care", `careRequests:${request._id}`, name, input);
      expect(JSON.stringify(used), name).toMatch(/revision 1/);
    }
    expect(s.replies()).toHaveLength(before);

    vi.setSystemTime(Date.now() + 2 * HOUR + 60_000);
    await s.sweep();
    expect(s.replies().slice(before)).toEqual([expect.stringMatching(/A quick update: .* is still working on your request/)]);
    vi.setSystemTime(Date.now() + 6 * HOUR + 60_000);
    await s.sweep();
    expect((await s.requests())[0].status).toBe("waiting_owner");
  }, 20_000);
});
