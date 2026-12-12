/**
 * @vitest-environment edge-runtime
 *
 * "Remind applicants to finish" through the real functions (docs/workflows/05-application-reminders.md): the owner's
 * rule "Email the application link right away. Remind applicants once after 24 hours only if they haven't finished.
 * Let me decide who advances." Recruiter's own sweep, sender and last check before sending do the work; the Test
 * run's simulator (lib/workflows/applicationSim.ts) must tell the same story.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { person, refusal, staffWith } from "../tests/harness";
import { ANSWERS, DAY, emailsTo, flush, HOUR, indeedApplication, invited, later, MONDAY_10AM, recruiterTestEnv, setup as recruiterSetup, type Setup } from "../tests/recruiterHarness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { atLocalMinute, startOfDate } from "./lib/time";
import type { ApplicationFacts, ApplicationReminderSettings } from "./lib/workflows/applicationReminders";
import { simulateApplication, type ApplicationEvent } from "./lib/workflows/applicationSim";

const TZ = "America/Chicago";
const MARIA = "maria.lopez@example.test";
const LEE = "lee.wong@example.test";
const local = (date: string, hour: number, minute = 0) => atLocalMinute(startOfDate(date, TZ), hour * 60 + minute, TZ);
const FRIDAY_10AM = local("2027-03-05", 10);
const SUNDAY_2PM = local("2027-03-07", 14);
const MONDAY_9AM = local("2027-03-08", 9);

const ONCE_AFTER_A_DAY: ApplicationReminderSettings = { hours: [24] };
const REMINDER = /^Reminder: /;

async function setup() {
  const s = await recruiterSetup();
  const staff = person("staff-ada");
  await staffWith(s.t, staff, []);
  const staffAs = s.t.withIdentity(staff);
  const enable = (enabled = true) => staffAs.mutation(api.workflows.setEnabled, { companyId: s.companyId, enabled });
  const view = () => s.as.query(api.workflowsRecruiter.applicationReminders, { companyId: s.companyId });
  /** Saves, tests and publishes a draft as the Owner. */
  const publish = async (settings: ApplicationReminderSettings) => {
    const current = await view();
    const { version } = await s.as.mutation(api.workflowsRecruiter.saveDraft, { companyId: s.companyId, settings, expectedVersion: current.draft?.version ?? null });
    const run = await s.as.mutation(api.workflowsRecruiter.testRun, { companyId: s.companyId, draftVersion: version });
    expect(run.passed, JSON.stringify(run.runs.filter((row) => !row.passed).map((row) => row.broken))).toBe(true);
    return (await s.as.mutation(api.workflowsRecruiter.publish, { companyId: s.companyId, draftVersion: version })).revision;
  };
  /** What Recruiter sends by itself: application links and reminders, as the Owner switches them on. */
  const automatic = async () => {
    await s.as.mutation(api.recruiterAutomation.set, { companyId: s.companyId, key: "application_links", on: true });
    await s.as.mutation(api.recruiterAutomation.set, { companyId: s.companyId, key: "reminders", on: true });
  };
  const application = (applicationId: Id<"applications">) => s.t.run(async (ctx) => (await ctx.db.get(applicationId))!);
  const reminderMessages = () => s.t.run(async (ctx) => (await ctx.db.query("messages").collect()).filter((row) => row.purpose === "application_follow_up"));
  return { ...s, enable, view, publish, automatic, application, reminderMessages };
}

const reminders = (address: string) => emailsTo(address).filter((email) => REMINDER.test(email.subject));

/** The application from this address, as Recruiter's list shows it. */
async function from(s: Setup, address: string) {
  return (await s.applications()).find((row) => row.contact.address === address)!;
}

/** The same application, as the Test run's simulator sees it. */
function simulated(facts: ApplicationFacts, settings: ApplicationReminderSettings, arrivesAt: number, events: ApplicationEvent[] = []) {
  return simulateApplication(settings, {
    key: "real",
    title: "real",
    timezone: TZ,
    companyName: "Alpha Cleaning",
    fromName: "Alpha Cleaning",
    role: "House Cleaner",
    applicant: { name: "Maria Lopez", email: MARIA },
    arrivesAt,
    facts,
    youSendLinkAt: arrivesAt,
    events,
    expect: ["finished", "with_person", "stopped", "approval"],
  });
}

describe("Workflows: remind applicants to finish, through Recruiter's own functions", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = recruiterTestEnv();
  });
  afterEach(() => undo());

  it("needs the staff switch to publish, and changes nothing for Recruiter until it is published", async () => {
    const s = await setup();
    const view = await s.view();
    // What is live is read from Recruiter's Playbook: its reminder times.
    expect(view).toMatchObject({ enabled: false, canPublish: true, canEdit: true, playbookHours: [48, 120], live: { revision: 0, settings: { hours: [48, 120] } } });
    const { version } = await s.as.mutation(api.workflowsRecruiter.saveDraft, { companyId: s.companyId, settings: ONCE_AFTER_A_DAY, expectedVersion: null });
    await s.as.mutation(api.workflowsRecruiter.testRun, { companyId: s.companyId, draftVersion: version });
    expect(await refusal(s.as.mutation(api.workflowsRecruiter.publish, { companyId: s.companyId, draftVersion: version }))).toMatch(/aren't switched on/);
    // Limits the editor shows are kept here too.
    expect(await refusal(s.as.mutation(api.workflowsRecruiter.saveDraft, { companyId: s.companyId, settings: { hours: [6] }, expectedVersion: version }))).toMatch(/from 12 hours to 30 days/);
    expect(await refusal(s.as.mutation(api.workflowsRecruiter.saveDraft, { companyId: s.companyId, settings: { hours: [72, 24] }, expectedVersion: version }))).toMatch(/has to come after/);

    // Drafted and tested, not published: the Playbook's 48 hours.
    await s.allow("recruiter.follow_up", "execute");
    const { applicationId } = await invited(s);
    expect((await s.application(applicationId)).reminderRule).toBeUndefined();
    await later(s.t, 25 * HOUR);
    expect(reminders(MARIA)).toHaveLength(0);
    await later(s.t, 24 * HOUR);
    expect(reminders(MARIA)).toHaveLength(1);
  });

  it("sends the link right away, reminds once after 24 hours, then leaves the decision with you, as the Test run says", async () => {
    const s = await setup();
    await s.enable();
    expect(await s.publish(ONCE_AFTER_A_DAY)).toBe(1);
    await s.automatic();
    const { facts } = await s.view();
    expect(facts).toMatchObject({ linksAutomatic: true, remindersAutomatic: true });

    // Monday 10 AM: the notification arrives and the link goes at once, with no one approving it.
    await s.receive(indeedApplication());
    expect(emailsTo(MARIA)).toHaveLength(1);
    const { applicationId } = await from(s, MARIA);
    const maria = await s.application(applicationId);
    expect(maria).toMatchObject({ stage: "invited", reminderRule: { revision: 1, hours: [24] } });
    expect(maria.invitedAt! - MONDAY_10AM).toBeLessThan(60_000);

    // A revision published now changes links sent from now on, not Maria's.
    expect(await s.publish({ hours: [48, 96] })).toBe(2);
    await s.receive(indeedApplication({ id: "lee", text: `Lee Wong applied to House Cleaner.\nEmail: ${LEE}\nApplication ID: IND-2` }));
    expect(emailsTo(LEE)).toHaveLength(1);
    expect(await s.application((await from(s, LEE)).applicationId)).toMatchObject({ reminderRule: { revision: 2, hours: [48, 96] } });

    // Not yet a day: nothing. A day on, one reminder; the sweep running again sends it once.
    await later(s.t, 23 * HOUR);
    expect(reminders(MARIA)).toHaveLength(0);
    await later(s.t, 90 * 60_000);
    expect(reminders(MARIA)).toHaveLength(1);
    expect(reminders(MARIA)[0].subject).toBe("Reminder: your House Cleaner application at Alpha Cleaning");
    await later(s.t, HOUR);
    await later(s.t, HOUR);
    expect(reminders(MARIA)).toHaveLength(1);
    expect((await s.application(applicationId)).followUpsSent).toBe(1);

    // Once, as the rule says: no second reminder, and two days on a person decides. Silence is not a no.
    await later(s.t, 2 * DAY);
    expect(reminders(MARIA)).toHaveLength(1);
    expect(await s.application(applicationId)).toMatchObject({ stage: "invited", nextAction: { by: "owner" } });
    expect((await s.tasks()).some((task) => task.title === "Maria Lopez has not finished the application" && task.openQuestion?.includes("Not answering is not a no"))).toBe(true);

    const sim = simulated(facts, ONCE_AFTER_A_DAY, MONDAY_10AM);
    expect(sim.trace.filter((entry) => entry.step === "remind").map((entry) => entry.at)).toEqual([MONDAY_10AM + 24 * HOUR]);
    expect(sim).toMatchObject({ outcome: { kind: "with_person" }, emails: 2, passed: true });
  });

  it("does not send a reminder held for sending hours once the form is finished, and leaves who advances to you", async () => {
    const s = await setup();
    await s.enable();
    await s.publish(ONCE_AFTER_A_DAY);
    await s.automatic();
    const { facts } = await s.view();

    // Friday 10 AM: the link goes at once. Its reminder falls due on Saturday, outside the sending days.
    vi.setSystemTime(FRIDAY_10AM);
    await s.receive(indeedApplication());
    const { applicationId } = await from(s, MARIA);
    const token = emailsTo(MARIA)[0].text.match(/\/c\/apply\/([A-Za-z0-9_.-]+)/)![1];
    await later(s.t, 24 * HOUR + 30 * 60_000);
    // Planned on Saturday, and waiting for Monday 9 AM.
    const [pending] = await s.reminderMessages();
    expect(pending).toMatchObject({ status: "queued" });
    expect(reminders(MARIA)).toHaveLength(0);

    // Sunday afternoon, Maria finishes the form.
    await later(s.t, SUNDAY_2PM - Date.now());
    await s.t.mutation(api.applicantPages.submit, { token, answers: ANSWERS, attested: true });
    await flush(s.t);

    // Monday 9 AM comes. The reminder is checked again just before it goes, and does not go.
    await later(s.t, MONDAY_9AM + 5 * 60_000 - Date.now());
    expect(reminders(MARIA)).toHaveLength(0);
    const [after] = await s.reminderMessages();
    expect(after).toMatchObject({ _id: pending._id, status: "not_sent", problem: "The application was already submitted." });
    const row = await s.application(applicationId);
    expect(row.followUpsSent).toBe(0);
    expect(row.submittedAt! - SUNDAY_2PM).toBeLessThan(60_000);
    // Who advances stays with a person: screened, with a review waiting for the Owner, and no decision made.
    await later(s.t, HOUR);
    expect((await s.application(applicationId)).stage).toBe("screening");
    expect((await s.tasks()).find((task) => task.title === "Review Maria Lopez for House Cleaner")?.openQuestion).toContain("Decide whether to interview");

    // The Test run tells the same story.
    const sim = simulated(facts, ONCE_AFTER_A_DAY, FRIDAY_10AM, [{ at: SUNDAY_2PM, kind: "finished" }]);
    expect(sim.trace.at(-1)).toMatchObject({ at: MONDAY_9AM, step: "finished", detail: "Checked again just before it went: the application was already submitted." });
    expect(sim).toMatchObject({ outcome: { kind: "finished" }, emails: 1, passed: true });
  });

  it("prepares the reminder for a person while reminders ask first: publishing the timing approves no send", async () => {
    const s = await setup();
    await s.enable();
    await s.publish(ONCE_AFTER_A_DAY);
    const { applicationId } = await invited(s);
    expect((await s.application(applicationId)).reminderRule).toEqual({ revision: 1, hours: [24] });
    await later(s.t, 25 * HOUR);
    expect(reminders(MARIA)).toHaveLength(0);
    expect(await s.ready()).toEqual([expect.objectContaining({ kind: "incomplete_application", prepared: expect.objectContaining({ kind: "reminder", to: MARIA }) })]);
    await s.sendReady();
    expect(reminders(MARIA)).toHaveLength(1);
  });

  it("lets a company on the Recruiter plan draft, test and publish it, and keeps publishing with the Owner", async () => {
    const s = await setup();
    const manager = await s.manager();
    await s.t.run((ctx) => ctx.db.patch(s.companyId, { plan: "recruiter" }));
    await s.enable();
    const { version } = await manager.mutation(api.workflowsRecruiter.saveDraft, { companyId: s.companyId, settings: ONCE_AFTER_A_DAY, expectedVersion: null });
    const run = await manager.mutation(api.workflowsRecruiter.testRun, { companyId: s.companyId, draftVersion: version });
    expect(run.passed).toBe(true);
    expect((await manager.query(api.workflowsRecruiter.applicationReminders, { companyId: s.companyId })).canPublish).toBe(false);
    expect(await refusal(manager.mutation(api.workflowsRecruiter.publish, { companyId: s.companyId, draftVersion: version }))).toBeTruthy();
    expect((await s.as.mutation(api.workflowsRecruiter.publish, { companyId: s.companyId, draftVersion: version })).revision).toBe(1);
    expect(await s.t.run(async (ctx) => (await ctx.db.get(s.companyId))!.applicationReminderRule)).toEqual({ revision: 1, hours: [24] });
  });

  it("goes back to the Playbook's reminder times when staff switch Workflows off, even for applications already invited", async () => {
    const s = await setup();
    await s.enable();
    await s.publish(ONCE_AFTER_A_DAY);
    await s.allow("recruiter.follow_up", "execute");
    // The Playbook's Follow-ups say its times are not the ones used, while Workflows are on.
    const playbook = async () => (await s.as.query(api.recruiter.playbook, { companyId: s.companyId })).reminderRule;
    expect(await playbook()).toEqual({ revision: 1, summary: "1 day after the link" });
    const { applicationId } = await invited(s);
    expect((await s.application(applicationId)).reminderRule).toEqual({ revision: 1, hours: [24] });

    await s.enable(false);
    expect(await playbook()).toBeNull();
    await later(s.t, 25 * HOUR);
    expect(reminders(MARIA)).toHaveLength(0);
    await later(s.t, 24 * HOUR);
    expect(reminders(MARIA)).toHaveLength(1);
    expect((await s.view()).enabled).toBe(false);
  });
});
