/**
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dispatchTestEnv } from "../tests/dispatchHarness";
import { company, NOW, start, type T } from "../tests/harness";
import { connectAndActivate, fakeHighLevel, highLevelEnv, hlEvent, signed } from "../tests/highlevelHarness";
import { at, connect, DAY, ENV, fakeJobber, INVOICES, onOperate, records, settle, synced } from "../tests/jobberFake";
import { flush, qualitySetup } from "../tests/qualityHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { setConnectorFetchForTests } from "./connectors";
import { HighLevelError, mockHighLevel } from "./lib/highlevel/client";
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

describe("Reliability: reading HighLevel", () => {
  const MINUTE = 60_000;
  let undoDispatch: () => void;
  let env: Awaited<ReturnType<typeof highLevelEnv>>;
  beforeEach(async () => {
    undoDispatch = dispatchTestEnv();
    env = await highLevelEnv();
  });
  afterEach(() => {
    env.undo();
    undoDispatch();
  });

  type Setup = Awaited<ReturnType<typeof qualitySetup>>;
  const post = async (s: Setup, body: string) => (await s.t.fetch("/webhooks/highlevel", await signed(env.pair, body))).status;
  const hlConnection = (s: Setup) => s.t.run(async (ctx) => (await ctx.db.query("highlevelConnections").first())!);
  const hlMessages = (s: Setup) => s.t.run(async (ctx) => (await ctx.db.query("highlevelMessages").collect()).map((row) => row.messageId));
  async function syncs(s: Setup, rounds: number, minutes = 10) {
    for (let round = 0; round < rounds; round += 1) {
      vi.setSystemTime(Date.now() + minutes * MINUTE);
      await s.t.mutation(internal.highlevelSync.sweep, {});
      await flush(s.t);
    }
  }

  for (const kind of ["unavailable", "unauthorized"] as const) {
    it(`keeps reading a company's messages when HighLevel will not give one call's transcription (${kind})`, async () => {
      const s = await qualitySetup();
      const fake = fakeHighLevel();
      await connectAndActivate(s, { agents: ["sales"] });
      expect(await post(s, hlEvent({ messageType: "CALL", messageTypeString: "TYPE_CALL", from: "+15125550171", callDuration: 180, callStatus: "completed", messageId: "HL-CALL", body: "", webhookId: "wh-call" }))).toBe(200);
      await flush(s.t);
      // Everything else about the account works; this one address answers with an error every time.
      const read = mockHighLevel.api!.transcription;
      mockHighLevel.api!.transcription = async (location, id) => {
        if (id === "HL-CALL") throw new HighLevelError(kind, "HighLevel answered 400 to /conversations/locations/transcription.");
        return read(location, id);
      };
      // More texts than one sync reads, that no webhook brought.
      fake.pageSize = 2;
      const from = Date.now();
      for (let i = 0; i < 24; i += 1) fake.messages.push({ id: `HL-T${i}`, kind: "sms", direction: "incoming", body: `Text ${i}`, contactId: `CT-${i}`, occurredAt: from + (i + 1) * MINUTE, from: `+1512555${String(6000 + i)}`, to: "+15125550199" });
      await syncs(s, 8);
      expect((await hlConnection(s)).status).toBe("connected");
      expect((await hlMessages(s)).filter((id) => id.startsWith("HL-T"))).toHaveLength(24);
      // The call is not looked for forever: after the last look it is kept without its words.
      await syncs(s, 6, 6 * 60);
      expect(await s.t.run(async (ctx) => (await ctx.db.query("highlevelMessages").collect()).find((row) => row.messageId === "HL-CALL")!.transcript)).toBe("unavailable");
    });
  }

  it("finishes the 30-day history after an outage longer than its own tries", async () => {
    const s = await qualitySetup();
    const fake = fakeHighLevel();
    fake.pageSize = 2;
    const now = Date.now();
    for (let i = 0; i < 24; i += 1) fake.messages.push({ id: `HL-H${i}`, kind: "sms", direction: "incoming", body: `Old ${i}`, contactId: `CT-${i}`, occurredAt: now - 20 * DAY + i * MINUTE, from: `+1512555${String(7000 + i)}`, to: "+15125550199" });
    await connectAndActivate(s, { history: "30_days", agents: ["sales"] });
    expect((await hlConnection(s)).history).toMatchObject({ state: "running" });
    // HighLevel is down for three hours.
    fake.down = true;
    for (let i = 0; i < 18; i += 1) {
      vi.advanceTimersByTime(10 * MINUTE);
      await s.t.mutation(internal.highlevelSync.sweep, {});
      await flush(s.t);
    }
    expect((await hlConnection(s)).history).toMatchObject({ state: "failed" });
    fake.down = false;
    for (let i = 0; i < 20; i += 1) {
      vi.advanceTimersByTime(10 * MINUTE);
      await s.t.mutation(internal.highlevelSync.sweep, {});
      await flush(s.t);
    }
    expect((await hlConnection(s)).status).toBe("connected");
    expect({ state: (await hlConnection(s)).history!.state, read: (await hlMessages(s)).length }).toEqual({ state: "done", read: 24 });
  });
});

describe("Reliability: Google work", () => {
  let t: T;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    t = start();
  });
  afterEach(() => vi.useRealTimers());

  it("starts a small company's Google work within minutes while another has hundreds of jobs waiting", async () => {
    const busy = await company(t, "owner-busy", "Busy Cleaning");
    const small = await company(t, "owner-small", "Small Cleaning");
    const queue = (companyId: Id<"companies">, key: string, at: number) => t.run((ctx) => ctx.db.insert("googleJobs", { companyId, kind: "travel_refresh", key, status: "queued", payload: "{}", attempts: 0, nextAt: at, createdAt: at, updatedAt: at }));
    for (let i = 0; i < 600; i += 1) await queue(busy.companyId, `busy-${i}`, NOW - HOUR + i);
    const mine = await queue(small.companyId, "small", NOW - 1000);
    let minutes = 0;
    while (minutes < 40 && (await t.run((ctx) => ctx.db.get(mine)))!.status === "queued") {
      vi.setSystemTime(Date.now() + 60_000);
      await t.mutation(internal.googleWork.tick, {});
      minutes += 1;
    }
    expect(minutes).toBeLessThanOrEqual(5);
    // The busy company is not slowed down for it: it still starts its share every minute.
    expect(await t.run(async (ctx) => (await ctx.db.query("googleJobs").collect()).filter((job) => job.companyId === busy.companyId && job.status === "running").length)).toBeGreaterThanOrEqual(25 * (minutes - 1));
  });

  it("puts a new interview on the company's calendar however many interviews it has held before", async () => {
    const { companyId } = await company(t, "owner", "Alpha");
    const ids = await t.run(async (ctx) => {
      const member = (await ctx.db.query("members").first())!;
      const connectionId = await ctx.db.insert("googleConnections", { companyId, feature: "calendar", googleSub: "g1", email: "o@alpha.test", status: "connected", grantedScopes: [], connectedBy: member._id, connectedAt: NOW } as never);
      await ctx.db.insert("googleResources", { companyId, connectionId, kind: "calendar_sync", externalId: "work@alpha.test", label: "Work", access: "verified", addedBy: member._id, createdAt: NOW } as never);
      const needId = await ctx.db.insert("hiringNeeds", { companyId, title: "Cleaner", titleAliases: [], responsibilities: "", location: "", coverageAreas: [], requiredAvailability: "", requiredSkills: [], serviceTypes: [], engagement: "contractor", openings: 1, questions: [], criteria: [], status: "open", createdBy: member._id, createdAt: NOW } as never);
      const applicantId = await ctx.db.insert("applicants", { companyId, name: "Lee Chen", createdAt: NOW });
      const made: Id<"interviews">[] = [];
      for (let i = 0; i <= 500; i += 1) {
        const applicationId = await ctx.db.insert("applications", { companyId, applicantId, needId, source: "manual", appliedAt: NOW, stage: "interview", contact: { status: "direct", evidence: [] }, facts: [], followUpsSent: 0, createdAt: NOW });
        const startsAt = i === 500 ? NOW + DAY : NOW - 200 * DAY + i * HOUR;
        made.push(await ctx.db.insert("interviews", { companyId, applicationId, status: i === 500 ? "confirmed" : "completed", startsAt, endsAt: startsAt + HOUR, interviewerId: member._id, reschedules: 0, createdAt: NOW }));
      }
      return made;
    });
    const plan = (await t.query(internal.googleCalendar.plan, { companyId }))!;
    expect(plan.desired.map((row) => row.subjectId)).toEqual([ids[500]]);
  });
});
