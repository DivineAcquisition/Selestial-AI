/**
 * @vitest-environment edge-runtime
 *
 * The Owner's follow-up reminders on deals they work themselves (convex/pipeline.ts sweep). Platform review P5-004:
 * deals the Sales agent works sit in the same "due" list and were skipped without leaving it, so once 100 of them
 * had a past due time, no Owner's reminder was ever reached again. And a deal whose reminder had gone (its due time
 * cleared) still read as due, and got another reminder on every sweep.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, NOW, runSteps, start, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

const HOUR = 60 * 60 * 1000;
const followUps = (t: T, companyId: Id<"companies">) => t.run(async (ctx) => (await ctx.db.query("tasks").collect()).filter((row) => row.companyId === companyId && row.key?.startsWith("followup:")));
const sweep = async (t: T) => {
  await t.mutation(internal.pipeline.sweep, {});
  await runSteps(t, { "pipeline:sweep": internal.pipeline.sweep });
};

describe("the Owner's deal follow-ups", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it("reach the Owner's deal however many of the Sales agent's deals are due before it", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    // Deals the Sales agent works, each waiting on the customer since earlier today.
    await t.run(async (ctx) => {
      for (let i = 0; i < 150; i += 1) {
        await ctx.db.insert("salesOpportunities", { companyId, title: `Inquiry ${i}`, segment: "residential", stage: "new", followUps: "on", intake: { kind: "manual" }, inquiry: "3 bed house", receivedAt: NOW - 6 * HOUR, nextAction: "Wait for the customer's reply", nextBy: "customer", nextActionAt: NOW - 5 * HOUR + i, createdAt: NOW - 6 * HOUR, updatedAt: NOW - 6 * HOUR } as never);
      }
    });
    const dealId = await as.mutation(api.pipeline.create, { companyId, title: "Office building on 5th", segment: "office", nextAction: "Call the facilities manager", nextActionAt: NOW - HOUR });
    await sweep(t);
    const tasks = await followUps(t, companyId);
    expect(tasks.map((row) => row.key)).toEqual([`followup:${dealId}:${NOW - HOUR}`]);
  });

  it("reminds once per due time, not again on every sweep after the reminder went", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    await as.mutation(api.pipeline.create, { companyId, title: "Office building on 5th", segment: "office", nextAction: "Call the facilities manager", nextActionAt: NOW - HOUR });
    await sweep(t);
    expect(await followUps(t, companyId)).toHaveLength(1);
    // The Owner finishes the reminder without setting a new next action.
    const [task] = await followUps(t, companyId);
    await t.run((ctx) => ctx.db.patch(task._id, { status: "done" }));
    vi.setSystemTime(NOW + HOUR);
    await sweep(t);
    await sweep(t);
    expect(await followUps(t, companyId)).toHaveLength(1);
  });
});
