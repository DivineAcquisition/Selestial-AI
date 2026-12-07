/**
 * Platform review (P1-015, P2-117, P2-118, P2-119, P3-107, P3-108, P3-109, P3-110): the Jobber integration and Field
 * Operations. Stand-in Jobber and mock providers only: nothing reaches the network, and every name, address and id
 * here is made up.
 *
 * @vitest-environment edge-runtime
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { accepted, dispatchTestEnv, setup } from "../tests/dispatchHarness";
import { dispatchJob, JOB_START, NOW, readyMessaging, start, type T } from "../tests/harness";
import { addr, at, CLIENTS, connect, DAY, deliver, ENV, fakeJobber, json, onOperate, page, records, settle, synced } from "../tests/jobberFake";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { setConnectorFetchForTests } from "./connectors";
import { setSchemaFetchForTests } from "./jobberSchema";
import { setJobberSyncFetchForTests } from "./jobberSync";

type Owner = Awaited<ReturnType<typeof synced>>;
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

function jobberEnv() {
  let t: T = undefined as unknown as T;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    for (const [name, value] of Object.entries({ ...ENV, EMAIL_PROVIDER: "mock" })) vi.stubEnv(name, value);
    t = start();
  });
  afterEach(() => {
    setConnectorFetchForTests(null);
    setJobberSyncFetchForTests(null);
    setSchemaFetchForTests(null);
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });
  return () => t;
}

const avery = async (t: T, companyId: Id<"companies">) => (await t.run((ctx) => ctx.db.query("customers").collect())).find((c) => c.companyId === companyId && c.name === "Avery Test")!;

describe("erasing a client that came from Jobber", () => {
  const T = jobberEnv();

  // P1-015. Before the repair: the Jobber record kept its link to the erased client, so the next webhook or sync
  // wrote Jobber's name, email, phone and address back onto the erased client.
  it("keeps an erased client erased when Jobber reports a change to that client", async () => {
    const t = T();
    const fake = fakeJobber();
    const owner = await synced(t);
    const customer = await avery(t, owner.companyId);
    expect(customer.email).toBe("avery@example.test");
    await owner.as.mutation(api.dataRights.eraseCustomer, { companyId: owner.companyId, customerId: customer._id, confirm: "ERASE" });
    const erased = (await t.run((ctx) => ctx.db.get(customer._id)))!;
    expect({ name: erased.name, email: erased.email, phone: erased.phone }).toEqual({ name: "Erased customer", email: undefined, phone: undefined });

    fake.one.C1 = { ...CLIENTS[0], updatedAt: at(0) };
    expect((await deliver(t, { topic: "CLIENT_UPDATE", accountId: fake.accountId, itemId: "C1", occurredAt: at(0) })).status).toBe(200);
    await settle(t);

    const after = (await t.run((ctx) => ctx.db.get(customer._id)))!;
    expect({ name: after.name, email: after.email, phone: after.phone }).toEqual({ name: "Erased customer", email: undefined, phone: undefined });
  });

  // P2-117. Before the repair: erasing a client blanked HighLevel's copies but never Selestial's copy of the Jobber
  // client and its properties.
  it("removes the erased client's details from the records kept from Jobber", async () => {
    const t = T();
    fakeJobber();
    const owner = await synced(t);
    const customer = await avery(t, owner.companyId);
    await owner.as.mutation(api.dataRights.eraseCustomer, { companyId: owner.companyId, customerId: customer._id, confirm: "ERASE" });

    const hers = (await records(t)).filter((r) => (r.kind === "client" && r.jobberId === "C1") || (r.kind === "property" && r.parent.clientId === "C1"));
    expect(hers.length).toBeGreaterThan(0);
    const text = JSON.stringify(hers);
    for (const detail of ["avery@example.test", "512-555-0101", "Avery", "1 Sample St", "2 Demo Rd"]) expect(text, detail).not.toContain(detail);
  });
});

describe("keeping the records when Jobber is disconnected", () => {
  const T = jobberEnv();

  // P3-107. Before the repair: each pass of "keep" re-read the same first 200 records, found them already detached
  // and stopped, so records after the 200th were never kept.
  it("marks every record as a snapshot when the Owner keeps them, however many there are", async () => {
    const t = T();
    fakeJobber();
    const owner = await synced(t);
    await t.run(async (ctx) => {
      const any = (await ctx.db.query("jobberRecords").first())!;
      for (let i = 0; i < 250; i += 1) {
        await ctx.db.insert("jobberRecords", { companyId: owner.companyId, connectionId: any.connectionId, accountId: any.accountId, kind: "visit", jobberId: `VX${i}`, parent: { clientId: "C1", propertyId: "P1", jobId: "J1" }, startsAt: NOW + (i + 1) * DAY, endsAt: NOW + (i + 1) * DAY + 2 * 60 * 60 * 1000, fetchedAt: NOW });
      }
    });

    await owner.as.mutation(api.jobberSync.disconnect, { companyId: owner.companyId, records: "keep" });
    await settle(t);

    const kept = await records(t);
    expect(kept.length).toBeGreaterThan(250);
    expect(kept.filter((r) => !r.detachedAt).length).toBe(0);
  });
});

describe("quote follow-ups after adding quotes later", () => {
  const T = jobberEnv();

  const canEmail = async (t: T, companyId: Id<"companies">) => {
    await readyMessaging(t, companyId);
    await t.run(async (ctx) => {
      const profile = (await ctx.db.query("complianceProfiles").collect()).find((p) => p.companyId === companyId)!;
      await ctx.db.patch(profile._id, { messaging: { ...profile.messaging, emailFromAddress: "hello@example.test" } });
    });
  };
  const emailsAllowed = async (t: T, owner: Owner) => {
    const customer = await avery(t, owner.companyId);
    await owner.as.mutation(api.consent.record, { companyId: owner.companyId, recipient: { kind: "customer", id: customer._id }, channel: "email", category: "operational", status: "granted", source: "web_form", evidence: "Asked for updates by email." });
  };

  // P2-118. Before the repair: the quote follow-up cutoff was the end of the first import of any type, so turning
  // quotes on later prepared follow-ups from every old quote.
  it("starts no follow-up from quotes brought over when the Owner adds quotes to the sync", async () => {
    const t = T();
    vi.setSystemTime(NOW - 30 * DAY);
    fakeJobber();
    const owner = await onOperate(t, "owner", "Alpha");
    expect(await connect(t, owner.as, owner.companyId)).toContain("result=connected");
    await owner.as.mutation(api.jobberSync.start, { companyId: owner.companyId, kinds: ["job"], agents: ["dispatch", "sales"] });
    await settle(t);

    vi.setSystemTime(NOW);
    await canEmail(t, owner.companyId);
    await emailsAllowed(t, owner);
    await owner.as.mutation(api.permissions.set, { companyId: owner.companyId, action: "sales.jobber_quote_follow_up", level: "propose" });
    expect(await owner.as.mutation(api.jobberSync.updateSetup, { companyId: owner.companyId, kinds: ["job", "quote"], agents: ["dispatch", "sales"] })).toEqual({ added: ["quote"] });
    await settle(t);
    await t.mutation(internal.jobberFindings.refresh, { companyId: owner.companyId });
    await settle(t);

    // Q1 was made 20 days ago, before the Owner asked for quotes, and is brought over now.
    expect(await records(t, "quote")).toHaveLength(1);
    const prepared = await t.run((ctx) => ctx.db.query("jobberActions").collect());
    expect(prepared.map((a) => `${a.kind} ${a.status}`)).toEqual([]);
  });
});

describe("a client's properties in Jobber", () => {
  const T = jobberEnv();

  /** A Jobber that honours `first:` on a client's properties, as Jobber's connections do. */
  function jobberWithProperties(count: number) {
    fakeJobber();
    const handler = async (url: string, init?: RequestInit) => {
      if (url === "https://api.getjobber.com/api/oauth/token") return json({ access_token: "access-1", refresh_token: "refresh-1", expires_in: 3600 });
      const { query } = JSON.parse(typeof init?.body === "string" ? init.body : "{}") as { query: string };
      const op = /^(?:query|mutation) (\w+)/.exec(query.trim())?.[1] ?? "";
      if (op === "SelestialAccountIdentity" || op === "SelestialAccount") return json({ data: { account: { id: "account-1", name: "Test Cleaning Co" } } });
      if (op === "SelestialSchema") return json({ data: { __schema: { queryType: { name: "Query" }, mutationType: null, types: [] } } });
      if (op === "SelestialDisconnect") return json({ data: { appDisconnect: { userErrors: [] } } });
      if (op === "SelestialSyncClient") {
        const first = Number(/clientProperties\(first: (\d+)/.exec(query)?.[1] ?? count);
        const nodes = Array.from({ length: count }, (_, i) => ({ id: `PX${i}`, address: addr(`${i + 1} Unit Ave`, "78701") }));
        const shown = nodes.slice(0, first);
        return json({ data: { clients: page([{ ...CLIENTS[0], clientProperties: { nodes: shown, pageInfo: { hasNextPage: shown.length < count, endCursor: shown.length < count ? `p${shown.length}` : null } } }]) } });
      }
      const sync = /^SelestialSync(\w+)$/.exec(op)?.[1]?.toLowerCase();
      if (sync) return json({ data: { [`${sync}s`]: page([]) } });
      return json({ error: "not faked" }, 404);
    };
    setConnectorFetchForTests(handler);
    setJobberSyncFetchForTests(handler);
    setSchemaFetchForTests(handler);
  }

  // P3-108. Before the repair: the client query read only the first 50 properties with no paging, and dropped the
  // rest without a warning.
  it("brings over every property of a client with more than 50", async () => {
    const t = T();
    jobberWithProperties(60);
    const owner = await onOperate(t, "owner", "Alpha");
    expect(await connect(t, owner.as, owner.companyId)).toContain("result=connected");
    await owner.as.mutation(api.jobberSync.start, { companyId: owner.companyId });
    await settle(t);

    expect(await records(t, "client")).toHaveLength(1);
    expect((await records(t, "property")).length).toBe(60);
  });
});

describe("the customer's visit link", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
    process.env.EMAIL_PROVIDER = "mock";
  });
  afterEach(() => {
    undo();
    delete process.env.EMAIL_PROVIDER;
  });

  // P3-110. Before the repair: feedback through the visit link was accepted before the visit was done, although the
  // page offers it only afterwards.
  it("takes no feedback through the visit link before the visit has happened", async () => {
    const s = await setup();
    const { jobId } = await accepted(s);
    const { url } = await s.as.mutation(api.fieldOps.shareVisitLink, { companyId: s.companyId, jobId });
    const token = url.split("/").pop()!;
    const page = (await s.t.query(api.retentionCare.view, { token })) as { visit?: { status: string; canGiveFeedback: boolean } } | null;
    expect(JSON.stringify(page)).toContain('"canGiveFeedback":false');

    const answer = await s.t.mutation(api.retentionCare.submitFeedback, { token, rating: 1, comment: "Terrible", clientKey: "visit-key-123" });
    expect(answer.ok).toBe(false);
    const stored = await s.t.run((ctx) => ctx.db.query("retentionFeedback").collect());
    expect(stored).toHaveLength(0);
  });
});

describe("pending time corrections on the Live Jobs day", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
    process.env.EMAIL_PROVIDER = "mock";
  });
  afterEach(() => {
    undo();
    delete process.env.EMAIL_PROVIDER;
  });

  // P3-109. Before the repair: Live Jobs read the company's 200 oldest pending corrections and then filtered by job,
  // so a visit's own request could disappear.
  it("shows a visit's pending correction however many older ones wait elsewhere", async () => {
    const s = await setup();
    const { jobId, jobToken, assignmentId } = await accepted(s);
    const elsewhere = await dispatchJob(s.as, s.companyId, s.place, { startsAt: JOB_START - 10 * DAY_MS, endsAt: JOB_START - 10 * DAY_MS + 2 * HOUR_MS });
    await s.t.run(async (ctx) => {
      // Lena's place on the earlier visit, where 200 requests still wait for the office.
      const { _id, _creationTime, ...place } = (await ctx.db.get(assignmentId))!;
      void _id;
      void _creationTime;
      const earlier = await ctx.db.insert("assignments", { ...place, jobId: elsewhere });
      for (let i = 0; i < 200; i += 1) {
        await ctx.db.insert("timeCorrections", { companyId: s.companyId, jobId: elsewhere, assignmentId: earlier, cleanerId: s.cleaners.Lena, kind: "work", requested: { startedAt: JOB_START - 10 * DAY_MS, endedAt: JOB_START - 10 * DAY_MS + HOUR_MS }, reason: "Older request", status: "pending", via: "link", requestedAt: JOB_START - 9 * DAY_MS + i });
      }
    });

    vi.setSystemTime(JOB_START + 5 * MINUTE_MS);
    await s.t.mutation(api.links.checkInJob, { token: jobToken });
    vi.setSystemTime(JOB_START + 60 * MINUTE_MS);
    await s.t.mutation(api.links.checkOutJob, { token: jobToken });
    const page = await s.t.query(api.links.job, { token: jobToken, asOf: Date.now() });
    const first = page.detail!.time!.entries.find((e) => e.kind === "work")!;
    await s.t.mutation(api.links.requestTimeCorrection, { token: jobToken, entryId: first.id, kind: "work", startedAt: JOB_START, endedAt: JOB_START + 60 * MINUTE_MS, reason: "I arrived on time but checked in late" });

    // The request was recorded on this visit.
    const mine = await s.t.run(async (ctx) => (await ctx.db.query("timeCorrections").collect()).filter((c) => c.jobId === jobId && c.status === "pending"));
    expect(mine).toHaveLength(1);

    const live = await s.as.query(api.fieldOps.day, { companyId: s.companyId, from: JOB_START - 12 * HOUR_MS, to: JOB_START + 12 * HOUR_MS });
    const visit = live.visits.find((v) => (v as unknown as { jobId?: string }).jobId === jobId)!;
    expect(visit).toBeDefined();
    const drawer = await s.as.query(api.fieldOps.visit, { companyId: s.companyId, jobId });
    const lena = drawer.progress.time!.find((m) => m.name === "Lena")!;
    expect({ counted: visit.field.time.correctionsPending, attention: visit.field.attention.some((a) => a.code === "time_correction"), inDrawer: lena.corrections.map((c) => c.id) }).toEqual({ counted: 1, attention: true, inDrawer: [mine[0]._id] });
  }, 60_000);
});

describe("deciding a cleaner's time correction in Live Jobs", () => {
  // P2-119. Before the repair: the drawer's Decline sent no note, and declining without one is refused, so the button
  // always failed.
  it("sends a reason with every Decline, since a decline without one is refused", () => {
    const source = readFileSync(join(process.cwd(), "src/components/app/screens/dispatch/live/drawer.tsx"), "utf8");
    const from = source.indexOf("useMutation(api.fieldTime.decide)");
    expect(from).toBeGreaterThan(-1);
    const to = source.indexOf("useMutation(api.fieldOps.retryReview)", from);
    const section = source.slice(from, to === -1 ? undefined : to);
    const calls = section.match(/\bdecide\(\{[^}]*\}\)/g) ?? [];
    const declines = calls.filter((call) => !/approve:\s*true/.test(call));
    expect(declines.length).toBeGreaterThan(0);
    for (const call of declines) expect(call).toMatch(/\bnote\b/);
  });
});
