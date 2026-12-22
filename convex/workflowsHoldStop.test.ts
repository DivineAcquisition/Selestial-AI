/**
 * @vitest-environment edge-runtime
 *
 * Hold, Stop and Resume for the five built-in workflows (lib/workflows/running.ts), through each agent's own path.
 *
 * Pause keeps its meaning everywhere: work already started finishes (the agents' own workflow tests hold that). Here:
 * on hold nothing goes, not even a message already prepared; resumed, it carries on without a burst of late messages;
 * stopped, the work ends for good and what still needs doing comes to a person.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { careSetup } from "../tests/careHarness";
import { dispatchTestEnv, flush as dispatchFlush, linkFor } from "../tests/dispatchHarness";
import { AREA, HOUR, person, staffWith, type T } from "../tests/harness";
import { DROP, oakStreet, PHONE } from "../tests/oakStreetHarness";
import { emailsTo, indeedApplication, later, recruiterTestEnv, setup as recruiterSetup } from "../tests/recruiterHarness";
import { agentSetup, agentTestEnv, flush, PROSPECT } from "../tests/salesHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { atLocalMinute, startOfDate } from "./lib/time";

const DAY = 24 * HOUR;
const MINUTE = 60_000;
const TZ = "America/Chicago";
const local = (date: string, hour: number, minute = 0) => atLocalMinute(startOfDate(date, TZ), hour * 60 + minute, TZ);
const FRIDAY_10AM = local("2027-03-05", 10);
const MONDAY_9AM = local("2027-03-08", 9);
const MARIA = "maria.lopez@example.test";

async function switchOn(t: T, companyId: Id<"companies">) {
  const staff = person("staff-ada");
  await staffWith(t, staff, []);
  await t.withIdentity(staff).mutation(api.workflows.setEnabled, { companyId, enabled: true });
}
const pauseRows = (t: T, companyId: Id<"companies">) => t.run(async (ctx) => (await ctx.db.get(companyId))!.pausedWorkflows ?? []);
const messagesFor = (t: T, purpose: string) => t.run(async (ctx) => (await ctx.db.query("messages").collect()).filter((row) => row.purpose === purpose));

let undo = () => {};
afterEach(() => undo());

describe("Recruiter's application reminders", { timeout: 30_000 }, () => {
  beforeEach(() => {
    undo = recruiterTestEnv();
  });

  async function invited(hours: number[], at = FRIDAY_10AM) {
    const s = await recruiterSetup();
    const { companyId, as } = s;
    await switchOn(s.t, companyId);
    const { version } = await as.mutation(api.workflowsRecruiter.saveDraft, { companyId, settings: { hours }, expectedVersion: null });
    await as.mutation(api.workflowsRecruiter.testRun, { companyId, draftVersion: version });
    await as.mutation(api.workflowsRecruiter.publish, { companyId, draftVersion: version });
    await as.mutation(api.recruiterAutomation.set, { companyId, key: "application_links", on: true });
    await as.mutation(api.recruiterAutomation.set, { companyId, key: "reminders", on: true });
    vi.setSystemTime(at);
    await s.receive(indeedApplication());
    const { applicationId } = (await s.applications()).find((row) => row.contact.address === MARIA)!;
    const reminders = () => emailsTo(MARIA).filter((email) => /^Reminder: /.test(email.subject));
    const control = (name: "pause" | "hold" | "stop" | "resume") => as.mutation(api.workflowsRecruiter[name], { companyId, expectedRevision: 1 });
    const application = () => s.t.run(async (ctx) => (await ctx.db.get(applicationId))!);
    const view = () => as.query(api.workflowsRecruiter.applicationReminders, { companyId });
    return { ...s, applicationId, reminders, control, application, view };
  }

  it("on hold: a reminder already prepared waits, and goes once it is resumed", async () => {
    const s = await invited([24]);
    // Due on Saturday, outside the sending days: planned, and waiting for Monday 9 AM.
    await later(s.t, 24 * HOUR + 30 * MINUTE);
    expect((await messagesFor(s.t, "application_follow_up")).map((row) => row.status)).toEqual(["queued"]);
    await s.control("hold");
    expect((await s.view()).paused).toMatchObject({ held: true, stopped: null });
    expect((await s.view()).inFlight.words).toMatch(/^1 applicant's reminders is on hold|^1 .* on hold\.$/);

    await later(s.t, MONDAY_9AM + 2 * HOUR - Date.now());
    expect(s.reminders()).toHaveLength(0);
    const [waiting] = await messagesFor(s.t, "application_follow_up");
    expect(waiting).toMatchObject({ status: "held", holdReason: "workflow_held", problem: expect.stringMatching(/“Remind applicants to finish” is on hold/) });

    await s.control("resume");
    await later(s.t, 5 * MINUTE);
    expect(s.reminders()).toHaveLength(1);
    expect(await pauseRows(s.t, s.companyId)).toEqual([]);
  });

  it("on hold for days: the waits stand still, so two reminders never go one after the other", async () => {
    const s = await invited([24, 48], local("2027-03-08", 10));
    await later(s.t, HOUR);
    await s.control("hold");
    await later(s.t, 3 * DAY);
    expect(s.reminders()).toHaveLength(0);
    // Nobody is told the reminders ran out while they were on hold.
    expect((await s.application()).nextAction?.by).not.toBe("owner");
    await s.control("resume");
    await later(s.t, HOUR);
    expect(s.reminders()).toHaveLength(0);
    // 23 hours were left on the first wait.
    await later(s.t, 23 * HOUR);
    expect(s.reminders()).toHaveLength(1);
    await later(s.t, 12 * HOUR);
    expect(s.reminders()).toHaveLength(1);
  });

  it("on hold: a person who finishes meanwhile is not reminded when it is resumed", async () => {
    const s = await invited([24]);
    await later(s.t, 24 * HOUR + 30 * MINUTE);
    await s.control("hold");
    await later(s.t, MONDAY_9AM + HOUR - Date.now());
    await s.t.run((ctx) => ctx.db.patch(s.applicationId, { submittedAt: Date.now(), stage: "application_submitted" as const }));
    await s.control("resume");
    await later(s.t, HOUR);
    expect(s.reminders()).toHaveLength(0);
    expect((await messagesFor(s.t, "application_follow_up"))[0]).toMatchObject({ status: "not_sent", problem: "The application was already submitted." });
  });

  it("stopped: the prepared reminder is taken back, no other goes even once it is resumed, and the silence comes to a person", async () => {
    const s = await invited([24, 72]);
    await later(s.t, 24 * HOUR + 30 * MINUTE);
    await s.control("stop");
    expect((await messagesFor(s.t, "application_follow_up"))[0]).toMatchObject({ status: "not_sent", refusal: "workflow_stopped" });
    expect(await pauseRows(s.t, s.companyId)).toMatchObject([{ key: "recruiter.application_reminders", stopped: { ended: 1 } }]);
    expect((await pauseRows(s.t, s.companyId))[0].held).toBeUndefined();
    expect((await s.view()).inFlight.count).toBe(0);

    await s.control("resume");
    await later(s.t, 6 * DAY);
    expect(s.reminders()).toHaveLength(0);
    expect((await s.application()).nextAction).toMatchObject({ by: "owner", what: expect.stringMatching(/No finished application after 0 reminders/) });
  });

  it("says which control does nothing now, and never deletes over work on hold", async () => {
    const s = await invited([24]);
    await s.control("pause");
    await expect(s.control("pause")).rejects.toThrow(/already paused/);
    // Paused, then held: the stronger control applies.
    await s.control("hold");
    await expect(s.control("hold")).rejects.toThrow(/already on hold/);
    await expect(s.control("pause")).rejects.toThrow(/on hold/);
    await expect(s.as.mutation(api.workflowsRecruiter.remove, { companyId: s.companyId, expectedRevision: 1 })).rejects.toThrow(/Resume it .* or stop it/);
    await s.control("stop");
    await expect(s.control("hold")).rejects.toThrow(/nothing under way/);
    await expect(s.control("stop")).rejects.toThrow(/already stopped/);
    await s.as.mutation(api.workflowsRecruiter.remove, { companyId: s.companyId, expectedRevision: 1 });
    expect(await pauseRows(s.t, s.companyId)).toEqual([]);
  });
});

describe("Sales' quote reminders", { timeout: 30_000 }, () => {
  beforeEach(() => {
    undo = agentTestEnv();
  });

  async function quoted() {
    const s = await agentSetup({ autonomous: true });
    const { companyId, as } = s;
    await switchOn(s.t, companyId);
    const { version } = await as.mutation(api.workflowsSales.saveDraft, { companyId, settings: { kinds: ["residential"], steps: [{ wait: 1, unit: "business_days" }, { wait: 3, unit: "business_days" }] }, expectedVersion: null });
    await as.mutation(api.workflowsSales.testRun, { companyId, draftVersion: version });
    await as.mutation(api.workflowsSales.publish, { companyId, draftVersion: version });
    vi.setSystemTime(local("2027-03-05", 16));
    await s.text(PROSPECT.phone, `House cleaning please, 3 bed 2 bath, ${AREA}`, "evt-hold");
    await flush(s.t);
    const control = (name: "hold" | "stop" | "resume") => as.mutation(api.workflowsSales[name], { companyId, expectedRevision: 1 });
    const reminders = () => s.textsTo(PROSPECT.phone).filter((text) => /Checking in on your/.test(text));
    const sweep = async () => {
      await s.t.mutation(internal.salesAgent.sweep, {});
      await flush(s.t);
    };
    return { ...s, control, reminders, sweep };
  }

  it("on hold: a reminder that comes due waits, and goes once after it is resumed", async () => {
    const s = await quoted();
    const [first] = (await s.followUps()).filter((row) => row.status === "scheduled");
    await s.control("hold");
    vi.setSystemTime(first.dueAt + 5 * MINUTE);
    await s.sweep();
    expect(s.reminders()).toHaveLength(0);
    expect((await s.followUps()).filter((row) => row.status === "scheduled").map((row) => row._id)).toEqual([first._id]);
    await s.control("resume");
    await s.sweep();
    await s.sweep();
    expect(s.reminders()).toHaveLength(1);
  });

  it("stopped: the planned reminder ends, and the quote comes to a person", async () => {
    const s = await quoted();
    const [first] = (await s.followUps()).filter((row) => row.status === "scheduled");
    await s.control("stop");
    expect((await s.followUps()).find((row) => row._id === first._id)).toMatchObject({ status: "cancelled", stopReason: "“Follow up a sent quote” was stopped." });
    expect((await s.opportunities()).at(-1)).toMatchObject({ nextBy: "owner", nextAction: expect.stringMatching(/No more reminders go for this quote/) });
    await s.control("resume");
    vi.setSystemTime(first.dueAt + 7 * DAY);
    await s.sweep();
    expect(s.reminders()).toHaveLength(0);
  });
});

describe("Dispatch's call-out cover", { timeout: 30_000 }, () => {
  beforeEach(() => {
    undo = dispatchTestEnv();
    process.env.EMAIL_PROVIDER = "mock";
  });
  afterEach(() => {
    delete process.env.EMAIL_PROVIDER;
  });

  it("on hold: nobody new is asked, a cleaner already asked can still say yes, and it carries on once resumed", async () => {
    const s = await oakStreet();
    const control = (name: "hold" | "stop" | "resume") => s.as.mutation(api.workflows[name], { companyId: s.companyId, expectedRevision: 2 });
    await s.drop();
    expect((await s.offers()).map((row) => [s.nameOf(row.cleanerId), row.status])).toEqual([["Priya", "offered"]]);
    await control("hold");
    await s.t.mutation(api.links.declineOffer, { token: linkFor(PHONE.Priya, "offer") });
    await s.advance(10 * MINUTE);
    expect((await s.offers()).map((row) => [s.nameOf(row.cleanerId), row.status])).toEqual([["Priya", "declined"]]);
    await control("resume");
    await dispatchFlush(s.t);
    expect((await s.offers()).map((row) => [s.nameOf(row.cleanerId), row.status])).toEqual([["Priya", "declined"], ["Mia", "offered"]]);
  });

  it("stopped: the visit comes to a person, who can hand it back to Dispatch's usual cover", async () => {
    const s = await oakStreet();
    await s.drop();
    await s.t.mutation(api.links.declineOffer, { token: linkFor(PHONE.Priya, "offer") });
    await s.advance(1000);
    const before = (await s.offers()).length;
    await s.as.mutation(api.workflows.stop, { companyId: s.companyId, expectedRevision: 2 });
    await s.advance(30 * MINUTE);
    expect((await s.offers()).length).toBe(before);
    const task = await s.t.run(async (ctx) => (await ctx.db.query("tasks").collect()).find((row) => row.key === `dispatch.cover:${s.jobId}` && row.status !== "done"));
    expect(task).toMatchObject({ status: "needs_decision", openQuestion: expect.stringMatching(/was stopped\. This visit still needs a cleaner/) });
    expect((await s.requests())[0].rule).toBeUndefined();
    await s.as.mutation(api.dispatch.handBack, { companyId: s.companyId, jobId: s.jobId });
    await dispatchFlush(s.t);
    expect((await s.offers()).length).toBe(before + 1);
    expect(Date.now()).toBeGreaterThan(DROP);
  });
});

describe("Care's complaint updates", { timeout: 30_000 }, () => {
  beforeEach(() => {
    undo = dispatchTestEnv();
  });
  const CHECK_IN = /A quick update: .* is still working on your request/;

  async function complaint() {
    const s = await careSetup();
    const { companyId, as } = s;
    await s.allow("care.send_update");
    await switchOn(s.t, companyId);
    const { version } = await as.mutation(api.workflowsCare.saveDraft, { companyId, settings: { waits: [2, 6], seriousHours: 1 }, expectedVersion: null });
    await as.mutation(api.workflowsCare.testRun, { companyId, draftVersion: version });
    await as.mutation(api.workflowsCare.publish, { companyId, draftVersion: version });
    await s.completed({ scope: "A full clean." });
    await s.text("The kitchen counters weren't wiped at all");
    const control = (name: "hold" | "stop" | "resume") => as.mutation(api.workflowsCare[name], { companyId, expectedRevision: 1 });
    const after = async (hours: number) => {
      vi.setSystemTime(Date.now() + hours * HOUR + MINUTE);
      await s.sweep();
    };
    const updates = () => s.replies().filter((text) => CHECK_IN.test(text));
    return { ...s, control, after, updates };
  }

  it("on hold: no update goes, and the promised one goes after it is resumed", async () => {
    const s = await complaint();
    await s.control("hold");
    await s.after(3);
    await s.after(3);
    expect(s.updates()).toHaveLength(0);
    expect((await s.requests())[0]).toMatchObject({ status: "waiting_team", complaintCheckIns: 0 });
    await s.control("resume");
    await s.after(1);
    expect(s.updates()).toHaveLength(1);
  });

  it("stopped: each open complaint comes to a person, and Care writes nothing more", async () => {
    const s = await complaint();
    await s.control("stop");
    const [request] = await s.requests();
    expect(request).toMatchObject({ status: "waiting_owner", blocker: expect.stringMatching(/The client was told to expect an update/) });
    expect(request.complaintRule).toBeUndefined();
    await s.after(8);
    await s.after(24);
    expect(s.updates()).toHaveLength(0);
  });
});

describe("Retention's return offers", { timeout: 30_000 }, () => {
  beforeEach(() => {
    undo = dispatchTestEnv();
  });

  async function offered() {
    const s = await careSetup();
    const { companyId, as, t } = s;
    await switchOn(t, companyId);
    await s.completed({ scope: "A full clean." });
    const customer = await t.run(async (ctx) => (await ctx.db.get(s.place.customerId))!);
    await as.mutation(api.clients.setRelationship, { companyId, customerId: customer._id, expectedRevision: customer.revision ?? 0, relationship: "former", note: "Moved across town." });
    const wording = await as.mutation(api.compliance.addDisclosure, { companyId, channel: "sms", category: "marketing", text: "Yes, text me offers from Alpha Cleaning. Up to 2 a week. Reply STOP to stop." });
    await as.mutation(api.consent.record, { companyId, recipient: { kind: "customer", id: customer._id }, channel: "sms", category: "marketing", status: "granted", source: "web_form", disclosureId: wording.disclosureId });
    const { version } = await as.mutation(api.workflowsRetention.saveDraft, { companyId, settings: { afterDays: 30, perWeek: 5, followUpDays: 3 }, expectedVersion: null });
    await as.mutation(api.workflowsRetention.testRun, { companyId, draftVersion: version });
    await as.mutation(api.workflowsRetention.publish, { companyId, draftVersion: version });
    const daysLater = async (days: number) => {
      vi.setSystemTime(Date.now() + days * DAY + MINUTE);
      await t.mutation(internal.retentionWork.sweep, {});
      await flush(t);
      await flush(t);
    };
    await daysLater(31);
    const pending = async () => (await as.query(api.approvals.list, { companyId })).filter((row) => row.status === "pending" && row.action === "retention.reactivation_offer");
    const approve = async () => {
      await as.mutation(api.approvals.decide, { companyId, approvalId: (await pending())[0]._id, decision: "approved" });
      await flush(t);
      await flush(t);
    };
    const offers = () => s.replies().filter((body) => /It's been a while since your last|one more note from/.test(body));
    const control = (name: "hold" | "stop" | "resume") => as.mutation(api.workflowsRetention[name], { companyId, expectedRevision: 1 });
    const cases = () => t.run(async (ctx) => (await ctx.db.query("retentionCases").collect()).filter((row) => row.companyId === companyId && row.kind === "reactivation"));
    return { ...s, daysLater, pending, approve, offers, control, cases };
  }

  it("on hold: an offer approved meanwhile waits, no follow-up is prepared, and the offer goes once resumed", async () => {
    const s = await offered();
    await s.control("hold");
    await s.approve();
    expect(s.offers()).toHaveLength(0);
    await s.daysLater(4);
    expect(s.offers()).toHaveLength(0);
    expect((await s.cases())[0].status).not.toBe("closed");
    await s.control("resume");
    await flush(s.t);
    expect(s.offers()).toHaveLength(1);
  });

  it("stopped: an offer nobody approved closes with its approval, and nothing goes", async () => {
    const s = await offered();
    await s.control("stop");
    expect(await s.pending()).toEqual([]);
    expect((await s.cases())[0]).toMatchObject({ status: "closed", outcome: { code: "no_action_needed" } });
    await s.daysLater(4);
    expect(s.offers()).toHaveLength(0);
  });

  it("stopped after the offer went: the case waits for the answer, with no follow-up", async () => {
    const s = await offered();
    await s.approve();
    expect(s.offers()).toHaveLength(1);
    await s.control("stop");
    expect((await s.cases())[0]).toMatchObject({ status: "waiting_on_customer", returnOfferRule: { endedAt: expect.any(Number) } });
    await s.daysLater(4);
    expect(await s.pending()).toEqual([]);
    expect(s.offers()).toHaveLength(1);
  });
});
