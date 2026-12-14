/**
 * @vitest-environment edge-runtime
 *
 * Concurrent objectives (lib/subscriptions/limits.ts objectiveRoom): once Launch is public, a Launch company runs at most
 * three objectives at a time. Only running objectives count: pausing or stopping one always makes room, and a paused one
 * resumes only when there is room. A company exempt at launch, or on Recruiter, isn't limited.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { NOW, refusal, staffWith, type T } from "../tests/harness";
import { request, setup } from "../tests/objectivesHarness";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

const STAFF = { subject: "staff-1", email: "ops@selestial.test", name: "Ops" };

async function launch(t: T) {
  await staffWith(t, STAFF, ["billing.adjust"]);
  await t.mutation(internal.subscriptions.setReleaseAsOperator, { plan: "essentials", state: "public", reason: "Launch checked end to end.", checkoutVerified: true, staffEmail: STAFF.email });
}

/** Copies of a running objective, as if the company had started them earlier. */
async function running(t: T, from: Id<"objectives">, count: number) {
  await t.run(async (ctx) => {
    const { _id, _creationTime, ...row } = (await ctx.db.get(from))!;
    void _id;
    void _creationTime;
    for (let i = 0; i < count; i += 1) await ctx.db.insert("objectives", { ...row, requestKey: `copy-${i}`, state: "active" });
  });
}

/** Another open role, so a new objective measures different work (two objectives never steer the same work). */
async function anotherNeed(t: T, from: Id<"hiringNeeds">, title: string) {
  return t.run(async (ctx) => {
    const { _id, _creationTime, ...row } = (await ctx.db.get(from))!;
    void _id;
    void _creationTime;
    return ctx.db.insert("hiringNeeds", { ...row, title, coverageAreas: ["30301"] });
  });
}

describe("concurrent objectives", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  async function onPlan(plan: "essentials" | "recruiter") {
    const s = await setup({ plan: undefined });
    billing.seed(s.companyId, { plan, grant: 1000 });
    await s.t.action(internal.billing.syncCompany, { companyId: s.companyId });
    await launch(s.t);
    return s;
  }

  it("holds a Launch company to three running objectives; pausing one makes room, and a paused one resumes only with room", async () => {
    const s = await onPlan("essentials");
    const first = await s.as.mutation(api.objectives.saveDraft, { companyId: s.companyId, request: request(s.needId), requestKey: "a" });
    await s.as.mutation(api.objectives.start, { companyId: s.companyId, objectiveId: first.objectiveId, revision: 1 });
    await running(s.t, first.objectiveId, 2);
    const fourth = await s.as.mutation(api.objectives.saveDraft, { companyId: s.companyId, request: request(await anotherNeed(s.t, s.needId, "Office Cleaner")), requestKey: "d" });
    expect(await refusal(s.as.mutation(api.objectives.start, { companyId: s.companyId, objectiveId: fourth.objectiveId, revision: 1 }))).toBe("You have 3 of 3 objectives running on Launch. Pause or stop one to start another, or move to Operate for up to 10.");
    // Refused: nothing changed.
    expect((await s.t.run((ctx) => ctx.db.get(fourth.objectiveId)))?.state).toBe("draft");

    await s.as.mutation(api.objectives.pause, { companyId: s.companyId, objectiveId: first.objectiveId });
    await s.as.mutation(api.objectives.start, { companyId: s.companyId, objectiveId: fourth.objectiveId, revision: 1 });
    expect(await refusal(s.as.mutation(api.objectives.resume, { companyId: s.companyId, objectiveId: first.objectiveId }))).toMatch(/3 of 3 objectives running/);
    expect((await s.t.run((ctx) => ctx.db.get(first.objectiveId)))?.state).toBe("paused");
  });

  it("doesn't limit Recruiter", async () => {
    const s = await onPlan("recruiter");
    const first = await s.as.mutation(api.objectives.saveDraft, { companyId: s.companyId, request: request(s.needId), requestKey: "a" });
    await s.as.mutation(api.objectives.start, { companyId: s.companyId, objectiveId: first.objectiveId, revision: 1 });
    await running(s.t, first.objectiveId, 5);
    const next = await s.as.mutation(api.objectives.saveDraft, { companyId: s.companyId, request: request(await anotherNeed(s.t, s.needId, "Office Cleaner")), requestKey: "n" });
    await expect(s.as.mutation(api.objectives.start, { companyId: s.companyId, objectiveId: next.objectiveId, revision: 1 })).resolves.toBeTruthy();
  });
});
