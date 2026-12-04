/**
 * @vitest-environment edge-runtime
 *
 * Platform review (P3-088, P3-089, P3-090, P3-091): bookings, cleaner links and visit reports. A signed agreement
 * confirms its booking however many others wait, a booking holds a time only when a cleaner who serves the property
 * can take it, a cleaner's link that could not be texted goes once the reason clears, and a report made again
 * overnight is emailed once. Each test failed before its repair. Fakes only: texts and email go to the mock outboxes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dispatchTestEnv, flush, linkFor, PHONES, setup as dispatchSetup } from "../tests/dispatchHarness";
import { company, dispatchCleaner, dispatchJob, JOB_START, NOW, refusal, start, type T } from "../tests/harness";
import { homeSpec, publish } from "../tests/salesHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

type As = Awaited<ReturnType<typeof company>>["as"];
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

/** A booking draft for a home in `postalCode`, on the seeded Tuesday at 9:00. */
async function draftFor(as: As, companyId: Id<"companies">, key: string, postalCode: string, body: Record<string, unknown> = {}) {
  const customerId = await as.mutation(api.customers.create, { companyId, name: "Dana Whitfield", kind: "home", email: "dana@example.com" });
  const propertyId = await as.mutation(api.properties.create, { companyId, customerId, kind: "home", address: { line1: "12 Elm St", city: "Austin", region: "TX", postalCode } });
  const draftId = await as.mutation(api.sales.startDraft, { companyId, mode: "booking", customerId, propertyId, bookingKind: "one_time" });
  const { revision } = await as.mutation(api.sales.saveDraft, {
    companyId,
    draftId,
    revision: 0,
    body: { service: { key, input: { bedrooms: 3, bathrooms: 2 } }, schedule: { date: "2027-03-02", arrivalMinute: 9 * 60, windowMinutes: 60 }, payment: { policy: "after_service" }, ...body },
  });
  return { customerId, propertyId, draftId, revision };
}

/** What the signing provider records when every signer signs: a completed request naming the current version and its hash. */
async function signAtCurrentVersion(t: T, agreementId: Id<"agreements">) {
  await t.run(async (ctx) => {
    const agreement = (await ctx.db.get(agreementId))!;
    const version = (await ctx.db
      .query("agreementVersions")
      .withIndex("by_company_agreement_version", (q) => q.eq("companyId", agreement.companyId).eq("agreementId", agreementId).eq("version", agreement.currentVersion))
      .unique())!;
    const member = (await ctx.db.query("members").first())!;
    await ctx.db.insert("agreementSignatureRequests", { companyId: agreement.companyId, agreementId, version: version.version, hash: version.hash, provider: "selestial", status: "completed", signers: [{ role: "customer", name: "Dana Whitfield", email: "dana@example.com", order: 1, status: "signed", signedAt: Date.now() }], expiresAt: Date.now() + 86_400_000, sentBy: member._id, createdAt: Date.now(), completedAt: Date.now(), reminders: 0 });
    await ctx.db.patch(agreementId, { workflow: "signed", signedVersion: version.version, provenance: "provider_signed" });
  });
}

describe("bookings", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    process.env.ACTION_LINK_SECRET = "test-only-secret-for-action-links-0123456789";
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.ACTION_LINK_SECRET;
  });

  // P3-088. Before the repair: a signed agreement looked at only the first 300 bookings of each waiting status, oldest
  // first, so a company with more waiting bookings never confirmed the one that was signed.
  it("confirms the booking whose agreement was signed however many other bookings are waiting", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const key = await publish(as, companyId, homeSpec());
    await dispatchCleaner(as, companyId, "Cleaner 1");
    await dispatchCleaner(as, companyId, "Cleaner 2");
    const { draftId, revision } = await draftFor(as, companyId, key, "78701", { agreement: { required: true, docType: "one_time_residential" } });
    const { bookingId } = await as.mutation(api.bookings.request, { companyId, draftId, revision, sendLinks: false });
    const view = await as.query(api.bookings.get, { companyId, bookingId });
    const agreementId = view.agreement.id!;
    // 300 older bookings waiting in the same status, none on this agreement.
    await t.run(async (ctx) => {
      const { _id, _creationTime, ...booking } = (await ctx.db.get(bookingId))!;
      void _id;
      void _creationTime;
      for (let i = 0; i < 300; i += 1) {
        await ctx.db.insert("bookings", { ...booking, idempotencyKey: `older:${i}`, requirements: { ...booking.requirements, agreement: { state: "not_required" } }, updatedAt: booking.updatedAt - 60_000 - i });
      }
    });
    await signAtCurrentVersion(t, agreementId);
    await t.mutation(internal.bookings.agreementChanged, { agreementId });
    await settle(t);
    const after = (await as.query(api.bookings.get, { companyId, bookingId })).booking;
    expect({ status: after.status, agreement: after.requirements.agreement.state }).toEqual({ status: "confirmed", agreement: "signed" });
  });

  // P3-089. Before the repair: the times offered counted only cleaners who serve the property's ZIP, but the booking
  // request held the time against every free cleaner in the company, so it held (and could confirm) a time no cleaner
  // who works there can take.
  it("does not hold a time no cleaner who serves the property's ZIP can take", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const key = await publish(as, companyId, homeSpec());
    // The only cleaners work 78701. The customer's home is in 78702.
    await dispatchCleaner(as, companyId, "Cleaner 1", { areas: ["78701"] });
    await dispatchCleaner(as, companyId, "Cleaner 2", { areas: ["78701"] });
    const { draftId, revision } = await draftFor(as, companyId, key, "78702");
    expect(await refusal(as.mutation(api.bookings.request, { companyId, draftId, revision, sendLinks: false }))).toMatch(/No cleaner free then works in 78702/);
    expect(await t.run(async (ctx) => (await ctx.db.query("capacityHolds").collect()).filter((row) => row.status === "held").length)).toBe(0);

    // The same time for a home they serve is held, and with nothing else outstanding the booking confirms.
    const served = await draftFor(as, companyId, key, "78701");
    const { bookingId } = await as.mutation(api.bookings.request, { companyId, draftId: served.draftId, revision: served.revision, sendLinks: false });
    expect((await as.query(api.bookings.get, { companyId, bookingId })).booking.status).toBe("confirmed");
  });
});

// ── Cleaner links and the notices about them ─────────────────────────────────────────────────────

describe("cleaner links and visit reports", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
    process.env.EMAIL_PROVIDER = "mock";
  });
  afterEach(() => {
    undo();
    delete process.env.EMAIL_PROVIDER;
  });

  // P3-090. Before the repair: a checklist text that could not go (no phone on file then) held its dedupe key for
  // good, so once the number was back no later watch ever sent it.
  it("sends a focused link once the reason it could not go has cleared, and only once", async () => {
    const s = await dispatchSetup();
    await s.autonomous();
    const jobId = await dispatchJob(s.as, s.companyId, s.place, {});
    await flush(s.t);
    await s.t.mutation(api.links.acceptOffer, { token: linkFor(PHONES.Lena, "offer") });
    await flush(s.t);
    const lena = s.cleaners.Lena;
    const phone = (await s.t.run((ctx) => ctx.db.get(lena)))!.phone;
    // The number is gone when the checklist is added after Lena accepted.
    await s.t.run(async (ctx) => ctx.db.patch(lena, { phone: undefined }));
    await s.as.mutation(api.dispatchOps.setChecklist, { companyId: s.companyId, jobId, items: [{ label: "Kitchen counters" }, { label: "Bathroom mirror" }] });
    await s.t.mutation(internal.dispatchOps.watch, { jobId });
    await flush(s.t);
    const checklistTexts = async () => (await s.t.run(async (ctx) => ctx.db.query("messages").collect())).filter((row) => row.purpose === "checklist_link");
    expect((await checklistTexts()).map((row) => row.status)).toEqual(["not_sent"]);
    // Still no number: nothing more is planned.
    await s.t.mutation(internal.dispatchOps.watch, { jobId });
    await flush(s.t);
    expect(await checklistTexts()).toHaveLength(1);

    // The number is back: the next watch sends it, and the one after sends nothing more.
    await s.t.run(async (ctx) => ctx.db.patch(lena, { phone }));
    await s.t.mutation(internal.dispatchOps.watch, { jobId });
    await flush(s.t);
    await s.t.mutation(internal.dispatchOps.watch, { jobId });
    await flush(s.t);
    const sent = (await checklistTexts()).filter((row) => row.status !== "not_sent");
    expect(sent).toHaveLength(1);
    expect(sent[0]!.status).toBe("delivered");
  });

  // P3-091. Before the repair: a report sent back and made again while the first report's notice waited for the
  // morning sent two "visit reported" emails, both written from the newest report.
  it("emails one notice per report when a report sent back is made again overnight", async () => {
    const s = await dispatchSetup();
    await s.autonomous();
    const jobId = await dispatchJob(s.as, s.companyId, s.place, {});
    await flush(s.t);
    const answer = await s.t.mutation(api.links.acceptOffer, { token: linkFor(PHONES.Lena, "offer") });
    await flush(s.t);
    const jobToken = answer.jobToken!;
    vi.setSystemTime(JOB_START);
    await s.t.mutation(api.links.checkInJob, { token: jobToken });
    await flush(s.t);
    // 10:15 PM in Austin: notices wait for the morning.
    vi.setSystemTime(Date.UTC(2027, 2, 3, 4, 15));
    expect(await s.t.mutation(api.links.submitJob, { token: jobToken, incomplete: true, note: "Ran out of time on the mirror" })).toMatchObject({ status: "submitted_for_review" });
    await flush(s.t);
    await s.as.mutation(api.jobs.reviewCompletion, { companyId: s.companyId, jobId, decision: "return", note: "Please finish the mirror" });
    await flush(s.t);
    vi.setSystemTime(Date.UTC(2027, 2, 3, 4, 45));
    expect(await s.t.mutation(api.links.submitJob, { token: jobToken, incomplete: false })).toMatchObject({ status: "submitted_for_review" });
    await flush(s.t);
    // The morning.
    vi.advanceTimersByTime(10 * HOUR);
    await flush(s.t);
    const notices = (await s.t.run(async (ctx) => ctx.db.query("messages").collect())).filter((row) => row.notice?.event === "visit_reported");
    expect(notices).toHaveLength(2);
    const delivered = notices.filter((row) => row.status === "delivered");
    expect(delivered).toHaveLength(1);
    expect(delivered[0]!.subject).toMatch(/reported a visit done$/);
    const other = notices.find((row) => row.status !== "delivered")!;
    expect({ status: other.status, problem: other.problem }).toMatchObject({ status: "not_sent", problem: expect.stringMatching(/newer report/) });
  });
});
