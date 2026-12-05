/**
 * Recruiter, front to end, the way a company actually uses it: one applicant from the job board's first email
 * to a worker Dispatch can consider for visits. Every step is something a person or the applicant can do from
 * a screen or a link (no direct database writes), so a missing control anywhere in the chain fails this test.
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ANSWERS, DAY, flush, HOUR, indeedApplication, MONDAY_10AM, recruiterTestEnv, setup, tokenFor, type Setup } from "../tests/recruiterHarness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

const WEDNESDAY_2PM = MONDAY_10AM + 2 * DAY + 4 * HOUR;
const RELAY = "maria-lopez-x8k2q@indeedemail.com";

async function ownerId(s: Setup): Promise<Id<"members">> {
  return (await s.as.query(api.members.list, { companyId: s.companyId }))[0].id as Id<"members">;
}

/** Takes a submitted application through interview, offer, acceptance, onboarding and readiness. */
async function hireAndOnboard(s: Setup, applicationId: Id<"applications">, address: string) {
  // Interview: the Owner offers a time, the applicant picks it from their link, the Owner records how it went.
  await s.as.mutation(api.interviews.addSlots, { companyId: s.companyId, interviewerId: await ownerId(s), startsAt: WEDNESDAY_2PM, endsAt: WEDNESDAY_2PM + HOUR });
  await s.as.mutation(api.applications.decide, { companyId: s.companyId, applicationId, decision: "interview" });
  await flush(s.t);
  await s.approveAll();
  const interviewToken = tokenFor(address, "interview");
  const page = await s.t.query(api.applicantPages.interview, { token: interviewToken });
  expect(await s.t.mutation(api.applicantPages.pickTime, { token: interviewToken, slotId: page.slots[0].slotId })).toEqual({ status: "confirmed" });
  const [interview] = (await s.as.query(api.interviews.board, { companyId: s.companyId })).interviews.filter((row) => row.applicationId === applicationId);
  await s.as.mutation(api.interviews.feedback, { companyId: s.companyId, interviewId: interview.interviewId, attended: true, notes: "On time, knew the checklist.", recommendation: "advance" });

  // Offer: the Owner approves pay on the role (Recruiter's Playbook), decides to offer, and approves the exact offer.
  await s.as.mutation(api.hiringNeeds.setCompensation, { companyId: s.companyId, needId: s.needId, pay: { kind: "share", shareBps: 4500 } });
  await s.as.mutation(api.applications.decide, { companyId: s.companyId, applicationId, decision: "offer" });
  const offerId = await s.as.mutation(api.hiringOffers.draft, { companyId: s.companyId, applicationId, startConditions: "After onboarding is complete.", expectations: "Two weekdays and busy Saturdays." });
  await s.as.mutation(api.hiringOffers.requestSend, { companyId: s.companyId, offerId });
  await s.approveAll();

  // The applicant reads the offer from their email and accepts it. That alone makes nobody ready for work.
  const offerToken = tokenFor(address, "hiring-offer");
  // Accepting hands back the new hire's own onboarding link (PR #177), so they can carry on from the same screen.
  const accepted = await s.t.mutation(api.applicantPages.acceptOffer, { token: offerToken });
  expect(accepted).toMatchObject({ status: "accepted", onboardingUrl: expect.stringContaining("/c/portal/") });
  const [handoff] = await s.as.query(api.onboarding.queue, { companyId: s.companyId });
  expect(handoff.workerStatus).toBe("onboarding");
  const portalToken = accepted.onboardingUrl!.split("/c/portal/")[1];
  expect(await s.t.query(api.cleanerOnboarding.view, { token: portalToken, asOf: Date.now() })).toMatchObject({ journey: { state: "in_progress" } });

  // Onboarding: each item recorded by the person the template names, availability on the record, then the Owner approves.
  const manager = await s.manager();
  for (const row of handoff.requirements) await (["agreement", "tax_form", "payment_setup"].includes(row.key) ? s.as : manager).mutation(api.onboarding.record, { companyId: s.companyId, handoffId: handoff.handoffId, requirement: row.key, done: true });
  await s.as.mutation(api.availability.setWeek, { companyId: s.companyId, cleanerId: handoff.cleanerId, windows: [{ weekday: 2, startMinute: 480, endMinute: 1020 }] });
  await s.as.mutation(api.onboarding.approve, { companyId: s.companyId, handoffId: handoff.handoffId });
  const [done] = await s.as.query(api.onboarding.queue, { companyId: s.companyId, status: "complete" });
  expect(done).toMatchObject({ workerStatus: "ready", dispatchReady: true, readiness: { approved: true } });
  const application = await s.as.query(api.applications.get, { companyId: s.companyId, applicationId });
  expect(application.closure).toMatchObject({ reason: "hired" });
  return handoff.cleanerId;
}

describe("Recruiter, front to end", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = recruiterTestEnv();
  });
  afterEach(() => undo());

  it("an Indeed applicant behind a forwarding address: the Owner confirms Indeed's forwarding once, and the applicant goes all the way to ready for work", async () => {
    const s = await setup();
    await s.receive(indeedApplication({ text: `Maria Lopez applied to House Cleaner.\nEmail: ${RELAY}\nPhone: (512) 555-0142\nLocation: Austin, TX\nApplication ID: IND-77001` }));
    let [row] = await s.applications();
    expect(row.contact.status).toBe("relay_unverified");
    expect(await s.approveAll()).toBe(0);

    // The step Recruiter asks for, from the applicant panel or Recruiter's Playbook.
    expect(await s.as.mutation(api.recruiter.confirmRelay, { companyId: s.companyId, source: "indeed", confirmed: true })).toEqual({ updated: 1 });
    [row] = await s.applications();
    expect(row.contact).toMatchObject({ status: "relay", address: RELAY });
    await s.approveAll();
    expect((await s.applications("invited")).map((r) => r.applicationId)).toEqual([row.applicationId]);

    // The applicant fills in the form from the link Indeed forwarded.
    await s.t.mutation(api.applicantPages.submit, { token: tokenFor(RELAY, "apply"), answers: { ...ANSWERS, email: "maria.lopez@example.test" }, attested: true });
    await flush(s.t);

    // Once they give their own address on the form, Recruiter writes there rather than through Indeed.
    const cleanerId = await hireAndOnboard(s, row.applicationId, "maria.lopez@example.test");
    expect((await s.as.query(api.cleaners.list, { companyId: s.companyId, status: "ready" })).map((c) => c._id)).toContain(cleanerId);
  });

  it("an applicant with no usable address and an unmatched role: a person gives the address and the role, and Recruiter carries on to a hire", async () => {
    const s = await setup();
    await s.receive(indeedApplication({ subject: "New application for Window Washer - Austin, TX", text: "Sam Ortiz applied to Window Washer.\nApplication ID: IND-77002" }));
    let [row] = await s.applications();
    expect(row.role).toBeNull();
    expect(["missing", "notification_only"]).toContain(row.contact.status);

    await s.as.mutation(api.applications.assignRole, { companyId: s.companyId, applicationId: row.applicationId, needId: s.needId });
    await s.as.mutation(api.applications.resolveContact, { companyId: s.companyId, applicationId: row.applicationId, address: "sam.ortiz@example.test" });
    [row] = await s.applications();
    expect(row).toMatchObject({ role: "House Cleaner", contact: { status: "direct", address: "sam.ortiz@example.test" } });
    await s.approveAll();
    await s.t.mutation(api.applicantPages.submit, { token: tokenFor("sam.ortiz@example.test", "apply"), answers: { ...ANSWERS, fullName: "Sam Ortiz", email: "sam.ortiz@example.test" }, attested: true });
    await flush(s.t);

    await hireAndOnboard(s, row.applicationId, "sam.ortiz@example.test");
  });

  it("taking back a job board's forwarding stops new writing through it, and never touches an address a person entered", async () => {
    const s = await setup();
    await s.receive(indeedApplication({ text: `Maria Lopez applied to House Cleaner.\nEmail: ${RELAY}\nApplication ID: IND-77003` }));
    await s.as.mutation(api.recruiter.confirmRelay, { companyId: s.companyId, source: "indeed", confirmed: true });
    await s.as.mutation(api.recruiter.confirmRelay, { companyId: s.companyId, source: "indeed", confirmed: false });
    const [row] = await s.applications();
    expect(row.contact.status).toBe("relay_unverified");
    await s.as.mutation(api.applications.resolveContact, { companyId: s.companyId, applicationId: row.applicationId, address: "maria.lopez@example.test" });
    await s.as.mutation(api.recruiter.confirmRelay, { companyId: s.companyId, source: "indeed", confirmed: true });
    expect((await s.applications())[0].contact).toMatchObject({ status: "direct", address: "maria.lopez@example.test" });
    // Only the Owner confirms a board, and only the boards that forward.
    const manager = await s.manager();
    await expect(manager.mutation(api.recruiter.confirmRelay, { companyId: s.companyId, source: "indeed", confirmed: true })).rejects.toThrow();
    await expect(s.as.mutation(api.recruiter.confirmRelay, { companyId: s.companyId, source: "website", confirmed: true })).rejects.toThrow(/Only Indeed and ZipRecruiter/);
  });
});
