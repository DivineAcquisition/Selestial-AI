/** @vitest-environment edge-runtime */
/**
 * Emptying a retired demo run leaves nothing behind (convex/lib/presenter/purgePlan.ts): every company-owned table is
 * emptied by companyId, removed with its parent row, or explained in LEFT_IN_PLACE.
 */
import { describe, expect, it } from "vitest";

import schema from "./schema";
import { CHILD_TABLES, COMPANY_TABLES } from "./presenter";
import { LEFT_IN_PLACE, uncoveredTables, type SchemaTable } from "./lib/presenter/purgePlan";
import { start } from "../tests/harness";
import { demoBackendForEachTest, resetAs } from "../tests/presenterHarness";

demoBackendForEachTest();

describe("purge plan", () => {
  it("covers every company-owned table", () => {
    expect(uncoveredTables(schema.tables as unknown as Record<string, SchemaTable>, COMPANY_TABLES, CHILD_TABLES)).toEqual([]);
  });

  it("removes a portal link's codes and a connection's sealed secrets with their parents", () => {
    expect(CHILD_TABLES.portalLinks?.map((row) => row.table)).toContain("portalCodes");
    expect(Object.values(CHILD_TABLES).flat().map((row) => row.table)).toEqual(expect.arrayContaining(["portalCodes", "quoSecrets", "migrationRows", "migrationFiles"]));
  });

  it("explains every table it leaves in place, and none of them is emptied another way", () => {
    for (const [table, reason] of Object.entries(LEFT_IN_PLACE)) {
      expect(reason.length, table).toBeGreaterThan(20);
      expect(COMPANY_TABLES, table).not.toContain(table);
    }
  });
});

describe("a reset leaves no orphan", () => {
  it("removes the retired run's portal codes along with its portal links", async () => {
    const t = start();
    const first = await resetAs(t);
    const codeId = await t.run(async (ctx) => {
      const cleaner = (await ctx.db.query("cleaners").collect()).find((row) => row.companyId === first.companyId)!;
      const now = Date.now();
      const linkId = await ctx.db.insert("portalLinks", { companyId: first.companyId, publicId: "presenter-purge-test", holder: "cleaner", cleanerId: cleaner._id, purpose: "portal", allowed: [], expiresAt: now + 86_400_000, issuedAt: now, issuedBy: { kind: "system" } });
      return ctx.db.insert("portalCodes", { companyId: first.companyId, linkId, codeHash: "x", channel: "sms", expiresAt: now + 600_000, attempts: 0, createdAt: now });
    });
    await resetAs(t);
    await t.run(async (ctx) => {
      expect(await ctx.db.get(first.companyId)).toBeNull();
      expect(await ctx.db.get(codeId)).toBeNull();
      expect((await ctx.db.query("portalCodes").collect()).filter((row) => row.companyId === first.companyId)).toEqual([]);
    });
  });
});
