/** @vitest-environment edge-runtime */
/**
 * Platform review (P2-047 to P2-051): cleaner records. A new relationship's checklist, open offers withdrawn on a
 * suspension, portal changes that clash with accepted visits, every copy of contact details removed, and portal
 * steps that expire. Each test failed before its repair. P2-046 (the Add a cleaner form) is
 * src/components/app/screens/new-cleaner.test.tsx.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { accepted, dispatchTestEnv, flush, setup as dispatchSetup } from "../tests/dispatchHarness";
import { company, dispatchJob, readyMessaging, start, withLinkSecret, type T } from "../tests/harness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { mockOutbox } from "./lib/messaging/provider";

const DAY = 24 * 60 * 60 * 1000;
const tokenOf = (url: string) => url.split("/c/portal/")[1];
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const lastCode = (to: string) => /(\d{6})/.exec(mockOutbox.filter((row) => row.to === to).at(-1)!.body)![1];

type As = ReturnType<T["withIdentity"]>;

async function portalFor(as: As, companyId: Id<"companies">, cleanerId: Id<"cleaners">) {
  const { linkId } = (await as.mutation(api.portalAccess.invite, { companyId, cleanerId })) as { linkId: Id<"portalLinks"> };
  const { url } = await as.mutation(api.portalAccess.reveal, { companyId, linkId });
  return { linkId, token: tokenOf(url) };
}

/** A guided company with a contractor added the documented way (workforce.add, template applied). */
async function guided(phone = "+15125550101") {
  const t = start();
  const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
  await readyMessaging(t, companyId, "Alpha Cleaning");
  const { cleanerId } = await as.mutation(api.workforce.add, { companyId, person: { name: "Rosa Diaz", engagement: "contractor", phone, email: "rosa@example.com", serviceAreas: ["78701"] } });
  return { t, as, companyId, cleanerId };
}

/** The cleaner proves the phone on file with the code texted to it, through their own portal link. */
async function verifyOnFilePhone(t: T, token: string, phone: string) {
  await t.mutation(api.cleanerOnboarding.sendPhoneCode, { token, phone });
  await settle(t);
  const result = await t.mutation(api.cleanerOnboarding.verifyPhone, { token, code: lastCode(phone) });
  expect(result).toMatchObject({ ok: true });
}

describe("Workforce: onboarding checklist and relationship changes", () => {
  it("engaging a subcontractor's worker directly as a contractor gives them the contractor's agreement, pay and tax requirements", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const subcontractorId = await as.mutation(api.subcontractors.create, { companyId, name: "Sparkle Co", contact: { name: "Sam Lee" } });
    const { cleanerId } = await as.mutation(api.workforce.add, { companyId, person: { name: "Ben Ortiz", engagement: "subcontractor", subcontractorId, phone: "+15125550190", serviceAreas: ["78701"] } });
    // As a subcontractor worker, the agreement, pay and tax are their company's, so none is on their record.
    await as.mutation(api.cleanerProfile.changeEngagementType, { companyId, cleanerId, engagement: "contractor", reason: "Engaged directly from now on." });
    const profile = await as.query(api.cleanerProfile.profile, { companyId, cleanerId, asOf: Date.now() });
    const needed = [...profile.readiness.blockers, ...profile.readiness.paymentBlockers].map((row) => row.key);
    // Correct: a direct contractor needs a working agreement before work and pay and tax setup before payment.
    expect(needed).toEqual(expect.arrayContaining(["agreement", "payment_setup", "tax_form"]));
  });

  it("training the Owner made valid for a year expires a year after the cleaner completes it in their portal", async () => {
    await withLinkSecret(async () => {
      const s = await guided();
      // The Owner makes training an annual requirement.
      await s.as.mutation(api.requirements.saveDefinition, { companyId: s.companyId, key: "training", label: "Training", kind: "training", effect: "informational", appliesTo: ["employee", "contractor"], reviewer: "manager", validForDays: 365, cleanerCompletes: true });
      const { token } = await portalFor(s.as, s.companyId, s.cleanerId);
      const answers = [1, 1, undefined, 1];
      for (let index = 0; index < 4; index += 1) await s.t.mutation(api.cleanerOnboarding.readSection, { token, moduleKey: "job_page", index, answer: answers[index] });
      const now = Date.now();
      const today = await s.as.query(api.cleanerProfile.profile, { companyId: s.companyId, cleanerId: s.cleanerId, asOf: now });
      expect(today.requirements.find((row) => row.key === "training")).toMatchObject({ state: "accepted", met: true });
      const nextYear = await s.as.query(api.cleanerProfile.profile, { companyId: s.companyId, cleanerId: s.cleanerId, asOf: now + 400 * DAY });
      // Correct: 400 days later the annual training has expired and must be done again.
      expect(nextYear.requirements.find((row) => row.key === "training")?.state).toBe("expired");
    });
  });
});

describe("Workforce: personnel decisions and Dispatch", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
  });
  afterEach(() => undo());

  it("an approved suspension withdraws the cleaner's open offer so the visit goes to someone who can take it", async () => {
    const s = await dispatchSetup();
    await s.autonomous();
    const jobId = await dispatchJob(s.as, s.companyId, s.place);
    await flush(s.t);
    const offer = (await s.job(jobId)).assignments.find((row) => row.cleanerId === s.cleaners.Lena)!;
    expect(offer.status).toBe("offered");

    const requestId = await s.as.mutation(api.personnel.request, { companyId: s.companyId, kind: "suspend", cleanerId: s.cleaners.Lena, reason: "Under review after a client complaint." });
    const decided = await s.as.mutation(api.personnel.decide, { companyId: s.companyId, requestId, decision: "approved" });
    expect(decided.carriedOut).toMatchObject({ ok: true });
    await flush(s.t);
    // She can no longer accept it (assignmentState.answerOffer refuses a cleaner who is not ready), so the visit
    // must not keep waiting on her answer.
    const after = (await s.job(jobId)).assignments.find((row) => row._id === offer._id)!;
    expect(after.status).not.toBe("offered");
  });
});

describe("Workforce: cleaner self-service that clashes with accepted visits", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
  });
  afterEach(() => undo());

  async function acceptedWithPortal() {
    const s = await dispatchSetup();
    await accepted(s);
    const { token } = await portalFor(s.as, s.companyId, s.cleaners.Lena);
    const tasksAboutLena = async () => (await s.t.run((ctx) => ctx.db.query("tasks").collect())).filter((row) => row.about?.table === "cleaners" && row.about.id === s.cleaners.Lena);
    return { s, token, tasksAboutLena };
  }

  it("a date the cleaner marks unavailable in the portal, on a visit they accepted, tells the office", async () => {
    const { s, token, tasksAboutLena } = await acceptedWithPortal();
    expect(await tasksAboutLena()).toEqual([]);
    const result = await s.t.mutation(api.portal.addException, { token, date: "2027-03-02", kind: "unavailable", note: "Family event" });
    // The clash is known: the portal tells the cleaner.
    expect(result.impact).toHaveLength(1);
    // Correct: like time away (portal.addTimeAway), the office gets a task to keep or cover the visit.
    expect((await tasksAboutLena()).length).toBeGreaterThan(0);
  });

  it("weekly hours changed in the portal so they no longer cover an accepted visit tell the office", async () => {
    const { s, token, tasksAboutLena } = await acceptedWithPortal();
    const result = await s.t.mutation(api.portal.setAvailability, { token, windows: [{ weekday: 1, startMinute: 480, endMinute: 1020 }] });
    expect(result.impact).toHaveLength(1);
    expect((await tasksAboutLena()).length).toBeGreaterThan(0);
  });
});

describe("Workforce: personal details after removal and erasure", () => {
  beforeEach(() => {
    process.env.MESSAGING_PROVIDER = "mock";
    mockOutbox.length = 0;
    vi.useFakeTimers();
  });
  afterEach(() => {
    delete process.env.MESSAGING_PROVIDER;
    vi.useRealTimers();
  });

  it("an approved 'Remove personal details' leaves no phone number or email on the worker's records", async () => {
    await withLinkSecret(async () => {
      const s = await guided();
      const { token } = await portalFor(s.as, s.companyId, s.cleanerId);
      await verifyOnFilePhone(s.t, token, "+15125550101");
      await s.t.mutation(api.cleanerOnboarding.setPayout, { token, method: "zelle", handle: "rosa@example.com" });

      const end = await s.as.mutation(api.personnel.request, { companyId: s.companyId, kind: "end_engagement", cleanerId: s.cleanerId, reason: "Moved away." });
      await s.as.mutation(api.personnel.decide, { companyId: s.companyId, requestId: end, decision: "approved" });
      const remove = await s.as.mutation(api.personnel.request, { companyId: s.companyId, kind: "remove_record", cleanerId: s.cleanerId, reason: "She asked us to remove her details." });
      const result = await s.as.mutation(api.personnel.decide, { companyId: s.companyId, requestId: remove, decision: "approved" });
      expect(result.carriedOut).toMatchObject({ ok: true, detail: expect.stringContaining("contact details") });

      const kept = await s.t.run(async (ctx) => ({
        cleaner: await ctx.db.get(s.cleanerId),
        payouts: (await ctx.db.query("payoutPreferences").collect()).filter((row) => row.cleanerId === s.cleanerId),
      }));
      const text = JSON.stringify(kept);
      // Correct: neither her phone number nor her email is still held on her records.
      expect(text).not.toContain("5550101");
      expect(text).not.toContain("rosa@example.com");
    });
  });

  it("erasing a cleaner (data rights) leaves no copy of their phone number on the cleaner record", async () => {
    await withLinkSecret(async () => {
      const s = await guided();
      const { token } = await portalFor(s.as, s.companyId, s.cleanerId);
      await verifyOnFilePhone(s.t, token, "+15125550101");
      const { steps } = await s.as.mutation(api.dataRights.eraseCleaner, { companyId: s.companyId, cleanerId: s.cleanerId, confirm: "ERASE" });
      expect(steps.find((row) => row.step === "Cleaner details")?.detail).toContain("phone");
      const cleaner = await s.t.run((ctx) => ctx.db.get(s.cleanerId));
      expect(JSON.stringify(cleaner)).not.toContain("5550101");
    });
  });
});
