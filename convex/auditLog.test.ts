/**
 * @vitest-environment edge-runtime
 *
 * The audit log is only worth something if nothing gets past it: every change a person makes leaves one line, whoever
 * wrote the feature, and what was refused or undone leaves none.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { addMember, company, refusal, start } from "../tests/harness";
import { api } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { AUDIT_AREAS, countsAsChange, placeOf, verbOf } from "./lib/audit/places";
import { asMemberOf } from "./lib/builders";
import * as customers from "./customers";

afterEach(() => vi.useRealTimers());

const all = { paginationOpts: { numItems: 100, cursor: null } };
async function team() {
  const t = start();
  const { as: owner, companyId } = await company(t, "owner_a", "Brightside");
  const dana = await addMember(t, owner, companyId, "dana", "office");
  const c = { companyId };
  const danaId = await t.run(async (ctx) => (await ctx.db.query("members").collect()).find((row) => row.userId === "dana")!._id);
  const lines = async (args: object = {}) => (await owner.query(api.auditLog.list, { ...c, ...all, ...args })).page;
  const count = () => t.run(async (ctx) => (await ctx.db.query("auditEntries").collect()).length);
  return { t, owner, dana, danaId, companyId, c, lines, count };
}

describe("every change leaves a line", () => {
  it("says who did it and what, in the words the activity uses", async () => {
    const s = await team();
    const customerId = await s.dana.mutation(api.customers.create, { ...s.c, name: "Pat Lee", kind: "home" } as never);
    await s.dana.mutation(api.customers.update, { ...s.c, customerId, name: "Pat Leigh" } as never);
    const mine = await s.lines({ memberId: s.danaId });
    expect(mine.slice(0, 2)).toMatchObject([
      { who: expect.any(String), via: "app", area: "Clients", what: "updated Pat Leigh" },
      { via: "app", area: "Clients", what: "added Pat Leigh as a customer" },
    ]);
    expect(new Set(mine.map((row) => row.who)).size).toBe(1);
  });

  it("has a line for one that recorded nothing itself, and never shows a function's name", async () => {
    const s = await team();
    const before = await s.count();
    // Setting a goal records no activity of its own.
    await s.owner.mutation(api.performance.resetView, s.c);
    expect(await s.count()).toBe(before + 1);
    const [line] = await s.lines();
    expect(line.area).toBe("Agents");
    expect(line.what).toBe("made a change");
    for (const row of await s.lines()) expect(row.what).not.toMatch(/[a-z]+:[a-z]|[a-z]_[a-z]/);
  });

  it("leaves nothing for a change that was refused, or for a press that changes nothing", async () => {
    const s = await team();
    const before = await s.count();
    expect(await refusal(s.dana.mutation(api.companies.update, { ...s.c, name: "Mine now" }))).toMatch(/Not allowed/);
    await s.dana.mutation(api.notifications.markAllRead, s.c);
    expect(await s.count()).toBe(before);
  });

  it("says when it was done through Company Chat, once", async () => {
    const s = await team();
    const before = await s.count();
    await s.t.run(async (ctx) => {
      const [member, company] = [(await ctx.db.get(s.danaId))!, (await ctx.db.get(s.companyId))!];
      const meta = { getFunctionMetadata: async () => ({ name: "chatRuns:tool", componentPath: "", type: "mutation", visibility: "internal" }) };
      await asMemberOf(customers.create)!({ ...ctx, meta } as never, { member: member as Doc<"members">, company: company as Doc<"companies"> }, { name: "Rae Kim", kind: "home" });
    });
    expect(await s.count()).toBe(before + 1);
    expect((await s.lines())[0]).toMatchObject({ via: "chat", area: "Clients", what: "added Rae Kim as a customer" });
  });
});

describe("finding one", () => {
  it("by person, part of the business and date, together", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.UTC(2027, 0, 4, 15));
    const s = await team();
    await s.dana.mutation(api.customers.create, { ...s.c, name: "Early", kind: "home" } as never);
    vi.setSystemTime(Date.UTC(2027, 0, 9, 15));
    const day = Date.UTC(2027, 0, 9);
    await s.dana.mutation(api.customers.create, { ...s.c, name: "Late", kind: "home" } as never);
    await s.owner.mutation(api.customers.create, { ...s.c, name: "Owner's", kind: "home" } as never);
    expect((await s.lines({ memberId: s.danaId, area: "clients", from: day })).map((row) => row.what)).toEqual(["added Late as a customer"]);
    expect(await s.lines({ area: "clients", from: day })).toHaveLength(2);
    expect((await s.lines({ memberId: s.danaId, to: day })).some((row) => row.what.includes("Early"))).toBe(true);
    expect(await s.lines({ memberId: s.danaId, area: "money" })).toEqual([]);
  });

  it("keeps someone who left, by name", async () => {
    const s = await team();
    await s.dana.mutation(api.customers.create, { ...s.c, name: "Pat Lee", kind: "home" } as never);
    await s.owner.mutation(api.members.remove, { ...s.c, memberId: s.danaId });
    const about = await s.owner.query(api.auditLog.people, s.c);
    expect(about.people.find((row) => row.id === s.danaId)?.left).toBe(true);
    expect(await s.lines({ memberId: s.danaId })).not.toEqual([]);
  });

  it("is the Owner's alone, one company at a time, and says when a copy was taken", async () => {
    const s = await team();
    for (const ask of [s.dana.query(api.auditLog.list, { ...s.c, ...all }), s.dana.query(api.auditLog.people, s.c)]) expect(await refusal(ask)).toMatch(/Not allowed/);
    const other = await company(s.t, "owner_b", "Other");
    const theirs = await other.as.query(api.auditLog.list, { companyId: other.companyId, ...all });
    const ours = new Set((await s.lines()).map((row) => row.id));
    expect(theirs.page.some((row) => ours.has(row.id))).toBe(false);
    await s.owner.mutation(api.auditLog.noteDownload, { ...s.c, rows: 12 });
    expect((await s.lines())[0].what).toBe("downloaded the audit log");
  });
});

/** Every file with a change a member can make, by the builder it uses. */
function files(): string[] {
  const dir = join(process.cwd(), "convex");
  return readdirSync(dir)
    .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts") && /^export const \w+ = (?:company|manager|owner|books|workflow)Mutation\(/m.test(readFileSync(join(dir, file), "utf8")))
    .map((file) => file.slice(0, -3));
}

it("gives every file that changes something a place in the business", () => {
  const found = files();
  expect(found.length).toBeGreaterThan(100);
  expect(found.filter((file) => countsAsChange(`${file}:x`) && placeOf(file) === null)).toEqual([]);
  expect(new Set(found.map(placeOf).filter(Boolean)).size).toBeGreaterThan(AUDIT_AREAS.length - 3);
  expect([verbOf("services:publish"), verbOf("customers:create"), verbOf("clients:updateNotes")]).toEqual(["approved", "added", "changed"]);
});

it("is written in one place and never changed", () => {
  const dir = join(process.cwd(), "convex");
  const all = readdirSync(dir, { recursive: true }).map(String).filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts") && !file.includes("_generated"));
  const writers = all.filter((file) => readFileSync(join(dir, file), "utf8").includes('insert("auditEntries"'));
  expect(writers).toEqual([join("lib", "audit", "record.ts")]);
});
