/**
 * @vitest-environment edge-runtime
 *
 * A sample day for the Live Jobs screens, from the real queries over test records: one visit in progress with
 * a crew issue and a break, one confirmed, one still open, and one whose address is not on the map yet.
 * With FIELD_SCREENS_OUT set, the answers are written to tests/fixtures/fieldScreens.json, which
 * src/components/app/screens/dispatch/live-jobs.test.tsx renders.
 */
import { writeFileSync } from "node:fs";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { accepted, dispatchTestEnv, flush, setup } from "../tests/dispatchHarness";
import { dispatchJob, HOUR, JOB_START } from "../tests/harness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { addressKey } from "./lib/field/geo";

const MINUTE = 60_000;

describe("Live Jobs sample day", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
    process.env.EMAIL_PROVIDER = "mock";
  });
  afterEach(() => {
    undo();
    delete process.env.EMAIL_PROVIDER;
  });

  it("projects a day of visits for the map, the board and the list", async () => {
    const s = await setup(["Lena", "Rosa", "Mia"]);
    const located = async (propertyId: Id<"properties">, lat: number, lng: number) =>
      s.t.run(async (ctx) => {
        const property = (await ctx.db.get(propertyId))!;
        await ctx.db.patch(propertyId, { geo: { lat, lng, source: "census", forAddress: addressKey(property.address), at: Date.now() } });
      });
    const home = async (line1: string, name: string) => {
      const customerId = await s.as.mutation(api.customers.create, { companyId: s.companyId, name, kind: "home" });
      const propertyId = await s.as.mutation(api.properties.create, { companyId: s.companyId, customerId, kind: "home", address: { line1, city: "Austin", region: "TX", postalCode: "78701" } });
      return { customerId, propertyId };
    };

    // In progress: Lena checked in, took a break, ticked part of the checklist, and reported no access to a room.
    const a = await accepted(s);
    await s.as.mutation(api.dispatchOps.setChecklist, { companyId: s.companyId, jobId: a.jobId, items: [{ label: "Kitchen counters" }, { label: "Bathroom mirror" }, { label: "Vacuum bedrooms" }] });
    await located(s.place.propertyId, 30.2672, -97.7431);

    // Confirmed: Rosa accepted a later visit at another home.
    const b = await home("400 Congress Ave", "Marcus Lee");
    await located(b.propertyId, 30.2669, -97.7428);
    const jobB = await dispatchJob(s.as, s.companyId, b, { startsAt: JOB_START + 3 * HOUR, endsAt: JOB_START + 5 * HOUR });
    await s.t.run(async (ctx) => {
      for (const row of await ctx.db.query("assignments").withIndex("by_company_job", (q) => q.eq("companyId", s.companyId).eq("jobId", jobB)).collect()) await ctx.db.patch(row._id, { status: "cancelled", endCause: "job_covered" });
      await ctx.db.insert("assignments", { companyId: s.companyId, jobId: jobB, cleanerId: s.cleaners.Rosa, status: "accepted", scope: "As booked", payCents: 8000, offeredAt: Date.now(), respondBy: JOB_START, respondedAt: Date.now() });
    });

    // Open: nobody accepted yet.
    const c = await home("1100 S Lamar Blvd", "Priya Shah");
    await located(c.propertyId, 30.2531, -97.7654);
    await dispatchJob(s.as, s.companyId, c, { startsAt: JOB_START + 5 * HOUR, endsAt: JOB_START + 7 * HOUR });

    // Not on the map: the address has not been looked up.
    const d = await home("77 Oak Hollow Dr", "Sam Ortiz");
    await dispatchJob(s.as, s.companyId, d, { startsAt: JOB_START + 2 * HOUR, endsAt: JOB_START + 4 * HOUR });
    await flush(s.t);

    vi.setSystemTime(JOB_START + 5 * MINUTE);
    await s.t.mutation(api.links.checkInJob, { token: a.jobToken });
    const page = await s.t.query(api.links.job, { token: a.jobToken, asOf: Date.now() });
    await s.t.mutation(api.links.setChecklistItem, { token: a.jobToken, itemId: page.detail!.checklist[0]!.id, state: "done" });
    await s.t.mutation(api.links.setBreak, { token: a.jobToken, on: true });
    vi.setSystemTime(JOB_START + 20 * MINUTE);
    await s.t.mutation(api.links.setBreak, { token: a.jobToken, on: false });
    await s.t.mutation(api.links.reportIssueJob, { token: a.jobToken, category: "no_access", text: "The back bedroom is locked and the customer is not answering", canContinue: true, urgency: "soon" });
    vi.setSystemTime(JOB_START + 40 * MINUTE);

    const day = await s.as.query(api.fieldOps.day, { companyId: s.companyId, from: JOB_START - 10 * HOUR, to: JOB_START + 14 * HOUR });
    const visit = await s.as.query(api.fieldOps.visit, { companyId: s.companyId, jobId: a.jobId });
    expect(day.visits).toHaveLength(4);
    expect(day.visits.filter((v) => v.field.point === null)).toHaveLength(1);
    expect(day.summary.inProgress).toBe(1);
    expect(day.summary.needsAttention).toBeGreaterThan(0);
    expect(visit.progress.reports[0]).toMatchObject({ category: "no_access", owner: "Dispatch" });

    const out = process.env.FIELD_SCREENS_OUT;
    if (out) writeFileSync(out, JSON.stringify({ now: Date.now(), day, visit }, null, 1));
  });
});
