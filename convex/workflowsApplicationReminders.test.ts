/**
 * @vitest-environment edge-runtime
 *
 * "Remind applicants to finish" through the real functions (docs/workflows/05-application-reminders.md): the owner's
 * rule "Email the application link right away. Remind applicants once after 24 hours only if they haven't finished.
 * Let me decide who advances." Recruiter's own sweep, sender and last check before sending do the work; the Test
 * run's simulator (lib/workflows/applicationSim.ts) must tell the same story.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { person, refusal, staffWith, workflowsOffByDefault } from "../tests/harness";
import { ANSWERS, DAY, emailsTo, flush, HOUR, indeedApplication, invited, later, MONDAY_10AM, recruiterTestEnv, setup as recruiterSetup, type Setup } from "../tests/recruiterHarness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { billing } from "../tests/setupBilling";
import { atLocalMinute, startOfDate } from "./lib/time";
import type { ApplicationFacts, ApplicationReminderSettings } from "./lib/workflows/applicationReminders";
import { simulateApplication, type ApplicationEvent } from "./lib/workflows/applicationSim";
import { mockWriter } from "./lib/workflows/messageWriter";

// The first test also loads the whole backend, which can pass the 5-second default on a busy machine, and its late
// email then failed the next test too (as in recruiterHiring.test.ts). The checks themselves are unchanged.
vi.setConfig({ testTimeout: 30_000 });

const TZ = "America/Chicago";
const MARIA = "maria.lopez@example.test";
const LEE = "lee.wong@example.test";
const local = (date: string, hour: number, minute = 0) => atLocalMinute(startOfDate(date, TZ), hour * 60 + minute, TZ);
const FRIDAY_10AM = local("2027-03-05", 10);
const SUNDAY_2PM = local("2027-03-07", 14);
const MONDAY_9AM = local("2027-03-08", 9);

const ONCE_AFTER_A_DAY: ApplicationReminderSettings = { hours: [24] };
const OWN_WORDS = { mode: "exact" as const, subject: "Your {role} application at {company} is waiting", body: "Hi {first_name},\n\nYou're almost done. Finish here:\n{link}\n\nThanks!" };
const PERSONAL = { mode: "personalize" as const, subject: "Your {role} application at {company}", body: "Hi {first_name},\n\n{personal_line}\n\nYou can finish here:\n{link}", instructions: "Say the form takes about ten minutes, kindly." };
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
  const company = () => s.t.run(async (ctx) => (await ctx.db.get(s.companyId))!);
  const executions = () => s.t.run(async (ctx) => (await ctx.db.query("aiExecutions").collect()).filter((row) => row.task === "follow_up_draft"));
  const finding = (applicationId: Id<"applications">) => s.t.run(async (ctx) => (await ctx.db.query("recruiterFindings").collect()).filter((row) => row.applicationId === applicationId && row.kind === "incomplete_application").at(-1)!);
  const reminderMessages = () => s.t.run(async (ctx) => (await ctx.db.query("messages").collect()).filter((row) => row.purpose === "application_follow_up"));
  return { ...s, enable, view, publish, automatic, application, reminderMessages, company, executions, finding };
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
    mockWriter.answer = null;
    mockWriter.seen.length = 0;
  });
  afterEach(() => {
    undo();
    delete process.env.RECRUITER_MODEL;
  });

  it("needs the staff switch to publish, and changes nothing for Recruiter until it is published", async () => {
    workflowsOffByDefault();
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

  it("lists an invited applicant on All workflows, where a person takes it over and hands it back", async () => {
    const s = await setup();
    await s.enable();
    await s.publish(ONCE_AFTER_A_DAY);
    await s.automatic();
    await s.receive(indeedApplication());
    const { applicationId } = await from(s, MARIA);
    const running = async () => (await s.as.query(api.workflowsActivity.overview, { companyId: s.companyId })).workflows.find((row) => row.name === "application_reminders")!;
    expect((await running()).running).toEqual([expect.objectContaining({ kind: "applicant", id: applicationId, revision: 1, withPerson: false, next: "0 of 1 reminder sent; the form isn't finished yet." })]);

    // Recruiter's own take-over: no reminder goes while a person has it.
    await s.as.mutation(api.applications.takeOver, { companyId: s.companyId, applicationId });
    expect((await running()).running[0]).toMatchObject({ withPerson: true, next: expect.stringContaining("Recruiter sends nothing until you hand it back") });
    await later(s.t, 30 * HOUR);
    expect(reminders(MARIA)).toEqual([]);
    await s.as.mutation(api.applications.handBack, { companyId: s.companyId, applicationId });
    expect((await running()).running[0]).toMatchObject({ withPerson: false });
  });

  it("sends a person's edit of one applicant's waiting reminder by itself, in their words", async () => {
    const s = await setup();
    await s.enable();
    await s.publish(ONCE_AFTER_A_DAY);
    await s.automatic();
    await s.receive(indeedApplication());
    const { applicationId } = await from(s, MARIA);
    const running = async () => (await s.as.query(api.workflowsActivity.overview, { companyId: s.companyId })).workflows.find((row) => row.name === "application_reminders")!;
    const row = (await running()).running[0];
    expect(row).toMatchObject({ kind: "applicant", reminder: { attempt: 1, of: 1, edited: false, canSkip: false, subject: "Reminder: your House Cleaner application at Alpha Cleaning" } });
    const reminder = (row as { reminder: { findingId: Id<"recruiterFindings">; body: string } }).reminder;
    expect(reminder.body).toContain("{link}");

    // The edit is Recruiter's own control on the prepared reminder; it is kept while the facts stay the same.
    await s.as.mutation(api.recruiterFindings.saveDraft, { companyId: s.companyId, findingId: reminder.findingId, subject: "Your House Cleaner application", body: "Hi Maria, we'd love to have you on the team. Finish here: {link}" });
    expect((await running()).running[0]).toMatchObject({ reminder: { edited: true, subject: "Your House Cleaner application" } });

    // A day on, it goes by itself in the person's words, with Maria's own link.
    await later(s.t, 25 * HOUR);
    const sent = emailsTo(MARIA).filter((email) => email.subject === "Your House Cleaner application");
    expect(sent).toHaveLength(1);
    expect(sent[0].text).toMatch(/^Hi Maria, we'd love to have you on the team\. Finish here: https?:\/\/\S+\/c\/apply\//);
    expect((await s.application(applicationId)).followUpsSent).toBe(1);
    // The last reminder couldn't be skipped: there was nothing after it.
    expect(await refusal(s.as.mutation(api.applications.skipReminder, { companyId: s.companyId, applicationId, attempt: 2 }))).toBeTruthy();
  });

  it("skips one applicant's reminder: it never goes, the next keeps its own time, and the last can't be skipped", async () => {
    const s = await setup();
    await s.enable();
    await s.publish({ hours: [24, 72] });
    await s.automatic();
    await s.receive(indeedApplication());
    const { applicationId } = await from(s, MARIA);
    const skip = (attempt: number) => s.as.mutation(api.applications.skipReminder, { companyId: s.companyId, applicationId, attempt });

    // Only the reminder the person saw: a stale number is refused.
    expect(await refusal(skip(2))).toMatch(/already sent or skipped/);
    const skipped = await skip(1);
    expect(skipped).toEqual({ nextAttempt: 2, nextDueAt: (await s.application(applicationId)).invitedAt! + 72 * HOUR });
    const running = async () => (await s.as.query(api.workflowsActivity.overview, { companyId: s.companyId })).workflows.find((row) => row.name === "application_reminders")!;
    expect((await running()).running[0]).toMatchObject({ next: "0 of 2 reminders sent, 1 skipped; the form isn't finished yet.", reminder: { attempt: 2, of: 2, canSkip: false } });
    // The last one can't be skipped.
    expect(await refusal(skip(2))).toMatch(/last reminder/);

    // A day on: nothing. Three days on: reminder 2 goes, once.
    await later(s.t, 30 * HOUR);
    expect(reminders(MARIA)).toHaveLength(0);
    await later(s.t, 43 * HOUR);
    expect(reminders(MARIA)).toHaveLength(1);
    await later(s.t, 2 * HOUR);
    expect(reminders(MARIA)).toHaveLength(1);
    expect(await s.application(applicationId)).toMatchObject({ followUpsSent: 1, remindersSkipped: 1 });
    const events = (await s.t.run((ctx) => ctx.db.query("events").collect())).map((row) => row.type);
    expect(events).toContain("application.reminder_skipped");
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
    expect((await s.application(applicationId)).reminderRule).toEqual({ revision: 1, hours: [24], message: { mode: "standard" } });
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
    expect(await s.t.run(async (ctx) => (await ctx.db.get(s.companyId))!.applicationReminderRule)).toEqual({ revision: 1, hours: [24], message: { mode: "standard" } });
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
    expect((await s.application(applicationId)).reminderRule).toEqual({ revision: 1, hours: [24], message: { mode: "standard" } });

    await s.enable(false);
    expect(await playbook()).toBeNull();
    await later(s.t, 25 * HOUR);
    expect(reminders(MARIA)).toHaveLength(0);
    await later(s.t, 24 * HOUR);
    expect(reminders(MARIA)).toHaveLength(1);
    expect((await s.view()).enabled).toBe(false);
  });

  it("sends the owner's own words to applicants invited under them, keeps earlier ones' words, and keeps the Playbook in step", async () => {
    const s = await setup();
    await s.t.run((ctx) => ctx.db.patch(s.companyId, { plan: "operate" }));
    await s.enable();
    await s.automatic();
    // A draft's words are checked like the Playbook's: a field Recruiter can't fill in is refused.
    expect(await refusal(s.as.mutation(api.workflowsRecruiter.saveDraft, { companyId: s.companyId, settings: { hours: [24], message: { ...OWN_WORDS, body: "Finish: {link} ({pay})" } }, expectedVersion: null }))).toMatch(/\{pay\}/);
    expect(await s.publish({ hours: [24], message: OWN_WORDS })).toBe(1);
    // Publishing put the same words in Recruiter's own reminder template; the Playbook won't change them behind the workflow.
    expect((await s.company()).recruiter?.templates?.followUp).toEqual({ subject: OWN_WORDS.subject, body: OWN_WORDS.body });
    const saved = await s.as.mutation(api.recruiterSetup.saveMessage, { companyId: s.companyId, key: "followUp", subject: "Hi", body: "Finish: [Application link]" });
    expect(saved).toMatchObject({ ok: false, why: expect.stringContaining("part of your published workflow (revision 1)") });

    await s.receive(indeedApplication());
    const maria = (await from(s, MARIA)).applicationId;
    expect((await s.application(maria)).reminderRule).toEqual({ revision: 1, hours: [24], message: OWN_WORDS });
    // Revision 2 goes back to Recruiter's standard words: links from now on, not Maria's.
    expect(await s.publish({ hours: [24], message: { mode: "standard" } })).toBe(2);
    expect((await s.company()).recruiter?.templates?.followUp).toBeUndefined();
    await s.receive(indeedApplication({ id: "lee", text: `Lee Wong applied to House Cleaner.\nEmail: ${LEE}\nApplication ID: IND-2` }));

    await later(s.t, 25 * HOUR);
    const [mine] = emailsTo(MARIA).slice(1);
    expect(mine.subject).toBe("Your House Cleaner application at Alpha Cleaning is waiting");
    expect(mine.text).toMatch(/^Hi Maria,\n\nYou're almost done\. Finish here:\n\S*\/c\/apply\//);
    // Who is writing and how to stop are always added.
    expect(mine.text).toContain("hiring assistant, an automated system");
    expect(reminders(LEE).map((email) => email.subject)).toEqual(["Reminder: your House Cleaner application at Alpha Cleaning"]);
  });

  it("has AI write one checked sentence of a personalized reminder, charged once, and shows it to a person who is asked first", async () => {
    process.env.RECRUITER_MODEL = "mock";
    const s = await setup();
    billing.seed(s.companyId, { plan: "operate", grant: 50 });
    await s.enable();
    expect((await s.view()).facts.aiWriting).toEqual({ ready: true, credits: 1, why: null });
    await s.publish({ hours: [24], message: PERSONAL });
    // The Test run showed a labeled example and called no writer.
    expect(mockWriter.seen).toHaveLength(0);
    mockWriter.answer = (input) => (input.part === "line" ? "The form takes about ten minutes to finish." : null);
    const { applicationId } = await invited(s);
    await later(s.t, 25 * HOUR);

    // The writer saw the role's approved details and the owner's note: no name, address or link.
    expect(mockWriter.seen).toHaveLength(1);
    const asked = JSON.stringify(mockWriter.seen[0]);
    expect(asked).toContain("Role: House Cleaner");
    expect(asked).toContain("ten minutes, kindly");
    expect(asked).not.toMatch(/Maria|maria\.lopez|\/c\/apply\//);
    // Ready for a person, in AI's words, and charged as one personalized follow-up draft.
    const [ready] = await s.ready();
    expect(ready).toMatchObject({ kind: "incomplete_application", prepared: { writtenBy: "assistant", subject: "Your House Cleaner application at Alpha Cleaning" } });
    expect(ready.prepared!.body).toContain("Hi Maria,\n\nThe form takes about ten minutes to finish.\n\nYou can finish here:");
    expect((await s.executions()).map((row) => [row.state, row.completedUnits])).toEqual([["completed", 1]]);
    expect(reminders(MARIA)).toHaveLength(0);
    await s.sendReady();
    const [sent] = emailsTo(MARIA).slice(1);
    expect(sent.text).toContain("The form takes about ten minutes to finish.");
    expect(sent.text).toMatch(/\/c\/apply\//);
    expect((await s.application(applicationId)).followUpsSent).toBe(1);
  });

  it("does not use or charge AI's words that fail the checks: the reminder goes without the line, and the reason is kept", async () => {
    process.env.RECRUITER_MODEL = "mock";
    const s = await setup();
    billing.seed(s.companyId, { plan: "operate", grant: 50 });
    await s.enable();
    await s.publish({ hours: [24], message: PERSONAL });
    await s.automatic();
    mockWriter.answer = () => "Finish in 5 minutes and you're hired!";
    const { applicationId } = await invited(s);
    await later(s.t, 25 * HOUR);
    const [sent] = emailsTo(MARIA).slice(1);
    expect(sent.subject).toBe("Your House Cleaner application at Alpha Cleaning");
    expect(sent.text).toMatch(/^Hi Maria,\n\nYou can finish here:/);
    expect(sent.text).not.toContain("hired");
    expect((await s.executions()).every((row) => row.state !== "completed")).toBe(true);
    expect((await s.finding(applicationId)).draft).toMatchObject({ state: "declined", why: expect.stringMatching(/"5 minutes".*without the personal line/) });
  });

  it("sends the fallback words while AI writing has no approved price, and says so before publishing", async () => {
    process.env.RECRUITER_MODEL = "mock";
    process.env.BILLING_RATE_CARD = "2026-11d";
    const s = await setup();
    await s.enable();
    await s.automatic();
    const { version } = await s.as.mutation(api.workflowsRecruiter.saveDraft, { companyId: s.companyId, settings: { hours: [24], message: PERSONAL }, expectedVersion: null });
    const view = await s.view();
    expect(view.facts.aiWriting).toMatchObject({ ready: false, why: expect.stringMatching(/no approved credit price/) });
    expect(view.notes.join(" ")).toMatch(/no approved credit price yet.*Until it can, the reminder goes without the line/);
    const run = await s.as.mutation(api.workflowsRecruiter.testRun, { companyId: s.companyId, draftVersion: version });
    const never = run.runs.find((row) => row.scenario === "maria_never_finishes")!;
    expect(never.aiWrites).toBe(1);
    expect(never.trace.find((entry) => entry.step === "remind")!.message!.fixture).toEqual({ part: "line", text: "Most applicants finish the form in about ten minutes." });
    await s.as.mutation(api.workflowsRecruiter.publish, { companyId: s.companyId, draftVersion: version });
    mockWriter.answer = () => "This should never be asked for.";
    const { applicationId } = await invited(s);
    await later(s.t, 25 * HOUR);
    expect(emailsTo(MARIA).slice(1)[0].text).toMatch(/^Hi Maria,\n\nYou can finish here:/);
    expect(mockWriter.seen).toHaveLength(0);
    expect(await s.executions()).toHaveLength(0);
    expect((await s.finding(applicationId)).draft).toMatchObject({ state: "unavailable", why: expect.stringContaining("no approved credit price") });
  });

  it("previews the words with a real applicant's details and what their record is missing, sending nothing", async () => {
    const s = await setup();
    const { applicationId } = await invited(s);
    const before = emailsTo(MARIA).length;
    const view = await s.view();
    expect(view.previewable.map((row) => row.id)).toContain(applicationId);
    const preview = () => s.as.query(api.workflowsRecruiter.reminderPreview, { companyId: s.companyId, applicationId, message: OWN_WORDS });
    expect(await preview()).toMatchObject({ to: "Maria Lopez", subject: "Your House Cleaner application at Alpha Cleaning is waiting", missing: [] });
    expect((await preview()).body).toMatch(/^Hi Maria,\n\nYou're almost done\. Finish here:\n\[secure link\]/);
    expect((await preview()).body).not.toMatch(/\/c\/apply\//);
    // A record without a usable first name: the fallback is used, and the preview says so.
    const applicant = (await s.application(applicationId)).applicantId;
    await s.t.run((ctx) => ctx.db.patch(applicant, { name: "M" }));
    expect((await preview()).missing).toEqual([{ token: "{first_name}", label: "Applicant first name", used: "there" }]);
    expect((await preview()).body).toMatch(/^Hi there,/);
    expect(emailsTo(MARIA)).toHaveLength(before);
  });
});
