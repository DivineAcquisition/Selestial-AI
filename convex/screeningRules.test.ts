/**
 * @vitest-environment edge-runtime
 *
 * Screening by rules, through the functions the screens call: what the Owner drafts and approves, what an applicant's
 * answers come to, what is asked for when something is missing, and everything that must stay as it was.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { refusal } from "../tests/harness";
import { ANSWERS, emailsTo, setup, submitted } from "../tests/recruiterHarness";
import { approveScreening, ASKED, clarifyToken, FITS, hiring, screened, screeningTestEnv, WEEKEND } from "../tests/screeningHarness";
import { api } from "./_generated/api";
import { NOT_ALLOWED, NOT_FOUND } from "./lib/errors";
import type { Answers } from "./lib/recruiter/schema";

// The first test in a file also loads every backend module.
vi.setConfig({ testTimeout: 30_000 });

let undo: () => void;
beforeEach(() => { undo = screeningTestEnv(); });
afterEach(() => undo());

describe("preparing a role's screening", () => {
  it("drafts turnover rules with the questions they need, publishes nothing, then approves exactly what was shown", async () => {
    const s = await hiring();
    const args = { companyId: s.companyId, needId: s.needId };
    expect(await refusal(s.as.mutation(api.screeningRules.start, { ...args, template: "turnover", shift: WEEKEND }))).toContain("off for your company");
    await s.as.mutation(api.screeningRules.setCompany, { companyId: s.companyId, on: true });
    const drafted = await s.as.mutation(api.screeningRules.start, { ...args, template: "turnover", shift: WEEKEND, equipment: "company" });
    expect(drafted).toMatchObject({ ok: true, revision: 1, problems: [] });
    if (!drafted.ok) return;
    expect(drafted.added.length).toBeGreaterThan(2);

    // Nobody who applies now sees any of it.
    const early = await s.begin("early@example.test");
    const page = await s.t.query(api.applicantPages.application, { token: early.token });
    expect(page.form!.fields.map((field) => field.key)).not.toContain("availableHours");

    const shown = await s.as.query(api.screeningRules.forRole, args);
    expect(shown.rubric!.draft.rules.map((rule) => [rule.key, rule.use, rule.weight])).toEqual([["shift", "required", 0], ["areas", "required", 0], ["same_day", "required", 0], ["more_hours", "preferred", 40], ["experience", "preferred", 30], ["more_jobs", "preferred", 20], ["training", "preferred", 10]]);
    expect(shown.rubric!.words.shift).toBe("both Saturday and Sunday, free from 10am to 3pm");
    expect(shown.rubric!.examples.map((row) => [row.key, row.standing])).toEqual([["complete", "ready"], ["partial", "needs_information"], ["conflicting", "conflict"], ["unmet", "mismatch"]]);
    expect(shown.rubric!.examples[0].match).toMatchObject({ low: 100, high: 100 });
    // The sample answer is one stretch a day, as a person would write it.
    expect(shown.rubric!.examples[0].match.results[0].answer).toBe("Saturday 9am to 4pm; Sunday 9am to 4pm");

    // A Manager drafts; only the Owner approves.
    const manager = await s.manager();
    expect(await refusal(manager.mutation(api.screeningRules.approve, { ...args, hash: shown.rubric!.hash }))).toBe(NOT_ALLOWED);
    // Someone changes a point after the Owner opened it: the approval names something that is gone.
    const changed = { ...shown.rubric!.draft, rules: shown.rubric!.draft.rules.map((rule) => (rule.key === "experience" ? { ...rule, weight: 25 } : rule.key === "training" ? { ...rule, weight: 15 } : rule)) };
    expect(await manager.mutation(api.screeningRules.save, { ...args, rubric: changed, expectedRevision: 1 })).toMatchObject({ ok: true, revision: 2 });
    expect(await refusal(s.as.mutation(api.screeningRules.approve, { ...args, hash: shown.rubric!.hash }))).toContain("changed after you opened it");
    // And a save over that change is refused, not merged.
    expect(await s.as.mutation(api.screeningRules.save, { ...args, rubric: shown.rubric!.draft, expectedRevision: 1 })).toMatchObject({ ok: false, conflict: true });

    const approved = await approveScreening(s);
    expect(approved.version).toBe(1);
    expect((await approveScreening(s)).version).toBe(1);
    const after = await s.t.query(api.applicantPages.application, { token: (await s.begin("after@example.test")).token });
    expect(after.form!.fields.map((field) => field.key)).toEqual(expect.arrayContaining(["availableHours", "f.same_day", "f.turnover_tasks"]));
    // The person who had started keeps the form they started on.
    expect((await s.t.query(api.applicantPages.application, { token: early.token })).form!.fields.map((field) => field.key)).not.toContain("f.same_day");
  });

  it("gives a role that shares its application a copy, so other roles' applicants are asked nothing new", async () => {
    const s = await hiring();
    const other = await s.as.mutation(api.hiringNeeds.create, { companyId: s.companyId, title: "Office Cleaner", responsibilities: "Offices.", location: "Austin", coverageAreas: ["EAST"], requiredAvailability: "Evenings.", serviceTypes: ["commercial"], engagement: "employee", openings: 1, questions: [], criteria: [] });
    await screened(s);
    const forms = await s.t.run(async (ctx) => ({ mine: (await ctx.db.get(s.needId))!.formId, theirs: (await ctx.db.get(other))!.formId }));
    expect(forms.mine).toBeDefined();
    expect(forms.theirs).not.toBe(forms.mine);
  });

  it("refuses points that don't add up, and says what to change", async () => {
    const s = await hiring();
    await s.as.mutation(api.screeningRules.setCompany, { companyId: s.companyId, on: true });
    const args = { companyId: s.companyId, needId: s.needId };
    await s.as.mutation(api.screeningRules.start, { ...args, template: "turnover", shift: WEEKEND });
    const shown = await s.as.query(api.screeningRules.forRole, args);
    const rubric = { ...shown.rubric!.draft, rules: shown.rubric!.draft.rules.map((rule) => (rule.key === "training" ? { ...rule, weight: 5 } : rule)) };
    expect(await s.as.mutation(api.screeningRules.save, { ...args, rubric, expectedRevision: 1 })).toMatchObject({ ok: true, problems: [{ code: "weights" }] });
    expect(await refusal(approveScreening(s))).toContain("add up to 95, not 100");
  });

  it("says what a change would do to people who already applied, and touches none of them", async () => {
    const s = await hiring();
    await screened(s);
    const one = await s.apply("one@example.test", { availableHours: ["Saturday 09:00-16:00"] });
    await s.settle();
    const before = await s.t.run((ctx) => ctx.db.query("events").collect());
    const shown = await s.as.query(api.screeningRules.forRole, { companyId: s.companyId, needId: s.needId });
    // Sunday becomes a preference: only Saturday is required.
    const rules = shown.rubric!.draft.rules.map((rule) => (rule.key === "shift" ? { ...rule, test: { kind: "hours" as const, days: ["Saturday"], from: 600, to: 900, match: "all" as const } } : rule));
    const told = (await s.as.query(api.screeningRules.simulate, { companyId: s.companyId, needId: s.needId, rubric: { ...shown.rubric!.draft, rules } }))!;
    expect(told).toMatchObject({ looked: 1, changedCount: 1, before: { mismatch: 1 }, after: { ready: 1 } });
    expect(told.changes).toHaveLength(1);
    expect(await s.t.run((ctx) => ctx.db.query("events").collect())).toHaveLength(before.length);
    expect((await s.detail(one.applicationId)).match!.current.standing).toBe("mismatch");
  });
});

describe("an applicant's result", () => {
  it("shows the requirement, the points and what is known, each apart, and closes nobody", async () => {
    const s = await hiring();
    await screened(s);
    const fits = await s.apply("fits@example.test");
    const saturday = await s.apply("saturday@example.test", { availableHours: ["Saturday 09:00-16:00"], jobsPerWeek: 5 });
    const unsure = await s.apply("unsure@example.test", {}, { without: ["jobsPerWeek"] });
    await s.settle();
    expect((await s.detail(fits.applicationId)).match!.current).toMatchObject({ requirement: "met", low: 80, high: 80, coverage: 100, standing: "ready" });
    expect((await s.detail(unsure.applicationId)).match!.current).toMatchObject({ requirement: "met", low: 80, high: 100, coverage: 80, standing: "needs_information" });
    const mismatch = await s.detail(saturday.applicationId);
    expect(mismatch.match!.current).toMatchObject({ requirement: "unmet", standing: "mismatch" });
    expect(mismatch.stage).not.toBe("closed");
    expect(emailsTo("saturday@example.test").filter((email) => /not moving forward|unfortunately/i.test(email.text))).toEqual([]);
  });

  it("asks once for what is missing, takes the answer on the applicant's own link, and keeps both answers when they disagree", async () => {
    const s = await hiring();
    await screened(s);
    const { applicationId, email } = await s.apply("sunday@example.test", {}, { without: ["jobsPerWeek"] });
    await s.settle();
    expect(await s.as.mutation(api.screeningRules.ask, { companyId: s.companyId, applicationId })).toMatchObject({ outcome: "sent" });
    await s.as.mutation(api.screeningRules.ask, { companyId: s.companyId, applicationId });
    await s.settle();
    expect(emailsTo(email).filter((message) => message.text.includes("/c/clarify/"))).toHaveLength(1);
    const token = clarifyToken(email);
    const page = await s.t.query(api.applicantPages.clarify, { token });
    expect(page).toMatchObject({ state: "open", fields: [{ key: "jobsPerWeek" }] });
    // Opening it changed nothing, and the link takes nothing it didn't ask.
    expect(await refusal(s.t.mutation(api.applicantPages.answerClarify, { token, answers: { availableHours: ["Monday 09:00-10:00"] } }))).toContain("Answer at least one question");
    await s.t.mutation(api.applicantPages.answerClarify, { token, answers: { jobsPerWeek: 4 } });
    await s.settle();
    expect((await s.detail(applicationId)).match!.current).toMatchObject({ low: 100, high: 100, standing: "ready", trigger: "corrected" });
    expect(await s.t.query(api.applicantPages.clarify, { token })).toMatchObject({ state: "answered", fields: [] });

    // On the phone they say something else. Theirs stays; a person chooses, and both are kept.
    expect(await s.as.mutation(api.screeningRules.record, { companyId: s.companyId, applicationId, key: "availableHours", value: ["Saturday 10:00-15:00"], source: "phone", note: "Sundays are out until May" })).toEqual({ conflict: true, standing: "conflict" });
    await s.as.mutation(api.screeningRules.settle, { companyId: s.companyId, applicationId, key: "availableHours", stands: "recorded", reason: "They confirmed on the phone" });
    const last = await s.detail(applicationId);
    expect(last.match!.current).toMatchObject({ standing: "mismatch" });
    expect(last.match!.history.map((row) => row.standing)).toEqual(["mismatch", "conflict", "ready", "needs_information"]);
    const session = await s.t.run((ctx) => ctx.db.query("formSessions").collect());
    expect(session.at(-1)!.answers.availableHours).toEqual(["Saturday 09:00-16:00", "Sunday 09:00-16:00"]);
  });

  it("finds the same thing again without recording it twice, and says why it can't when it can't", async () => {
    const s = await hiring();
    await screened(s);
    const { applicationId } = await s.apply("same@example.test");
    await s.settle();
    for (let index = 0; index < 5; index += 1) expect(await s.as.mutation(api.screeningRules.rescreen, { companyId: s.companyId, applicationId })).toEqual({ screened: true, repeated: true });
    expect(await s.t.run((ctx) => ctx.db.query("matchEvaluations").collect())).toHaveLength(1);
    const { applicationId: unfinished } = await s.begin("half@example.test");
    expect(await s.as.mutation(api.screeningRules.rescreen, { companyId: s.companyId, applicationId: unfinished })).toEqual({ screened: false, why: "not_submitted" });
  });

  it("keeps a person's override beside the result it set aside", async () => {
    const s = await hiring();
    await screened(s);
    const { applicationId } = await s.apply("override@example.test", { availableHours: ["Saturday 09:00-16:00"] });
    await s.settle();
    await s.as.mutation(api.screeningRules.override, { companyId: s.companyId, applicationId, reason: "A Sunday partner covers the other half" });
    const after = await s.detail(applicationId);
    expect(after.match!.current.standing).toBe("mismatch");
    expect(after.match!.evidence).toEqual([expect.objectContaining({ kind: "override", note: "A Sunday partner covers the other half", by: "owner-a" })]);
  });
});

describe("earlier applications", () => {
  it("are screened only when the Owner asks, a batch at a time, and nothing else happens to them", async () => {
    const s = await hiring();
    const early: string[] = [];
    for (let index = 0; index < 3; index += 1) early.push((await s.apply(`early${index}@example.test`)).applicationId);
    await s.settle();
    await screened(s);
    await s.settle();
    expect((await s.detail(early[0] as never)).match).toBeNull();
    const seen = await s.as.query(api.screeningRules.backfillPreview, { companyId: s.companyId, needId: s.needId });
    expect(seen).toMatchObject({ submitted: 3, version: 1 });
    const quiet = await s.t.run(async (ctx) => ({ messages: (await ctx.db.query("messages").collect()).length, tasks: (await ctx.db.query("tasks").collect()).length, stages: (await ctx.db.query("applications").collect()).map((row) => row.stage) }));
    await s.as.mutation(api.screeningRules.backfill, { companyId: s.companyId, needId: s.needId, version: 1 });
    await s.settle();
    expect(await s.t.run(async (ctx) => ({ messages: (await ctx.db.query("messages").collect()).length, tasks: (await ctx.db.query("tasks").collect()).length, stages: (await ctx.db.query("applications").collect()).map((row) => row.stage) }))).toEqual(quiet);
    const run = (await s.as.query(api.screeningRules.backfillPreview, { companyId: s.companyId, needId: s.needId })).latest!;
    expect(run).toMatchObject({ status: "done", looked: 3, screened: 3 });
    // They weren't asked the turnover questions, so those are unknown: never zero, never a mismatch.
    expect((await s.detail(early[0] as never)).match!.current).toMatchObject({ standing: "needs_information", trigger: "backfill" });
    await s.as.mutation(api.screeningRules.backfill, { companyId: s.companyId, needId: s.needId, version: 1 });
    await s.settle();
    expect(await s.t.run((ctx) => ctx.db.query("matchEvaluations").collect())).toHaveLength(3);
  });
});

describe("what stays as it was", () => {
  it("a role without approved rules has no result, no zero, and the review it always had", async () => {
    const s = await setup();
    const { applicationId } = await submitted(s, ANSWERS);
    const detail = await s.detail(applicationId);
    expect(detail.match).toBeNull();
    expect(detail.screening).not.toBeNull();
    expect(await s.t.run((ctx) => ctx.db.query("matchEvaluations").collect())).toEqual([]);
    // Nothing of any of this is kept for a company whose Owner never turned it on, whatever the deployment offers.
    const kept = await s.t.run(async (ctx) => Promise.all((["applicationSearch", "applicationSearchState", "hiringRoutes", "hiringPolicies", "matchEvidence", "screeningRubrics"] as const).map(async (table) => (await ctx.db.query(table).collect()).length)));
    expect(kept).toEqual([0, 0, 0, 0, 0, 0]);
    expect(await s.as.query(api.applicantSearch.state, { companyId: s.companyId })).toEqual({ offered: false, ready: false, built: 0 });
    expect(await s.as.mutation(api.applicantSearch.ensure, { companyId: s.companyId })).toEqual({ ready: false });
  });

  it("with the deployment's switch off, nothing can be turned on and nothing is screened", async () => {
    delete process.env.RECRUITER_SCREENING;
    const s = await hiring();
    expect(await refusal(s.as.mutation(api.screeningRules.setCompany, { companyId: s.companyId, on: true }))).toContain("isn't available");
    expect(await refusal(s.as.mutation(api.screeningRules.start, { companyId: s.companyId, needId: s.needId, template: "turnover", shift: WEEKEND }))).toContain("isn't available");
  });

  it("turning a role's screening off reads new applicants the old way and keeps earlier results", async () => {
    const s = await hiring();
    await screened(s);
    const first = await s.apply("first@example.test");
    await s.settle();
    await s.as.mutation(api.screeningRules.setRole, { companyId: s.companyId, needId: s.needId, on: false });
    const second = await s.apply("second@example.test");
    await s.settle();
    expect((await s.detail(first.applicationId)).match).not.toBeNull();
    expect((await s.detail(second.applicationId)).match).toBeNull();
  });
});

describe("everything at once", () => {
  it("fifty presses of Send are one application, one result and one confirmation", async () => {
    const s = await hiring();
    await screened(s);
    const { token, applicationId } = await s.begin("fifty@example.test");
    const answers = { ...FITS, email: "fifty@example.test" };
    const sent = await Promise.allSettled(Array.from({ length: 50 }, () => s.t.mutation(api.applicantPages.submit, { token, answers, attested: true })));
    await s.settle();
    expect(sent.filter((row) => row.status === "fulfilled")).toHaveLength(1);
    const after = await s.t.run(async (ctx) => ({
      evaluations: await ctx.db.query("matchEvaluations").collect(), sessions: await ctx.db.query("formSessions").collect(),
      submitted: (await ctx.db.query("events").collect()).filter((row) => row.type === "application.form_submitted"),
      reviews: (await ctx.db.query("tasks").collect()).filter((row) => row.about?.id === applicationId),
    }));
    expect([after.evaluations.length, after.sessions.length, after.submitted.length]).toEqual([1, 1, 1]);
    expect(new Set(after.reviews.map((row) => row.key)).size).toBe(after.reviews.length);
  });

  it("twenty approvals of the same draft make one version, and twenty of a path make one permission", async () => {
    const s = await hiring();
    await s.as.mutation(api.screeningRules.setCompany, { companyId: s.companyId, on: true });
    await s.as.mutation(api.screeningRules.start, { companyId: s.companyId, needId: s.needId, template: "turnover", shift: WEEKEND });
    const { hash } = (await s.as.query(api.screeningRules.forRole, { companyId: s.companyId, needId: s.needId })).rubric!;
    const done = await Promise.allSettled(Array.from({ length: 20 }, () => s.as.mutation(api.screeningRules.approve, { companyId: s.companyId, needId: s.needId, hash })));
    expect(done.some((row) => row.status === "fulfilled")).toBe(true);
    expect(await s.t.run((ctx) => ctx.db.query("screeningRubricVersions").collect())).toHaveLength(1);
    await s.as.mutation(api.hiringPath.setCompany, { companyId: s.companyId, on: true });
    const asked = { companyId: s.companyId, needId: s.needId, path: "skip_interview_auto" as const, ...ASKED, seats: 2 };
    const shown = await s.as.query(api.hiringPath.preview, asked);
    await Promise.allSettled(Array.from({ length: 20 }, () => s.as.mutation(api.hiringPath.approve, { ...asked, hash: shown.hash!, sendOffers: true, activate: true })));
    await s.settle();
    const policies = await s.t.run((ctx) => ctx.db.query("hiringPolicies").collect());
    expect(policies.filter((row) => row.status === "active")).toHaveLength(1);
    expect(policies).toHaveLength(1);
  });
});

describe("the application in two windows", () => {
  const saved = (s: Awaited<ReturnType<typeof hiring>>) => s.t.run(async (ctx) => (await ctx.db.query("formSessions").order("desc").first())!);
  it("keeps the newest of each answer, drops a save that arrives late, and never puts back a permission that was taken back", async () => {
    const s = await hiring();
    const { token, applicationId } = await s.begin("two@example.test");
    const save = (id: string, seq: number, answers: Answers, cleared: string[] = []) => s.t.mutation(api.applicantPages.saveDraft, { token, answers, cleared, window: { id, seq } });
    await save("a", 1, { phone: "5125550199", city: "Austin", smsConsent: true });
    const consent = async () => (await s.t.run(async (ctx) => ctx.db.get((await ctx.db.get(applicationId))!.applicantId)))!.smsConsent;
    expect(await consent()).toBeDefined();
    // Taken back in the other window.
    await save("b", 1, {}, ["smsConsent"]);
    expect(await consent()).toBeUndefined();
    // The first window saves something else: only that changes.
    await save("a", 3, { hoursPerWeek: 20 });
    expect(await consent()).toBeUndefined();
    // Its second save arrives after its third.
    await save("a", 2, { city: "Dallas", smsConsent: true });
    expect((await saved(s)).answers).toMatchObject({ city: "Austin", hoursPerWeek: 20 });
    expect(await consent()).toBeUndefined();
    // An emptied answer is empty, and Send on an out-of-date page asks them to look again.
    const { rev } = await save("b", 2, {}, ["city"]);
    expect((await saved(s)).answers).not.toHaveProperty("city");
    await save("a", 4, { city: "Austin" });
    expect(await refusal(s.t.mutation(api.applicantPages.submit, { token, answers: {}, attested: true, rev }))).toContain("changed in another window");
  });

  it("still takes a save from a page opened before this one", async () => {
    const s = await hiring();
    const { token } = await s.begin("old@example.test");
    await s.t.mutation(api.applicantPages.saveDraft, { token, answers: { city: "Austin" } });
    await s.t.mutation(api.applicantPages.saveDraft, { token, answers: { city: "Austin", hoursPerWeek: 10 } });
    expect((await saved(s)).answers).toMatchObject({ city: "Austin", hoursPerWeek: 10 });
  });
});

describe("another company", () => {
  it("can't read, draft, approve, record or ask anything of this one", async () => {
    const s = await hiring();
    await screened(s);
    const { applicationId } = await s.apply("tenant@example.test");
    await s.settle();
    const { hiringCompany } = await import("../tests/screeningHarness");
    const b = await hiringCompany(s.t, { subject: "owner-b", name: "Beta Cleaning", handle: "beta" });
    await b.as.mutation(api.screeningRules.setCompany, { companyId: b.companyId, on: true });
    const theirs = { companyId: b.companyId, needId: s.needId };
    for (const call of [
      b.as.query(api.screeningRules.forRole, theirs), b.as.query(api.screeningRules.simulate, theirs), b.as.query(api.screeningRules.measures, theirs), b.as.query(api.screeningRules.dropOff, theirs),
      b.as.mutation(api.screeningRules.approve, { ...theirs, hash: "x" }), b.as.mutation(api.screeningRules.ask, { companyId: b.companyId, applicationId }), b.as.mutation(api.screeningRules.rescreen, { companyId: b.companyId, applicationId }),
      b.as.mutation(api.screeningRules.record, { companyId: b.companyId, applicationId, key: "jobsPerWeek", value: 9, source: "phone" }),
    ]) expect(await refusal(call as Promise<unknown>)).toBe(NOT_FOUND);
    // The office reads; it doesn't draft or record.
    const office = await s.office();
    expect((await office.query(api.screeningRules.forRole, { companyId: s.companyId, needId: s.needId })).canDraft).toBe(false);
    expect(await refusal(office.mutation(api.screeningRules.ask, { companyId: s.companyId, applicationId }))).toBe(NOT_ALLOWED);
  });
});
