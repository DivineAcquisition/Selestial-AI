/** @vitest-environment edge-runtime */
/**
 * The presenter demo's Retention scenario (convex/lib/presenter/scenarios/retention.ts): after a new client's first
 * clean, Retention asks how it went (with her consent and the Owner's approval), she answers through her feedback
 * link, and Retention hands her to Sales for a recurring plan. Every message lands only in the demo outbox.
 */
import { describe, expect, it } from "vitest";

import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { start, type T } from "../tests/harness";
import { playScenario, presenter, resetAs, demoBackendForEachTest } from "../tests/presenterHarness";

demoBackendForEachTest();

/** A reset builds a whole company: these run longer than a unit test. */
const LONG = 120_000;

async function scenarioState(t: T) {
  const session = await t.withIdentity(presenter).query(api.presenter.session, {});
  return session.scenarios.find((row) => row.id === "retention")!;
}

/** The records the scenario is following (its refs), as Advance keeps them. */
async function scenarioRefs(t: T, companyId: Id<"companies">) {
  return t.run(async (ctx) => (await ctx.db.query("presenterScenarios").collect()).find((row) => row.companyId === companyId && row.scenario === "retention")!.refs);
}

/** The presenter's own steps, done in the product as the Owner would: close the review, approve, make the offer. */
function presenterActs(t: T, companyId: Id<"companies">) {
  const as = t.withIdentity(presenter);
  return async (step: string) => {
    const records = await scenarioRefs(t, companyId);
    if (step === "review") {
      await as.mutation(api.jobs.reviewCompletion, { companyId, jobId: records.jobId as Id<"jobs">, decision: "close" });
    } else if (step === "approve") {
      const pending = (await as.query(api.approvals.list, { companyId })).filter((row) => row.status === "pending" && row.action === "retention.request_feedback");
      expect(pending).toHaveLength(1);
      await as.mutation(api.approvals.decide, { companyId, approvalId: pending[0]._id, decision: "approved" });
    } else if (step === "offered") {
      await as.mutation(api.tasks.complete, { companyId, taskId: records.salesTaskId as Id<"tasks">, outcome: "Offered every-other-week service at the standard price by text. She'd like to start after the holidays." });
    }
  };
}

async function records(t: T, companyId: Id<"companies">) {
  return t.run(async (ctx) => {
    const of = <R extends { companyId?: Id<"companies"> }>(rows: R[]) => rows.filter((row) => row.companyId === companyId);
    return {
      customers: of(await ctx.db.query("customers").collect()),
      jobs: of(await ctx.db.query("jobs").collect()),
      cases: of(await ctx.db.query("retentionCases").collect()),
      actions: of(await ctx.db.query("retentionActions").collect()),
      feedback: of(await ctx.db.query("retentionFeedback").collect()),
      tasks: of(await ctx.db.query("tasks").collect()),
      consent: of(await ctx.db.query("contactPermissions").collect()),
    };
  });
}

describe("the Retention scenario", () => {
  it("follows a first clean up with permission, takes the answer from the link, and hands Sales a recurring offer", async () => {
    const t = start();
    const made = await resetAs(t);
    const acted: string[] = [];
    const act = presenterActs(t, made.companyId);
    const said = await playScenario(t, "retention", async (step) => {
      acted.push(step);
      await act(step);
    });
    // Advance waited for the presenter at each of their steps and did none of them itself.
    expect(acted, said.join("\n")).toEqual(["review", "approve", "offered"]);
    expect(said).toContainEqual(expect.stringMatching(/rated the clean 5 of 5/));

    expect((await scenarioState(t)).state).toMatchObject({ status: "done" });
    const customerId = (await scenarioRefs(t, made.companyId)).customerId as Id<"customers">;
    const after = await records(t, made.companyId);
    const client = after.customers.find((row) => row._id === customerId)!;
    expect(client).toMatchObject({ name: "Ava Sinclair", phone: "+15125550180" });
    const job = after.jobs.find((row) => row.customerId === customerId)!;
    expect(job).toMatchObject({ status: "completed", completionReview: { decision: "closed" } });
    expect(after.jobs.filter((row) => row.customerId === customerId)).toHaveLength(1);

    // The follow-through closed on her own answer, and the offer went to Sales as a task with no price in it.
    const mine = after.cases.filter((row) => row.customerId === customerId);
    expect(mine.find((row) => row.kind === "follow_through")).toMatchObject({ status: "closed" });
    const offer = mine.find((row) => row.key === `recurring:${customerId}`)!;
    expect(offer).toBeDefined();
    const handed = after.actions.find((row) => row.caseId === offer._id && row.kind === "recurring_offer")!;
    expect(handed).toMatchObject({ status: "underway", handoff: { to: "sales" } });
    expect(`${handed.summary} ${handed.reason}`).not.toMatch(/\$\d/);
    expect(after.tasks.find((row) => row._id === handed.handoff!.taskId)).toMatchObject({ agent: "sales", status: "done" });
    expect(after.feedback.filter((row) => row.customerId === customerId)).toMatchObject([{ rating: 5 }]);

    // Asked once, by text, under her recorded permission, and only in the demo outbox.
    const outbox = await t.withIdentity(presenter).query(api.presenter.outbox, { limit: 200 });
    const toHer = outbox.filter((row) => row.direction === "outbound" && row.address === "+15125550180");
    expect(toHer).toHaveLength(1);
    expect(toHer[0]).toMatchObject({ channel: "sms", purpose: "feedback_request" });
    expect(toHer[0].body).toContain("/c/care/");
    for (const row of outbox) expect(row.body).not.toMatch(/https:\/\/(app\.|link\.)?selestial\.io(?!\/(privacy|terms)\b)/);
    expect(after.consent.some((row) => (row as { recipient?: { id?: string } }).recipient?.id === customerId)).toBe(true);
    await t.run(async (ctx) => {
      const messages = (await ctx.db.query("messages").collect()).filter((row) => row.companyId === made.companyId);
      expect(messages.filter((row) => row.status === "delivered")).toEqual([]);
    });
  }, LONG);

  it("starts again with a new client and a new first visit, with nothing doubled", async () => {
    const t = start();
    const made = await resetAs(t);
    const act = presenterActs(t, made.companyId);
    await playScenario(t, "retention", act);
    await playScenario(t, "retention", act);
    const after = await records(t, made.companyId);
    const offers = after.cases.filter((row) => row.key.startsWith("recurring:"));
    expect(offers).toHaveLength(2);
    const names = after.customers.filter((row) => offers.some((c) => c.customerId === row._id)).map((row) => row.name).sort();
    expect(names).toEqual(["Ava Sinclair", "Nina Whitcomb"]);
    expect(after.cases.filter((row) => row.kind === "follow_through" && offers.some((c) => c.customerId === row.customerId))).toHaveLength(2);
  }, LONG);
});
