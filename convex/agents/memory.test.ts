/**
 * @vitest-environment edge-runtime
 *
 * Agent memory's trust rules (agents/memory/store.ts): an agent's own conclusion is labelled as inference and
 * expires; an Owner's edit replaces the old memory instead of rewriting it; a restricted memory is read only for its
 * own record; another company's memory is never read; and rows written before these fields still read as before.
 */
import { describe, expect, it } from "vitest";

import { company, start } from "../../tests/harness";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { INFERRED_EXPIRES_DAYS, MEMORY_RULE, memoryLine, recentMemory, remember } from "./memory/store";

const DAY = 86_400_000;

describe("agent memory trust", () => {
  it("labels an agent's conclusion as inference that expires, and the Owner's words as confirmed", async () => {
    const t = start();
    const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const [inferred, confirmed] = await t.run(async (ctx) => {
      const a = await remember(ctx as unknown as MutationCtx, { companyId, scope: "entity", entityKey: "customers:1", agent: "customer-care", kind: "preference", text: "Seems to prefer mornings.", source: "agent" });
      const b = await remember(ctx as unknown as MutationCtx, { companyId, scope: "company", kind: "rule", text: "We never clean on Sundays.", source: "owner" });
      return [await ctx.db.get(a), await ctx.db.get(b)];
    });
    expect(inferred).toMatchObject({ verification: "inferred" });
    expect(inferred!.expiresAt! - inferred!.createdAt).toBe(INFERRED_EXPIRES_DAYS * DAY);
    expect(inferred!.reviewAt).toBeGreaterThan(inferred!.createdAt);
    expect(memoryLine(inferred!)).toContain("agent · inferred, not confirmed]");
    expect(confirmed).toMatchObject({ verification: "confirmed" });
    expect(confirmed!.expiresAt).toBeUndefined();
    expect(memoryLine(confirmed!)).toContain("owner · confirmed]");
    expect(MEMORY_RULE).toContain("Current records override anything remembered");

    // After it expires, agents no longer read it; the Owner's rule stays.
    const later = await t.run((ctx) => recentMemory(ctx, companyId, "customers:1", Date.now() + (INFERRED_EXPIRES_DAYS + 1) * DAY));
    expect(later.map((row) => row.text)).toEqual(["We never clean on Sundays."]);
  });

  it("still reads rows written before verification existed, labelled by who wrote them", async () => {
    const t = start();
    const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
    await t.run(async (ctx) => {
      const now = Date.now();
      await ctx.db.insert("agentMemories", { companyId, scope: "company", kind: "rule", text: "Old owner rule.", source: "owner", createdAt: now, updatedAt: now });
      await ctx.db.insert("agentMemories", { companyId, scope: "entity", entityKey: "jobs:1", agent: "dispatch", kind: "note", text: "Old agent note.", source: "agent", createdAt: now, updatedAt: now });
    });
    const rows = await t.run((ctx) => recentMemory(ctx, companyId, "jobs:1"));
    expect(rows.map(memoryLine)).toEqual(["[this record · note · agent · inferred, not confirmed] Old agent note.", "[company · rule · owner · confirmed] Old owner rule."]);
  });

  it("an Owner's edit replaces the memory: agents and the Owner see only the new words", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const memoryId = await t.run((ctx) => remember(ctx as unknown as MutationCtx, { companyId, scope: "company", agent: "sales", kind: "note", text: "Quotes go out within a day.", source: "agent" }));
    await as.mutation(api.agentRuntime.editMemory, { companyId, memoryId, text: "Quotes go out the same day." });
    const listed = await as.query(api.agentRuntime.memories, { companyId });
    expect(listed).toEqual([expect.objectContaining({ text: "Quotes go out the same day.", source: "owner", verification: "confirmed", expiresAt: null, expired: false })]);
    const old = await t.run((ctx) => ctx.db.get(memoryId));
    expect(old).toMatchObject({ text: "Quotes go out within a day.", supersededBy: listed[0]!.memoryId });
    const read = await t.run((ctx) => recentMemory(ctx, companyId, null));
    expect(read.map((row) => row.text)).toEqual(["Quotes go out the same day."]);
    // Deleting it deletes the words it replaced as well.
    await as.mutation(api.agentRuntime.deleteMemory, { companyId, memoryId: listed[0]!.memoryId });
    expect(await t.run((ctx) => ctx.db.query("agentMemories").collect())).toEqual([]);
  });

  it("reads a restricted memory only for its own record, and never another company's", async () => {
    const t = start();
    const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const other = await company(t, "owner-b", "Beta Cleaning");
    const ids = await t.run(async (ctx) => {
      const restricted = await remember(ctx as unknown as MutationCtx, { companyId, scope: "entity", entityKey: "applications:1", kind: "note", text: "Asked us to keep their health condition private.", source: "owner", sensitivity: "restricted" });
      const otherCompany = await remember(ctx as unknown as MutationCtx, { companyId: other.companyId, scope: "company", kind: "rule", text: "Beta's own rule.", source: "owner" });
      return [restricted, otherCompany] as Id<"agentMemories">[];
    });
    expect((await t.run((ctx) => recentMemory(ctx, companyId, "applications:1"))).map((row) => row.text)).toEqual(["Asked us to keep their health condition private."]);
    expect(await t.run((ctx) => recentMemory(ctx, companyId, "applications:2"))).toEqual([]);
    // Vector retrieval passes candidate ids; only this company's rows readable for this record come back.
    expect(await t.query(internal.agents.memory.embed.linesOf, { ids, companyId, entityKey: "applications:2" })).toEqual([]);
    expect(await t.query(internal.agents.memory.embed.linesOf, { ids, companyId, entityKey: "applications:1" })).toEqual(["[this record · note · owner · confirmed] Asked us to keep their health condition private."]);
  });
});
