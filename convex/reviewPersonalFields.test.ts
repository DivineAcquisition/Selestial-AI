/**
 * @vitest-environment edge-runtime
 *
 * Platform review (P2-100, P2-101): personal fields added for Field Operations (a property's geocoded address and
 * coordinates, a visit's access words from the customer, the company's safety phone and guidance) go with company
 * deletion and customer erasure like the fields beside them (convex/lib/trust/companyDeletion.ts, erase.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dispatchTestEnv } from "../tests/dispatchHarness";
import { company, seedVisit, staffWith, start, type T } from "../tests/harness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

const DESTROYER = { subject: "user_destroyer", email: "destroyer@selestial.example", name: "Dee Stroyer", emailVerified: true, fva: [1, 1] };

const FULL_ADDRESS = "12 Elm St, Austin, TX 78701";
const GATE_CODE = "Side gate code 4412, key in the blue planter";
const SAFETY_PHONE = "+15125550199";

let undo = () => {};
beforeEach(() => {
  undo = dispatchTestEnv();
});
afterEach(() => {
  undo();
});

/** A visit whose property was geocoded (and once missed) and whose customer sent how to get in: the new fields. */
async function withNewFields(t: T, propertyId: Id<"properties">, jobId: Id<"jobs">, companyId?: Id<"companies">) {
  await t.run(async (ctx) => {
    await ctx.db.patch(propertyId, {
      geo: { lat: 30.2672, lng: -97.7431, source: "census", forAddress: FULL_ADDRESS, matched: "12 ELM ST, AUSTIN, TX, 78701", at: 1 },
      geoMiss: { forAddress: FULL_ADDRESS, at: 1, why: "no_match" },
    });
    await ctx.db.patch(jobId, { customerAccess: { text: GATE_CODE, at: 1 } });
    if (companyId) {
      await ctx.db.patch(companyId, { fieldOps: { safetyPhone: SAFETY_PHONE, emergencyGuidance: "Call Maria Lopez on her cell first", customerPrep: "Put Biscuit the dog in the yard" } });
    }
  });
}

describe("Company deletion removes the Field Operations personal fields", () => {
  // P2-100. Before the repair: properties.geo and geoMiss (the full address and its coordinates), jobs.customerAccess (the
  // customer's own words on how to get in) and the companies row's fieldOps (safety phone and guidance) survived a
  // completed deletion: the anonymize lists and COMPANY_TOMBSTONE_CLEARS had not been extended.
  it("a completed company deletion leaves no address, coordinates, access words or safety phone behind", { timeout: 30_000 }, async () => {
    const t = start();
    const a = await company(t, "owner-a", "Alpha Cleaning");
    const visit = await seedVisit(a.as, a.companyId);
    await withNewFields(t, visit.propertyId, visit.jobId, a.companyId);

    const { reference } = await a.as.mutation(api.dataRights.requestCompanyDeletion, { companyId: a.companyId });
    const requestId = await t.run(async (ctx) => (await ctx.db.query("trustRequests").withIndex("by_reference", (q) => q.eq("reference", reference)).unique())!._id);
    await staffWith(t, DESTROYER, ["records.destroy"]);
    const { deletionId } = await t.withIdentity(DESTROYER).mutation(api.companyDeletion.start, { requestId, confirmName: "Alpha Cleaning" });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    const after = await t.run(async (ctx) => ({
      deletion: await ctx.db.get(deletionId),
      property: await ctx.db.get(visit.propertyId),
      job: await ctx.db.get(visit.jobId),
      company: await ctx.db.get(a.companyId),
    }));
    // The run itself finished, and the older fields beside the new ones were removed: the setup is sound.
    expect(after.deletion!.status).toBe("completed");
    expect(JSON.stringify(after.property!.address)).not.toContain("Elm");
    expect(after.company!.businessSettings).toBeUndefined();

    const missed: string[] = [];
    if (after.property?.geo !== undefined) missed.push("properties.geo");
    if (after.property?.geoMiss !== undefined) missed.push("properties.geoMiss");
    if (after.job?.customerAccess !== undefined) missed.push("jobs.customerAccess");
    if (after.company?.fieldOps !== undefined) missed.push("companies.fieldOps");
    expect(missed).toEqual([]);
  });
});

describe("Customer erasure removes the Field Operations personal fields", () => {
  // P2-101. Before the repair: erasing a customer replaced the address and cleared instructions, but kept the geocoded
  // address with its coordinates and the access words they sent, while the record said they were removed.
  it("erasing a customer removes the geocoded address, its coordinates and the access words they sent", async () => {
    const t = start();
    const a = await company(t, "owner-a", "Alpha Cleaning");
    const visit = await seedVisit(a.as, a.companyId);
    await withNewFields(t, visit.propertyId, visit.jobId);
    await a.as.mutation(api.jobs.cancel, { companyId: a.companyId, jobId: visit.jobId, reason: "Moved away" });

    await a.as.mutation(api.dataRights.eraseCustomer, { companyId: a.companyId, customerId: visit.customerId, confirm: "ERASE" });

    const after = await t.run(async (ctx) => ({ property: await ctx.db.get(visit.propertyId), job: await ctx.db.get(visit.jobId) }));
    // The older fields were erased: the erasure ran.
    expect(after.property!.address.line1).toBe("Erased address");
    expect(after.job!.instructions).toBeUndefined();

    const left: string[] = [];
    if (after.property?.geo !== undefined) left.push(`properties.geo (${after.property.geo.forAddress} at ${after.property.geo.lat},${after.property.geo.lng})`);
    if (after.property?.geoMiss !== undefined) left.push(`properties.geoMiss (${after.property.geoMiss.forAddress})`);
    if (after.job?.customerAccess !== undefined) left.push(`jobs.customerAccess (${after.job.customerAccess.text})`);
    expect(left).toEqual([]);
  });
});
