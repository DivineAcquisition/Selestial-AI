/**
 * A stand-in Jobber for the mocked tests (docs/integrations/jobber/phase-2.md and phase-4.md). Nothing reaches the
 * network, and every name, address and id here is made up.
 */
import { expect, vi } from "vitest";

import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { setConnectorFetchForTests } from "../convex/connectors";
import { setSchemaFetchForTests } from "../convex/jobberSchema";
import { setJobberSyncFetchForTests } from "../convex/jobberSync";
import { signatureOf } from "../convex/lib/jobber/webhook";
import { company, NOW, type T } from "./harness";
import { billing } from "./setupBilling";

export const KEY = btoa(String.fromCharCode(...new Uint8Array(32).map((_, i) => i + 11)));
export const SECRET = "jobber-secret-not-real";
export const ENV = { JOBBER_CLIENT_ID: "jobber-client-test", JOBBER_CLIENT_SECRET: SECRET, MAILBOX_TOKEN_KEY: KEY, CONVEX_SITE_URL: "https://deployment.convex.site.test", APP_ORIGIN: "https://app.selestial.test" };
export const DAY = 24 * 60 * 60 * 1000;
export const at = (offset: number) => new Date(NOW + offset).toISOString();
export const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
export const page = (nodes: unknown[], next: string | null = null) => ({ nodes, pageInfo: { hasNextPage: next !== null, endCursor: next } });
export const addr = (line1: string, postalCode: string) => ({ street1: line1, street2: null, city: "Austin", province: "TX", postalCode });

export const USERS = [{ id: "U1", name: { full: "Sam Crew" }, email: { raw: "sam@example.test" }, phone: { raw: null } }];
export const CLIENTS = [
  { id: "C1", firstName: "Avery", lastName: "Test", companyName: null, isCompany: false, isLead: false, isArchived: false, createdAt: at(-90 * DAY), updatedAt: at(-DAY), emails: [{ address: "avery@example.test", primary: true }], phones: [{ number: "512-555-0101", primary: true }], billingAddress: null, clientProperties: { nodes: [{ id: "P1", address: addr("1 Sample St", "78701") }, { id: "P2", address: addr("2 Demo Rd", "78702") }] } },
  { id: "C2", firstName: "", lastName: "", companyName: "Example Offices LLC", isCompany: true, isLead: true, isArchived: false, createdAt: at(-10 * DAY), updatedAt: at(-DAY), emails: [], phones: [], billingAddress: null, clientProperties: { nodes: [] } },
];
export const QUOTES = [{ id: "Q1", quoteNumber: 12, title: "Deep clean", quoteStatus: "awaiting_response", createdAt: at(-20 * DAY), updatedAt: at(-20 * DAY), client: { id: "C1" }, property: { id: "P1" }, amounts: { total: 240 } }];
export const JOBS = [{ id: "J1", jobNumber: 7, title: "Biweekly clean", jobStatus: "active", jobType: "RECURRING", startAt: at(-60 * DAY), endAt: null, completedAt: null, createdAt: at(-60 * DAY), updatedAt: at(-DAY), client: { id: "C1" }, property: { id: "P1" }, quote: null, total: 150 }];
export const visit = (id: string, offset: number | null, updatedAt = at(-DAY)) => ({ id, title: "Biweekly clean", startAt: offset === null ? null : at(offset), endAt: offset === null ? null : at(offset + 2 * 60 * 60 * 1000), allDay: false, completedAt: null, visitStatus: offset === null ? "unscheduled" : "upcoming", createdAt: at(-60 * DAY), updatedAt, job: { id: "J1" }, client: { id: "C1" }, property: { id: "P1" }, assignedUsers: { nodes: offset === 2 * DAY ? [{ id: "U1" }] : [] } });
export const VISITS = [visit("V1", 2 * DAY), visit("V2", 16 * DAY), visit("V3", 30 * DAY), visit("V4", null)];
export const INVOICES = [{ id: "I1", invoiceNumber: 3, subject: "March", invoiceStatus: "awaiting_payment", issuedDate: at(-5 * DAY), dueDate: at(10 * DAY), createdAt: at(-5 * DAY), updatedAt: at(-5 * DAY), client: { id: "C1" }, amounts: { total: 120.5, invoiceBalance: 120.5 } }];
export const REQUESTS = [{ id: "R1", title: "Move-out clean", requestStatus: "new", createdAt: at(-3 * DAY), updatedAt: at(-3 * DAY), client: { id: "C2" }, property: null }];

export type Call = { url: string; body: string; auth: string | null };
export type Fake = {
  calls: Call[];
  accountId: string;
  /** Answers for one record by id (webhook reads). */
  one: Record<string, unknown>;
  /** Record types whose list fails with a GraphQL error and no data. */
  broken: Set<string>;
  /** Record types answered THROTTLED once before working. */
  throttleOnce: Set<string>;
  tokenDelay: boolean;
  /** Changes Selestial sent to Jobber (every mutation but disconnecting), in order. */
  mutations: { op: string; variables: Record<string, unknown> }[];
  /** How Jobber answers a change. "no_answer": the request is lost on the way back (a timeout). */
  onMutation: ((op: string, variables: Record<string, unknown>) => Response | "no_answer") | null;
  /** The schema Jobber answers introspection with. Default: an empty one. */
  schema: unknown;
};

export function fakeJobber(): Fake {
  const fake: Fake = { calls: [], accountId: "account-1", one: {}, broken: new Set(), throttleOnce: new Set(), tokenDelay: false, mutations: [], onMutation: null, schema: null };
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
    if (query.trim().startsWith("mutation")) {
      fake.mutations.push({ op, variables });
      const answer = fake.onMutation ? fake.onMutation(op, variables) : json({ errors: [{ message: "not faked" }] });
      if (answer === "no_answer") throw new TypeError("network timeout");
      return answer;
    }
    if (op === "SelestialSchema") return json({ data: { __schema: fake.schema ?? { queryType: { name: "Query" }, mutationType: null, types: [] } } });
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

export async function settle(t: T) {
  await t.finishAllScheduledFunctions(vi.runAllTimers);
}

export async function onOperate(t: T, subject: string, name: string) {
  const owner = await company(t, subject, name);
  billing.seed(owner.companyId, { plan: "operate", grant: 1000 });
  await t.action(internal.billing.syncCompany, { companyId: owner.companyId });
  return owner;
}

/** Selestial invites the company to keep Jobber in sync (convex/jobberInvites.ts). */
export async function invited(t: T, companyId: Id<"companies">, testing = true) {
  await t.mutation(internal.jobberInvites.invite, { companyId, testing });
}

export async function connect(t: T, as: ReturnType<T["withIdentity"]>, companyId: Id<"companies">) {
  await invited(t, companyId);
  const { url } = await as.mutation(api.connectors.startJobber, { companyId });
  const response = await t.fetch(`/oauth/jobber/callback?state=${encodeURIComponent(new URL(url).searchParams.get("state")!)}&code=auth-code`, { method: "GET" });
  await settle(t);
  return response.headers.get("location") ?? "";
}

export async function synced(t: T, subject = "owner", name = "Alpha") {
  const owner = await onOperate(t, subject, name);
  expect(await connect(t, owner.as, owner.companyId)).toContain("result=connected");
  await owner.as.mutation(api.jobberSync.start, { companyId: owner.companyId });
  await settle(t);
  return owner;
}

export const records = (t: T, kind?: string) => t.run(async (ctx) => (await ctx.db.query("jobberRecords").collect()).filter((r) => !kind || r.kind === kind));

export async function deliver(t: T, event: { topic: string; accountId: string; itemId: string; occurredAt: string }, secret = SECRET) {
  const body = JSON.stringify({ data: { webHookEvent: { ...event, appId: "app-test" } } });
  return t.fetch("/webhooks/jobber", { method: "POST", body, headers: { "content-type": "application/json", "X-Jobber-Hmac-SHA256": await signatureOf(secret, body) } });
}

