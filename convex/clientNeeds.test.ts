/**
 * Who needs someone, for a company with a lot going on: the answer is right, always in the same order, and its lookups are asked
 * for together. One after another they took 2 to 3 seconds for a company with thousands of clients (December 30, 2026).
 *
 * @vitest-environment edge-runtime
 */
import { expect, it } from "vitest";

import { company, start } from "../tests/harness";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { needRows } from "./lib/clients/needs";
import { companyAttention } from "./lib/clients/signals";

const DAY = 86_400_000;
/** Taken before a function runs: Convex refuses timers inside one. */
const later = globalThis.setTimeout;

/** The database, counting how many times a function had to wait for an answer before it could ask for the next. */
function counted(db: QueryCtx["db"]) {
  const count = { reads: 0, waits: 0 };
  let asked: (() => void)[] = [];
  const turn = () =>
    new Promise<void>((go) => {
      count.reads++;
      asked.push(go);
      if (asked.length > 1) return;
      count.waits++;
      later(() => {
        const together = asked;
        asked = [];
        for (const next of together) next();
      }, 0);
    });
  type Call = (...args: unknown[]) => unknown;
  const wrap = (query: object): object =>
    new Proxy(query, {
      get(target, name) {
        const call = (target as Record<PropertyKey, unknown>)[name];
        if (typeof call !== "function") return call;
        if (["take", "first", "collect", "unique"].includes(String(name))) return async (...args: unknown[]) => turn().then(() => (call as Call).apply(target, args));
        return (...args: unknown[]) => wrap((call as Call).apply(target, args) as object);
      },
    });
  const watched = new Proxy(db, {
    get(target, name) {
      const call = (target as unknown as Record<PropertyKey, unknown>)[name];
      if (name === "get") return async (...args: unknown[]) => turn().then(() => (call as Call).apply(target, args));
      if (name === "query") return (...args: unknown[]) => wrap((call as Call).apply(target, args) as object);
      return call;
    },
  });
  return { count, db: watched };
}

it("asks for a busy company's records together, and answers in the same order every time", async () => {
  const t = start();
  const { companyId } = await company(t, "rae-owner", "Harbor Clean Co.");
  const now = Date.now();
  const [CLIENTS, VISITS, TASKS] = [90, 40, 30];
  const ids = await t.run(async (ctx: MutationCtx) => {
    const made: Id<"customers">[] = [];
    for (let i = 0; i < CLIENTS; i++) {
      const name = `Client ${i}`;
      const customerId = await ctx.db.insert("customers", { companyId, name, kind: "home", status: "active", createdAt: now });
      made.push(customerId);
      // The last twenty have nothing set up, all added at the same moment, as a list brought in is.
      const needsSetup = i >= VISITS + TASKS;
      for (const view of ["all", "residential"] as const) await ctx.db.insert("clientViews", { companyId, customerId, view, name, sortName: name.toLowerCase(), searchText: name, relationship: "active", needsSetup, createdAt: now, updatedAt: now });
    }
    for (let i = 0; i < VISITS; i++) {
      const propertyId = await ctx.db.insert("properties", { companyId, customerId: made[i], address: { line1: `${i} Birch Street`, city: "Evanston", region: "IL", postalCode: "60201" }, kind: "home", status: "active", createdAt: now });
      const startsAt = now + DAY + (VISITS - i) * 60_000;
      await ctx.db.insert("jobs", { companyId, customerId: made[i], propertyId, serviceType: "Standard clean", scope: "A full clean.", requiredSkills: [], startsAt, endsAt: startsAt + 3_600_000, status: "scheduled", createdAt: now });
    }
    for (let i = 0; i < TASKS; i++) await ctx.db.insert("tasks", { companyId, agent: "sales", title: "Call back", completionCondition: "They have been called.", status: "open", dueAt: now - DAY, about: { table: "customers", id: made[VISITS + i] }, createdAt: now });
    return made;
  });

  const seen = await t.run(async (ctx: MutationCtx) => {
    const row = (await ctx.db.get(companyId))!;
    const run = async <T,>(ask: (ctx: QueryCtx) => Promise<T>) => {
      const { count, db } = counted(ctx.db);
      return { answer: await ask({ ...ctx, db } as unknown as QueryCtx), ...count };
    };
    const brief = (rows: Awaited<ReturnType<typeof needRows>>) => rows.map((r) => ({ id: r.row.customerId, kind: r.need.kind }));
    const all = await run((c) => needRows(c, row, true, "all"));
    const again = await run((c) => needRows(c, row, true, "all"));
    const homes = await run((c) => needRows(c, row, true, "residential"));
    const attention = await run((c) => companyAttention(c, companyId));
    return { all: { ...all, answer: brief(all.answer) }, again: brief(again.answer), homes: brief(homes.answer), attention: { ...attention, answer: Object.fromEntries(Object.entries(attention.answer).map(([kind, set]) => [kind, set.size])) } };
  });

  // The nearest visit first, then the work whose day has passed, then those with nothing set up.
  expect(seen.all.answer).toHaveLength(CLIENTS);
  expect(seen.all.answer.slice(0, VISITS)).toEqual(ids.slice(0, VISITS).reverse().map((id) => ({ id, kind: "crew" })));
  expect(new Set(seen.all.answer.slice(VISITS, VISITS + TASKS).map((r) => r.kind))).toEqual(new Set(["person"]));
  expect(new Set(seen.all.answer.slice(VISITS + TASKS).map((r) => r.kind))).toEqual(new Set(["setup"]));
  expect(seen.again).toEqual(seen.all.answer);
  expect(seen.homes).toEqual(seen.all.answer);
  expect(seen.attention.answer).toEqual({ followup: TASKS, setup: CLIENTS - VISITS - TASKS, schedule: VISITS, issues: 0 });

  // Every visit and every client is looked up, but never one after another.
  expect(seen.all.reads).toBeGreaterThan(VISITS + CLIENTS);
  expect(seen.all.waits).toBeLessThanOrEqual(6);
  expect(seen.attention.waits).toBeLessThanOrEqual(12);
});
