/**
 * Changing a recurring plan: what was shown is what happens, to exactly the visits shown, once (docs/recurring/02-changes.md).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { client, clientsPlan, jobsOf, recurringEnv, settle, shop, type Shop } from "../tests/recurringHarness";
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
    await s.as.mutation(api.servicePlans.end, { companyId: s.companyId, planId: plan._id, expectedRevision: plan.revision, from: "2027-04-27", shown: shown.visits.map((visit) => visit.jobId), reason: "Moving away" });
    for (let day = 1; day <= 70; day += 1) {
      vi.setSystemTime(Date.UTC(2027, 2, 1, 12) + day * DAY);
      await s.t.mutation(internal.servicePlans.bookAll, {});
    }
    const days = (await jobsOf(s, ref)).filter((job) => job.status === "scheduled").map((job) => job.planDate);
    expect(days).toEqual(["2027-03-02", "2027-03-09", "2027-03-16", "2027-03-23", "2027-03-30", "2027-04-06", "2027-04-13", "2027-04-20"]);
    expect((await service(s, ref))!.state).toBe("ended");
  });
});
