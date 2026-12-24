/** @vitest-environment edge-runtime */
/**
 * The presenter demo's team-objective scenario (convex/lib/presenter/scenarios/team.ts): the product's own team plan,
 * its step order and its measure. Advance only reads; the presenter starts the plan, sets the ad planning ceiling and
 * books the recurring plan that moves the result, each through the product.
 */
import { describe, expect, it } from "vitest";

import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { start, type T } from "../tests/harness";
import { presenter, resetAs, demoBackendForEachTest, settle } from "../tests/presenterHarness";

demoBackendForEachTest();

const LONG = 180_000;

async function objectiveOf(t: T, companyId: Id<"companies">) {
  return t.run(async (ctx) => (await ctx.db.query("objectives").collect()).find((row) => row.companyId === companyId && row.kind === "sales.net_recurring")!);
}

/** The presenter books a recurring plan for a new client in Sales, as the Owner would. */
async function bookRecurring(t: T, companyId: Id<"companies">) {
  const as = t.withIdentity(presenter);
  const service = await t.run(async (ctx) => (await ctx.db.query("services").collect()).find((row) => row.companyId === companyId && row.status === "active" && row.category === "residential")!);
  const customerId = await as.mutation(api.customers.create, { companyId, name: "Harper Lindqvist", kind: "home", email: "harper@lindqvist.example.com" });
  const propertyId = await as.mutation(api.properties.create, { companyId, customerId, kind: "home", address: { line1: "2210 Kinney Ave", city: "Austin", region: "TX", postalCode: "78704" } });
  const draftId = await as.mutation(api.sales.startDraft, { companyId, mode: "booking", customerId, propertyId, bookingKind: "recurring" });
  const { revision } = await as.mutation(api.sales.saveDraft, {
    companyId,
    draftId,
    revision: 0,
    body: { service: { key: service.key, input: { bedrooms: 3, bathrooms: 2 } }, schedule: { date: "2026-12-15", arrivalMinute: 9 * 60, windowMinutes: 60 }, payment: { policy: "after_service" }, recurring: { cadence: { kind: "every_2_weeks", weekday: 2 }, billing: "per_visit" } } as never,
  });
  const { bookingId } = await as.mutation(api.bookings.request, { companyId, draftId, revision, sendLinks: false });
  await as.mutation(api.bookings.confirmNow, { companyId, bookingId });
}

describe("the team objective scenario", () => {
  it("starts Sales and Retention together, waits Marketing's launch on Dispatch's check, and moves the result on a real booking", async () => {
    const t = start();
    const made = await resetAs(t);
    const as = t.withIdentity(presenter);
    await as.action(api.presenter.startScenario, { scenario: "team" });
    await settle(t);
    const said: string[] = [];
    const acted: string[] = [];
    let waitsSeen = false;
    for (let i = 0; i < 30; i += 1) {
      const result = await as.action(api.presenter.advance, { scenario: "team" });
      said.push(result.words);
      await settle(t);
      if (result.done) break;
      const session = await as.query(api.presenter.session, {});
      const state = session.scenarios.find((row) => row.id === "team")!;
      const step = state.steps[state.state!.step];
      if (step?.key === "budget") waitsSeen = true;
      if (!result.moved && step.who === "presenter" && !acted.includes(step.key)) {
        acted.push(step.key);
        const objective = await objectiveOf(t, made.companyId);
        if (step.key === "start") await as.mutation(api.objectives.start, { companyId: made.companyId, objectiveId: objective._id, revision: objective.revision });
        if (step.key === "budget") await as.mutation(api.objectives.revise, { companyId: made.companyId, objectiveId: objective._id, revision: objective.revision, change: { adCeilingCents: 50_000 }, reason: "Up to $500 of ads", confirm: true });
        if (step.key === "result") await bookRecurring(t, made.companyId);
        await settle(t);
      }
    }
    const session = await as.query(api.presenter.session, {});
    const state = session.scenarios.find((row) => row.id === "team")!;
    expect(state.state?.step, said.join("\n")).toBe(state.steps.length);
    expect(acted).toEqual(["start", "budget", "result"]);
    expect(waitsSeen).toBe(true);

    const objective = await objectiveOf(t, made.companyId);
    expect(objective.actual).toBeGreaterThan(0);
    // The budget decision is a new plan version, and it says spending still needs its own authorization.
    const revisions = await t.run(async (ctx) => (await ctx.db.query("objectiveRevisions").collect()).filter((row) => row.objectiveId === objective._id));
    expect(revisions.length).toBeGreaterThan(1);
    expect(JSON.stringify(revisions.at(-1))).toMatch(/\$500 of ads/);
    // Marketing never turned an ad on or spent anything.
    const runs = await t.run(async (ctx) => (await ctx.db.query("agentRuns").collect()).filter((row) => row.companyId === made.companyId && row.objective?.objectiveId === objective._id));
    expect(runs.every((row) => !(row.allowedActions ?? []).some((action) => /activate|adjust_budget|resume_campaign/.test(action)))).toBe(true);
  }, LONG);
});
