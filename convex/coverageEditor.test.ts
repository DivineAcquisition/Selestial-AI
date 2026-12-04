/**
 * @vitest-environment edge-runtime
 */
import { describe, expect, it } from "vitest";

import { addMember, company, refusal, start } from "../tests/harness";
import { api } from "./_generated/api";
import { NOT_ALLOWED, NOT_FOUND } from "./lib/errors";
import { STALE } from "./settings";

const office = { id: "main-office", label: "Main office", address: "100 Congress Ave, Austin, TX", lat: 30.2672, lng: -97.7431, miles: 10 };

async function setup() {
  const t = start();
  const { as, companyId } = await company(t, "owner", "Elm Cleaning");
  const manager = await addMember(t, as, companyId, "manager", "manager");
  const officeStaff = await addMember(t, as, companyId, "office", "office");
  const place = async (postalCode: string, lat?: number, lng?: number) => {
    const customerId = await as.mutation(api.customers.create, { companyId, name: "Dana Whitfield", kind: "home" });
    return as.mutation(api.properties.create, { companyId, customerId, kind: "home", address: { line1: "12 Elm St", city: "Austin", region: "texas", postalCode, ...(lat !== undefined ? { lat, lng } : {}) } });
  };
  return { t, as, companyId, manager, officeStaff, place };
}

describe("coverage editor", () => {
  it("saves ZIPs, exclusions and circles together, refuses a stale tab, and keeps the list when business settings are saved", async () => {
    const s = await setup();
    const saved = await s.as.mutation(api.coverage.save, { companyId: s.companyId, expectedRevision: 0, serviceAreas: ["78701", "78702-1234", "78701"], excludedAreas: ["78758"], radii: [office] });
    expect(saved).toEqual({ revision: 1, changed: true });
    expect(await s.as.query(api.coverage.view, { companyId: s.companyId })).toMatchObject({ serviceAreas: ["78701", "78702"], excludedAreas: ["78758"], radii: [{ id: "main-office", miles: 10 }] });
    expect(await refusal(s.as.mutation(api.coverage.save, { companyId: s.companyId, expectedRevision: 0, serviceAreas: [], excludedAreas: [], radii: [] }))).toBe(STALE);
    // The business draft no longer carries the list; saving it keeps coverage as it is.
    await s.as.mutation(api.settings.saveBusiness, { companyId: s.companyId, expectedRevision: 1, name: "Elm Cleaning", timezone: "America/Chicago", hours: [], services: [] } as never);
    expect((await s.as.query(api.coverage.view, { companyId: s.companyId })).serviceAreas).toEqual(["78701", "78702"]);
  });

  it("refuses a ZIP in both lists, a circle without a real center, and anyone but the Owner", async () => {
    const s = await setup();
    expect(await refusal(s.as.mutation(api.coverage.save, { companyId: s.companyId, expectedRevision: 0, serviceAreas: ["78701"], excludedAreas: ["78701"], radii: [] }))).toMatch(/both served and excluded/);
    expect(await refusal(s.as.mutation(api.coverage.save, { companyId: s.companyId, expectedRevision: 0, serviceAreas: [], excludedAreas: [], radii: [{ ...office, lat: 200 }] }))).toMatch(/real map location/);
    expect(await refusal(s.as.mutation(api.coverage.save, { companyId: s.companyId, expectedRevision: 0, serviceAreas: [], excludedAreas: [], radii: [{ ...office, miles: 0 }] }))).toMatch(/from 0.5 to 150 miles/);
    for (const who of [s.manager, s.officeStaff]) expect(await refusal(who.mutation(api.coverage.save, { companyId: s.companyId, expectedRevision: 0, serviceAreas: [], excludedAreas: [], radii: [] }))).toBe(NOT_ALLOWED);
    const other = await company(s.t, "owner-b", "Beta Cleaning");
    expect(await refusal(other.as.query(api.coverage.view, { companyId: s.companyId }))).toBe(NOT_FOUND);
  });

  it("checks addresses by ZIP and by circle, and normalizes typed states", async () => {
    const s = await setup();
    await s.as.mutation(api.coverage.save, { companyId: s.companyId, expectedRevision: 0, serviceAreas: ["78701"], excludedAreas: [], radii: [office] });
    expect((await s.as.query(api.coverage.check, { companyId: s.companyId, postalCode: "78701" })).coverage).toMatchObject({ state: "in", by: "zip" });
    expect((await s.as.query(api.coverage.check, { companyId: s.companyId, postalCode: "78745", lat: 30.2072, lng: -97.7431 })).coverage).toMatchObject({ state: "in", by: "radius" });
    expect((await s.as.query(api.coverage.check, { companyId: s.companyId, postalCode: "78664", lat: 30.5083, lng: -97.6789 })).answer).toBe(false);
    expect((await s.as.query(api.coverage.check, { companyId: s.companyId, postalCode: "78745" })).coverage).toEqual({ state: "unknown", why: "needs_location" });
    const propertyId = await s.place("78701");
    expect((await s.as.query(api.properties.get, { companyId: s.companyId, propertyId })).address.region).toBe("TX");
  });
});

describe("approving an address outside coverage", () => {
  it("lets an Owner or Manager approve with a reason, refuses Office, records who and why, and lapses when the address changes", async () => {
    const s = await setup();
    await s.as.mutation(api.coverage.save, { companyId: s.companyId, expectedRevision: 0, serviceAreas: ["78701"], excludedAreas: [], radii: [] });
    const propertyId = await s.place("90210");
    expect((await s.officeStaff.query(api.coverage.forProperty, { companyId: s.companyId, propertyId })).answer).toBe(false);
    expect(await refusal(s.officeStaff.mutation(api.coverage.approveOutside, { companyId: s.companyId, propertyId, reason: "Regular client" }))).toBe(NOT_ALLOWED);
    expect(await refusal(s.manager.mutation(api.coverage.approveOutside, { companyId: s.companyId, propertyId, reason: " " }))).not.toBe("");
    await s.manager.mutation(api.coverage.approveOutside, { companyId: s.companyId, propertyId, reason: "Regular client, worth the drive" });
    const after = await s.officeStaff.query(api.coverage.forProperty, { companyId: s.companyId, propertyId });
    expect(after).toMatchObject({ answer: true, overridden: true, override: { role: "manager", reason: "Regular client, worth the drive" } });
    const events = await s.t.run(async (ctx) => (await ctx.db.query("events").collect()).filter((row) => row.type === "property.coverage_overridden"));
    expect(events).toHaveLength(1);
    // A different address is a different decision.
    await s.t.run(async (ctx) => {
      const property = await ctx.db.get(propertyId);
      await ctx.db.patch(propertyId, { address: { ...property!.address, line1: "99 Other Rd" } });
    });
    expect((await s.as.query(api.coverage.forProperty, { companyId: s.companyId, propertyId })).answer).toBe(false);
  });

  it("refuses to approve an address already inside coverage", async () => {
    const s = await setup();
    await s.as.mutation(api.coverage.save, { companyId: s.companyId, expectedRevision: 0, serviceAreas: ["78701"], excludedAreas: [], radii: [] });
    const propertyId = await s.place("78701");
    expect(await refusal(s.as.mutation(api.coverage.approveOutside, { companyId: s.companyId, propertyId, reason: "x" }))).toMatch(/already inside/);
  });

  it("does not let another company check or approve this company's property", async () => {
    const s = await setup();
    const propertyId = await s.place("90210");
    const other = await company(s.t, "owner-b", "Beta Cleaning");
    expect(await refusal(other.as.query(api.coverage.forProperty, { companyId: other.companyId, propertyId }))).toBe(NOT_FOUND);
    expect(await refusal(other.as.mutation(api.coverage.approveOutside, { companyId: other.companyId, propertyId, reason: "x" }))).toBe(NOT_FOUND);
  });
});
