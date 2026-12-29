/**
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { NOW, start, type T } from "../tests/harness";
import { at, connect, DAY, ENV, fakeJobber, INVOICES, onOperate, records, settle, synced } from "../tests/jobberFake";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { setConnectorFetchForTests } from "./connectors";
import { setSchemaFetchForTests } from "./jobberSchema";
import { setJobberSyncFetchForTests } from "./jobberSync";

vi.setConfig({ testTimeout: 90_000 });

const HOUR = 60 * 60 * 1000;

describe("Reliability: keeping Jobber in sync", () => {
  let t: T;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    for (const [name, value] of Object.entries(ENV)) vi.stubEnv(name, value);
    t = start();
  });
  afterEach(() => {
    setConnectorFetchForTests(null);
    setJobberSyncFetchForTests(null);
    setSchemaFetchForTests(null);
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  const connection = () => t.run(async (ctx) => (await ctx.db.query("connectorConnections").order("desc").first())!);
  /** The scheduled job as a deployment runs it, some hours later. */
  async function hoursLater(hours: number) {
    vi.setSystemTime(Date.now() + hours * HOUR);
    await t.mutation(internal.jobberSync.sweep, {});
    await settle(t);
  }

  it("never calls the account in sync while a record type's first import stopped part way, and finishes it by itself", async () => {
    const old = { ...INVOICES[0], id: "I-old", invoiceNumber: 1, invoiceStatus: "paid", issuedDate: at(-200 * DAY), dueDate: at(-190 * DAY), createdAt: at(-200 * DAY), updatedAt: at(-190 * DAY) };
    INVOICES.push(old as (typeof INVOICES)[number]);
    try {
      const fake = fakeJobber();
      fake.broken.add("invoice");
      fake.broken.add("user");
      const { as, companyId } = await synced(t);
      expect(await records(t, "invoice")).toHaveLength(0);
      expect((await as.query(api.jobberSync.status, { companyId })).health).toBe("partially_synced");
      // Jobber answers again. The next check that runs by itself brings over what the first import left out, back to 12 months.
      fake.broken.clear();
      await hoursLater(7);
      expect((await records(t, "invoice")).map((row) => row.jobberId).sort()).toEqual(["I-old", "I1"]);
      expect((await records(t, "user")).map((row) => row.jobberId)).toEqual(["U1"]);
      expect((await as.query(api.jobberSync.status, { companyId })).health).toBe("connected");
      // Later checks are the short ones again.
      await hoursLater(7);
      const last = await t.run(async (ctx) => (await ctx.db.query("jobberSyncRuns").order("desc").first())!);
      expect(Date.now() - last.since).toBeLessThan(31 * DAY);
    } finally {
      INVOICES.splice(INVOICES.indexOf(old as (typeof INVOICES)[number]), 1);
    }
  });

  it("carries on with a first import Jobber's sign-in cut off, once the Owner connects again", async () => {
    fakeJobber();
    const owner = await onOperate(t, "owner", "Alpha");
    await connect(t, owner.as, owner.companyId);
    await owner.as.mutation(api.jobberSync.start, { companyId: owner.companyId });
    // Jobber refuses the sign-in before anything was read.
    await t.mutation(internal.jobberAccess.release, { connectionId: (await connection())._id, holder: "worker", ended: true });
    await settle(t);
    expect(await records(t)).toHaveLength(0);
    expect((await owner.as.query(api.jobberSync.status, { companyId: owner.companyId })).health).toBe("reconnect_required");
    expect(await connect(t, owner.as, owner.companyId)).toContain("result=connected");
    await hoursLater(7);
    const status = await owner.as.query(api.jobberSync.status, { companyId: owner.companyId });
    expect({ health: status.health, visits: (await records(t, "visit")).length }).toEqual({ health: "connected", visits: 4 });
  });

  it("brings over what changed in Jobber while it was disconnected for longer than a usual check looks back", async () => {
    const fake = fakeJobber();
    const { as, companyId } = await synced(t);
    void fake;
    await t.mutation(internal.jobberAccess.release, { connectionId: (await connection())._id, holder: "worker", ended: true });
    await settle(t);
    // Paid in Jobber a week after the connection ended; the Owner connects again seven weeks later.
    const paid = { ...INVOICES[0], id: "I-gap", invoiceNumber: 9, invoiceStatus: "paid", issuedDate: at(7 * DAY), createdAt: at(7 * DAY), updatedAt: at(7 * DAY) };
    INVOICES.push(paid as (typeof INVOICES)[number]);
    try {
      vi.setSystemTime(NOW + 56 * DAY);
      expect(await connect(t, as, companyId)).toContain("result=connected");
      await hoursLater(7);
      expect((await records(t, "invoice")).map((row) => row.jobberId).sort()).toEqual(["I-gap", "I1"]);
    } finally {
      INVOICES.splice(INVOICES.indexOf(paid as (typeof INVOICES)[number]), 1);
    }
  });

  it("checks every connected account, however many companies connected a system before it", async () => {
    fakeJobber();
    const { companyId } = await synced(t);
    const mine = await connection();
    await t.run(async (ctx) => {
      const { _id, _creationTime, sync, jobberAccountId, ...row } = mine;
      void [_creationTime, sync, jobberAccountId];
      // Five hundred companies that connected Housecall Pro earlier: this one's connection was made after theirs.
      await ctx.db.delete(_id);
      for (let i = 0; i < 500; i += 1) await ctx.db.insert("connectorConnections", { ...row, companyId, system: "housecall_pro", status: "connected" });
      const again = await ctx.db.insert("connectorConnections", { ...row, sync, jobberAccountId });
      for (const credential of await ctx.db.query("connectorCredentials").collect()) await ctx.db.patch(credential._id, { connectionId: again as Id<"connectorConnections"> });
    });
    const before = (await connection()).sync!.lastSyncAt!;
    vi.setSystemTime(Date.now() + 7 * HOUR);
    await t.mutation(internal.jobberSync.sweep, {});
    for (let i = 0; i < 6; i += 1) {
      vi.advanceTimersByTime(1);
      await t.finishInProgressScheduledFunctions();
    }
    const runs = await t.run(async (ctx) => (await ctx.db.query("jobberSyncRuns").collect()).filter((run) => run.kind === "reconcile"));
    expect({ runs: runs.length, before: before > 0 }).toEqual({ runs: 1, before: true });
  });
});
