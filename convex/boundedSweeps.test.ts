/**
 * The scheduled sweeps that used to read a whole table in one step now read a page at a time and schedule the next
 * page, so they reach every row however many there are (section 34). These cross a page boundary on purpose.
 */
import { describe, expect, it } from "vitest";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { company, start, type T } from "../tests/harness";

type Status = Doc<"mailboxConnections">["status"];

async function owner(t: T, companyId: Id<"companies">) {
  return t.run(async (ctx) => (await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", companyId)).first())!._id);
}

async function connections(t: T, companyId: Id<"companies">, createdBy: Id<"members">, count: number, status: Status, purposes: Doc<"mailboxConnections">["purposes"]) {
  return t.run(async (ctx) => {
    const ids: Id<"mailboxConnections">[] = [];
    for (let i = 0; i < count; i += 1) {
      ids.push(await ctx.db.insert("mailboxConnections", { companyId, provider: "mock", address: `inbox-${status}-${i}@example.com`, sources: [], processFrom: Date.now(), status, failures: 0, purposes, createdBy, createdAt: Date.now() }));
    }
    return ids;
  });
}

const scheduled = (t: T, name: string) =>
  t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((row) => row.name === name && row.state.kind === "pending"));

describe("paged sweeps", { timeout: 30_000 }, () => {
  it("the hiring inbox sweep reaches every readable inbox across pages, connected then in error, and never a closed one", async () => {
    const t = start();
    const { companyId } = await company(t, "owner-sweep", "Paged Sweep Cleaning");
    const by = await owner(t, companyId);
    const connected = await connections(t, companyId, by, 201, "connected", ["hiring"]);
    const failing = await connections(t, companyId, by, 2, "error", ["hiring"]);
    const closed = [...(await connections(t, companyId, by, 1, "disconnected", ["hiring"])), ...(await connections(t, companyId, by, 1, "expired", ["hiring"]))];

    expect(await t.mutation(internal.recruiterInbox.sweep, {})).toBe(200);
    let next = await scheduled(t, "recruiterInbox:sweep");
    expect(next).toHaveLength(1);
    expect(next[0].args[0]).toMatchObject({ status: "connected" });
    expect(next[0].args[0].cursor).toEqual(expect.any(String));

    expect(await t.mutation(internal.recruiterInbox.sweep, next[0].args[0])).toBe(1);
    next = (await scheduled(t, "recruiterInbox:sweep")).filter((row) => row.args[0].status === "error");
    expect(next).toHaveLength(1);
    expect(next[0].args[0].cursor).toBeUndefined();

    expect(await t.mutation(internal.recruiterInbox.sweep, next[0].args[0])).toBe(2);
    const synced = (await scheduled(t, "recruiterInbox:sync")).map((row) => row.args[0].connectionId as string);
    expect(new Set(synced)).toEqual(new Set([...connected, ...failing]));
    expect(synced).toHaveLength(203);
    for (const id of closed) expect(synced).not.toContain(id);
  });

  it("the outreach inbox sweep reads only connected inboxes and carries on past a full page", async () => {
    const t = start();
    const { companyId } = await company(t, "owner-outreach", "Outreach Sweep Cleaning");
    const by = await owner(t, companyId);
    await connections(t, companyId, by, 200, "connected", ["outreach"]);
    await connections(t, companyId, by, 1, "connected", ["outreach"]);
    // Prospector is not working for this company, so nothing starts, but every page is still read.
    expect(await t.mutation(internal.prospectorInbox.sweep, {})).toBe(0);
    const next = await scheduled(t, "prospectorInbox:sweep");
    expect(next).toHaveLength(1);
    expect(await t.mutation(internal.prospectorInbox.sweep, next[0].args[0])).toBe(0);
    expect((await scheduled(t, "prospectorInbox:sweep")).filter((row) => row._id !== next[0]._id)).toHaveLength(0);
  });

  it("the hourly notices sweep pages through companies, and every page judges the same moment", async () => {
    const t = start();
    const { companyId } = await company(t, "owner-hourly", "Hourly Sweep Cleaning");
    // Fifty more companies, copied from the first, so the sweep needs a second page.
    await t.run(async (ctx) => {
      const doc: Partial<Doc<"companies">> = { ...(await ctx.db.get(companyId))! };
      delete doc._id;
      delete doc._creationTime;
      for (let i = 0; i < 50; i += 1) await ctx.db.insert("companies", { ...(doc as Omit<Doc<"companies">, "_id" | "_creationTime">), name: `${doc.name} ${i}` });
    });
    const at = Date.UTC(2026, 11, 16, 3, 0, 0);
    await t.mutation(internal.notifications.hourly, { at });
    const next = await scheduled(t, "notifications:hourly");
    expect(next).toHaveLength(1);
    expect(next[0].args[0]).toMatchObject({ at, cursor: expect.any(String) });
    await t.mutation(internal.notifications.hourly, next[0].args[0]);
    expect((await scheduled(t, "notifications:hourly")).filter((row) => row._id !== next[0]._id)).toHaveLength(0);
  });
});
