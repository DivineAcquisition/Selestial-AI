/**
 * @vitest-environment edge-runtime
 *
 * The guided call, holds, the waitlist and looking at someone again: only what is open is asked, notes survive two people
 * and a closed tab, a person decides, and nothing already decided is rewritten.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { refusal } from "../tests/harness";
import { DAY, later } from "../tests/recruiterHarness";
import { buildSearch, hiring, screened, screeningTestEnv, type Hiring } from "../tests/screeningHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { NOT_ALLOWED, NOT_FOUND } from "./lib/errors";

// The first test in a file also loads every backend module.
vi.setConfig({ testTimeout: 30_000 });

let undo: () => void;
beforeEach(() => { undo = screeningTestEnv(); });
afterEach(() => undo());

type AppId = Id<"applications">;
const guide = (s: Hiring, applicationId: AppId) => s.as.query(api.phoneScreens.forApplication, { companyId: s.companyId, applicationId });
const scenario = { key: "damage", question: "You crack a light fixture.", answer: "I'd stop, sweep up and call the office straight away.", actions: ["Stops and makes the area safe", "Tells the office or lead right away, before leaving"], reading: "covers_it" as const };

describe("the guided call", () => {
  it("asks only what is open, records it as said on the phone, and screens again", async () => {
    const s = await hiring();
    await screened(s);
    const { applicationId } = await s.apply("call@example.test", {}, { without: ["jobsPerWeek", "f.turnover_training"] });
    await s.settle();
    const seen = await guide(s, applicationId);
    expect(seen.guide!.items.map((row) => [row.key, row.kind])).toEqual([["jobsPerWeek", "missing"], ["f.turnover_training", "missing"]]);
    expect(seen.guide!.settled.length).toBeGreaterThan(2);
    expect(seen.scenarios.map((row) => row.key)).toEqual(["damage", "turnover_not_ready"]);
    const screenId = await s.as.mutation(api.phoneScreens.start, { companyId: s.companyId, applicationId });
    const points = (await s.detail(applicationId)).match!.current.low;
    const done = await s.as.mutation(api.phoneScreens.complete, { companyId: s.companyId, screenId, rev: 1, answers: { jobsPerWeek: { value: 4 }, "f.turnover_training": { value: true, note: "Trained at a hotel" } }, scenarios: [scenario], summary: "Clear and calm.", outcome: "interview" });
    expect(done).toMatchObject({ recorded: 2 });
    const after = await s.detail(applicationId);
    expect(points).toBe(70);
    expect(after.match!.current).toMatchObject({ low: 100, high: 100, standing: "ready" });
    expect(after.match!.current.results.find((row) => row.key === "more_jobs")).toMatchObject({ source: "phone", state: "met" });
    expect(after.stage).toBe("interview");
    // The scenario is the caller's own reading. It is on the call and nowhere near the points.
    expect((await guide(s, applicationId)).earlier).toMatchObject([{ outcome: "interview", scenarios: [{ reading: "covers_it" }], summary: "Clear and calm." }]);
    expect(JSON.stringify(after.match!.current)).not.toContain("fixture");
  });

  it("keeps one draft for two people and two tabs, and never lets an old copy win", async () => {
    const s = await hiring();
    await screened(s);
    const { applicationId } = await s.apply("draft@example.test", {}, { without: ["jobsPerWeek"] });
    await s.settle();
    const manager = await s.manager();
    const screenId = await s.as.mutation(api.phoneScreens.start, { companyId: s.companyId, applicationId });
    expect(await manager.mutation(api.phoneScreens.start, { companyId: s.companyId, applicationId })).toBe(screenId);
    const notes = (value: number) => ({ answers: { jobsPerWeek: { value } }, scenarios: [], summary: "" });
    expect(await s.as.mutation(api.phoneScreens.save, { companyId: s.companyId, screenId, rev: 1, ...notes(3) })).toEqual({ ok: true, rev: 2 });
    expect(await manager.mutation(api.phoneScreens.save, { companyId: s.companyId, screenId, rev: 1, ...notes(1) })).toMatchObject({ ok: false, rev: 2 });
    expect((await guide(s, applicationId)).draft).toMatchObject({ rev: 2, answers: { jobsPerWeek: { value: 3 } }, savedBy: "owner-a" });
    // Nothing on the application moved while it was only a draft.
    expect((await s.detail(applicationId)).match!.history).toHaveLength(1);
    expect(await refusal(manager.mutation(api.phoneScreens.complete, { companyId: s.companyId, screenId, rev: 1, ...notes(1), outcome: "undecided" }))).toContain("changed somewhere else");
    await s.as.mutation(api.phoneScreens.complete, { companyId: s.companyId, screenId, rev: 2, ...notes(3), outcome: "undecided" });
    expect(await refusal(s.as.mutation(api.phoneScreens.complete, { companyId: s.companyId, screenId, rev: 3, ...notes(3), outcome: "undecided" }))).toContain("finished already");
    expect(await refusal(s.as.mutation(api.phoneScreens.discard, { companyId: s.companyId, screenId }))).toContain("part of the record");
  });

  it("settles a disagreement by what they say, and keeps both answers", async () => {
    const s = await hiring();
    await screened(s);
    const { applicationId } = await s.apply("both@example.test");
    await s.settle();
    await s.as.mutation(api.screeningRules.record, { companyId: s.companyId, applicationId, key: "jobsPerWeek", value: 6, source: "email_reply" });
    const seen = await guide(s, applicationId);
    expect(seen.guide!.items).toMatchObject([{ key: "jobsPerWeek", kind: "conflict", onRecord: [{ from: "The application", words: "2" }, { from: "Recorded since", words: "6" }] }]);
    const screenId = await s.as.mutation(api.phoneScreens.start, { companyId: s.companyId, applicationId });
    await s.as.mutation(api.phoneScreens.complete, { companyId: s.companyId, screenId, rev: 1, answers: { jobsPerWeek: { value: 2 } }, scenarios: [], outcome: "undecided" });
    const after = (await s.detail(applicationId)).match!;
    expect(after.current).toMatchObject({ standing: "ready", low: 80 });
    expect(after.evidence[0]).toMatchObject({ key: "jobsPerWeek", value: 6, settled: { stands: "submitted" } });
  });

  it("refuses an answer the question can't take, and undoes nothing halfway", async () => {
    const s = await hiring();
    await screened(s);
    const { applicationId } = await s.apply("bad@example.test", {}, { without: ["jobsPerWeek"] });
    await s.settle();
    const screenId = await s.as.mutation(api.phoneScreens.start, { companyId: s.companyId, applicationId });
    expect(await refusal(s.as.mutation(api.phoneScreens.complete, { companyId: s.companyId, screenId, rev: 1, answers: { jobsPerWeek: { value: "lots" } }, scenarios: [], outcome: "hold", reason: "Later" }))).toContain("isn't an answer");
    expect((await guide(s, applicationId)).draft).not.toBeNull();
    expect((await s.detail(applicationId)).hold).toBeNull();
  });
});

describe("holding, the waitlist, and looking again", () => {
  it("holds with a reason, what is missing, who looks and when, and nobody is chased or messaged meanwhile", async () => {
    const s = await hiring();
    await screened(s);
    const { applicationId, email } = await s.apply("hold@example.test");
    await s.settle();
    const messages = async () => (await s.t.run((ctx) => ctx.db.query("messages").collect())).length;
    const before = await messages();
    await s.as.mutation(api.applications.decide, { companyId: s.companyId, applicationId, decision: "hold", reason: "Lease starts in May", hold: { missing: "Start date" } });
    const held = (await s.detail(applicationId)).hold!;
    expect(held).toMatchObject({ kind: "hold", reason: "Lease starts in May", missing: "Start date", assignee: "owner-a" });
    expect(held.dueAt - Date.now()).toBeGreaterThan(6.9 * DAY);
    await later(s.t, 3 * DAY);
    expect(await messages()).toBe(before);
    expect(email).toBeTruthy();
    await s.as.mutation(api.applications.releaseHold, { companyId: s.companyId, applicationId });
    expect((await s.detail(applicationId)).hold).toBeNull();
  });

  it("keeps a waitlist place with whether they may be contacted again", async () => {
    const s = await hiring();
    await screened(s);
    const { applicationId } = await s.apply("wait@example.test");
    await s.settle();
    const screenId = await s.as.mutation(api.phoneScreens.start, { companyId: s.companyId, applicationId });
    expect(await refusal(s.as.mutation(api.phoneScreens.complete, { companyId: s.companyId, screenId, rev: 1, answers: {}, scenarios: [], outcome: "waitlist", reason: "Full for now", scope: "area" }))).toContain("Name the area");
    await s.as.mutation(api.phoneScreens.complete, { companyId: s.companyId, screenId, rev: 1, answers: {}, scenarios: [], outcome: "waitlist", reason: "Full for now", scope: "capacity", mayReconnect: true });
    expect((await s.detail(applicationId)).hold).toMatchObject({ kind: "waitlist", scope: "capacity", mayReconnect: true });
    const found = await s.as.query(api.applicantSearch.page, { companyId: s.companyId, filter: { hold: ["waitlist"] }, sort: "due" });
    expect(found.rows.map((row) => row.applicationId)).toEqual([applicationId]);
  });

  it("looks at a closed application again as a new one, and leaves the earlier decision as it was", async () => {
    const s = await hiring();
    await screened(s);
    const { applicationId } = await s.apply("again@example.test");
    await s.settle();
    await s.as.mutation(api.applications.decide, { companyId: s.companyId, applicationId, decision: "reject", rejectReason: "not_selected", reason: "Chose someone else" });
    const closed = await s.detail(applicationId);
    const { applicationId: next } = await s.as.mutation(api.applications.reopen, { companyId: s.companyId, applicationId, reason: "A place opened" });
    await s.settle();
    expect(next).not.toBe(applicationId);
    const after = await s.detail(next);
    expect(after).toMatchObject({ stage: "screening", reopenedFrom: applicationId });
    expect(after.match!.current.standing).toBe("ready");
    const old = await s.detail(applicationId);
    expect([old.stage, old.closure, old.match!.history.length]).toEqual([closed.stage, closed.closure, closed.match!.history.length]);
    expect(await s.as.mutation(api.applications.reopen, { companyId: s.companyId, applicationId, reason: "Again" })).toEqual({ applicationId: next, already: true });
  });

  it("never reopens someone who withdrew or asked not to be contacted", async () => {
    const s = await hiring();
    await screened(s);
    const { applicationId } = await s.apply("left@example.test");
    await s.settle();
    await s.as.mutation(api.applications.recordWithdrawal, { companyId: s.companyId, applicationId });
    expect(await refusal(s.as.mutation(api.applications.reopen, { companyId: s.companyId, applicationId, reason: "Try again" }))).toContain("withdrew");
  });
});

describe("the daily look", () => {
  it("leaves one note for a role, brings it up to date, and closes it when nothing is left", async () => {
    const s = await hiring();
    await screened(s);
    const { applicationId } = await s.apply("due@example.test");
    await s.apply("gap@example.test", {}, { name: "Gap Person", without: ["jobsPerWeek"] });
    await s.settle();
    await buildSearch(s);
    await s.as.mutation(api.applications.decide, { companyId: s.companyId, applicationId, decision: "hold", reason: "Lease", hold: { dueAt: Date.now() + DAY } });
    const notes = async () => (await s.t.run((ctx) => ctx.db.query("tasks").collect())).filter((row) => row.key?.startsWith("recruiter.watch:"));
    const look = async () => { await s.t.mutation(internal.screeningRules.watchAll, {}); await s.settle(); };
    await look();
    expect(await notes()).toMatchObject([{ status: "needs_decision", openQuestion: "1 person left an answer out and hasn't been asked." }]);
    vi.advanceTimersByTime(2 * DAY);
    for (let index = 0; index < 3; index += 1) await look();
    expect(await notes()).toMatchObject([{ openQuestion: "1 person on hold is due for another look. 1 person left an answer out and hasn't been asked." }]);
    await s.t.run(async (ctx) => { for (const row of await ctx.db.query("applications").collect()) await ctx.db.patch(row._id, { stage: "withdrawn", hold: undefined }); });
    await s.t.mutation(internal.applicantSearch.sweep, {});
    await s.settle();
    await look();
    expect(await notes()).toMatchObject([{ status: "done" }]);
  });
});

describe("who may call", () => {
  it("keeps the office and other companies out of calls and their notes", async () => {
    const s = await hiring();
    await screened(s);
    const { applicationId } = await s.apply("who@example.test");
    await s.settle();
    const screenId = await s.as.mutation(api.phoneScreens.start, { companyId: s.companyId, applicationId });
    const office = await s.office();
    expect(await refusal(office.query(api.phoneScreens.forApplication, { companyId: s.companyId, applicationId }))).toBe(NOT_ALLOWED);
    // What a caller wrote beside an answer is theirs and the Managers', on the applicant's page too.
    await s.as.mutation(api.screeningRules.record, { companyId: s.companyId, applicationId, key: "jobsPerWeek", value: 5, source: "phone", note: "Sounded unsure, mentioned a second job" });
    await s.as.mutation(api.screeningRules.settle, { companyId: s.companyId, applicationId, key: "jobsPerWeek", stands: "recorded", reason: "Private: spoke to them twice" });
    expect(JSON.stringify(await office.query(api.applications.get, { companyId: s.companyId, applicationId }))).not.toMatch(/Sounded unsure|Private: spoke/);
    expect(JSON.stringify(await s.detail(applicationId))).toMatch(/Sounded unsure/);
    const { hiringCompany } = await import("../tests/screeningHarness");
    const b = await hiringCompany(s.t, { subject: "owner-b", name: "Beta Cleaning", handle: "beta" });
    expect(await refusal(b.as.query(api.phoneScreens.forApplication, { companyId: b.companyId, applicationId }))).toBe(NOT_FOUND);
    expect(await refusal(b.as.mutation(api.phoneScreens.save, { companyId: b.companyId, screenId, rev: 1, answers: {}, scenarios: [] }))).toBe(NOT_FOUND);
  });
});
