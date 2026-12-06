/**
 * The Owner's "require two-step verification for the team" rule (convex/teamSecurity.ts), enforced on every
 * company read and write in convex/lib/access.ts requireMember.
 *
 * @vitest-environment edge-runtime
 */
import { describe, expect, it } from "vitest";

import { company, person, refusal, start } from "../tests/harness";
import { api } from "./_generated/api";
import { TWO_STEP_REQUIRED } from "./lib/access";

const NO_SECOND_FACTOR = [2, -1];

async function teamOfTwo() {
  const t = start();
  const { as: owner, companyId } = await company(t, "owner_1", "Sparkle Co");
  // An Office member who joined without two-step.
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { companyId, userId: "office_1", userIssuer: "https://clerk.selestial.test", email: "office_1@example.com", name: "Office", role: "office", status: "active", createdAt: Date.now() });
  });
  const office = (fva: number[] | undefined) => t.withIdentity(person("office_1", { fva }));
  return { t, owner, companyId, office };
}

describe("requiring two-step verification for the team", () => {
  it("is off for every company until the Owner turns it on, and changes nothing for them", async () => {
    const { owner, companyId, office } = await teamOfTwo();
    expect(await owner.query(api.teamSecurity.settings, { companyId })).toMatchObject({ requireTwoStep: false });
    expect(await office(NO_SECOND_FACTOR).query(api.companies.get, { companyId })).toMatchObject({ name: "Sparkle Co" });
    expect(await office(undefined).query(api.members.list, { companyId })).toHaveLength(2);
  });

  it("can only be turned on by an Owner who already uses two-step", async () => {
    const { t, companyId } = await teamOfTwo();
    const ownerWithout = t.withIdentity(person("owner_1", { fva: NO_SECOND_FACTOR }));
    expect(await refusal(ownerWithout.mutation(api.teamSecurity.setRequireTwoStep, { companyId, required: true }))).toMatch(/your own account first/);
    expect(await refusal(t.withIdentity(person("office_1")).mutation(api.teamSecurity.setRequireTwoStep, { companyId, required: true }))).toMatch(/not allowed|not found/i);
  });

  it("once on, stops a member without two-step on their next read or write, and lets them back once they have it", async () => {
    const { t, owner, companyId, office } = await teamOfTwo();
    await owner.mutation(api.teamSecurity.setRequireTwoStep, { companyId, required: true });
    expect(await refusal(office(NO_SECOND_FACTOR).query(api.companies.get, { companyId }))).toBe(TWO_STEP_REQUIRED);
    expect(await refusal(office(undefined).query(api.members.list, { companyId }))).toBe(TWO_STEP_REQUIRED);
    // Their own screens can still say why.
    expect(await office(NO_SECOND_FACTOR).query(api.teamSecurity.mine, { companyId })).toEqual({ requireTwoStep: true, satisfied: false });
    expect(await office([2, 30]).query(api.companies.get, { companyId })).toMatchObject({ name: "Sparkle Co" });
    // Recorded, with who changed it.
    const events = await t.run((ctx) => ctx.db.query("events").collect());
    expect(events.some((row) => row.type === "security.two_step_required")).toBe(true);
  });

  it("tells an outsider nothing about another company's rule", async () => {
    const { t, owner, companyId } = await teamOfTwo();
    await owner.mutation(api.teamSecurity.setRequireTwoStep, { companyId, required: true });
    expect(await t.withIdentity(person("stranger", { fva: NO_SECOND_FACTOR })).query(api.teamSecurity.mine, { companyId })).toBeNull();
    expect(await refusal(t.withIdentity(person("stranger", { fva: NO_SECOND_FACTOR })).query(api.companies.get, { companyId }))).toMatch(/not found/i);
  });

  it("can be turned off again by the Owner", async () => {
    const { owner, companyId, office } = await teamOfTwo();
    await owner.mutation(api.teamSecurity.setRequireTwoStep, { companyId, required: true });
    await owner.mutation(api.teamSecurity.setRequireTwoStep, { companyId, required: false });
    expect(await office(NO_SECOND_FACTOR).query(api.companies.get, { companyId })).toMatchObject({ name: "Sparkle Co" });
  });
});
