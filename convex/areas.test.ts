/**
 * Functional areas (convex/lib/areas.ts) and handing the company to someone else (convex/members.ts).
 *
 * @vitest-environment edge-runtime
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { company, person, refusal, start } from "../tests/harness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { AREA_MODULES } from "./lib/areas";

const COMPANY_BUILDERS = /\b(companyQuery|companyMutation|managerQuery|managerMutation|ownerQuery|ownerMutation)\b/;

describe("every module outside Operations declares its area once", () => {
  const dir = join(process.cwd(), "convex");
  const modules = readdirSync(dir).filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"));

  it("takes its company builders from areaBuilders with the area the catalog names", () => {
    for (const [name, area] of Object.entries(AREA_MODULES)) {
      const source = readFileSync(join(dir, `${name}.ts`), "utf8");
      const direct = source.match(/import \{([^}]*)\} from "\.\/lib\/builders";/)?.[1] ?? "";
      expect(COMPANY_BUILDERS.test(direct), `${name} imports company builders directly`).toBe(false);
      expect(source, name).toContain(`= areaBuilders("${area}");`);
    }
  });

  it("no other module claims an area, so a new one has to be added to the catalog", () => {
    for (const file of modules) {
      const name = file.replace(/\.ts$/, "");
      if (name in AREA_MODULES) continue;
      expect(readFileSync(join(dir, file), "utf8").includes("areaBuilders("), `${name} uses areaBuilders but is not in AREA_MODULES`).toBe(false);
    }
  });
});

async function teamWithManager() {
  const t = start();
  const { as: owner, companyId } = await company(t, "owner_a", "Bright Homes");
  const managerId = await t.run((ctx) => ctx.db.insert("members", { companyId, userId: "manager_a", userIssuer: "https://clerk.selestial.test", email: "manager_a@example.com", name: "Mia", role: "manager", status: "active", createdAt: Date.now() }));
  const manager = t.withIdentity(person("manager_a"));
  return { t, owner, companyId, managerId, manager };
}

describe("functional areas", () => {
  it("change nothing until the Owner sets them, then refuse areas left out on the very next call", async () => {
    const { owner, companyId, managerId, manager } = await teamWithManager();
    // Recruiting (applications) and Operations (jobs) both open.
    await manager.query(api.applications.list, { companyId });
    await manager.query(api.jobs.list, { companyId, from: 0, to: Date.now() });
    await owner.mutation(api.members.setAreas, { companyId, memberId: managerId, areas: ["operations"] });
    expect(await refusal(manager.query(api.applications.list, { companyId }))).toMatch(/doesn't include Recruiting/);
    await manager.query(api.jobs.list, { companyId, from: 0, to: Date.now() });
    // The Owner is never limited, and putting the member back restores every area.
    await owner.query(api.applications.list, { companyId });
    await owner.mutation(api.members.setAreas, { companyId, memberId: managerId, areas: null });
    await manager.query(api.applications.list, { companyId });
  });

  it("only the Owner sets them, never for the Owner, and never to nothing", async () => {
    const { t, owner, companyId, managerId, manager } = await teamWithManager();
    expect(await refusal(manager.mutation(api.members.setAreas, { companyId, memberId: managerId, areas: ["finance"] }))).toMatch(/not allowed/i);
    const ownerId = (await t.run((ctx) => ctx.db.query("members").collect())).find((row) => row.role === "owner")!._id;
    expect(await refusal(owner.mutation(api.members.setAreas, { companyId, memberId: ownerId, areas: ["finance"] }))).toMatch(/every area/);
    expect(await refusal(owner.mutation(api.members.setAreas, { companyId, memberId: managerId, areas: [] }))).toMatch(/at least one/);
    const events = await t.run((ctx) => ctx.db.query("events").collect());
    expect(events.some((row) => row.type === "member.areas_changed")).toBe(false);
  });
});

describe("handing the company to someone else", () => {
  it("is offered by the Owner and accepted by the Manager, swapping the two roles in one step, with a record", async () => {
    const { t, owner, companyId, managerId, manager } = await teamWithManager();
    await owner.mutation(api.members.offerOwnership, { companyId, memberId: managerId });
    // Nothing changes until the Manager accepts.
    expect(await refusal(manager.mutation(api.members.setAreas, { companyId, memberId: managerId, areas: null }))).toMatch(/not allowed/i);
    await manager.mutation(api.members.acceptOwnership, { companyId });
    const rows = await t.run((ctx) => ctx.db.query("members").collect());
    expect(rows.find((row) => row.userId === "manager_a")?.role).toBe("owner");
    expect(rows.find((row) => row.userId === "owner_a")?.role).toBe("manager");
    const types = (await t.run((ctx) => ctx.db.query("events").collect())).map((row) => row.type);
    expect(types).toEqual(expect.arrayContaining(["member.ownership_offered", "member.ownership_transferred"]));
    expect(await refusal(owner.mutation(api.members.offerOwnership, { companyId, memberId: managerId as Id<"members"> }))).toMatch(/not allowed/i);
  });

  it("needs a sign-in from the last ten minutes on both sides, and can't be accepted by anyone else or after it expires", async () => {
    const { t, owner, companyId, managerId } = await teamWithManager();
    const staleOwner = t.withIdentity(person("owner_a", { fva: [45, -1] }));
    expect(await refusal(staleOwner.mutation(api.members.offerOwnership, { companyId, memberId: managerId }))).toMatch(/confirm it's you/);
    await owner.mutation(api.members.offerOwnership, { companyId, memberId: managerId });
    await t.run(async (ctx) => {
      await ctx.db.insert("members", { companyId, userId: "office_a", userIssuer: "https://clerk.selestial.test", email: "office_a@example.com", name: "Ola", role: "office", status: "active", createdAt: Date.now() });
    });
    expect(await refusal(t.withIdentity(person("office_a")).mutation(api.members.acceptOwnership, { companyId }))).toMatch(/no offer/);
    expect(await refusal(t.withIdentity(person("manager_a", { fva: [45, -1] })).mutation(api.members.acceptOwnership, { companyId }))).toMatch(/confirm it's you/);
    await t.run(async (ctx) => {
      const row = await ctx.db.get(companyId);
      await ctx.db.patch(companyId, { ownershipOffer: { ...row!.ownershipOffer!, expiresAt: Date.now() - 1 } });
    });
    expect(await refusal(t.withIdentity(person("manager_a")).mutation(api.members.acceptOwnership, { companyId }))).toMatch(/expired/);
  });
});
