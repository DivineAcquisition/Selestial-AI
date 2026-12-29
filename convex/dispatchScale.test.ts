/**
 * @vitest-environment edge-runtime
 *
 * The busiest day the screens load, 200 visits with three cleaners each, under Convex's own limits for one call. Past
 * them a call fails outright and its screen with it, so what a visit costs to read is a promise like any other.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { dispatchTestEnv, setup } from "../tests/dispatchHarness";
import { HOUR, JOB_START, start, workTextsAllowed } from "../tests/harness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { RESIDENTIAL_PRESET } from "./lib/dispatch/residential";
import { coverKey } from "./lib/dispatch/workflow";

let undo = () => {};
beforeEach(() => {
  undo = dispatchTestEnv();
});
afterEach(() => undo());

it("loads a day of 200 visits with crews of three, and says whether they are ready", async () => {
  const s = await setup(["Lena"], {}, start(true));
  await s.as.mutation(api.dispatchPlaybook.apply, { companyId: s.companyId, settings: RESIDENTIAL_PRESET.settings, policy: RESIDENTIAL_PRESET.policy, expectedRevision: null });
  const at = Date.now();
  await s.t.run(async (ctx) => {
    const { _id, _creationTime, ...like } = (await ctx.db.get(s.cleaners.Lena))!;
    void [_id, _creationTime];
    const team: Id<"cleaners">[] = [];
    for (let i = 0; i < 150; i += 1) team.push(await ctx.db.insert("cleaners", { ...like, name: `Cleaner ${i}`, phone: `+1555${2_000_000 + i}` }));
    for (let i = 0; i < 200; i += 1) {
      const customerId = await ctx.db.insert("customers", { companyId: s.companyId, name: `Customer ${i}`, kind: "home", status: "active", createdAt: at });
      const propertyId = await ctx.db.insert("properties", { companyId: s.companyId, customerId, address: { line1: `${i} Test Street`, city: "Testville", region: "TX", postalCode: "78701" }, kind: "home", status: "active", createdAt: at });
      const startsAt = JOB_START + (i % 16) * (HOUR / 2);
      const jobId = await ctx.db.insert("jobs", { companyId: s.companyId, customerId, propertyId, serviceType: "standard", scope: "As booked", requiredSkills: [], startsAt, endsAt: startsAt + 2 * HOUR, requiredCrew: 3, status: "scheduled", createdAt: at });
      // Dispatch covered every one of them, so each has its finished task, and each cleaner their texts. One in ten is late.
      await ctx.db.insert("tasks", { companyId: s.companyId, agent: "dispatch", title: "Cover", key: coverKey(jobId), completionCondition: "Every place accepted", status: "done", dueAt: at, createdAt: at });
      for (let c = 0; c < 3; c += 1) {
        const cleanerId = team[(i * 3 + c) % team.length];
        const assignmentId = await ctx.db.insert("assignments", { companyId: s.companyId, jobId, cleanerId, status: "accepted", scope: "As booked", payCents: 8000, offeredAt: at, respondBy: at, respondedAt: at, jobStartsAt: startsAt, ...((i * 3 + c) % 10 === 0 ? { late: { etaAt: startsAt + 50 * 60_000, reportedAt: at } } : {}) });
        for (const purpose of ["offer", "assignment_confirmed"] as const) await ctx.db.insert("messages", { companyId: s.companyId, purpose, jobId, assignmentId, cleanerId, to: "+15550000000", body: "About this visit.", dedupeKey: `${purpose}:${assignmentId}`, status: "sent", attempts: 1, queuedAt: at });
      }
    }
  });
  // Everyone agreed to work texts: someone who can be texted takes the most reading to be sure of.
  for (const cleanerId of await s.t.run(async (ctx) => (await ctx.db.query("cleaners").collect()).map((row) => row._id).filter((id) => id !== s.cleaners.Lena))) await workTextsAllowed(s.as, s.companyId, cleanerId);
  const ready = await s.as.query(api.dispatchReadiness.upcoming, { companyId: s.companyId, asOf: at });
  expect(ready).toMatchObject({ total: 200, ready: 200, truncated: true });

  vi.setSystemTime(JOB_START + 12 * 60_000);
  const range = { companyId: s.companyId, from: JOB_START - HOUR, to: JOB_START + 12 * HOUR };
  const day = await s.as.query(api.fieldOps.day, range);
  expect(day.visits).toHaveLength(200);
  // Each cleaner's own texts, though a visit's are read together.
  expect(new Set(day.visits.flatMap((visit) => visit.crew.map((one) => one.messages.map((text) => text.purpose).join())))).toEqual(new Set(["offer,assignment_confirmed"]));
  expect(new Set(day.visits.flatMap((visit) => visit.crew.flatMap((one) => one.messages.map((text) => text.messageId)))).size).toBe(1200);
  expect((await s.as.query(api.dispatchViews.liveJobs, range)).jobs).toHaveLength(200);
}, 60_000);
