/**
 * @vitest-environment edge-runtime
 *
 * What a company's own workflows are said to have done (convex/lib/workflows/custom/results.ts), counted from real
 * runs, and who may see what it cost. Also the one setting that releases workflows to every eligible company.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ANSWERS, DAY, flush, HOUR, indeedApplication, later, recruiterTestEnv, setup as recruiterSetup, tokenFor } from "../tests/recruiterHarness";
import { person, refusal } from "../tests/harness";
import { studio } from "../tests/workflowHarness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { companySwitchOn, workflowsOn } from "./lib/dispatch/coverRule";
import { RECRUITER_REMINDER } from "./lib/workflows/custom/fixtures";
import { WRITING_TASK, writingKey } from "./lib/workflows/custom/results";

async function setup() {
  const s = await recruiterSetup();
  const w = studio(s);
  await w.enable();
  await s.as.mutation(api.recruiterAutomation.set, { companyId: s.companyId, key: "application_links", on: true });
  await s.as.mutation(api.recruiterAutomation.set, { companyId: s.companyId, key: "reminders", on: true });
  const arrive = async (message = indeedApplication()) => {
    await s.receive(message);
    const [row] = await s.applications("invited");
    return row.applicationId;
  };
  const results = (id: string) => s.as.query(api.workflowStudio.results, { companyId: s.companyId, workflowId: id, days: "90" });
  const staffAs = s.t.withIdentity(person("staff-ada"));
  return { ...s, w, arrive, results, staffAs };
}

describe("Own workflows: results", () => {
  let undo: () => void;
  beforeEach(() => {
    undo = recruiterTestEnv();
  });
  afterEach(() => undo());

  it("counts a reminder that was sent, and doesn't call it a success until they apply", async () => {
    const s = await setup();
    const id = await s.w.live("Remind applicants", RECRUITER_REMINDER);
    await s.arrive();
    expect((await s.results(id)).all).toMatchObject({ entered: 1, inside: 1, waits: 1, sent: 0, worked: { reached: 0, of: 0 } });
    await later(s.t, DAY + HOUR);
    const { all, versions, drafting } = await s.results(id);
    expect(all).toMatchObject({ entered: 1, inside: 0, completed: 1, sent: 1, worked: { label: "Finished applying", reached: 0, of: 1 } });
    expect(all.delivered).toBeLessThanOrEqual(all.sent);
    expect(versions.map((row) => row.revision)).toEqual([1]);
    expect(drafting).toMatchObject({ tests: 1, failed: 0, publishes: 1 });
  });

  it("counts an applicant who finished during the wait, with why it stopped, and no message", async () => {
    const s = await setup();
    const id = await s.w.live("Remind applicants", RECRUITER_REMINDER);
    await s.arrive();
    await later(s.t, 3 * HOUR);
    await s.t.mutation(api.applicantPages.submit, { token: tokenFor("maria.lopez@example.test", "apply"), answers: ANSWERS, attested: true });
    await flush(s.t);
    const { all } = await s.results(id);
    expect(all).toMatchObject({ stopped: 1, sent: 0, worked: { reached: 1, of: 1 } });
    expect(all.stoppedWhy).toHaveLength(1);
    expect(all.stoppedWhy[0].words).not.toMatch(/\d:\d\d/);
  });

  it("never counts a test, or another company's workflow", async () => {
    const s = await setup();
    const { id, version } = await s.w.draft("Remind applicants", RECRUITER_REMINDER);
    await s.w.test(id, version);
    expect((await s.results(id)).all).toMatchObject({ entered: 0, starts: 0, sent: 0 });
    const other = s.t.withIdentity(person("outsider"));
    expect(await refusal(other.query(api.workflowStudio.results, { companyId: s.companyId, workflowId: id, days: "90" }))).toMatch(/not found|sign in/i);
  });

  it("shows what AI's words cost to a Selestial admin only, by version, and says when a price isn't known", async () => {
    const s = await setup();
    const id = await s.w.live("Remind applicants", RECRUITER_REMINDER);
    await s.arrive();
    const [run] = await s.w.runs();
    await s.t.run(async (ctx) => {
      const row = { companyId: s.companyId, feature: "agent_work" as const, capability: "classify" as const, provider: "anthropic", model: "test-model", units: {}, outcome: "ok" as const, task: WRITING_TASK, at: Date.now() };
      const executionId = await ctx.db.insert("aiExecutions", { companyId: s.companyId, env: "sandbox", key: writingKey(run.id, "send:1"), agent: "recruiter", task: "follow_up_draft", units: 1, rateCardVersion: "test", rate: 2, credits: 2, autonomous: true, state: "completed", lockAttempts: 0, settlement: "confirmed", settleAttempts: 0, createdAt: Date.now(), updatedAt: Date.now() });
      await ctx.db.insert("aiUsage", { ...row, executionId, estimatedMicros: 1200 });
      await ctx.db.insert("aiUsage", { ...row, executionId, estimatedMicros: null });
      // Another piece of the company's AI work is not this workflow's.
      await ctx.db.insert("aiUsage", { ...row, task: "sales.reply", executionId, estimatedMicros: 99_000 });
    });
    const seen = await s.staffAs.query(api.workflows.staffResults, { companyId: s.companyId });
    expect(seen.test).toBe(false);
    expect(seen.workflows).toHaveLength(1);
    expect(seen.workflows[0].versions).toMatchObject([{ revision: 1, cost: { calls: 2, micros: 1200, unpriced: 1 } }]);
    expect(JSON.stringify(await s.results(id))).not.toMatch(/micros|cost/i);
    expect(await refusal(s.as.query(api.workflows.staffResults, { companyId: s.companyId }))).toMatch(/not found/i);
    const reviewer = person("staff-rae");
    await s.t.run((ctx) => ctx.db.insert("staff", { userId: reviewer.subject, email: reviewer.email, name: "Rae", role: "reviewer", status: "active", addedAt: 0, addedBy: "console" }));
    expect(await refusal(s.t.withIdentity(reviewer).query(api.workflows.staffResults, { companyId: s.companyId }))).not.toBeNull();
    await s.t.run((ctx) => ctx.db.patch(s.companyId as Id<"companies">, { excludeFromCounts: true }));
    expect((await s.staffAs.query(api.workflows.staffResults, { companyId: s.companyId })).test).toBe(true);
  });
});

describe("Releasing workflows to every company", () => {
  const before = process.env.WORKFLOWS_DEFAULT;
  afterEach(() => {
    if (before === undefined) delete process.env.WORKFLOWS_DEFAULT;
    else process.env.WORKFLOWS_DEFAULT = before;
  });
  const set = (enabled: boolean) => ({ workflows: { enabled, changedAt: 1, changedBy: "x" as Id<"staff"> } });

  it("is on unless the setting says off, and a company Selestial set keeps what was set", () => {
    delete process.env.WORKFLOWS_DEFAULT;
    expect([workflowsOn({}), workflowsOn(set(true)), workflowsOn(set(false))]).toEqual([true, true, false]);
    process.env.WORKFLOWS_DEFAULT = "off";
    expect([workflowsOn({}), workflowsOn(set(true)), workflowsOn(set(false))]).toEqual([false, true, false]);
    process.env.WORKFLOWS_DEFAULT = "on";
    expect([workflowsOn({}), workflowsOn(set(true)), workflowsOn(set(false))]).toEqual([true, true, false]);
  });

  it("is beaten by the platform stop, which leaves the company's own switch as it reads", () => {
    process.env.WORKFLOWS_DEFAULT = "on";
    process.env.WORKFLOWS_STOPPED = "on";
    try {
      expect([workflowsOn({}), workflowsOn(set(true))]).toEqual([false, false]);
      expect([companySwitchOn({}), companySwitchOn(set(true)), companySwitchOn(set(false))]).toEqual([true, true, false]);
    } finally {
      delete process.env.WORKFLOWS_STOPPED;
    }
    expect(workflowsOn({})).toBe(true);
  });
});
