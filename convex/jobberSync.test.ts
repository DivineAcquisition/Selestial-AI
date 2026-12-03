/**
 * @vitest-environment edge-runtime
 *
 * Keeping Jobber in sync, against a stand-in Jobber: nothing reaches the network, and every name, address and
 * id here is made up. These are mocked tests; checking against a live Jobber testing account is separate
 * (docs/integrations/jobber/phase-2.md).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, dispatchCleaner, dispatchJob, dispatchPlace, JOB_END, JOB_START, NOW, refusal, start, type T } from "../tests/harness";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { setConnectorFetchForTests } from "./connectors";
import { setSchemaFetchForTests } from "./jobberSchema";
import { setJobberSyncFetchForTests } from "./jobberSync";
import { assess } from "./lib/dispatch/eligibility";
import { cleanerFacts, jobFacts, jobHistory } from "./lib/dispatch/facts";
import { signatureOf } from "./lib/jobber/webhook";

const KEY = btoa(String.fromCharCode(...new Uint8Array(32).map((_, i) => i + 11)));
const SECRET = "jobber-secret-not-real";
const ENV = { JOBBER_CLIENT_ID: "jobber-client-test", JOBBER_CLIENT_SECRET: SECRET, MAILBOX_TOKEN_KEY: KEY, CONVEX_SITE_URL: "https://deployment.convex.site.test", APP_ORIGIN: "https://app.selestial.test" };
const DAY = 24 * 60 * 60 * 1000;
const at = (offset: number) => new Date(NOW + offset).toISOString();
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const page = (nodes: unknown[], next: string | null = null) => ({ nodes, pageInfo: { hasNextPage: next !== null, endCursor: next } });
const addr = (line1: string, postalCode: string) => ({ street1: line1, street2: null, city: "Austin", province: "TX", postalCode });

const USERS = [{ id: "U1", name: { full: "Sam Crew" }, email: { raw: "sam@example.test" }, phone: { raw: null } }];
const CLIENTS = [
  { id: "C1", firstName: "Avery", lastName: "Test", companyName: null, isCompany: false, isLead: false, isArchived: false, createdAt: at(-90 * DAY), updatedAt: at(-DAY), emails: [{ address: "avery@example.test", primary: true }], phones: [{ number: "512-555-0101", primary: true }], billingAddress: null, clientProperties: { nodes: [{ id: "P1", address: addr("1 Sample St", "78701") }, { id: "P2", address: addr("2 Demo Rd", "78702") }] } },
  { id: "C2", firstName: "", lastName: "", companyName: "Example Offices LLC", isCompany: true, isLead: true, isArchived: false, createdAt: at(-10 * DAY), updatedAt: at(-DAY), emails: [], phones: [], billingAddress: null, clientProperties: { nodes: [] } },
];
const QUOTES = [{ id: "Q1", quoteNumber: 12, title: "Deep clean", quoteStatus: "awaiting_response", createdAt: at(-20 * DAY), updatedAt: at(-20 * DAY), client: { id: "C1" }, property: { id: "P1" }, amounts: { total: 240 } }];
const JOBS = [{ id: "J1", jobNumber: 7, title: "Biweekly clean", jobStatus: "active", jobType: "RECURRING", startAt: at(-60 * DAY), endAt: null, completedAt: null, createdAt: at(-60 * DAY), updatedAt: at(-DAY), client: { id: "C1" }, property: { id: "P1" }, quote: null, total: 150 }];
const visit = (id: string, offset: number | null, updatedAt = at(-DAY)) => ({ id, title: "Biweekly clean", startAt: offset === null ? null : at(offset), endAt: offset === null ? null : at(offset + 2 * 60 * 60 * 1000), allDay: false, completedAt: null, visitStatus: offset === null ? "unscheduled" : "upcoming", createdAt: at(-60 * DAY), updatedAt, job: { id: "J1" }, client: { id: "C1" }, property: { id: "P1" }, assignedUsers: { nodes: offset === 2 * DAY ? [{ id: "U1" }] : [] } });
const VISITS = [visit("V1", 2 * DAY), visit("V2", 16 * DAY), visit("V3", 30 * DAY), visit("V4", null)];
const INVOICES = [{ id: "I1", invoiceNumber: 3, subject: "March", invoiceStatus: "awaiting_payment", issuedDate: at(-5 * DAY), dueDate: at(10 * DAY), createdAt: at(-5 * DAY), updatedAt: at(-5 * DAY), client: { id: "C1" }, amounts: { total: 120.5, invoiceBalance: 120.5 } }];
const REQUESTS = [{ id: "R1", title: "Move-out clean", requestStatus: "new", createdAt: at(-3 * DAY), updatedAt: at(-3 * DAY), client: { id: "C2" }, property: null }];

type Call = { url: string; body: string; auth: string | null };
type Fake = {
  calls: Call[];
  accountId: string;
  /** Answers for one record by id (webhook reads). */
  one: Record<string, unknown>;
  /** Record types whose list fails with a GraphQL error and no data. */
  broken: Set<string>;
  /** Record types answered THROTTLED once before working. */
  throttleOnce: Set<string>;
  tokenDelay: boolean;
};

function fakeJobber(): Fake {
  const fake: Fake = { calls: [], accountId: "account-1", one: {}, broken: new Set(), throttleOnce: new Set(), tokenDelay: false };
  let issued = 0;
  const handler = async (url: string, init?: RequestInit) => {
    const body = typeof init?.body === "string" ? init.body : "";
    fake.calls.push({ url, body, auth: new Headers(init?.headers).get("Authorization") });
    if (url === "https://api.getjobber.com/api/oauth/token") {
      if (fake.tokenDelay) for (let i = 0; i < 20; i += 1) await Promise.resolve();
      issued += 1;
      return json({ access_token: `access-${issued}`, refresh_token: `refresh-${issued}`, expires_in: 3600 });
    }
    const { query, variables } = JSON.parse(body) as { query: string; variables: Record<string, unknown> };
    const op = /^(?:query|mutation) (\w+)/.exec(query.trim())?.[1] ?? "";
    if (op === "SelestialAccountIdentity" || op === "SelestialAccount") return json({ data: { account: { id: fake.accountId, name: "Test Cleaning Co" } } });
    if (op === "SelestialClients" || op === "SelestialVisits") return json({ data: { clients: page([]), visits: page([]) } });
    if (op === "SelestialDisconnect") return json({ data: { appDisconnect: { userErrors: [] } } });
    if (op === "SelestialSchema") return json({ data: { __schema: { queryType: { name: "Query" }, mutationType: null, types: [] } } });
    const sync = /^SelestialSync(\w+)$/.exec(op)?.[1]?.toLowerCase();
    if (sync) {
      if (fake.broken.has(sync)) return json({ data: null, errors: [{ message: `Field '${sync}s' doesn't exist on type 'Query'` }] });
      if (fake.throttleOnce.delete(sync)) return json({ errors: [{ message: "Throttled", extensions: { code: "THROTTLED" } }], extensions: { cost: { requestedQueryCost: 300, throttleStatus: { currentlyAvailable: 100, restoreRate: 500 } } } });
      const data: Record<string, unknown> = {
        user: { users: page(USERS) },
        // Two pages: the cursor is kept between them.
        client: { clients: variables.after === "c1" ? page([CLIENTS[1]]) : page([CLIENTS[0]], "c1") },
        request: { requests: page(REQUESTS) },
        quote: { quotes: page(QUOTES) },
        job: { jobs: page(JOBS) },
        visit: { visits: page(VISITS) },
        invoice: { invoices: page(INVOICES) },
      };
      return json({ data: data[sync] });
    }
    const one = /^SelestialOne(\w+)$/.exec(op)?.[1]?.toLowerCase();
    if (one) return json({ data: { [one]: fake.one[String(variables.id)] ?? null } });
    return json({ error: "not faked" }, 404);
  };
  setConnectorFetchForTests(handler);
  setJobberSyncFetchForTests(handler);
  setSchemaFetchForTests(handler);
  return fake;
}

async function settle(t: T) {
  await t.finishAllScheduledFunctions(vi.runAllTimers);
}

async function onOperate(t: T, subject: string, name: string) {
  const owner = await company(t, subject, name);
  billing.seed(owner.companyId, { plan: "operate", grant: 1000 });
  await t.action(internal.billing.syncCompany, { companyId: owner.companyId });
  return owner;
}

async function connect(t: T, as: ReturnType<T["withIdentity"]>, companyId: Id<"companies">) {
  const { url } = await as.mutation(api.connectors.startJobber, { companyId });
  const response = await t.fetch(`/oauth/jobber/callback?state=${encodeURIComponent(new URL(url).searchParams.get("state")!)}&code=auth-code`, { method: "GET" });
  await settle(t);
  return response.headers.get("location") ?? "";
}

async function synced(t: T, subject = "owner", name = "Alpha") {
  const owner = await onOperate(t, subject, name);
  expect(await connect(t, owner.as, owner.companyId)).toContain("result=connected");
  await owner.as.mutation(api.jobberSync.start, { companyId: owner.companyId });
  await settle(t);
  return owner;
}

const records = (t: T, kind?: string) => t.run(async (ctx) => (await ctx.db.query("jobberRecords").collect()).filter((r) => !kind || r.kind === kind));

async function deliver(t: T, event: { topic: string; accountId: string; itemId: string; occurredAt: string }, secret = SECRET) {
  const body = JSON.stringify({ data: { webHookEvent: { ...event, appId: "app-test" } } });
  return t.fetch("/webhooks/jobber", { method: "POST", body, headers: { "content-type": "application/json", "X-Jobber-Hmac-SHA256": await signatureOf(secret, body) } });
}

describe("keeping Jobber in sync", () => {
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

  it("imports every record type, keeps each visit of a recurring job, links work to its client and property, and writes nothing to Jobber", async () => {
    const fake = fakeJobber();
    const { as, companyId } = await synced(t);

    const customers = await t.run((ctx) => ctx.db.query("customers").collect());
    expect(customers.map((c) => c.name).sort()).toEqual(["Avery Test", "Example Offices LLC"]);
    const avery = customers.find((c) => c.name === "Avery Test")!;
    // Contact details from Jobber are never permission to text or email.
    expect(avery.communication).toBeUndefined();
    expect(customers.find((c) => c.name === "Example Offices LLC")!.relationship).toBe("prospect");
    const properties = await t.run((ctx) => ctx.db.query("properties").collect());
    expect(properties.map((p) => p.address.line1).sort()).toEqual(["1 Sample St", "2 Demo Rd"]);

    // One recurring job, four visits, each its own record, the unscheduled one kept.
    const visits = await records(t, "visit");
    expect(visits).toHaveLength(4);
    expect(new Set(visits.map((v) => v.parent.jobId))).toEqual(new Set(["J1"]));
    expect(visits.find((v) => v.jobberId === "V4")).toMatchObject({ unscheduled: true });
    const p1 = properties.find((p) => p.address.line1 === "1 Sample St")!;
    for (const v of visits) expect(v).toMatchObject({ customerId: avery._id, propertyId: p1._id });
    expect((await records(t, "job"))[0]).toMatchObject({ recurring: true, customerId: avery._id });
    expect(visits.find((v) => v.jobberId === "V1")!.assignedUserIds).toEqual(["U1"]);

    // Invoices are kept as Jobber reported them, never as Selestial invoices.
    expect((await records(t, "invoice"))[0]).toMatchObject({ amountCents: 12050, balanceCents: 12050, customerId: avery._id });
    expect(await t.run((ctx) => ctx.db.query("invoices").collect())).toHaveLength(0);
    // Nothing became a Selestial visit that Dispatch could offer.
    expect(await t.run((ctx) => ctx.db.query("jobs").collect())).toHaveLength(0);

    for (const call of fake.calls.filter((c) => c.url.endsWith("/graphql"))) expect((JSON.parse(call.body) as { query: string }).query.trim()).toMatch(/^query /);

    const status = await as.query(api.jobberSync.status, { companyId });
    expect(status).toMatchObject({ health: "connected", toReview: 0 });
    expect(status.counts).toMatchObject({ client: 2, property: 2, visit: 4, job: 1, quote: 1, invoice: 1, request: 1, user: 1 });
  });

  it("is part of Operate: without it, the sync doesn't start", async () => {
    fakeJobber();
    const { as, companyId } = await company(t, "owner", "Alpha");
    billing.seed(companyId, { plan: "recruiter", grant: 300 });
    await t.action(internal.billing.syncCompany, { companyId });
    await connect(t, as, companyId);
    expect(await refusal(as.mutation(api.jobberSync.start, { companyId }))).toMatch(/Operate/);
  });

  it("holds a Jobber client that may already be a Selestial client for a person to decide, and never merges on a guess", async () => {
    fakeJobber();
    const owner = await onOperate(t, "owner", "Alpha");
    await t.run(async (ctx) => {
      await ctx.db.insert("customers", { companyId: owner.companyId, name: "Avery T.", kind: "home", email: "avery@example.test", status: "active", createdAt: NOW });
    });
    await connect(t, owner.as, owner.companyId);
    await owner.as.mutation(api.jobberSync.start, { companyId: owner.companyId });
    await settle(t);
    const client = (await records(t, "client")).find((r) => r.jobberId === "C1")!;
    expect(client.customerId).toBeUndefined();
    expect(client.match?.reason).toMatch(/email/i);
    expect(await t.run(async (ctx) => (await ctx.db.query("customers").collect()).filter((c) => c.name === "Avery Test").length)).toBe(0);
    expect((await owner.as.query(api.jobberSync.status, { companyId: owner.companyId })).health).toBe("needs_attention");

    const { customerId } = await owner.as.mutation(api.jobberSync.resolveClient, { companyId: owner.companyId, recordId: client._id, decision: "same" });
    expect(customerId).toBe(client.match!.customerId);
    // Its properties and its work follow the decision.
    expect(await t.run(async (ctx) => (await ctx.db.query("properties").collect()).filter((p) => p.customerId === customerId).length)).toBe(2);
    for (const v of await records(t, "visit")) expect(v.customerId).toBe(customerId);
  });

  it("resumes an interrupted import from its checkpoint without storing anything twice", async () => {
    const fake = fakeJobber();
    await synced(t);
    const before = (await records(t)).length;
    const runId = await t.run(async (ctx) => {
      const run = (await ctx.db.query("jobberSyncRuns").collect())[0];
      // As if the worker stopped after storing the first page of clients.
      await ctx.db.patch(run._id, { status: "running", leaseUntil: 0, steps: run.steps.map((s) => (s.kind === "client" ? { ...s, done: false, cursor: "c1" } : s)) });
      return run._id;
    });
    fake.calls.length = 0;
    await t.action(internal.jobberSync.step, { runId });
    await settle(t);
    const clientReads = fake.calls.filter((c) => c.body.includes("SelestialSyncClient"));
    expect(clientReads.map((c) => (JSON.parse(c.body) as { variables: { after: string } }).variables.after)).toEqual(["c1"]);
    expect((await records(t)).length).toBe(before);
    expect(await t.run(async (ctx) => (await ctx.db.query("customers").collect()).length)).toBe(2);
  });

  it("keeps the other record types when one fails, and waits out Jobber's throttling", async () => {
    const fake = fakeJobber();
    fake.broken.add("invoice");
    fake.throttleOnce.add("quote");
    const { as, companyId } = await synced(t);
    expect(await records(t, "invoice")).toHaveLength(0);
    expect(await records(t, "quote")).toHaveLength(1);
    expect(await records(t, "visit")).toHaveLength(4);
    const status = await as.query(api.jobberSync.status, { companyId });
    expect(status.health).toBe("partially_synced");
    expect(status.problem).toMatch(/invoices/);
  });

  it("accepts each signed delivery once, ignores unsigned ones, and never lets an older version replace a newer one", async () => {
    const fake = fakeJobber();
    await synced(t);
    const event = { topic: "VISIT_UPDATE", accountId: "account-1", itemId: "V1", occurredAt: at(0) };

    const forged = JSON.stringify({ data: { webHookEvent: event } });
    expect((await t.fetch("/webhooks/jobber", { method: "POST", body: forged, headers: { "X-Jobber-Hmac-SHA256": await signatureOf("wrong-secret", forged) } })).status).toBe(401);

    fake.one.V1 = { ...visit("V1", 3 * DAY, at(0)), title: "Moved clean" };
    expect((await deliver(t, event)).status).toBe(200);
    expect((await deliver(t, event)).status).toBe(200);
    await settle(t);
    expect(await t.run(async (ctx) => (await ctx.db.query("jobberWebhookEvents").collect()).length)).toBe(1);
    expect((await records(t, "visit")).find((v) => v.jobberId === "V1")).toMatchObject({ title: "Moved clean", startsAt: NOW + 3 * DAY });

    // A late delivery whose read returns an older version changes nothing.
    fake.one.V1 = { ...visit("V1", 2 * DAY, at(-2 * DAY)), title: "Old title" };
    await deliver(t, { ...event, occurredAt: at(-2 * DAY) });
    await settle(t);
    expect((await records(t, "visit")).find((v) => v.jobberId === "V1")!.title).toBe("Moved clean");

    // A deleted record is marked as gone, not erased.
    await deliver(t, { topic: "VISIT_DESTROY", accountId: "account-1", itemId: "V2", occurredAt: at(1000) });
    await settle(t);
    expect((await records(t, "visit")).find((v) => v.jobberId === "V2")).toMatchObject({ removedWhy: "deleted" });
  });

  it("lets only one worker refresh Jobber's sign-in at a time, and never lets a superseded refresh overwrite a newer one", async () => {
    const fake = fakeJobber();
    const { companyId } = await synced(t);
    const connectionId = await t.run(async (ctx) => {
      const credential = (await ctx.db.query("connectorCredentials").collect())[0];
      await ctx.db.patch(credential._id, { accessExpiresAt: Date.now() - 1 });
      return credential.connectionId;
    });
    // The first worker takes the lease; a second, at the same moment, is told to wait for it.
    expect((await t.mutation(internal.jobberAccess.claim, { connectionId, holder: "first" })).kind).toBe("refresh");
    expect((await t.mutation(internal.jobberAccess.claim, { connectionId, holder: "second" })).kind).toBe("wait");
    // The first stores what Jobber returned; the second then gets that token, and refreshes nothing itself.
    expect(await t.mutation(internal.jobberAccess.store, { connectionId, holder: "first", refreshToken: "refresh-new", accessToken: "access-new", accessExpiresAt: Date.now() + 3_600_000 })).toBe(true);
    expect((await t.mutation(internal.jobberAccess.claim, { connectionId, holder: "second" })).kind).toBe("token");

    // A worker whose lease ran out and was taken over can't overwrite the newer refresh token.
    await t.run(async (ctx) => {
      const credential = (await ctx.db.query("connectorCredentials").collect())[0];
      await ctx.db.patch(credential._id, { accessExpiresAt: Date.now() - 1 });
    });
    expect((await t.mutation(internal.jobberAccess.claim, { connectionId, holder: "slow" })).kind).toBe("refresh");
    vi.setSystemTime(Date.now() + 2 * 60_000);
    expect((await t.mutation(internal.jobberAccess.claim, { connectionId, holder: "next" })).kind).toBe("refresh");
    expect(await t.mutation(internal.jobberAccess.store, { connectionId, holder: "slow", refreshToken: "stale", accessToken: "stale", accessExpiresAt: Date.now() + 3_600_000 })).toBe(false);

    // End to end: an expired access token is refreshed once, and the new refresh token is kept.
    vi.setSystemTime(Date.now() + 2 * 60_000);
    await t.run(async (ctx) => {
      const connection = (await ctx.db.query("connectorConnections").collect())[0];
      await ctx.db.patch(connection._id, { refreshLease: undefined });
    });
    fake.calls.length = 0;
    expect((await t.action(internal.jobberSchema.inspect, { companyId })).ok).toBe(true);
    expect(fake.calls.filter((c) => c.url.endsWith("/oauth/token"))).toHaveLength(1);
    expect(await t.run(async (ctx) => (await ctx.db.query("connectorConnections").collect())[0].status)).toBe("connected");
  });

  it("stops queued work at once when the Owner disconnects, removes Selestial from Jobber, and removes the records when asked", async () => {
    const fake = fakeJobber();
    const { as, companyId } = await synced(t);
    const { runId, eventId } = await t.run(async (ctx) => {
      const connection = (await ctx.db.query("connectorConnections").collect())[0];
      const runId = await ctx.db.insert("jobberSyncRuns", { companyId, connectionId: connection._id, kind: "reconcile", status: "running", steps: [], since: NOW, leaseUntil: 0, attempts: 0, startedAt: NOW });
      const eventId = await ctx.db.insert("jobberWebhookEvents", { key: "k", accountId: "account-1", topic: "VISIT_UPDATE", itemId: "V1", occurredAt: at(0), companyId, connectionId: connection._id, status: "received", attempts: 0, receivedAt: NOW });
      return { runId, eventId };
    });
    await as.mutation(api.jobberSync.disconnect, { companyId, records: "remove" });
    expect(await t.run((ctx) => ctx.db.get(runId))).toMatchObject({ status: "cancelled" });
    expect(await t.run((ctx) => ctx.db.get(eventId))).toMatchObject({ status: "cancelled" });
    await settle(t);
    expect(fake.calls.some((c) => c.body.includes("appDisconnect"))).toBe(true);
    expect(await t.run((ctx) => ctx.db.query("connectorCredentials").collect())).toHaveLength(0);
    expect(await records(t)).toHaveLength(0);
    // Clients the sync created are archived, not deleted.
    const customers = await t.run((ctx) => ctx.db.query("customers").collect());
    expect(customers).toHaveLength(2);
    expect(customers.every((c) => c.status === "archived" && c.archivedReason === "Removed when Jobber was disconnected")).toBe(true);
    expect((await as.query(api.jobberSync.status, { companyId })).health).toBe("disconnected");
  });

  it("stops when the account removes Selestial inside Jobber, then keeps the records as a snapshot when the Owner chooses", async () => {
    fakeJobber();
    const { as, companyId } = await synced(t);
    await deliver(t, { topic: "APP_DISCONNECT", accountId: "account-1", itemId: "", occurredAt: at(0) });
    await settle(t);
    expect(await t.run((ctx) => ctx.db.query("connectorCredentials").collect())).toHaveLength(0);
    expect((await as.query(api.jobberSync.status, { companyId })).health).toBe("needs_attention");
    await as.mutation(api.jobberSync.chooseRecords, { companyId, records: "keep" });
    await settle(t);
    const kept = await records(t);
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.every((r) => r.detachedAt)).toBe(true);
    expect((await as.query(api.jobberSync.status, { companyId })).health).toBe("disconnected");
  });

  it("keeps one company per Jobber account, refuses a different account while records are kept, and isolates companies", async () => {
    const fake = fakeJobber();
    const alpha = await synced(t, "owner-a", "Alpha");
    const beta = await onOperate(t, "owner-b", "Beta");
    expect(await connect(t, beta.as, beta.companyId)).toContain("result=elsewhere");

    fake.accountId = "account-2";
    expect(await connect(t, alpha.as, alpha.companyId)).toContain("result=different_account");

    // A delivery for Alpha's account never reaches Beta, and Beta can't decide about Alpha's records.
    fake.accountId = "account-1";
    const client = (await records(t, "client"))[0];
    expect(await refusal(beta.as.mutation(api.jobberSync.resolveClient, { companyId: beta.companyId, recordId: client._id, decision: "new" }))).toMatch(/wasn't found/);
    expect(new Set((await records(t)).map((r) => r.companyId))).toEqual(new Set([alpha.companyId]));
  });
});

/** Phase 3 (docs/integrations/jobber/phase-3.md): setup choices, findings, and Jobber visits in the Calendar and Dispatch. Mocked. */
describe("giving the AI team Jobber's context", () => {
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

  const findings = (t: T) => t.run((ctx) => ctx.db.query("jobberFindings").collect());

  it("turns historical records into findings with their evidence and limits, and contacts no one", async () => {
    fakeJobber();
    const { as, companyId } = await synced(t);
    const open = (await findings(t)).filter((f) => f.status === "open");
    expect(open.map((f) => f.kind).sort()).toEqual(["quote_follow_up", "request_waiting", "team_to_link", "visit_unscheduled"]);
    const quote = open.find((f) => f.kind === "quote_follow_up")!;
    expect(quote).toMatchObject({ agent: "sales", needs: "decision", records: [{ kind: "quote", jobberId: "Q1", label: "Quote #12" }] });
    // What Jobber can't tell is said, so nobody treats an old quote as unanswered.
    expect(quote.missing.join(" ")).toMatch(/doesn't share its emails, texts or calls/);
    expect(quote.evidence.join(" ")).toMatch(/awaiting a response/);
    // No backlog of outreach: nothing was queued or sent to anyone.
    // (The Owner's own welcome notice from creating the company is the only message, and it's to the Owner.)
    const messages = await t.run((ctx) => ctx.db.query("messages").collect());
    expect(messages.filter((m) => m.purpose !== "member_notice")).toHaveLength(0);
    const listed = await as.query(api.jobberFindings.list, { companyId });
    expect(listed.findings).toHaveLength(4);
    expect(listed.byAgent).toMatchObject({ sales: 2, dispatch: 2 });
  });

  it("resolves a finding by itself when Jobber changes, and keeps a dismissed one dismissed", async () => {
    const fake = fakeJobber();
    const { as, companyId } = await synced(t);
    const request = (await findings(t)).find((f) => f.kind === "request_waiting")!;
    await as.mutation(api.jobberFindings.dismiss, { companyId, findingId: request._id });
    // The quote is accepted in Jobber: its follow-up is no longer needed.
    fake.one.Q1 = { ...QUOTES[0], quoteStatus: "approved", updatedAt: at(0) };
    expect((await deliver(t, { topic: "QUOTE_UPDATE", accountId: "account-1", itemId: "Q1", occurredAt: at(0) })).status).toBe(200);
    await settle(t);
    const after = await findings(t);
    expect(after.find((f) => f.kind === "quote_follow_up")).toMatchObject({ status: "resolved" });
    expect(after.find((f) => f.kind === "request_waiting")).toMatchObject({ status: "dismissed" });
    await t.mutation(internal.jobberFindings.refresh, { companyId });
    expect((await findings(t)).find((f) => f.kind === "request_waiting")).toMatchObject({ status: "dismissed" });
  });

  it("brings over only what the Owner chose, gives findings only to the agents turned on, and adds a record type later", async () => {
    fakeJobber();
    const owner = await onOperate(t, "owner", "Alpha");
    await connect(t, owner.as, owner.companyId);
    await owner.as.mutation(api.jobberSync.start, { companyId: owner.companyId, kinds: ["job"], agents: ["dispatch"] });
    await settle(t);
    expect(new Set((await records(t)).map((r) => r.kind))).toEqual(new Set(["client", "property", "job", "visit"]));
    expect((await findings(t)).filter((f) => f.status === "open").map((f) => f.kind)).toEqual(["visit_unscheduled"]);
    // A change to something the Owner left out is accepted and ignored.
    await deliver(t, { topic: "QUOTE_UPDATE", accountId: "account-1", itemId: "Q1", occurredAt: at(0) });
    expect((await t.run((ctx) => ctx.db.query("jobberWebhookEvents").collect()))[0]).toMatchObject({ status: "ignored", problem: "The Owner chose not to bring these over." });
    // Turning a synced type off isn't silent; adding one imports it.
    expect(await refusal(owner.as.mutation(api.jobberSync.updateSetup, { companyId: owner.companyId, kinds: [], agents: ["dispatch"] }))).toMatch(/disconnect Jobber/);
    expect(await owner.as.mutation(api.jobberSync.updateSetup, { companyId: owner.companyId, kinds: ["job", "quote"], agents: ["dispatch", "sales"] })).toEqual({ added: ["quote"] });
    await settle(t);
    expect(await records(t, "quote")).toHaveLength(1);
    expect((await findings(t)).filter((f) => f.status === "open").map((f) => f.kind).sort()).toEqual(["quote_follow_up", "visit_unscheduled"]);
  });

  it("notices a client with nothing booked, by how often that kind of client books", async () => {
    fakeJobber();
    const { companyId } = await synced(t);
    const offices = (await t.run((ctx) => ctx.db.query("customers").collect())).find((c) => c.name === "Example Offices LLC")!;
    const visitFor = (jobberId: string, daysAgo: number) =>
      t.run(async (ctx) => {
        const any = (await ctx.db.query("jobberRecords").first())!;
        await ctx.db.insert("jobberRecords", { companyId, connectionId: any.connectionId, accountId: any.accountId, kind: "visit", jobberId, parent: { clientId: "C2" }, startsAt: NOW - daysAgo * DAY, completedAt: NOW - daysAgo * DAY, customerId: offices._id, fetchedAt: NOW });
      });
    await visitFor("V-old", 150);
    await t.mutation(internal.jobberFindings.refresh, { companyId });
    const lapsed = (await findings(t)).find((f) => f.kind === "service_lapsed")!;
    expect(lapsed).toMatchObject({ agent: "retention", status: "open", customerId: offices._id });
    expect(lapsed.missing.join(" ")).toMatch(/paused on purpose/);
    // A newer visit means they're not lapsed: the finding resolves.
    await visitFor("V-recent", 5);
    await t.mutation(internal.jobberFindings.refresh, { companyId });
    expect((await findings(t)).find((f) => f.kind === "service_lapsed")).toMatchObject({ status: "resolved" });
  });

  it("shows Jobber visits in the Calendar and keeps Dispatch from booking a linked cleaner Jobber already has", async () => {
    fakeJobber();
    const { as, companyId } = await synced(t);
    const cleanerId = await dispatchCleaner(as, companyId, "Rosa");
    const sam = (await records(t, "user"))[0];
    // Only a confirmed match counts: the suggestion alone links nothing.
    await as.mutation(api.jobberSync.linkTeamMember, { companyId, recordId: sam._id, cleanerId });
    // Jobber has Rosa (as Sam) at the same time as a Selestial visit.
    await t.run(async (ctx) => {
      await ctx.db.insert("jobberRecords", { companyId, connectionId: sam.connectionId, accountId: sam.accountId, kind: "visit", jobberId: "V-clash", title: "Office clean", parent: { clientId: "C1" }, startsAt: JOB_START - 60 * 60 * 1000, endsAt: JOB_END, assignedUserIds: ["U1"], fetchedAt: NOW });
    });
    const calendar = await as.query(api.calendar.range, { companyId, from: NOW, to: NOW + 7 * DAY });
    const fromJobber = calendar.items.filter((i) => i.kind === "jobber_visit");
    expect(fromJobber.map((i) => i.title)).toContain("Office clean");
    expect(fromJobber.find((i) => i.title === "Office clean")!.resources).toEqual([expect.objectContaining({ id: cleanerId, name: "Rosa" })]);
    const place = await dispatchPlace(as, companyId);
    const jobId = await dispatchJob(as, companyId, place);
    const verdict = await t.run(async (ctx) => {
      const job = (await ctx.db.get(jobId))!;
      const cleaner = (await ctx.db.get(cleanerId))!;
      const company = (await ctx.db.get(companyId))!;
      return assess(await cleanerFacts(ctx, job, cleaner, await jobHistory(ctx, job, [])), await jobFacts(ctx, company, job));
    });
    expect(verdict).toEqual({ code: "calendar_event", reason: "is on a visit in Jobber then" });
  });
});
