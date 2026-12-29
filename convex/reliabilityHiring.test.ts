/**
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ANSWERS, DAY, emailsTo, flush, HOUR, indeedApplication, invited, later, mail, MONDAY_10AM, recruiterTestEnv, setup, submitted, tokenFor, type Setup } from "../tests/recruiterHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { defaultSettings } from "./lib/booking/settings";
import { mockEmails } from "./lib/messaging/email";
import { mockModel } from "./lib/recruiter/model";

vi.setConfig({ testTimeout: 60_000 });

const MARIA = "maria.lopez@example.test";
const SECRET = "test-public-form-secret";
/** Wednesday at 2:00 PM in Chicago, two days after "now". */
const WEDNESDAY_2PM = MONDAY_10AM + 2 * DAY + 4 * HOUR;

async function publicPage(s: Setup) {
  await s.t.run(async (ctx) => {
    const company = (await ctx.db.get(s.companyId))!;
    await ctx.db.insert("bookingSettings", { ...defaultSettings(company), handle: "alpha" });
  });
  await s.as.mutation(api.hiringNeeds.setPublicApply, { companyId: s.companyId, needId: s.needId, publicApply: true });
  return (fields: { name: string; email: string }) => s.t.mutation(api.applyPublic.start, { secret: SECRET, handle: "alpha", slug: "house-cleaner", website: "", visitorKey: `v-${fields.email}`, ...fields });
}

async function ownerId(s: Setup): Promise<Id<"members">> {
  return (await s.as.query(api.members.list, { companyId: s.companyId }))[0].id as Id<"members">;
}

describe("Reliability: hiring", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = recruiterTestEnv();
    process.env.PUBLIC_FORM_SECRET = SECRET;
  });
  afterEach(() => {
    delete process.env.PUBLIC_FORM_SECRET;
    undo();
  });

  // ── The same interview time, booked again ─────────────────────────────────────────────────────

  async function booked(s: Setup) {
    await s.as.mutation(api.interviews.addSlots, { companyId: s.companyId, interviewerId: await ownerId(s), startsAt: WEDNESDAY_2PM, endsAt: WEDNESDAY_2PM + HOUR });
    const invite = await submitted(s);
    await s.as.mutation(api.applications.decide, { companyId: s.companyId, applicationId: invite.applicationId, decision: "interview" });
    await flush(s.t);
    const token = tokenFor(MARIA, "interview");
    const pick = async () => {
      const page = await s.t.query(api.applicantPages.interview, { token });
      const slot = page.slots.find((row) => row.startsAt === WEDNESDAY_2PM)!;
      const answer = await s.t.mutation(api.applicantPages.pickTime, { token, slotId: slot.slotId });
      await flush(s.t);
      return answer;
    };
    await pick();
    const interview = async () => (await s.detail(invite.applicationId)).interviews[0];
    return { ...invite, token, pick, interview };
  }

  it("confirms, and cancels, the same interview time each time it happens", async () => {
    const s = await setup();
    const { pick, interview } = await booked(s);
    const subjects = () => emailsTo(MARIA).map((email) => email.subject);
    const first = subjects().length;
    await s.as.mutation(api.interviews.cancelTime, { companyId: s.companyId, interviewId: (await interview())._id, reason: "The interviewer is away." });
    await flush(s.t);
    expect(subjects()).toHaveLength(first + 1);
    // The time opened again and the applicant, asked to choose, takes it back.
    expect(await pick()).toEqual({ status: "confirmed" });
    expect((await interview()).status).toBe("confirmed");
    expect(subjects()).toHaveLength(first + 2);
    // The company cancels that one too: the applicant is told, or they come for nothing.
    await s.as.mutation(api.interviews.cancelTime, { companyId: s.companyId, interviewId: (await interview())._id, reason: "The interviewer is away." });
    await flush(s.t);
    expect(subjects()).toHaveLength(first + 3);
  });

  // ── A send that failed, tried again once the cause is fixed ──────────────────────────────────

  it("sends an offer that was refused the first time, once what stopped it is fixed and a person approves again", async () => {
    const s = await setup();
    const invite = await submitted(s);
    await s.as.mutation(api.hiringNeeds.setCompensation, { companyId: s.companyId, needId: s.needId, pay: { kind: "share", shareBps: 4500 } });
    await s.as.mutation(api.applications.decide, { companyId: s.companyId, applicationId: invite.applicationId, decision: "offer" });
    const offerId = await s.as.mutation(api.hiringOffers.draft, { companyId: s.companyId, applicationId: invite.applicationId, startConditions: "After onboarding.", expectations: "Two weekdays." });
    const approve = async () => {
      await s.as.mutation(api.hiringOffers.requestSend, { companyId: s.companyId, offerId });
      const [approval] = await s.approvals();
      const answer = await s.decide(approval._id);
      await flush(s.t);
      return answer;
    };
    delete process.env.EMAIL_PROVIDER;
    await approve();
    expect((await s.t.run((ctx) => ctx.db.get(offerId)))!.status).toBe("draft");
    process.env.EMAIL_PROVIDER = "mock";
    await approve();
    expect((await s.t.run((ctx) => ctx.db.get(offerId)))!.status).toBe("sent");
    expect(tokenFor(MARIA, "hiring-offer")).toBeTruthy();
  });

  it("offers interview times that could not be emailed the first time, once email works again", async () => {
    const s = await setup();
    const invite = await submitted(s);
    delete process.env.EMAIL_PROVIDER;
    const interviewerId = await ownerId(s);
    await s.as.mutation(api.interviews.addSlots, { companyId: s.companyId, interviewerId, startsAt: WEDNESDAY_2PM, endsAt: WEDNESDAY_2PM + HOUR });
    await s.as.mutation(api.applications.decide, { companyId: s.companyId, applicationId: invite.applicationId, decision: "interview" });
    await flush(s.t);
    expect((await s.detail(invite.applicationId)).interviews[0].status).toBe("awaiting_slots");
    process.env.EMAIL_PROVIDER = "mock";
    await s.as.mutation(api.interviews.addSlots, { companyId: s.companyId, interviewerId, startsAt: WEDNESDAY_2PM + 2 * HOUR, endsAt: WEDNESDAY_2PM + 3 * HOUR });
    await flush(s.t);
    expect((await s.detail(invite.applicationId)).interviews[0].status).toBe("proposed");
    expect(tokenFor(MARIA, "interview")).toBeTruthy();
  });

  // ── One person on file twice ─────────────────────────────────────────────────────────────────

  it("reads a reply from someone on file twice against the application that is open", async () => {
    const s = await setup();
    const apply = await publicPage(s);
    // Maria applied through Indeed and was turned down; later she applies on the public page with the same address.
    const old = await submitted(s);
    await s.as.mutation(api.applications.decide, { companyId: s.companyId, applicationId: old.applicationId, decision: "reject", reason: "Not this time.", rejectReason: "not_selected" });
    vi.setSystemTime(MONDAY_10AM + 30 * DAY);
    const started = (await apply({ name: "Maria Lopez", email: MARIA })) as { token: string };
    expect(started.token).toBeTruthy();
    const [open] = await s.applications("application_started");
    expect(open.name).toBe("Maria Lopez");
    // She writes to the hiring inbox that she has taken another job.
    await s.receive(mail({ from: `Maria Lopez <${MARIA}>`, subject: "Re: your application", text: "Please withdraw my application. I have accepted another job." }));
    const after = await s.detail(open.applicationId);
    expect(after.stage).toBe("withdrawn");
  });

  it("files a job board's notice about someone on file twice under their open application, and invites them no second time", async () => {
    const s = await setup();
    const apply = await publicPage(s);
    const old = await submitted(s);
    await s.as.mutation(api.applications.decide, { companyId: s.companyId, applicationId: old.applicationId, decision: "reject", reason: "Not this time.", rejectReason: "not_selected" });
    vi.setSystemTime(MONDAY_10AM + 30 * DAY);
    const started = (await apply({ name: "Maria Lopez", email: MARIA })) as { token: string };
    await s.t.mutation(api.applicantPages.submit, { token: started.token, answers: ANSWERS, attested: true });
    await flush(s.t);
    await s.receive(indeedApplication({ id: "second-notice", text: `Maria Lopez applied to House Cleaner.\nEmail: ${MARIA}\nApplication ID: IND-90210` }));
    const live = (await s.applications()).filter((row) => row.stage !== "closed" && row.stage !== "withdrawn");
    expect(live).toHaveLength(1);
    // Nor when a manager adds her, or sends the application to a list with her address on it.
    const sent = await s.as.mutation(api.applications.sendApplication, { companyId: s.companyId, needId: s.needId, recipients: [{ email: MARIA, name: "Maria Lopez" }] });
    expect(sent).toMatchObject([{ outcome: "skipped" }]);
  });

  it("stops writing to an address whose owner asked for no more contact, on every record that has it", async () => {
    const s = await setup();
    const apply = await publicPage(s);
    const old = await submitted(s);
    await s.as.mutation(api.applications.decide, { companyId: s.companyId, applicationId: old.applicationId, decision: "reject", reason: "Not this time.", rejectReason: "not_selected" });
    vi.setSystemTime(MONDAY_10AM + 30 * DAY);
    await apply({ name: "Maria Lopez", email: MARIA });
    const [open] = await s.applications("application_started");
    await s.receive(mail({ from: `Maria Lopez <${MARIA}>`, subject: "Re: your application", text: "Please stop emailing me." }));
    await flush(s.t);
    mockEmails.length = 0;
    const asked = await s.as.mutation(api.applications.askApplicant, { companyId: s.companyId, applicationId: open.applicationId, question: "Can you work Saturdays?" });
    await flush(s.t);
    expect(asked.outcome).toBe("refused");
    expect(emailsTo(MARIA)).toHaveLength(0);
  });

  it("puts an email a person included back on the list when its reading was cut off", async () => {
    const s = await setup();
    await s.receive(mail({ from: "Ana Ruiz <ana.ruiz@example.test>", subject: "Quick question about a job", text: "Hi, I would love to clean homes with you. Ana Ruiz, 512-555-0133" }));
    const possible = () => s.as.query(api.recruiterPossible.list, { companyId: s.companyId });
    const [row] = await possible();
    expect(row.subject).toBe("Quick question about a job");
    const model = process.env.RECRUITER_MODEL;
    process.env.RECRUITER_MODEL = "mock";
    mockModel.interpret = () => {
      throw new Error("mock: the worker went away");
    };
    await s.as.mutation(api.recruiterPossible.include, { companyId: s.companyId, sourceMessageId: row.sourceMessageId });
    await flush(s.t);
    expect(await possible()).toEqual([]);
    expect(await s.applications()).toEqual([]);
    vi.advanceTimersByTime(20 * 60_000);
    await flush(s.t);
    expect((await possible()).map((item) => item.sourceMessageId)).toEqual([row.sourceMessageId]);
    // Tried again, and read this time: it is an application, and it does not come back to the list.
    mockModel.interpret = null;
    await s.as.mutation(api.recruiterPossible.include, { companyId: s.companyId, sourceMessageId: row.sourceMessageId });
    await flush(s.t);
    expect(await s.applications()).toHaveLength(1);
    vi.advanceTimersByTime(20 * 60_000);
    await flush(s.t);
    expect(await possible()).toEqual([]);
    if (model === undefined) delete process.env.RECRUITER_MODEL;
  });

  it("removes every applicant's details on the day they are due, however many are", async () => {
    const s = await setup();
    await s.t.run(async (ctx) => {
      for (let i = 0; i < 230; i += 1) {
        const applicantId = await ctx.db.insert("applicants", { companyId: s.companyId, name: `Old ${i}`, email: `old${i}@example.test`, createdAt: 1 });
        await ctx.db.insert("applications", { companyId: s.companyId, applicantId, needId: s.needId, source: "indeed", appliedAt: 1, stage: "closed", contact: { status: "direct", address: `old${i}@example.test`, evidence: [] }, facts: [], followUpsSent: 0, retainUntil: Date.now() - 1, createdAt: 1 });
      }
    });
    await s.t.mutation(internal.recruiter.retention, {});
    await flush(s.t);
    const kept = await s.t.run(async (ctx) => (await ctx.db.query("applicants").collect()).filter((row) => row.email !== undefined).length);
    expect(kept).toBe(0);
  });

  // ── Reminders on a busy platform ─────────────────────────────────────────────────────────────

  it("reminds a new applicant however many old unanswered invitations there are", async () => {
    const s = await setup();
    await s.allow("recruiter.follow_up", "execute");
    // Another company's applicants who never answered and were never closed: they stay "invited".
    await s.t.run(async (ctx) => {
      const { _id, _creationTime, ...company } = (await ctx.db.get(s.companyId))!;
      const busy = await ctx.db.insert("companies", { ...company, name: "Busy Cleaning" });
      const { _id: n, _creationTime: c, ...need } = (await ctx.db.get(s.needId))!;
      const needId = await ctx.db.insert("hiringNeeds", { ...need, companyId: busy });
      void [_id, _creationTime, n, c];
      for (let i = 0; i < 510; i += 1) {
        const applicantId = await ctx.db.insert("applicants", { companyId: busy, name: `Old ${i}`, email: `old${i}@example.test`, createdAt: MONDAY_10AM - 60 * DAY });
        await ctx.db.insert("applications", { companyId: busy, applicantId, needId, source: "indeed", appliedAt: MONDAY_10AM - 60 * DAY, stage: "invited", invitedAt: MONDAY_10AM - 60 * DAY + i, contact: { status: "direct", address: `old${i}@example.test`, evidence: [] }, facts: [], followUpsSent: 2, nextAction: { what: "Decide", by: "owner" }, createdAt: MONDAY_10AM - 60 * DAY });
      }
    });
    await invited(s);
    const before = emailsTo(MARIA).length;
    await later(s.t, 4 * DAY);
    await flush(s.t);
    expect(emailsTo(MARIA).length).toBeGreaterThan(before);
  });

  // ── Waiting for sending hours is not a lost message ──────────────────────────────────────────

  it("does not tell staff that an applicant email waiting for the company's sending hours is stuck", async () => {
    const s = await setup();
    await flush(s.t);
    // Friday at 7 PM: outside the default sending hours, so the link waits for Monday at 9.
    vi.setSystemTime(MONDAY_10AM + 4 * DAY + 9 * HOUR);
    await s.as.mutation(api.applications.sendApplication, { companyId: s.companyId, needId: s.needId, recipients: [{ email: "lee@example.test", name: "Lee Chen" }] });
    const [message] = await s.t.run(async (ctx) => (await ctx.db.query("messages").collect()).filter((row) => row.purpose === "application_invitation"));
    expect(message.status).toBe("queued");
    vi.setSystemTime(MONDAY_10AM + 4 * DAY + 12 * HOUR);
    await s.t.mutation(internal.operations.runCheck, { check: "stuck_sends" });
    const open = await s.t.run((ctx) => ctx.db.query("incidents").withIndex("by_resolved_seen", (q) => q.eq("resolvedAt", 0)).collect());
    expect(open.map((row) => row.kind)).toEqual([]);
    // One whose time came and went is still found: its timer was lost.
    vi.setSystemTime(MONDAY_10AM + 7 * DAY + 3 * HOUR);
    await s.t.mutation(internal.operations.runCheck, { check: "stuck_sends" });
    const later = await s.t.run((ctx) => ctx.db.query("incidents").withIndex("by_resolved_seen", (q) => q.eq("resolvedAt", 0)).collect());
    expect(later.map((row) => row.kind)).toEqual(["message_stuck_queued"]);
  });
});
