/**
 * Platform review (P2-120): Field and Jobber writes need Operate, as the Owner decided: a Recruiter-only company
 * keeps Operate records read-only. Each write below is refused on the server for a Recruiter-only company, with the
 * same words as every other Operate-only write, and changes nothing; the same calls go through for an Operate
 * company. Manager writes are called by a Manager; the two Owner-only ones (field settings, linking a Jobber team
 * member) by the Owner.
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { accepted, dispatchTestEnv, setup } from "../tests/dispatchHarness";
import { addMember, HOUR, JOB_END, JOB_START, NOW, refusal } from "../tests/harness";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import { RECRUITER_ONLY_WORDS } from "./lib/builders";

const MINUTE = 60_000;

/** A visit with an accepted cleaner, a correction waiting, a Jobber finding and team member, then the plan. */
async function onPlan(plan: "recruiter" | "operate") {
  const s = await setup();
  const { jobId, assignmentId } = await accepted(s);
  const manager = await addMember(s.t, s.as, s.companyId, "manager-a", "manager");
  const ids = await s.t.run(async (ctx) => {
    const job = (await ctx.db.get(jobId))!;
    const owner = (await ctx.db.query("members").collect()).find((m) => m.companyId === s.companyId && m.role === "owner")!;
    const correctionId = await ctx.db.insert("timeCorrections", { companyId: s.companyId, jobId, assignmentId, cleanerId: s.cleaners.Lena, kind: "work", requested: { startedAt: JOB_START, endedAt: JOB_START + 60 * MINUTE }, reason: "I arrived on time but checked in late", status: "pending", via: "link", requestedAt: NOW });
    const findingId = await ctx.db.insert("jobberFindings", { companyId: s.companyId, key: "visit_unscheduled:V9", kind: "visit_unscheduled", agent: "dispatch", status: "open", headline: "A visit has no date", why: "It can't be planned around.", evidence: [], missing: [], records: [], next: { words: "Set a date in Jobber" }, needs: "decision", detectedAt: NOW, updatedAt: NOW });
    const connectionId = await ctx.db.insert("connectorConnections", { companyId: s.companyId, system: "jobber", status: "connected", connectedBy: owner._id, connectedAt: NOW, jobberAccountId: "account-1" });
    const teamMemberId = await ctx.db.insert("jobberRecords", { companyId: s.companyId, connectionId, accountId: "account-1", kind: "user", jobberId: "U1", parent: {}, name: "Sam Crew", fetchedAt: NOW });
    return { propertyId: job.propertyId, correctionId, findingId, teamMemberId };
  });
  billing.seed(s.companyId, { plan, grant: plan === "recruiter" ? 300 : 1000 });
  await s.t.action(internal.billing.syncCompany, { companyId: s.companyId });
  expect(await s.as.query(api.billing.planScope, { companyId: s.companyId })).toEqual({ recruiterOnly: plan === "recruiter", upgradeTo: plan === "recruiter" ? "Operate" : null });
  return { ...s, manager, jobId, assignmentId, ...ids };
}

type S = Awaited<ReturnType<typeof onPlan>>;

/** Every locked write, as the person who may make it. */
const writes = (s: S) => ({
  "fieldOps.locate": () => s.manager.mutation(api.fieldOps.locate, { companyId: s.companyId, propertyIds: [s.propertyId] }),
  "fieldOps.saveSettings": () => s.as.mutation(api.fieldOps.saveSettings, { companyId: s.companyId, settings: { safetyPhone: "512-555-0199", checkoutGraceHours: 3 } }),
  "fieldTime.decide": () => s.manager.mutation(api.fieldTime.decide, { companyId: s.companyId, correctionId: s.correctionId, approve: false, note: "The schedule shows a later start." }),
  "fieldTime.correct": () => s.manager.mutation(api.fieldTime.correct, { companyId: s.companyId, assignmentId: s.assignmentId, kind: "work", startedAt: JOB_START, endedAt: JOB_START + 60 * MINUTE, reason: "The client confirmed the times." }),
  "jobberFindings.dismiss": () => s.manager.mutation(api.jobberFindings.dismiss, { companyId: s.companyId, findingId: s.findingId }),
  "jobberSync.linkTeamMember": () => s.as.mutation(api.jobberSync.linkTeamMember, { companyId: s.companyId, recordId: s.teamMemberId, cleanerId: s.cleaners.Lena }),
});

const state = (s: S) =>
  s.t.run(async (ctx) => ({
    settings: (await ctx.db.get(s.companyId))!.fieldOps ?? null,
    correction: (await ctx.db.get(s.correctionId))!.status,
    corrections: (await ctx.db.query("timeCorrections").collect()).length,
    finding: (await ctx.db.get(s.findingId))!.status,
    teamMember: (await ctx.db.get(s.teamMemberId))!.cleanerId ?? null,
  }));

describe("Field and Jobber writes need Operate", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
    process.env.EMAIL_PROVIDER = "mock";
  });
  afterEach(() => {
    undo();
    delete process.env.EMAIL_PROVIDER;
  });

  // P2-120. Before the repair: locating a property, field settings, deciding and correcting visit time, dismissing a
  // Jobber finding and linking a Jobber team member had no plan check, so a Recruiter-only company could change
  // Operate records.
  it("refuses each of them for a Recruiter-only company, and changes nothing", async () => {
    const s = await onPlan("recruiter");
    const before = await state(s);
    for (const [name, write] of Object.entries(writes(s))) expect(await refusal(write()), name).toBe(RECRUITER_ONLY_WORDS);
    expect(await state(s)).toEqual(before);
    expect(before).toMatchObject({ correction: "pending", corrections: 1, finding: "open", teamMember: null });
    // Reading stays open: Live Jobs and a visit's drawer still show.
    expect(await s.manager.query(api.fieldOps.visit, { companyId: s.companyId, jobId: s.jobId })).toMatchObject({ row: { jobId: s.jobId } });
  }, 60_000);

  // P2-120. Before the repair: this held; it guards that the lock leaves Operate companies able to make every one of
  // these writes.
  it("lets an Operate company make each of them", async () => {
    const s = await onPlan("operate");
    // Corrections can't be in the future: the office corrects after the visit.
    vi.setSystemTime(JOB_END + HOUR);
    const w = writes(s);
    expect(await w["fieldOps.locate"]()).toEqual({ queued: expect.any(Number) });
    expect(await w["fieldOps.saveSettings"]()).toBeNull();
    expect(await w["fieldTime.decide"]()).toBeNull();
    expect(await w["fieldTime.correct"]()).toEqual({ correctionId: expect.any(String) });
    expect(await w["jobberFindings.dismiss"]()).toBeNull();
    expect(await w["jobberSync.linkTeamMember"]()).toBeNull();
    expect(await state(s)).toMatchObject({ settings: { safetyPhone: "512-555-0199", checkoutGraceHours: 3 }, correction: "declined", corrections: 2, finding: "dismissed", teamMember: s.cleaners.Lena });
  }, 60_000);
});
