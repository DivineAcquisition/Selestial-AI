/**
 * @vitest-environment edge-runtime
 *
 * "Record only" (the Owner's decision of December 1, 2026): when a company's plan doesn't include Sales, Retention
 * or Dispatch (Recruiter on its own), or its subscription ended, what arrives is kept on file for a person and the
 * agent takes no steps: no reading, no drafts, no offers, no messages. A company still choosing its plan is not
 * stopped here. Mock providers only.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { dispatchTestEnv, flush as flushDispatch, setup as dispatchSetup } from "../tests/dispatchHarness";
import { dispatchJob } from "../tests/harness";
import { agentSetup, agentTestEnv, flush, PROSPECT } from "../tests/salesHarness";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { authorityFor } from "./lib/authority";
import { mockOutbox } from "./lib/messaging/provider";

type T = Awaited<ReturnType<typeof agentSetup>>["t"];
const onPlan = async (t: T, companyId: Id<"companies">, plan: "recruiter" | "operate" | null) => {
  billing.seed(companyId, { plan: plan ?? "operate" });
  await t.action(internal.billing.syncCompany, { companyId });
  if (plan === null) {
    // The subscription ended: Autumn's record shows no plan.
    billing.customerFor(`company_${companyId}`).plan = null;
    await t.action(internal.billing.syncCompany, { companyId });
  }
};

describe("Sales on a plan that doesn't include it", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = agentTestEnv();
  });
  afterEach(() => undo());

  it("keeps a texted inquiry on file for a person and sends nothing (Recruiter plan)", async () => {
    const s = await agentSetup({ autonomous: true });
    await onPlan(s.t, s.companyId, "recruiter");
    await s.text(PROSPECT.phone, "3 bed 2 bath house cleaning in Austin 78701", "evt-ro-1");
    await flush(s.t);
    const [opportunity] = await s.opportunities();
    expect(opportunity).toBeDefined();
    expect(opportunity.nextBy).toBe("owner");
    expect(opportunity.nextAction).toMatch(/isn't part of your current plan/);
    expect(s.textsTo(PROSPECT.phone)).toEqual([]);
    const runs = await s.t.run(async (ctx) => (await ctx.db.query("salesRuns").collect()).filter((r) => r.companyId === s.companyId));
    expect(runs.every((run) => run.status === "skipped" && /took no steps/.test(run.result ?? ""))).toBe(true);
    // Every Sales action reads as unavailable, with why.
    expect(await s.t.run((ctx) => authorityFor(ctx, s.companyId, "sales.reply_and_quote"))).toMatchObject({ kind: "unavailable", why: expect.stringContaining("isn't part of the Recruiter plan") });
    // Retention and Dispatch likewise take no steps; Recruiter, on its own plan, still does.
    expect(await s.t.run((ctx) => authorityFor(ctx, s.companyId, "retention.request_feedback"))).toMatchObject({ kind: "unavailable" });
    expect(await s.t.run((ctx) => authorityFor(ctx, s.companyId, "dispatch.request_acceptance"))).toMatchObject({ kind: "unavailable" });
    expect(await s.t.run((ctx) => authorityFor(ctx, s.companyId, "recruiter.send_invitation"))).toMatchObject({ kind: "level" });
  });

  it("works as before on Operate", async () => {
    const s = await agentSetup({ autonomous: true });
    await onPlan(s.t, s.companyId, "operate");
    await s.text(PROSPECT.phone, "3 bed 2 bath house cleaning in Austin 78701", "evt-ro-2");
    await flush(s.t);
    expect(s.textsTo(PROSPECT.phone).length).toBeGreaterThan(0);
  });
});

describe("Dispatch when the subscription has ended", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
  });
  afterEach(() => undo());

  it("offers nothing to any cleaner, and leaves the visit with a person", async () => {
    const s = await dispatchSetup(["Lena", "Rosa"]);
    await s.autonomous();
    await onPlan(s.t, s.companyId, null);
    mockOutbox.length = 0;
    // A visit already on the schedule (records stay usable after a plan ends; only the agent stops).
    const jobId = await dispatchJob(s.as, s.companyId, s.place);
    await flushDispatch(s.t);
    expect(mockOutbox).toEqual([]);
    expect(await s.as.query(api.approvals.list, { companyId: s.companyId })).toEqual([]);
    const tasks = await s.tasks("needs_decision");
    expect(tasks.some((task) => /subscription has ended/.test(task.openQuestion ?? ""))).toBe(true);
    expect(jobId).toBeTruthy();
    expect(await s.t.run((ctx) => authorityFor(ctx, s.companyId, "dispatch.request_acceptance"))).toMatchObject({ kind: "unavailable", why: expect.stringContaining("subscription has ended") });
  });
});
