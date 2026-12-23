/**
 * @vitest-environment edge-runtime
 *
 * Platform review, Quality and Retention (docs/platform-review/README.md, P2-014 to P2-019). Each test asserts
 * what an owner or a client should get, and failed before its repair.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dispatchTestEnv, PHONES } from "../tests/dispatchHarness";
import { qualityLink, qualitySetup } from "../tests/qualityHarness";
import { careLink, CUSTOMER_PHONE, DAY, flush, JOB_START, retentionSetup, textsTo, WEEK } from "../tests/retentionHarness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

let undo: () => void;
beforeEach(() => {
  undo = dispatchTestEnv();
});
afterEach(() => undo());

const SCOPE = "A full clean of the home.\n- Bathroom: Clean the shower\n- Kitchen: Wipe kitchen counters\nNot included: Inside the oven.";
const DONE = [
  { label: "Clean the shower", state: "done" as const },
  { label: "Wipe kitchen counters", state: "done" as const },
];
const SHOWER_SKIPPED = [
  { label: "Clean the shower", state: "skipped" as const, skipReason: "Not done" },
  { label: "Wipe kitchen counters", state: "done" as const },
];

type Q = Awaited<ReturnType<typeof qualitySetup>>;
async function complain(s: Q, jobId: Id<"jobs">, description: string) {
  const result = await s.as.mutation(api.retentionAgent.openCase, { companyId: s.companyId, customerId: s.place.customerId, jobId, description, origin: "staff" });
  await flush(s.t);
  return result.caseId;
}

describe("Retention feedback", () => {
  it("A. a customer who answers a feedback request a person sent is not recorded as 'no response'", async () => {
    const s = await retentionSetup();
    await s.trust();
    await s.completed({ scope: SCOPE, checklist: DONE });
    // A later, ordinary visit: a manager asks for feedback on it by hand.
    const second = await s.completed({ startsAt: JOB_START + 2 * WEEK, scope: SCOPE, checklist: DONE });
    const asked = await s.as.mutation(api.retentionAgent.requestFeedback, { companyId: s.companyId, jobId: second });
    await flush(s.t);
    const token = careLink();
    const answer = await s.t.mutation(api.retentionCare.submitFeedback, { token, rating: 5, comment: "Great job, thank you.", clientKey: "manual-feedback-01" });
    expect(answer.ok).toBe(true);
    await flush(s.t);
    // The quiet window passes and Retention reconciles.
    vi.setSystemTime(Date.now() + 8 * DAY);
    await s.reconcile();
    const row = (await s.cases()).find((c) => c._id === asked.caseId)!;
    expect(row.outcome?.code).toBe("feedback_no_issue");
  });

  it("A2. a customer whose good rating closes the case is thanked and invited to review, not told the link was closed", async () => {
    const s = await retentionSetup();
    await s.trust();
    await s.completed({ scope: SCOPE, checklist: DONE });
    const token = careLink();
    const reviewUrl = "https://reviews.example.test/alpha";
    await s.t.run(async (ctx) => ctx.db.patch(s.companyId, { retention: { ...((await ctx.db.get(s.companyId))!.retention ?? {}), reviewUrl } }));
    expect((await s.t.mutation(api.retentionCare.submitFeedback, { token, rating: 5, clientKey: "five-stars-01" })).ok).toBe(true);
    await flush(s.t);
    expect((await s.cases()).find((c) => c.kind === "follow_through")).toMatchObject({ status: "closed" });
    // Exactly this: no name, property or service on a closed link.
    expect(await s.t.query(api.retentionCare.view, { token })).toEqual({ state: "revoked", purpose: "feedback", company: expect.objectContaining({ name: "Alpha Cleaning" }), answered: { describedIssue: false, reviewUrl } });
    // It stays closed: a second answer adds nothing, and nothing else can be done with it.
    await s.t.mutation(api.retentionCare.submitFeedback, { token, rating: 1, clientKey: "second-try-01" });
    expect((await s.feedback()).map((row) => row.rating)).toEqual([5]);
    expect(await s.t.mutation(api.retentionCare.describeIssue, { token, issue: { description: "Late words", areas: [], wantsDifferentCleaner: false }, clientKey: "third-try-001" })).toMatchObject({ ok: false });
  });

  it("B. a 1-star rating whose comment says what was wrong reaches a person", async () => {
    const s = await retentionSetup();
    await s.trust();
    await s.completed({ scope: SCOPE, checklist: DONE });
    const token = careLink();
    const answer = await s.t.mutation(api.retentionCare.submitFeedback, { token, rating: 1, comment: "Very disappointed. The bathroom and the kitchen were still dirty when I got home.", clientKey: "low-rating-0001" });
    expect(answer.ok).toBe(true);
    await flush(s.t);
    const cases = await s.cases();
    // Correct: something stays open for a person (a recovery case, or the follow-through needing attention),
    // not "Customer gave feedback and reported no issue."
    expect(cases.find((c) => c.kind === "follow_through")?.outcome?.code).not.toBe("feedback_no_issue");
    expect(cases.some((c) => c.status !== "closed")).toBe(true);
  });

  it("G. a customer is not asked for feedback twice about the same visit", async () => {
    const s = await retentionSetup();
    await s.trust();
    const jobId = await s.completed({ scope: SCOPE, checklist: DONE });
    const asks = () => textsTo(CUSTOMER_PHONE).filter((b) => b.includes("/c/care/"));
    expect(asks()).toHaveLength(1);
    // A manager presses "Ask for feedback" on the same visit.
    await s.as.mutation(api.retentionAgent.requestFeedback, { companyId: s.companyId, jobId });
    await flush(s.t);
    expect(asks()).toHaveLength(1);
  });
});

describe("Quality and Retention corrections", () => {
  it("C. one reported miss gets one correction visit, not one from Retention and another from Quality", async () => {
    const s = await qualitySetup();
    await s.publishCompany();
    const jobId = await s.submitted({ scope: SCOPE, checklist: SHOWER_SKIPPED, after: 3 });
    const retentionCaseId = await complain(s, jobId, "The shower was not cleaned.");
    // Retention prepared its own correction for the customer's report.
    const before = (await s.actions()).filter((a) => a.caseId === retentionCaseId && a.kind === "correction_visit");
    expect(before).toHaveLength(1);
    // A manager reviews Quality's finding and asks Quality for the correction, as the Quality screen offers.
    const qcase = (await s.qcases()).find((c) => c.jobId === jobId)!;
    for (const f of (await s.findings()).filter((x) => x.caseId === qcase._id && x.category === "service_miss")) await s.as.mutation(api.quality.reviewFindingAction, { companyId: s.companyId, findingId: f._id, action: "confirm" });
    const finding = (await s.findings()).find((x) => x.caseId === qcase._id && x.category === "service_miss")!;
    await s.as.mutation(api.quality.proposeCorrectionAction, { companyId: s.companyId, caseId: qcase._id, findingIds: [finding._id], areas: ["shower"], scope: "targeted", afterPhotos: 1, checklistLabels: ["shower"], inspection: false });
    // The Owner sets the crew's pay on each correction the case asks them to price: only one re-clean is booked.
    await s.setPay(5000);
    const booked = await s.t.run(async (ctx) => (await ctx.db.query("jobs").collect()).filter((j) => j.companyId === s.companyId && j.recovery?.caseId === retentionCaseId && j.status === "scheduled"));
    expect(booked.map((j) => j.serviceType)).toEqual(["Correction visit"]);
  });

  it("F. a Quality case whose correction visit was cancelled goes back to a person instead of waiting forever", async () => {
    const s = await qualitySetup();
    await s.publishCompany();
    const jobId = await s.submitted({ scope: SCOPE, checklist: SHOWER_SKIPPED, after: 3 });
    const qcase = (await s.qcases()).find((c) => c.jobId === jobId)!;
    const [finding] = await s.findings();
    await s.as.mutation(api.quality.reviewFindingAction, { companyId: s.companyId, findingId: finding._id, action: "confirm" });
    await s.as.mutation(api.quality.proposeCorrectionAction, { companyId: s.companyId, caseId: qcase._id, findingIds: [finding._id], areas: ["shower"], scope: "targeted", afterPhotos: 1, checklistLabels: ["shower"], inspection: false });
    await s.setPay(5000);
    await s.later(11 * 60_000);
    let [correction] = await s.corrections();
    expect(correction.state).toBe("scheduled");
    // The correction visit is cancelled (no crew, the customer was away...).
    await s.as.mutation(api.jobs.cancel, { companyId: s.companyId, jobId: correction.correctionJobId!, reason: "Customer was away that day." });
    await s.later(11 * 60_000);
    [correction] = await s.corrections();
    expect(correction.state).toBe("cancelled");
    // Retention's side goes to a person, who settles it with the customer and closes the Retention case.
    await s.as.mutation(api.retentionAgent.close, { companyId: s.companyId, caseId: correction.retentionCaseId!, outcome: "handled_by_person", note: "Spoke with her; she will call to rebook." });
    await s.later(11 * 60_000);
    await s.later(3 * DAY);
    // Quality's case still says a correction is under way and waits for a verification that can never come.
    const row = (await s.qcases()).find((c) => c._id === qcase._id)!;
    expect({ stage: row.stage, doing: row.doing }).not.toMatchObject({ stage: "action_underway" });
  });
});

describe("Quality links and serious cases", () => {
  it("D. a supplement sent after the case closed either is refused or reaches a person", async () => {
    const s = await qualitySetup();
    await s.trustRequests();
    const jobId = await s.submitted({ checklist: DONE, after: 3 });
    await complain(s, jobId, "The shower was not cleaned at all.");
    const token = qualityLink(PHONES.Lena);
    const code = PHONES.Lena.slice(-4);
    expect((await s.t.mutation(api.qualityLinks.submit, { token, answers: [{ questionId: "account", text: "I cleaned the shower first." }], code, clientKey: "first-0001" })).ok).toBe(true);
    await flush(s.t);
    const qcase = (await s.qcases()).find((c) => c.jobId === jobId)!;
    for (const f of (await s.findings()).filter((x) => x.caseId === qcase._id && x.state === "suggested")) await s.as.mutation(api.quality.reviewFindingAction, { companyId: s.companyId, findingId: f._id, action: "reject", note: "Her account settles it." });
    await s.as.mutation(api.quality.close, { companyId: s.companyId, caseId: qcase._id, code: "no_issue_established", note: "Her account settles it." });
    // A day later the cleaner adds something important through the same link.
    vi.setSystemTime(Date.now() + DAY);
    const late = await s.t.mutation(api.qualityLinks.submit, { token, answers: [{ questionId: "anything", text: "I need to correct my account: I actually skipped the shower and the customer's dog was loose." }], code, clientKey: "late-00001" });
    await s.later(11 * 60_000);
    const after = (await s.qcases()).find((c) => c._id === qcase._id)!;
    // The case stays closed, and the late account is put in front of a person.
    expect(late.ok).toBe(true);
    expect(after.stage).toBe("closed");
    const open = await s.t.run(async (ctx) => (await ctx.db.query("tasks").collect()).filter((t) => t.companyId === s.companyId && t.key === `quality.after_close:${qcase._id}` && t.status !== "done" && t.status !== "cancelled"));
    expect(open).toHaveLength(1);
    expect(open[0].title).toContain("New account after closing");
  });

  it("E. Quality's question to the customer does not go out after the case became serious", async () => {
    const s = await qualitySetup();
    await s.trust(["retention.send_case_message"]);
    const jobId = await s.submitted({ scope: SCOPE, checklist: DONE, after: 3 });
    await complain(s, jobId, "The shower was not cleaned.");
    const qcase = (await s.qcases()).find((c) => c.jobId === jobId)!;
    // 10 PM in Austin: the question is held for the customer's quiet hours.
    vi.setSystemTime(Date.UTC(2027, 2, 3, 4, 0));
    await s.as.mutation(api.quality.askCustomer, { companyId: s.companyId, caseId: qcase._id, question: "Which part of the shower looked not cleaned: the glass, the tub or the tiles?" });
    await flush(s.t);
    expect(textsTo(CUSTOMER_PHONE).some((b) => b.includes("/c/quality/"))).toBe(false);
    // 11 PM: the cleaner reports damage. The case is serious: the Owner contacts the customer, nobody else.
    vi.setSystemTime(Date.UTC(2027, 2, 3, 5, 0));
    await s.as.mutation(api.quality.reportConcern, { companyId: s.companyId, jobId, words: "Lena called: she broke the bathroom mirror during the visit.", origin: "cleaner_report" });
    expect((await s.qcases()).find((c) => c._id === qcase._id)?.serious).toBeDefined();
    // Morning comes.
    await s.later(10 * 60 * 60_000);
    expect(textsTo(CUSTOMER_PHONE).some((b) => b.includes("/c/quality/"))).toBe(false);
  });
});
