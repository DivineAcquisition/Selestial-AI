/** @vitest-environment edge-runtime */
/**
 * Platform review, Recruiter after an application arrives (docs/platform-review/README.md, P2-034 to P2-039): offers,
 * interviews and their reminders, withdrawals, hiring needs, onboarding. Each test failed before its repair. Mock
 * providers only (tests/recruiterHarness.ts). Company Chat's tool permissions were reviewed too; none failed.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { refusal } from "../tests/harness";
import { DAY, emailsTo, flush, HOUR, later, MONDAY_10AM, NEED, recruiterTestEnv, setup, submitted, tokenFor, type Setup } from "../tests/recruiterHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { readProfile, writeProfile } from "./lib/compliance/profile";
import { payWords } from "./lib/recruiter/offers";

const MARIA = "maria.lopez@example.test";
const MINUTE = 60_000;
const OFFER_SUBJECT = "An offer from Alpha Cleaning for the House Cleaner position";

async function ownerId(s: Setup): Promise<Id<"members">> {
  return (await s.as.query(api.members.list, { companyId: s.companyId }))[0].id as Id<"members">;
}

/** The company's own quiet hours for messages to people outside it (Settings › Email & texting). */
async function quietHours(s: Setup, start: string, end: string) {
  await s.t.run(async (ctx) => {
    const profile = await readProfile(ctx, s.companyId);
    await writeProfile(ctx, s.companyId, { messaging: { ...profile.messaging, quietHours: { start, end, appliesToOperational: false } } });
  });
}

/** A submitted applicant the Owner decided to interview, who booked the one slot offered: `startsAt` on the company's clock. */
async function booked(s: Setup, startsAt: number) {
  const interviewerId = await ownerId(s);
  await s.as.mutation(api.interviews.addSlots, { companyId: s.companyId, interviewerId, startsAt, endsAt: startsAt + 30 * MINUTE });
  const invite = await submitted(s);
  await s.as.mutation(api.applications.decide, { companyId: s.companyId, applicationId: invite.applicationId, decision: "interview" });
  await flush(s.t);
  const interviewToken = tokenFor(MARIA, "interview");
  const page = await s.t.query(api.applicantPages.interview, { token: interviewToken });
  expect(await s.t.mutation(api.applicantPages.pickTime, { token: interviewToken, slotId: page.slots[0].slotId })).toEqual({ status: "confirmed" });
  await flush(s.t);
  return { ...invite, interviewToken };
}

const reminders = () => emailsTo(MARIA).filter((email) => email.subject.startsWith("Reminder: your interview"));

/** Taken to an offer a person approved and the email service accepted (as convex/recruiterHiring.test.ts does). */
async function offered(s: Setup) {
  const invite = await submitted(s);
  await s.as.mutation(api.hiringNeeds.setCompensation, { companyId: s.companyId, needId: s.needId, pay: { kind: "share", shareBps: 4500 } });
  await s.as.mutation(api.applications.decide, { companyId: s.companyId, applicationId: invite.applicationId, decision: "offer" });
  const offerId = await s.as.mutation(api.hiringOffers.draft, { companyId: s.companyId, applicationId: invite.applicationId, startConditions: "After onboarding is complete.", expectations: "Two weekdays and busy Saturdays." });
  await s.as.mutation(api.hiringOffers.requestSend, { companyId: s.companyId, offerId });
  await s.approveAll();
  return { ...invite, offerId, offerToken: tokenFor(MARIA, "hiring-offer") };
}

describe("Recruiter after an application arrives", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = recruiterTestEnv();
  });
  afterEach(() => undo());

  it("does not email an offer the manager withdrew while it was waiting for sending hours", async () => {
    const s = await setup();
    const invite = await submitted(s);
    await s.as.mutation(api.hiringNeeds.setCompensation, { companyId: s.companyId, needId: s.needId, pay: { kind: "share", shareBps: 4500 } });
    await s.as.mutation(api.applications.decide, { companyId: s.companyId, applicationId: invite.applicationId, decision: "offer" });
    const offerId = await s.as.mutation(api.hiringOffers.draft, { companyId: s.companyId, applicationId: invite.applicationId, startConditions: "After onboarding.", expectations: "Two weekdays." });
    await s.as.mutation(api.hiringOffers.requestSend, { companyId: s.companyId, offerId });
    // Monday 6:30 PM in Chicago: after Recruiter's sending hours (9 AM to 6 PM). The Owner approves the offer.
    await later(s.t, 8 * HOUR + 30 * MINUTE);
    await s.approveAll();
    expect(emailsTo(MARIA).filter((email) => email.subject === OFFER_SUBJECT)).toHaveLength(0);
    // That evening the manager withdraws it: the applicant is now back to "decide what happens".
    await s.as.mutation(api.hiringOffers.withdraw, { companyId: s.companyId, offerId, reason: "The role was filled internally." });
    expect(await s.detail(invite.applicationId)).toMatchObject({ stage: "decision_pending" });
    // Tuesday 9:30 AM: sending hours open.
    await later(s.t, 15 * HOUR);
    expect(emailsTo(MARIA).filter((email) => email.subject === OFFER_SUBJECT)).toHaveLength(0);
  });

  it("does not remind an applicant of an interview time they cancelled while the reminder waited out quiet hours", async () => {
    const s = await setup();
    await s.allow("recruiter.interview_reminder");
    await quietHours(s, "21:00", "08:00");
    // Wednesday 7:30 AM in Chicago. The reminder is due 24 hours before: Tuesday 7:30 AM, inside quiet hours.
    const wednesday730 = MONDAY_10AM + 2 * DAY - 2 * HOUR - 30 * MINUTE;
    const maria = await booked(s, wednesday730);
    // Tuesday 7:35 AM: the reminder is planned and held until quiet hours end at 8:00.
    await later(s.t, DAY - 2 * HOUR - 25 * MINUTE);
    const held = (await s.t.run((ctx) => ctx.db.query("messages").collect())).filter((row) => row.purpose === "interview_reminder");
    expect(held.map((row) => row.status)).toEqual(["held"]);
    // Tuesday 7:45 AM: the applicant cancels the time on their interview page.
    await later(s.t, 10 * MINUTE);
    await s.t.mutation(api.applicantPages.cancelTime, { token: maria.interviewToken });
    expect((await s.t.query(api.applicantPages.interview, { token: maria.interviewToken })).booked).toBeNull();
    // Tuesday 8:05 AM: quiet hours are over.
    await later(s.t, 20 * MINUTE);
    expect(reminders()).toEqual([]);
  });

  it("does not tell the applicant the interview is 'tomorrow' in a reminder that arrives on the day", async () => {
    const s = await setup();
    await s.allow("recruiter.interview_reminder");
    await quietHours(s, "21:00", "08:00");
    // Tuesday 9:30 PM in Chicago. The reminder is due Monday 9:30 PM, inside quiet hours, so it goes Tuesday 8:00 AM.
    const tuesday930pm = MONDAY_10AM + DAY + 11 * HOUR + 30 * MINUTE;
    await booked(s, tuesday930pm);
    await later(s.t, 11 * HOUR + 35 * MINUTE);
    await later(s.t, 11 * HOUR);
    const [reminder] = reminders();
    expect(reminder).toBeDefined();
    // It is delivered on Tuesday, the day of the interview.
    expect(new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", weekday: "short" }).format(new Date(Date.now()))).toBe("Tue");
    expect(reminder.subject).not.toContain("tomorrow");
    expect(reminder.text).not.toContain("tomorrow at 9:30 PM");
  });

  it("lets the applicant answer a second offer, sent after the first was withdrawn, until that offer's own deadline", async () => {
    const s = await setup();
    const maria = await offered(s);
    // Tuesday: the Owner wants different start terms, so the first offer is withdrawn.
    await later(s.t, DAY);
    await s.as.mutation(api.hiringOffers.withdraw, { companyId: s.companyId, offerId: maria.offerId, reason: "Changing the start date." });
    // Friday: the new offer is drafted, approved and emailed. It is open for the Playbook's 7 days.
    await later(s.t, 3 * DAY);
    const second = await s.as.mutation(api.hiringOffers.draft, { companyId: s.companyId, applicationId: maria.applicationId, startConditions: "Starting the 15th.", expectations: "Two weekdays." });
    await s.as.mutation(api.hiringOffers.requestSend, { companyId: s.companyId, offerId: second });
    await s.approveAll();
    expect(emailsTo(MARIA).filter((email) => email.subject === OFFER_SUBJECT)).toHaveLength(2);
    const respondBy = (await s.t.run((ctx) => ctx.db.get(second)))!.expiresAt!;
    expect(respondBy).toBeGreaterThan(Date.now() + 7 * DAY - HOUR);
    // The next Tuesday, well before that deadline, the applicant opens the link in the second email and accepts.
    await later(s.t, 4 * DAY);
    expect(Date.now()).toBeLessThan(respondBy);
    const token = tokenFor(MARIA, "hiring-offer");
    expect(await s.t.query(api.applicantPages.hiringOffer, { token })).toMatchObject({ state: "open" });
    expect(await s.t.mutation(api.applicantPages.acceptOffer, { token })).toMatchObject({ status: "accepted" });
  });

  it("still reminds an applicant of a booked interview after the Owner pauses new recruiting for the role", async () => {
    const s = await setup();
    await s.allow("recruiter.interview_reminder");
    // Wednesday 2:00 PM in Chicago; the reminder is due Tuesday 2:00 PM.
    await booked(s, MONDAY_10AM + 2 * DAY + 4 * HOUR);
    // Enough people are in the pipeline: the Owner pauses the role. Pausing stops new invitations and matching.
    await s.as.mutation(api.hiringNeeds.setStatus, { companyId: s.companyId, needId: s.needId, status: "paused" });
    await later(s.t, DAY + 4 * HOUR + 5 * MINUTE);
    await later(s.t, HOUR);
    expect(reminders()).toHaveLength(1);
  });

  it("never offers an employee role paid as a share of each job", async () => {
    const s = await setup();
    const invite = await submitted(s);
    // The role was set up for contractors, and the Owner approved a contractor's share.
    await s.as.mutation(api.hiringNeeds.setCompensation, { companyId: s.companyId, needId: s.needId, pay: { kind: "share", shareBps: 4500 } });
    // An employee role cannot be given that pay directly.
    const employeeRole = await s.as.mutation(api.hiringNeeds.create, { companyId: s.companyId, ...NEED, title: "Team Lead", engagement: "employee" });
    expect(await refusal(s.as.mutation(api.hiringNeeds.setCompensation, { companyId: s.companyId, needId: employeeRole, pay: { kind: "share", shareBps: 4500 } }))).toBe("An employee role is paid by the hour.");
    // The Owner later edits the open role to hire employees instead.
    try {
      await s.as.mutation(api.hiringNeeds.update, { companyId: s.companyId, needId: s.needId, ...NEED, engagement: "employee" });
      await s.as.mutation(api.applications.decide, { companyId: s.companyId, applicationId: invite.applicationId, decision: "offer" });
      await s.as.mutation(api.hiringOffers.draft, { companyId: s.companyId, applicationId: invite.applicationId, startConditions: "Monday.", expectations: "Full time." });
    } catch {
      // Refusing the edit, or the draft, is the correct outcome.
    }
    const offers = await s.t.run((ctx) => ctx.db.query("hiringOffers").collect());
    expect(offers.filter((offer) => offer.terms.engagement === "employee" && offer.terms.pay.kind === "share").map((offer) => `${offer.terms.engagement}: ${payWords(offer.terms.pay)}`)).toEqual([]);
  });

  it("stops onboarding reminders to a new hire who withdrew after accepting", async () => {
    const s = await setup();
    // The Owner lets Recruiter send onboarding reminders by itself.
    await s.allow("recruiter.onboarding_reminder", "execute");
    const maria = await offered(s);
    await s.t.mutation(api.applicantPages.acceptOffer, { token: maria.offerToken, onboardingEmailConsent: true });
    await flush(s.t);
    expect(await s.detail(maria.applicationId)).toMatchObject({ stage: "onboarding_handoff" });
    // The next morning Maria calls: she took another job. A manager records her withdrawal.
    await later(s.t, 20 * HOUR);
    const manager = await s.manager();
    await manager.mutation(api.applications.recordWithdrawal, { companyId: s.companyId, applicationId: maria.applicationId });
    expect(await s.detail(maria.applicationId)).toMatchObject({ stage: "withdrawn" });
    // Two days on, Recruiter's onboarding reminders run.
    await later(s.t, 49 * HOUR);
    await s.t.mutation(internal.cleanerFollowUps.sweep, {});
    await flush(s.t);
    const reminded = (await s.t.run((ctx) => ctx.db.query("messages").collect())).filter((row) => row.purpose === "onboarding_reminder" && row.status !== "not_sent" && row.status !== "failed");
    expect(reminded.map((row) => `${row.status} to ${row.to}`)).toEqual([]);
  });

  it("does not show an Office member the pay in an applicant's offer, as the offers board and onboarding queue do not", async () => {
    const s = await setup();
    const maria = await offered(s);
    await s.t.mutation(api.applicantPages.acceptOffer, { token: maria.offerToken });
    const office = await s.office();
    // The screens built for offers hide pay from everyone but the Owner.
    const board = await office.query(api.hiringOffers.board, { companyId: s.companyId });
    expect(board.rows[0].offers[0].pay).toBe("Shown to the Owner");
    const [queued] = await office.query(api.onboarding.queue, { companyId: s.companyId });
    expect(queued.approvedTerms).not.toHaveProperty("pay");
    // The applicant's own page in Applicants is open to Office too.
    const detail = await office.query(api.applications.get, { companyId: s.companyId, applicationId: maria.applicationId });
    expect(JSON.stringify({ offers: detail.offers, handoff: detail.handoff })).not.toMatch(/shareBps|hourlyCents/);
  });
});
