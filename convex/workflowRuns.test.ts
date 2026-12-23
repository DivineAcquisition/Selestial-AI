/**
 * @vitest-environment edge-runtime
 *
 * A company's own workflows through the real functions (docs/workflows/16-workspace-build.md): built and published in
 * the studio, started by what really happened, on a clock the test moves. Each agent's own sender, approvals and
 * checks do the work; email and texting are stand-ins, so nothing leaves the test.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ANSWERS, DAY, emailsTo, flush, HOUR, indeedApplication, later, MONDAY_10AM, recruiterTestEnv, setup as recruiterSetup } from "../tests/recruiterHarness";
import { refusal } from "../tests/harness";
import { studio } from "../tests/workflowHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { mockEmails } from "./lib/messaging/email";
import { RECRUITER_REMINDER } from "./lib/workflows/custom/fixtures";
import type { Definition } from "./lib/workflows/custom/types";

const MARIA = "maria.lopez@example.test";
const reminders = (address = MARIA) => emailsTo(address).filter((email) => /^Reminder: /.test(email.subject));

async function setup() {
  const s = await recruiterSetup();
  const w = studio(s);
  await w.enable();
  // Recruiter emails links and reminders by itself, as the Owner switches them on.
  await s.as.mutation(api.recruiterAutomation.set, { companyId: s.companyId, key: "application_links", on: true });
  await s.as.mutation(api.recruiterAutomation.set, { companyId: s.companyId, key: "reminders", on: true });
  const application = (id: Id<"applications">) => s.t.run(async (ctx) => (await ctx.db.get(id))!);
  /** An application arrives and its link goes out. */
  const arrive = async (message = indeedApplication()) => {
    await s.receive(message);
    const [row] = await s.applications("invited");
    return row.applicationId;
  };
  return { ...s, w, application, arrive };
}

describe("Own workflows: remind an unfinished applicant", () => {
  let undo: () => void;
  beforeEach(() => {
    undo = recruiterTestEnv();
  });
  afterEach(() => undo());

  it("starts when the link really goes out, waits a day, checks again, sends one reminder and never moves the application on", async () => {
    const s = await setup();
    const id = await s.w.live("Remind applicants", RECRUITER_REMINDER);
    const applicationId = await s.arrive();
    let [run] = await s.w.runs();
    expect(run).toMatchObject({ workflowId: id, revision: 1, status: "active", doing: "waiting", agent: { name: "Recruiter" } });
    const stage = (await s.application(applicationId)).stage;

    await later(s.t, 23 * HOUR);
    expect(reminders()).toHaveLength(0);
    await later(s.t, HOUR + 60_000);
    expect(reminders()).toHaveLength(1);
    [run] = await s.w.runs();
    expect(run.status).toBe("completed");
    expect((await s.application(applicationId)).stage).toBe(stage);
    // Recruiter's own second reminder stands aside: this record has an owner.
    await later(s.t, 3 * DAY);
    await later(s.t, 3 * DAY);
    expect(reminders()).toHaveLength(1);
    const story = await s.w.run(run.id);
    expect(story.steps.map((row) => row.kind)).toContain("started");
    expect(story.steps.find((row) => row.message)?.message).toMatchObject({ channel: "email", words: expect.stringMatching(/Sent|Delivered/) });
  });

  it("stops when they submit during the wait, and says when", async () => {
    const s = await setup();
    await s.w.live("Remind applicants", RECRUITER_REMINDER);
    await s.arrive();
    const { tokenFor } = await import("../tests/recruiterHarness");
    await later(s.t, 3 * HOUR);
    await s.t.mutation(api.applicantPages.submit, { token: tokenFor(MARIA, "apply"), answers: ANSWERS, attested: true });
    await flush(s.t);
    const [run] = await s.w.runs();
    expect(run.status).toBe("stopped");
    expect(run.words).toContain("submitted");
    await later(s.t, 2 * DAY);
    expect(reminders()).toHaveLength(0);
  });

  it("stops a reminder already prepared when they submit just before it goes", async () => {
    const s = await setup();
    await s.w.live("Remind applicants", RECRUITER_REMINDER);
    await s.arrive();
    const { tokenFor } = await import("../tests/recruiterHarness");
    const token = tokenFor(MARIA, "apply");
    // The step has run and the message is written, and the sender hasn't picked it up.
    vi.advanceTimersByTime(DAY + 60_000);
    await s.t.finishInProgressScheduledFunctions();
    let [message] = await s.w.messages();
    if (!message) {
      const [run] = await s.w.runs();
      const row = await s.t.run((ctx) => ctx.db.get(run.id));
      await s.t.mutation(internal.workflowRuns.poke, { runId: row!._id });
      [message] = await s.w.messages();
    }
    expect(message.status).toBe("queued");
    await s.t.mutation(api.applicantPages.submit, { token, answers: ANSWERS, attested: true });
    await flush(s.t);
    expect(reminders()).toHaveLength(0);
    [message] = await s.w.messages();
    expect(message.status).toBe("not_sent");
    expect((await s.w.runs())[0].status).toBe("stopped");
  });

  it("sends once when the same moment is worked twice", async () => {
    const s = await setup();
    await s.w.live("Remind applicants", RECRUITER_REMINDER);
    await s.arrive();
    const [run] = await s.w.runs();
    vi.setSystemTime(MONDAY_10AM + DAY + HOUR);
    const row = await s.t.run((ctx) => ctx.db.get(run.id));
    await Promise.all([
      s.t.mutation(internal.workflowRuns.tick, { runId: run.id, epoch: row!.epoch }),
      s.t.mutation(internal.workflowRuns.tick, { runId: run.id, epoch: row!.epoch }),
      s.t.mutation(internal.workflowRuns.poke, { runId: run.id }),
    ]);
    await flush(s.t);
    expect(await s.w.messages()).toHaveLength(1);
    expect(reminders()).toHaveLength(1);
  });

  it("doesn't remind anyone about a role that closed", async () => {
    const s = await setup();
    await s.w.live("Remind applicants", RECRUITER_REMINDER);
    await s.arrive();
    await s.t.run((ctx) => ctx.db.patch(s.needId, { status: "paused" }));
    await later(s.t, DAY + HOUR);
    expect(reminders()).toHaveLength(0);
    expect((await s.w.runs())[0]).toMatchObject({ status: "stopped", words: expect.stringContaining("role") });
  });

  it("starts once for an application however often its link is sent, and never for another company's", async () => {
    const s = await setup();
    await s.w.live("Remind applicants", RECRUITER_REMINDER);
    const { applicationId } = { applicationId: await s.arrive() };
    await s.t.run(async (ctx) => {
      const { recordEvent } = await import("./lib/events");
      const message = (await ctx.db.query("messages").collect()).find((row) => row.purpose === "application_invitation")!;
      await recordEvent(ctx, { companyId: s.companyId, type: "message.sent", actor: { kind: "system" }, subject: { table: "messages", id: message._id }, data: { purpose: "application_invitation", applicationId } });
    });
    await flush(s.t);
    expect(await s.w.runs()).toHaveLength(1);

    const { company } = await import("../tests/harness");
    const other = await company(s.t, "owner-b", "Beta Cleaning");
    const theirs = studio({ t: s.t, as: other.as, companyId: other.companyId });
    const [run] = await s.w.runs();
    expect(await theirs.runs()).toEqual([]);
    expect(await refusal(theirs.run(run.id))).toBe("Not found.");
    expect(await refusal(theirs.get(run.workflowId))).toBe("Not found.");
    expect(await refusal(theirs.control(run.workflowId, "stop"))).toBe("Not found.");
    // Another company's own record named in a run is never read.
    await s.t.run(async (ctx) => {
      const workflow = (await ctx.db.query("customWorkflows").collect())[0];
      const base = (await ctx.db.query("customWorkflowRuns").collect())[0];
      const { _id, _creationTime, ...fields } = base;
      void _id;
      void _creationTime;
      await ctx.db.insert("customWorkflowRuns", { ...fields, companyId: other.companyId, workflowId: workflow._id, key: "crossed", nextAt: Date.now() });
      await ctx.db.patch(other.companyId, { customWorkflows: true, workflows: (await ctx.db.get(s.companyId))!.workflows });
    });
    await later(s.t, 2 * DAY);
    expect(reminders()).toHaveLength(1);
  });

  it("does nothing while workflows are switched off for the company, and Recruiter goes on as it always did", async () => {
    const s = await setup();
    await s.w.live("Remind applicants", RECRUITER_REMINDER);
    await s.w.enable(false);
    await s.arrive();
    expect(await s.w.runs()).toHaveLength(0);
    await later(s.t, 2 * DAY + HOUR);
    await later(s.t, 2 * DAY);
    expect(reminders().length).toBeGreaterThanOrEqual(1);
    expect(await s.w.messages()).toHaveLength(0);
  });

  it("waits under the platform stop, for a record already inside too, and sends nothing twice once it is lifted", async () => {
    const s = await setup();
    await s.w.live("Remind applicants", RECRUITER_REMINDER);
    await s.arrive();
    process.env.WORKFLOWS_STOPPED = "on";
    try {
      await later(s.t, DAY + HOUR);
      expect(await s.w.messages()).toHaveLength(0);
      expect((await s.w.runs())[0].status).toBe("active");
      // The company's own switch is untouched: only the platform stop holds it.
      expect((await s.t.run(async (ctx) => (await ctx.db.get(s.companyId))!)).workflows?.enabled).toBe(true);
    } finally {
      delete process.env.WORKFLOWS_STOPPED;
    }
    const during = reminders().length;
    await later(s.t, 2 * HOUR);
    expect((await s.w.runs())[0].status).toBe("completed");
    // One reminder in all: if Recruiter's Playbook sent it during the stop, the workflow sees that and sends none.
    expect(during + (await s.w.messages()).length).toBe(1);
    expect(reminders()).toHaveLength(1);
  });
});

describe("Own workflows: pause, hold, stop and resume", () => {
  let undo: () => void;
  beforeEach(() => {
    undo = recruiterTestEnv();
  });
  afterEach(() => undo());

  it("pause lets those inside finish and sends new ones back to the Playbook", async () => {
    const s = await setup();
    const id = await s.w.live("Remind applicants", RECRUITER_REMINDER);
    await s.arrive();
    expect(await s.w.control(id, "pause")).toMatchObject({ ok: true, words: expect.stringContaining("1 record inside will finish") });
    await s.receive(indeedApplication({ text: "Lee Wong applied to House Cleaner.\nEmail: lee.wong@example.test\nPhone: (512) 555-0143\nLocation: Austin, TX\nApplication ID: IND-48214\n\nView the application on Indeed.", subject: "New application for House Cleaner - Austin, TX" }));
    expect(await s.w.runs()).toHaveLength(1);
    await later(s.t, DAY + HOUR);
    expect(reminders()).toHaveLength(1);
  });

  it("hold freezes those inside, even a message about to go, and resume goes on from there", async () => {
    const s = await setup();
    const id = await s.w.live("Remind applicants", RECRUITER_REMINDER);
    await s.arrive();
    await later(s.t, 2 * HOUR);
    expect(await s.w.control(id, "hold")).toMatchObject({ ok: true });
    await flush(s.t);
    expect((await s.w.runs())[0].status).toBe("held");
    await later(s.t, 2 * DAY);
    expect(reminders()).toHaveLength(0);
    expect((await s.w.attention()).map((row) => row.kind)).toEqual(["held"]);
    expect(await s.w.resume(id)).toMatchObject({ ok: true });
    await flush(s.t);
    await later(s.t, 60_000);
    expect(reminders()).toHaveLength(1);
  });

  it("stop ends those inside, and nobody it finished with starts again when it resumes", async () => {
    const s = await setup();
    const id = await s.w.live("Remind applicants", RECRUITER_REMINDER);
    await s.arrive();
    expect(await s.w.control(id, "stop")).toMatchObject({ ok: true, words: expect.stringContaining("ended where they were") });
    await flush(s.t);
    expect((await s.w.runs())[0]).toMatchObject({ status: "stopped" });
    await s.w.resume(id);
    await flush(s.t);
    await later(s.t, 2 * DAY);
    expect(await s.w.runs()).toHaveLength(1);
    // The record had an owner that ended. It goes to a person rather than back to sending by itself.
    expect(reminders()).toHaveLength(0);
  });

  it("holds, resumes and ends one record without touching the workflow", async () => {
    const s = await setup();
    await s.w.live("Remind applicants", RECRUITER_REMINDER);
    await s.arrive();
    const [run] = await s.w.runs();
    const decide = (choice: "hold" | "end" | "retry" | "skip") => s.as.mutation(api.workflowStudio.decide, { companyId: s.companyId, runId: run.id, choice });
    expect(await decide("hold")).toMatchObject({ ok: true });
    await later(s.t, 2 * DAY);
    expect(reminders()).toHaveLength(0);
    expect(await s.w.run(run.id)).toMatchObject({ status: "held", heldAlone: true, can: { resume: true, end: true } });
    expect(await s.as.mutation(api.workflowStudio.resumeOne, { companyId: s.companyId, runId: run.id })).toMatchObject({ ok: true });
    await flush(s.t);
    expect(reminders()).toHaveLength(1);
    expect(await decide("end")).toMatchObject({ ok: false, words: "It already ended." });
  });

  it("keeps those inside on the revision they started on", async () => {
    const s = await setup();
    const id = await s.w.live("Remind applicants", RECRUITER_REMINDER);
    await s.arrive();
    const current = await s.w.get(id);
    const slower: Definition = { ...RECRUITER_REMINDER, steps: RECRUITER_REMINDER.steps.map((step) => (step.id === "wait" && step.kind === "wait" ? { ...step, wait: { amount: 3, unit: "days" } } : step)) };
    const saved = await s.as.mutation(api.workflowStudio.edit, { companyId: s.companyId, workflowId: id, version: current.version, edits: [{ op: "replace", definition: slower }] });
    expect(await s.w.publish(id, (saved as { version: number }).version)).toEqual({ ok: true, revision: 2 });
    await later(s.t, DAY + HOUR);
    expect(reminders()).toHaveLength(1);
    expect((await s.w.runs())[0]).toMatchObject({ revision: 1, status: "completed" });
  });
});

describe("Own workflows: drafts and publishing", () => {
  let undo: () => void;
  beforeEach(() => {
    undo = recruiterTestEnv();
  });
  afterEach(() => undo());

  it("never lets one person's change overwrite another's", async () => {
    const s = await setup();
    const { id, version } = await s.w.draft("Remind applicants", RECRUITER_REMINDER);
    const manager = await s.manager();
    const edit = (as: typeof manager, at: number, name: string) => as.mutation(api.workflowStudio.edit, { companyId: s.companyId, workflowId: id, version: at, edits: [{ op: "rename", name }] });
    expect(await edit(manager, version, "By the manager")).toMatchObject({ ok: true, version: version + 1 });
    expect(await edit(s.as, version, "By the owner")).toMatchObject({ ok: false, code: "conflict", version: version + 1, words: expect.stringContaining("changed this draft") });
    expect((await s.w.get(id)).name).toBe("By the manager");
  });

  it("moves a step on the canvas without asking for another test, and asks for one when a connection changes", async () => {
    const s = await setup();
    const { id, version } = await s.w.draft("Remind applicants", RECRUITER_REMINDER);
    await s.w.test(id, version);
    await s.as.mutation(api.workflowStudio.saveLayout, { companyId: s.companyId, workflowId: id, layout: { positions: { wait: { x: 40.4, y: 90 }, gone: { x: 1, y: 1 } }, collapsed: [] } });
    const after = await s.w.get(id);
    expect(after.layout.positions).toEqual({ wait: { x: 40, y: 90 } });
    expect(after.test).toMatchObject({ passed: true });
    await s.as.mutation(api.workflowStudio.edit, { companyId: s.companyId, workflowId: id, version, edits: [{ op: "connect", from: "ready", exit: "unknown", to: "over" }] });
    expect((await s.w.get(id)).test).toBeNull();
    expect(await s.as.mutation(api.workflowStudio.publish, { companyId: s.companyId, workflowId: id, version: version + 1 })).toEqual({ ok: false, words: "Run the test on this version." });
  });

  it("holds each person to what the Owner lets them do", async () => {
    const s = await setup();
    const { id, version } = await s.w.draft("Remind applicants", RECRUITER_REMINDER);
    const manager = await s.manager();
    const office = await s.office();
    await s.w.test(id, version, manager);
    expect(await refusal(manager.mutation(api.workflowStudio.publish, { companyId: s.companyId, workflowId: id, version }))).toContain("can't publish");
    expect(await refusal(office.query(api.workflowStudio.list, { companyId: s.companyId }))).toContain("don't have access");
    // A locked step: a Manager's change is refused, the Owner's isn't.
    await s.as.mutation(api.workflowStudio.setLocked, { companyId: s.companyId, workflowId: id, steps: ["wait"] });
    const change = (as: typeof manager, at: number) => as.mutation(api.workflowStudio.edit, { companyId: s.companyId, workflowId: id, version: at, edits: [{ op: "edit_step", stepId: "wait", wait: { amount: 2, unit: "hours" } }] });
    expect(await change(manager, version)).toMatchObject({ ok: false, code: "refused", words: expect.stringContaining("locked") });
    expect(await change(s.as, version)).toMatchObject({ ok: true });
  });

  it("refuses a second workflow that does the same work for the same records, and warns about a narrower one", async () => {
    const s = await setup();
    await s.w.live("Remind applicants", RECRUITER_REMINDER);
    const second = await s.w.draft("Remind applicants", RECRUITER_REMINDER);
    expect((await s.w.get(second.id)).name).toBe("Remind applicants (2)");
    expect(await s.w.publish(second.id, second.version)).toMatchObject({ ok: false, words: expect.stringContaining("already does this for the same applications") });
    const narrow: Definition = { ...RECRUITER_REMINDER, trigger: { key: "application_link_sent", only: { match: "all", conditions: [{ fact: "role", op: "is", value: "House Cleaner" }] } } };
    const third = await s.w.draft("House cleaners only", narrow);
    expect(await s.w.publish(third.id, third.version)).toMatchObject({ ok: true });
    await s.arrive();
    const runs = await s.w.runs();
    expect(runs.map((row) => [row.workflow, row.status]).sort()).toEqual([["House cleaners only", "active"], ["Remind applicants", "skipped"]]);
    expect((await s.w.attention()).find((row) => row.kind === "conflict")).toMatchObject({ records: 1 });
  });

  it("won't publish while something it needs is off, and says where to turn it on", async () => {
    const s = await setup();
    await s.allow("recruiter.follow_up", "off");
    const { id, version } = await s.w.draft("Remind applicants", RECRUITER_REMINDER);
    expect(await s.w.publish(id, version)).toMatchObject({ ok: false, words: expect.stringContaining("Turn it on in Agent Controls") });
    await s.w.enable(false);
    await s.allow("recruiter.follow_up");
    expect(await s.w.publish(id, version)).toMatchObject({ ok: false, words: expect.stringContaining("switched on") });
  });

  it("goes back to an earlier revision as a draft, which is tested and published like any other", async () => {
    const s = await setup();
    const id = await s.w.live("Remind applicants", RECRUITER_REMINDER);
    const edited = await s.as.mutation(api.workflowStudio.edit, { companyId: s.companyId, workflowId: id, version: 2, edits: [{ op: "edit_step", stepId: "wait", wait: { amount: 48, unit: "hours" } }] });
    await s.w.publish(id, (edited as { version: number }).version);
    const now = await s.w.get(id);
    const back = await s.as.mutation(api.workflowStudio.restore, { companyId: s.companyId, workflowId: id, version: now.version, revision: 1 });
    expect(back).toMatchObject({ ok: true });
    expect((await s.w.get(id)).live).toMatchObject({ revision: 2, same: false });
    expect(await s.w.publish(id, (back as { version: number }).version)).toEqual({ ok: true, revision: 3 });
    expect((await s.as.query(api.workflowStudio.revisions, { companyId: s.companyId, workflowId: id })).map((row) => [row.revision, row.restoredFrom])).toEqual([[3, 1], [2, null], [1, null]]);
  });

  it("asks first when the agent does, and a stricter agent permission always wins", async () => {
    const s = await setup();
    await s.w.live("Remind applicants", RECRUITER_REMINDER);
    await s.arrive();
    await s.allow("recruiter.follow_up", "propose");
    await later(s.t, DAY + HOUR);
    expect(reminders()).toHaveLength(0);
    const [approval] = await s.approvals();
    expect(approval).toBeTruthy();
    expect((await s.w.attention()).map((row) => row.kind)).toEqual(["approval"]);
    await s.decide(approval._id);
    await flush(s.t);
    expect(reminders()).toHaveLength(1);
    expect((await s.w.runs())[0].status).toBe("completed");
  });

  it("never sends a test", async () => {
    const s = await setup();
    const before = mockEmails.length;
    const { id, version } = await s.w.draft("Remind applicants", RECRUITER_REMINDER);
    await s.w.test(id, version);
    await flush(s.t);
    expect(mockEmails.length).toBe(before);
    expect(await s.w.runs()).toEqual([]);
  });
});

