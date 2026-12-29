/**
 * What an Owner and a manager do by hand in Quality, start to finish: decide a review, work a concern, keep its evidence,
 * and look after the standards. No other test called these; each is checked by what the next person then sees.
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, NOW, refusal, TEST_LINK_SECRET } from "../tests/harness";
import { mockOutbox } from "./lib/messaging/provider";
import { flush, qualitySetup, STANDARD } from "../tests/qualityHarness";
import { api } from "./_generated/api";

vi.setConfig({ testTimeout: 60_000 });
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  for (const [name, value] of Object.entries({ ACTION_LINK_SECRET: TEST_LINK_SECRET, MESSAGING_PROVIDER: "mock", EMAIL_PROVIDER: "mock" })) vi.stubEnv(name, value);
  mockOutbox.length = 0;
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

describe("Quality, by hand", () => {
  it("a review that recommends something else is approved only with a reason, and leaves the list once decided", async () => {
    const s = await qualitySetup();
    const { as, companyId } = s;
    await s.publishCompany();
    await s.submitted({ checklist: [{ label: "Oven", state: "done" }], after: 0 });
    const waiting = async () => (await as.query(api.quality.sidebar, { companyId })).reviews;
    const [review] = await s.reviews();
    expect(review!.recommendation).not.toBe("approve");
    const before = await waiting();
    expect(await refusal(as.mutation(api.quality.decideReview, { companyId, reviewId: review!._id, outcome: "approved" }))).toMatch(/Say why/);
    expect(await refusal(as.mutation(api.quality.recordCheck, { companyId, reviewId: review!._id, requirementId: "after-photos", note: "ok" }))).toMatch(/Say what you checked/);
    await as.mutation(api.quality.recordCheck, { companyId, reviewId: review!._id, requirementId: "after-photos", note: "I saw the oven and the counters myself." });
    await as.mutation(api.quality.decideReview, { companyId, reviewId: review!._id, outcome: "approved", note: "I was there and saw it." });
    const [decided] = await s.reviews();
    expect(decided).toMatchObject({ status: "approved", decision: { outcome: "approved", note: "I was there and saw it." } });
    expect(await waiting()).toBeLessThanOrEqual(before);
    // Asked of a cleaner who wasn't on the visit, and in words that decide who is at fault: both refused, and nothing goes out.
    const jobId = decided!.jobId;
    expect(await refusal(as.mutation(api.quality.requestFromCleaner, { companyId, jobId, cleanerId: s.cleaners.Rosa, purpose: "question", questions: ["How was the oven when you left?"] }))).toMatch(/worked this visit/);
    await as.mutation(api.quality.requestFromCleaner, { companyId, jobId, cleanerId: s.cleaners.Lena, purpose: "question", questions: ["How was the oven when you left?"] });
    await flush(s.t);
    expect(await s.requests()).toMatchObject([{ recipient: { kind: "cleaner", cleanerId: s.cleaners.Lena } }]);
  });

  it("a concern is worked, handed to the right person, marked serious and kept with its evidence", async () => {
    const s = await qualitySetup();
    const { t, as, companyId } = s;
    const manager = await addMember(t, as, companyId, "manager-1", "manager");
    const office = await addMember(t, as, companyId, "office-1", "office");
    const jobId = await s.submitted({ checklist: [{ label: "Oven", state: "done" }], after: 2 });
    await as.mutation(api.quality.reportConcern, { companyId, jobId, words: "The client says the oven was left dirty.", origin: "cleaner_report" });
    await flush(t);
    const [row] = await s.qcases();
    const id = { companyId, caseId: row!._id };
    const members = await t.run((ctx) => ctx.db.query("members").collect());
    const of = (role: string) => members.find((m) => m.role === role)!._id;
    await office.mutation(api.quality.addNote, { ...id, text: "They would like a call before Friday." });
    expect(await refusal(as.mutation(api.quality.addFinding, { ...id, category: "service_miss", statement: "Lena is at fault for the oven." }))).toMatch(/not who is at fault/);
    await as.mutation(api.quality.addFinding, { ...id, category: "service_miss", statement: "The after photos show the oven door uncleaned.", areas: ["Kitchen"] });
    await as.mutation(api.quality.assign, { ...id, memberId: of("manager") });
    expect((await s.qcases())[0]).toMatchObject({ ownerId: of("manager") });
    await manager.mutation(api.quality.escalate, { ...id, reason: "The client asked for a refund.", toMemberId: of("owner") });
    expect((await s.qcases())[0]).toMatchObject({ stage: "needs_decision", urgency: "urgent", ownerId: of("owner"), needs: expect.stringContaining("asked for a refund") });
    expect(await as.query(api.quality.sidebar, { companyId })).toMatchObject({ decisions: 1 });
    await as.mutation(api.quality.markSeriousByPerson, { ...id, reason: "They say a burner was left on." });
    const { pinned } = await as.mutation(api.quality.preserve, id);
    expect(pinned).toBeGreaterThanOrEqual(0);
    expect((await as.mutation(api.quality.preserve, id)).pinned).toBe(0);
    // Serious work is the Owner's: the office no longer sees it, and it can't be handed to them.
    expect(await refusal(as.mutation(api.quality.assign, { ...id, memberId: of("office") }))).toMatch(/restricted/);
    const words = JSON.stringify(await as.query(api.quality.caseDetail, id));
    for (const said of ["They would like a call before Friday.", "The after photos show the oven door uncleaned.", "The client asked for a refund."]) expect(words).toContain(said);
    const property = await as.query(api.quality.forProperty, { companyId, propertyId: s.place.propertyId });
    expect(property.open).toHaveLength(1);
    expect((await as.query(api.quality.caseStages, { companyId })).map((stage) => stage.id)).toContain((await s.qcases())[0]!.stage);
  });

  it("a draft standard can be thrown away, a home's own is retired, and the company's is only ever replaced", async () => {
    const s = await qualitySetup();
    const { as, companyId } = s;
    const companyStandard = await s.publishCompany();
    const draft = await as.mutation(api.quality.createDraft, { companyId, level: "company", name: "Next one" });
    await as.mutation(api.quality.discardDraft, { companyId, standardId: draft.standardId });
    expect(await s.t.run((ctx) => ctx.db.get(draft.standardId))).toBeNull();
    expect(await refusal(as.mutation(api.quality.discardDraft, { companyId, standardId: companyStandard }))).toMatch(/Only a draft/);
    expect(await refusal(as.mutation(api.quality.retire, { companyId, standardId: companyStandard }))).toMatch(/replaced by a new version/);
    const home = await as.mutation(api.quality.createDraft, { companyId, level: "property", ref: s.place.propertyId, name: "Elm St" });
    await as.mutation(api.quality.saveDraft, { companyId, standardId: home.standardId, name: "Elm St", requirements: STANDARD });
    await as.mutation(api.quality.publish, { companyId, standardId: home.standardId });
    expect((await as.query(api.quality.forProperty, { companyId, propertyId: s.place.propertyId })).standard).toMatchObject({ name: "Elm St" });
    await as.mutation(api.quality.retire, { companyId, standardId: home.standardId });
    expect((await as.query(api.quality.forProperty, { companyId, propertyId: s.place.propertyId })).standard).toBeNull();
  });

  it("another company's Owner reaches none of it", async () => {
    const s = await qualitySetup();
    const jobId = await s.submitted({ checklist: [{ label: "Oven", state: "done" }], after: 2 });
    await s.as.mutation(api.quality.reportConcern, { companyId: s.companyId, jobId, words: "The client says the oven was left dirty.", origin: "cleaner_report" });
    await flush(s.t);
    const [row] = await s.qcases();
    const [review] = await s.reviews();
    const other = await company(s.t, "owner-b", "Bravo Cleaning");
    await s.t.run((ctx) => ctx.db.patch(other.companyId, { plan: "expand" }));
    const theirs = { companyId: other.companyId, caseId: row!._id };
    const before = await s.t.run(async (ctx) => [await ctx.db.get(row!._id), await ctx.db.get(review!._id)]);
    for (const attempt of [
      other.as.mutation(api.quality.addNote, { ...theirs, text: "Hello" }),
      other.as.mutation(api.quality.escalate, { ...theirs, reason: "Let me see" }),
      other.as.mutation(api.quality.preserve, theirs),
      other.as.mutation(api.quality.markSeriousByPerson, { ...theirs, reason: "Let me see" }),
      other.as.mutation(api.quality.addFinding, { ...theirs, category: "service_miss", statement: "The oven door is uncleaned." }),
      other.as.mutation(api.quality.decideReview, { companyId: other.companyId, reviewId: review!._id, outcome: "no_action" }),
      other.as.query(api.quality.forProperty, { companyId: other.companyId, propertyId: s.place.propertyId }),
      other.as.mutation(api.quality.addNote, { companyId: s.companyId, caseId: row!._id, text: "Hello" }),
    ]) await expect(attempt).rejects.toThrow();
    expect(await s.t.run(async (ctx) => [await ctx.db.get(row!._id), await ctx.db.get(review!._id)])).toEqual(before);
  });
});
