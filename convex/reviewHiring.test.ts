/** @vitest-environment edge-runtime */
/**
 * Platform review (P2-052 to P2-057, P3-043): interviews and the worker side around them. A held confirmation for a
 * cancelled time doesn't go, an interviewer's time away isn't offered, an applicant is told when the company cancels,
 * an approved reminder that had to wait still goes, "stop" stops hours reminders, requirement files must be fresh
 * uploads, and an ended subcontractor can be added again. Each test failed before its repair. Mock providers only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { legacyCompany, NOW, readyMessaging, refusal, start, withLinkSecret, workTextsAllowed } from "../tests/harness";
import { DAY, emailsTo, flush, HOUR, later, MONDAY_10AM, recruiterTestEnv, setup, submitted, tokenFor, type Setup } from "../tests/recruiterHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { readProfile, writeProfile } from "./lib/compliance/profile";

const MARIA = "maria.lopez@example.test";
const MINUTE = 60_000;

async function ownerId(s: Setup): Promise<Id<"members">> {
  return (await s.as.query(api.members.list, { companyId: s.companyId }))[0].id as Id<"members">;
}

/** The company's own quiet hours for messages to people outside it (Settings › Email & texting). */
async function quietHours(s: Setup, startAt: string, end: string) {
  await s.t.run(async (ctx) => {
    const profile = await readProfile(ctx, s.companyId);
    await writeProfile(ctx, s.companyId, { messaging: { ...profile.messaging, quietHours: { start: startAt, end, appliesToOperational: false } } });
  });
}

/** A submitted applicant the Owner decided to interview: the interview page link the applicant was emailed. */
async function interviewing(s: Setup) {
  const invite = await submitted(s);
  await s.as.mutation(api.applications.decide, { companyId: s.companyId, applicationId: invite.applicationId, decision: "interview" });
  await flush(s.t);
  return { ...invite, interviewToken: tokenFor(MARIA, "interview") };
}

describe("interviews", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = recruiterTestEnv();
  });
  afterEach(() => undo());

  // Scenario: quiet hours 9 PM to 8 AM. On Monday at 9:30 PM the applicant picks Tuesday 9:00 AM; the confirmation
  // email is held until 8 AM. At 10 PM the applicant cancels that time on their interview page.
  // Expected: the confirmation for the cancelled time never goes (as the reminder's send-time check does since
  // P2-035). Before the repair: on Tuesday at 8 AM the applicant is emailed "Your interview ... is set for tomorrow at 9:00 AM"
  // for a time that was cancelled, and "tomorrow" is wrong on the day it arrives.
  it("does not email a held interview confirmation for a time cancelled before it went", async () => {
    const s = await setup();
    await quietHours(s, "21:00", "08:00");
    // Tuesday 9:00 AM in Chicago.
    const tuesday9am = MONDAY_10AM + DAY - HOUR;
    await s.as.mutation(api.interviews.addSlots, { companyId: s.companyId, interviewerId: await ownerId(s), startsAt: tuesday9am, endsAt: tuesday9am + 30 * MINUTE });
    const maria = await interviewing(s);
    // Monday 9:30 PM: the applicant picks the time. The confirmation waits for quiet hours to end.
    await later(s.t, 11 * HOUR + 30 * MINUTE);
    const page = await s.t.query(api.applicantPages.interview, { token: maria.interviewToken });
    expect(await s.t.mutation(api.applicantPages.pickTime, { token: maria.interviewToken, slotId: page.slots[0].slotId })).toEqual({ status: "confirmed" });
    await flush(s.t);
    const held = (await s.t.run((ctx) => ctx.db.query("messages").collect())).filter((row) => row.purpose === "interview_confirmation");
    expect(held.map((row) => row.status)).toEqual(["held"]);
    // Monday 10:00 PM: they cancel it.
    await later(s.t, 30 * MINUTE);
    await s.t.mutation(api.applicantPages.cancelTime, { token: maria.interviewToken });
    expect((await s.t.query(api.applicantPages.interview, { token: maria.interviewToken })).booked).toBeNull();
    // Tuesday 8:05 AM: quiet hours are over.
    await later(s.t, 10 * HOUR + 5 * MINUTE);
    const confirmations = emailsTo(MARIA).filter((email) => email.subject.startsWith("Your interview with"));
    expect(confirmations.map((email) => email.subject)).toEqual([]);
  });

  // Scenario: the Owner offers interview times on Wednesday 10:00, then marks themselves unavailable all of Wednesday
  // in Calendar (time away is a hard conflict for a member: lib/calendar/rules.ts). Expected: that time is no longer
  // offered to applicants, and an applicant cannot book it, as a busy Google Calendar block already stops it
  // (openSlots, bookSlot). Before the repair: the applicant is offered Wednesday 10:00 and it is confirmed with an interviewer
  // who is away.
  it("does not offer or confirm an interview time the interviewer marked themselves away for in Calendar", async () => {
    const s = await setup();
    const owner = await ownerId(s);
    const wednesday10am = MONDAY_10AM + 2 * DAY;
    await s.as.mutation(api.interviews.addSlots, { companyId: s.companyId, interviewerId: owner, startsAt: wednesday10am, endsAt: wednesday10am + 30 * MINUTE });
    // Another open time (Thursday 10:00), so Maria is invited to choose at all.
    await s.as.mutation(api.interviews.addSlots, { companyId: s.companyId, interviewerId: owner, startsAt: wednesday10am + DAY, endsAt: wednesday10am + DAY + 30 * MINUTE });
    // Wednesday 8 AM to 6 PM: the Owner is away.
    await s.as.mutation(api.calendarEvents.create, { companyId: s.companyId, kind: "unavailable", startsAt: wednesday10am - 2 * HOUR, endsAt: wednesday10am + 8 * HOUR, memberIds: [owner], cleanerIds: [], private: true });
    const maria = await interviewing(s);
    const page = await s.t.query(api.applicantPages.interview, { token: maria.interviewToken });
    const offered = page.slots.filter((slot) => slot.startsAt === wednesday10am);
    let booked: unknown = null;
    if (offered.length) {
      try {
        booked = await s.t.mutation(api.applicantPages.pickTime, { token: maria.interviewToken, slotId: offered[0].slotId });
      } catch {
        booked = null;
      }
    }
    expect({ offered: offered.length, booked }).toEqual({ offered: 0, booked: null });
  });

  // Scenario: Maria's interview is confirmed for Wednesday 10:00 (she was emailed the confirmation). On Monday the
  // interviewer falls ill and a manager uses "Cancel this time" in Calendar with a reason. Expected: Maria is told her
  // time was cancelled and asked to choose another (the screen says the interview "goes back to waiting for a time";
  // moving it emails her the new time, and Dispatch tells a cleaner whose visit is cancelled, P2-020), and the
  // application's next action does not say she cancelled it. Before the repair: nothing is sent to her, so she still expects
  // Wednesday 10:00, and the next action reads "Maria Lopez cancelled their interview time and has not chosen
  // another."
  it("tells the applicant when the company cancels their confirmed interview time", async () => {
    const s = await setup();
    const wednesday10am = MONDAY_10AM + 2 * DAY;
    await s.as.mutation(api.interviews.addSlots, { companyId: s.companyId, interviewerId: await ownerId(s), startsAt: wednesday10am, endsAt: wednesday10am + 30 * MINUTE });
    const maria = await interviewing(s);
    const page = await s.t.query(api.applicantPages.interview, { token: maria.interviewToken });
    expect(await s.t.mutation(api.applicantPages.pickTime, { token: maria.interviewToken, slotId: page.slots[0].slotId })).toEqual({ status: "confirmed" });
    await flush(s.t);
    expect(emailsTo(MARIA).filter((email) => email.subject.startsWith("Your interview with"))).toHaveLength(1);
    const before = emailsTo(MARIA).length;
    // Monday 2 PM: the interviewer is ill. A manager cancels the time.
    await later(s.t, 4 * HOUR);
    const manager = await s.manager();
    const [interview] = (await manager.query(api.interviews.board, { companyId: s.companyId })).interviews.filter((row) => row.status === "confirmed");
    await manager.mutation(api.interviews.cancelTime, { companyId: s.companyId, interviewId: interview.interviewId, reason: "The interviewer is ill." });
    await later(s.t, HOUR);
    const told = emailsTo(MARIA).slice(before);
    const next = (await s.detail(maria.applicationId)).nextAction?.what ?? "";
    expect({ emailsToApplicantAfterCancel: told.map((email) => email.subject), nextAction: next }).toEqual({ emailsToApplicantAfterCancel: [expect.any(String)], nextAction: expect.not.stringContaining("cancelled their interview time") });
  });
});

describe("cleaner follow-ups", () => {
  beforeEach(() => {
    process.env.MESSAGING_PROVIDER = "mock";
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.MESSAGING_PROVIDER;
  });

  // Scenario: Recruiter's onboarding reminder for Rosa waits in Approvals. Meanwhile the office re-sends her portal
  // invitation (a routine message). The Owner then approves the reminder; it is deferred ("Another message went to
  // them recently; this one waits"). Expected: it goes once the reminder window has passed (or comes back for a
  // decision). Before the repair: the follow-up stays "awaiting_approval" with no pending approval. The sweep only runs
  // "scheduled" and "sent" follow-ups, and ensureFollowUp keeps returning this open one, so Rosa is never reminded
  // again and no person is ever asked to step in.
  it("does not leave an approved onboarding reminder stuck when it had to wait for the reminder window", async () => {
    await withLinkSecret(async () => {
      vi.useFakeTimers();
      vi.setSystemTime(NOW);
      const t = start();
      const settle = () => t.finishAllScheduledFunctions(vi.runAllTimers);
      const { as, companyId } = await legacyCompany(t, "owner-a", "Alpha Cleaning");
      const { cleanerId } = await as.mutation(api.workforce.add, { companyId, person: { name: "Rosa Diaz", engagement: "contractor", phone: "+15125550131", email: "rosa@example.com", serviceAreas: ["78701"] } });
      await readyMessaging(t, companyId);
      await workTextsAllowed(as, companyId, cleanerId);
      await t.mutation(internal.cleanerFollowUps.sweep, {});
      vi.setSystemTime(NOW + DAY + HOUR);
      await t.mutation(internal.cleanerFollowUps.sweep, {});
      await t.mutation(internal.cleanerFollowUps.sweep, {});
      expect(await as.query(api.cleanerFollowUps.forCleaner, { companyId, cleanerId })).toMatchObject([{ status: "awaiting_approval" }]);
      // The office sends Rosa her portal link again.
      await as.mutation(api.portalAccess.invite, { companyId, cleanerId });
      await settle();
      // The Owner approves the reminder. It waits for the reminder window.
      const [approval] = (await as.query(api.approvals.list, { companyId })).filter((row) => row.action === "recruiter.onboarding_reminder");
      const decided = await as.mutation(api.approvals.decide, { companyId, approvalId: approval._id, decision: "approved" });
      expect(decided.carriedOut).toMatchObject({ ok: false, detail: "Another message went to them recently; this one waits." });
      // A week of sweeps later.
      for (let i = 0; i < 4; i += 1) {
        vi.setSystemTime(Date.now() + 49 * HOUR);
        await t.mutation(internal.cleanerFollowUps.sweep, {});
        await settle();
      }
      const [row] = await as.query(api.cleanerFollowUps.forCleaner, { companyId, cleanerId });
      const pending = (await as.query(api.approvals.list, { companyId })).filter((item) => item.action === "recruiter.onboarding_reminder");
      const reminders = (await t.run((ctx) => ctx.db.query("messages").collect())).filter((message) => message.purpose === "onboarding_reminder");
      // Either the reminder went, or it is in front of a person again: never an open follow-up nobody will run.
      const state = { status: row.status, pendingApprovals: pending.length, remindersSent: reminders.length };
      expect(state.status === "awaiting_approval" && state.pendingApprovals === 0 ? state : "still moving").toBe("still moving");
    });
  });

  // Scenario: Rosa, an active cleaner, answers a check-in from her portal: she wants to stop working with the company
  // ("stop"). A person is asked to talk with her; nothing else changes. A month after she was added, Dispatch's routine
  // "confirm your hours" reminder comes due. Expected: no routine reminder asking her to confirm the hours she can
  // work, as Dispatch's idle check-in already stops on that answer (lib/cleaners/followUps.ts needFor:
  // `checkIn?.answer === "stop"`). Before the repair: she is texted "a reminder to confirm the days and hours you can work".
  it("does not ask a cleaner who said they want to stop to confirm the hours they can work", async () => {
    await withLinkSecret(async () => {
      vi.useFakeTimers();
      vi.setSystemTime(NOW);
      const t = start();
      const settle = () => t.finishAllScheduledFunctions(vi.runAllTimers);
      const { as, companyId } = await legacyCompany(t, "owner-a", "Alpha Cleaning");
      const { cleanerId } = await as.mutation(api.workforce.add, { companyId, person: { name: "Rosa Diaz", engagement: "contractor", phone: "+15125550132", serviceAreas: ["78701"] } });
      await readyMessaging(t, companyId);
      await workTextsAllowed(as, companyId, cleanerId);
      await as.mutation(api.cleanerProfile.setEngagementStatus, { companyId, cleanerId, status: "ready" });
      // Dispatch may send its routine check-ins by itself.
      await as.mutation(api.permissions.set, { companyId, action: "dispatch.availability_check_in", level: "execute" });
      const { linkId } = (await as.mutation(api.portalAccess.invite, { companyId, cleanerId })) as { linkId: Id<"portalLinks"> };
      const { url } = await as.mutation(api.portalAccess.reveal, { companyId, linkId });
      await settle();
      // Day 10: she answers that she wants to stop.
      vi.setSystemTime(NOW + 10 * DAY);
      await t.mutation(api.portal.respondCheckIn, { token: url.split("/c/portal/")[1], answer: "stop", note: "I found another job." });
      // Day 31 onwards: the routine sweeps run.
      for (let i = 0; i < 3; i += 1) {
        vi.setSystemTime(NOW + (31 + i) * DAY);
        await t.mutation(internal.cleanerFollowUps.sweep, {});
        await t.mutation(internal.cleanerFollowUps.sweep, {});
        await settle();
      }
      const asked = (await t.run((ctx) => ctx.db.query("messages").collect())).filter((row) => row.purpose === "availability_check" && row.status !== "not_sent" && row.status !== "failed");
      expect(asked.map((row) => `${row.status}: ${row.body}`)).toEqual([]);
    });
  });
});

describe("onboarding requirements", () => {
  afterEach(() => vi.useRealTimers());

  // Scenario: company A's cleaner has a completed W-9 on file (a stored PDF kept by A's tax record). The Owner of
  // company B, who has the file's storage id, records it as "handed in at the office" on B's own cleaner's documents
  // requirement (requirements.submitFor), then opens it (requirements.fileUrl). Expected: refused, as agreement
  // uploads, Creative Studio and Chat refuse a stored file that is not a fresh upload nobody keeps (lib/uploads.ts
  // freshUpload, P3-022/P4-034/P4-062). Before the repair: accepted, and B gets a working address for A's cleaner's W-9.
  it("does not let another company register and read a stored file through a requirement submission", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const t = start();
    const a = await legacyCompany(t, "owner-a", "Alpha Cleaning");
    const { cleanerId: rosa } = await a.as.mutation(api.workforce.add, { companyId: a.companyId, person: { name: "Rosa Diaz", engagement: "contractor" } });
    const w9 = await t.run(async (ctx) => {
      const documentId = await ctx.storage.store(new Blob(["%PDF-1.4 W-9 for Rosa Diaz, SSN ***-**-1234"], { type: "application/pdf" }));
      await ctx.db.insert("taxDocuments", { companyId: a.companyId, cleanerId: rosa, form: "w9", status: "completed", documentId, completedAt: NOW, updatedAt: NOW });
      return documentId;
    });
    // Three hours later, in another company.
    vi.setSystemTime(NOW + 3 * HOUR);
    const b = await legacyCompany(t, "owner-b", "Beta Cleaning");
    const { cleanerId: kai } = await b.as.mutation(api.workforce.add, { companyId: b.companyId, person: { name: "Kai Moss", engagement: "contractor" } });
    let accepted = true;
    try {
      await b.as.mutation(api.requirements.submitFor, { companyId: b.companyId, cleanerId: kai, key: "documents", storageIds: [w9] });
    } catch {
      accepted = false;
    }
    const url = await b.as.query(api.requirements.fileUrl, { companyId: b.companyId, cleanerId: kai, key: "documents", index: 0 });
    expect({ accepted, readable: url !== null }).toEqual({ accepted: false, readable: false });
  });
});

describe("subcontractor companies", () => {
  // Scenario: the Owner ends the relationship with Bright Crew LLC; later they want to work with them again. Resuming
  // is refused with "This relationship has ended. Add the company again to work with it." (subcontractors.setStatus).
  // Expected: adding Bright Crew LLC again works, as that message says. Before the repair: create refuses it as a duplicate,
  // because the duplicate check counts the ended record: "Bright Crew LLC is already a subcontractor company here."
  it("lets the Owner add a subcontractor company again after the relationship ended, as the refusal tells them to", async () => {
    const t = start();
    const { as, companyId } = await legacyCompany(t, "owner-a", "Alpha Cleaning");
    const subcontractorId = await as.mutation(api.subcontractors.create, { companyId, name: "Bright Crew LLC", contact: { name: "Ana Ortiz", email: "ana@brightcrew.example" } });
    await as.mutation(api.subcontractors.setStatus, { companyId, subcontractorId, status: "ended", reason: "Contract finished." });
    expect(await refusal(as.mutation(api.subcontractors.setStatus, { companyId, subcontractorId, status: "active", reason: "Working together again." }))).toBe("This relationship has ended. Add the company again to work with it.");
    let added: string;
    try {
      added = String(await as.mutation(api.subcontractors.create, { companyId, name: "Bright Crew LLC", contact: { name: "Ana Ortiz", email: "ana@brightcrew.example" } }));
    } catch (error) {
      added = `refused: ${await refusal(Promise.reject(error))}`;
    }
    expect(added).not.toMatch(/^refused/);
  });

});

