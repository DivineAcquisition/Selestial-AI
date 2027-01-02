/**
 * Changing a recurring plan: what was shown is what happens, to exactly the visits shown, once (docs/recurring/02-changes.md).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { client, clientsPlan, effects, jobsOf, recurringEnv, salesPlan, settle, shop, type Shop } from "../tests/recurringHarness";
import { addMember, refusal } from "../tests/harness";
import { homeSpec, republish } from "../tests/salesHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

let restore: () => void;
beforeEach(() => void (restore = recurringEnv()));
afterEach(() => restore());
const DAY = 86_400_000;
const idOf = <T extends "servicePlans" | "recurringPlans">(ref: string) => ref.slice(ref.indexOf(":") + 1) as Id<T>;
const service = (s: Shop, ref: string) => s.t.run((ctx) => ctx.db.get(idOf<"servicePlans">(ref)));

describe("Ending a Clients plan on a day still ahead", () => {
  it("keeps cleaning until that day, past what was booked when it was ended", async () => {
    const s = await shop();
    const ref = `service:${await clientsPlan(s, await client(s))}`;
    await settle(s.t);
    // Booked four weeks ahead, through March 29. Service is to stop on April 27.
    const plan = (await service(s, ref))!;
    const shown = await s.as.query(api.servicePlans.affected, { companyId: s.companyId, planId: plan._id, from: "2027-04-27" });
    await s.as.mutation(api.servicePlans.end, { companyId: s.companyId, planId: plan._id, expectedRevision: plan.revision, from: "2027-04-27", shown: shown.visits.map((visit) => visit.id), reason: "Moving away" });
    for (let day = 1; day <= 70; day += 1) {
      vi.setSystemTime(Date.UTC(2027, 2, 1, 12) + day * DAY);
      await s.t.mutation(internal.servicePlans.bookAll, {});
    }
    const days = (await jobsOf(s, ref)).filter((job) => job.status === "scheduled").map((job) => job.planDate);
    expect(days).toEqual(["2027-03-02", "2027-03-09", "2027-03-16", "2027-03-23", "2027-03-30", "2027-04-06", "2027-04-13", "2027-04-20"]);
    expect((await service(s, ref))!.state).toBe("ended");
  });
});

describe("A change does what its preview said", () => {
  it("pauses a Clients plan for exactly the visits shown, and says so before", async () => {
    const s = await shop();
    const ref = `service:${await clientsPlan(s, await client(s))}`;
    await settle(s.t);
    const before = await effects(s);
    const shown = await s.as.query(api.recurringChanges.preview, { companyId: s.companyId, ref, change: { kind: "pause", from: "2027-03-08", until: "2027-03-23" } });
    expect(await effects(s)).toEqual(before);
    expect(shown.visits.map((visit) => visit.day)).toEqual(["2027-03-09", "2027-03-16"]);
    expect(shown.next).toEqual(["2027-03-23", "2027-03-30", "2027-04-06"]);
    expect(shown.effects[0]!.words).toBe("2 booked visits are taken off the schedule.");
    await s.as.mutation(api.servicePlans.pause, { companyId: s.companyId, planId: idOf<"servicePlans">(ref), expectedRevision: shown.count!, from: "2027-03-08", until: "2027-03-23", shown: shown.visits.map((visit) => visit.jobId) });
    await settle(s.t);
    expect((await jobsOf(s, ref)).filter((job) => job.status === "scheduled").map((job) => job.planDate)).toEqual(["2027-03-02", "2027-03-23"]);
  });

  it("refuses a Sales change that was prepared for the plan as it was before", async () => {
    const s = await shop();
    const ref = `sales:${await salesPlan(s, await client(s))}`;
    await settle(s.t);
    const planId = idOf<"recurringPlans">(ref);
    const look = () => s.as.query(api.recurringChanges.preview, { companyId: s.companyId, ref, change: { kind: "pause", from: "2027-03-08" } });
    const first = await look();
    // Somebody at the office skips one of those visits meanwhile.
    await s.as.mutation(api.plans.skipVisit, { companyId: s.companyId, visitId: first.visits[0]!.visitId as never, reason: "Holiday" });
    const pause = (shown: typeof first) => s.as.mutation(api.plans.pause, { companyId: s.companyId, planId, from: "2027-03-08", reason: "Away", prepared: { revision: shown.revision, shown: shown.visits.map((visit) => visit.jobId) } });
    expect(await refusal(pause(first))).toMatch(/changed after you opened it/);
    expect((await s.t.run((ctx) => ctx.db.get(planId)))!.status).toBe("active");
    expect((await pause(await look())).cancelled).toBe(first.visits.length - 1);
  });

  it("lets one of two people pausing the same plan win, and tells the other", async () => {
    const s = await shop();
    const ref = `service:${await clientsPlan(s, await client(s))}`;
    await settle(s.t);
    const manager = await addMember(s.t, s.as, s.companyId, "manager-1", "manager");
    const shown = await s.as.query(api.recurringChanges.preview, { companyId: s.companyId, ref, change: { kind: "pause", from: "2027-03-08" } });
    const pause = (as: Shop["as"]) => as.mutation(api.servicePlans.pause, { companyId: s.companyId, planId: idOf<"servicePlans">(ref), expectedRevision: shown.count!, from: "2027-03-08", shown: shown.visits.map((visit) => visit.jobId) });
    const both = await Promise.allSettled([pause(s.as), pause(manager)]);
    expect(both.map((one) => one.status).sort()).toEqual(["fulfilled", "rejected"]);
  });
});

describe("A new price", () => {
  const dearer = () => homeSpec({ pricing: { method: "bed_bath", baseCents: 15_000, includedBedrooms: 1, includedBathrooms: 1, perBedroomCents: 2000, perBathroomCents: 2500, perHalfBathCents: 1000, baseLaborMinutes: 120, perBedroomMinutes: 30, perBathroomMinutes: 30, perHalfBathMinutes: 15 } });

  it("starts on its day, comes from Services, is the Owner's, and leaves every earlier visit alone", async () => {
    const s = await shop();
    const planId = await clientsPlan(s, await client(s));
    const ref = `service:${planId}`;
    await settle(s.t);
    await republish(s.as, s.companyId, s.serviceKey, dearer());
    await settle(s.t);
    // The catalog changed. The plan's agreed price did not.
    expect((await jobsOf(s, ref)).map((job) => job.priceCents)).toEqual([14_000, 14_000, 14_000, 14_000]);
    const look = await s.as.query(api.servicePlans.newPrice, { companyId: s.companyId, planId, from: "2027-03-16" });
    expect(look).toMatchObject({ now: { visitCents: 14_000 }, next: { visitCents: 17_000 }, changes: true, visits: 2 });
    const change = (as: Shop["as"], visitCents = 17_000, agreed = "Dana said yes by email on March 1") => as.mutation(api.servicePlans.changePrice, { companyId: s.companyId, planId, expectedRevision: look.revision, from: "2027-03-16", visitCents, agreed });
    const manager = await addMember(s.t, s.as, s.companyId, "manager-1", "manager");
    expect(await refusal(change(manager))).toBeTruthy();
    // A number typed in the browser is never the price.
    expect(await refusal(change(s.as, 9_900))).toMatch(/price in Services changed/);
    expect(await refusal(change(s.as, 17_000, " "))).toMatch(/how the client agreed/);
    await change(s.as);
    for (let week = 1; week <= 4; week += 1) {
      vi.setSystemTime(Date.UTC(2027, 2, 1, 12) + week * 7 * DAY);
      await s.t.mutation(internal.servicePlans.bookAll, {});
    }
    expect((await jobsOf(s, ref)).map((job) => [job.planDate, job.priceCents])).toEqual([["2027-03-02", 14_000], ["2027-03-09", 14_000], ["2027-03-16", 17_000], ["2027-03-23", 17_000], ["2027-03-30", 17_000], ["2027-04-06", 17_000], ["2027-04-13", 17_000], ["2027-04-20", 17_000]]);
  });
});

describe("The switches", () => {
  it("stops booking and billing without losing a date, and carries on where it was", async () => {
    const s = await shop();
    const ref = `service:${await clientsPlan(s, await client(s))}`;
    await settle(s.t);
    const turn = (on: boolean) => s.as.mutation(api.recurringControls.set, { companyId: s.companyId, control: "book_visits", on, reason: "Checking something" });
    await turn(false);
    vi.setSystemTime(Date.UTC(2027, 2, 16, 12));
    await s.t.mutation(internal.servicePlans.bookAll, {});
    expect((await jobsOf(s, ref)).at(-1)!.planDate).toBe("2027-03-23");
    const before = await effects(s);
    await turn(true);
    await settle(s.t);
    // Turning it on does nothing by itself.
    expect(await effects(s)).toEqual(before);
    await s.t.mutation(internal.servicePlans.bookAll, {});
    expect((await jobsOf(s, ref)).map((job) => job.planDate)).toEqual(["2027-03-02", "2027-03-09", "2027-03-16", "2027-03-23", "2027-03-30", "2027-04-06", "2027-04-13"]);
  });
});
