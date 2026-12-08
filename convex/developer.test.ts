/**
 * @vitest-environment edge-runtime
 *
 * The Selestial API, version 1, end to end (docs/developer/00-architecture.md): invitation, connections, keys,
 * the /v1 routes, company and partner isolation, scopes, plans, consent, idempotency, limits, request logs and
 * webhooks. Requests go through the real HTTP router (t.fetch). Webhook deliveries are run one at a time against
 * a stand-in receiver, so every attempt can be inspected; nothing reaches the network.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, HOUR, NOW, person, refusal, staffWith, start, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { setWebhookFetchForTests } from "./developerWebhooks";
import schema from "./schema";
import { currentPermission, setPermission } from "./lib/compliance/permissions";
import { APPLICATION_BODY, WEBSITE_INQUIRY_BODY } from "./lib/developer/examples";
import { RETRY_SCHEDULE_MINUTES } from "./lib/developer/contract";
import { verifySignature } from "./lib/developer/webhooks";
import { describeEvents } from "./lib/eventWords";

type As = ReturnType<T["withIdentity"]>;
type Company = { as: As; companyId: Id<"companies"> };
// The API's JSON answers, read field by field in assertions.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Answer = { status: number; body: any; headers: Headers };

const STAFF = { subject: "staff-admin", email: "staff-admin@example.com", name: "Riley Staff" };
const ALL_SCOPES = ["inquiries:write", "inquiries:read", "applications:write", "applications:read", "consent:write"];
const HOOK_URL = "https://hooks.example.com/selestial";
const MINUTE = 60_000;
const DAY = 24 * HOUR;

beforeEach(() => {
  // Scheduled work (agent runs, deliveries) waits until a test runs it by hand.
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  process.env.MAILBOX_TOKEN_KEY = btoa(String.fromCharCode(...new Uint8Array(32).map((_, i) => i + 1)));
});

afterEach(() => {
  setWebhookFetchForTests(null);
  delete process.env.MAILBOX_TOKEN_KEY;
  vi.useRealTimers();
});

// ── Helpers ────────────────────────────────────────────────────────────────────────────────────

async function world() {
  const t = start();
  await staffWith(t, STAFF, []);
  return { t, staff: t.withIdentity(person(STAFF.subject)) };
}
type World = Awaited<ReturnType<typeof world>>;

async function granted(w: World, subject: string, name: string, plan: "operate" | "expand" | "recruiter" = "operate"): Promise<Company> {
  const made = await company(w.t, subject, name);
  await w.t.run((ctx) => ctx.db.patch(made.companyId, { plan }));
  await made.as.mutation(api.developer.requestAccess, { companyId: made.companyId, useCase: "Send quote requests from our own website to Selestial.", kind: "own" });
  await w.staff.mutation(api.developerStaff.decide, { companyId: made.companyId, status: "granted", reason: "Pilot customer." });
  return made;
}

async function connect(c: Company, input: { name?: string; scopes?: string[]; mode?: "live" | "test" } = {}) {
  const scopes = input.scopes ?? ALL_SCOPES;
  const connectionId = await c.as.mutation(api.developer.createConnection, { companyId: c.companyId, name: input.name ?? "Website quote form", scopes });
  const made = await c.as.mutation(api.developer.createKey, { companyId: c.companyId, connectionId, mode: input.mode ?? "live", label: "Web server", scopes });
  return { connectionId, apiKeyId: made.id, key: made.key, hint: made.hint };
}

async function call(t: T, method: string, path: string, opts: { key?: string; body?: unknown; idempotencyKey?: string; headers?: Record<string, string> } = {}): Promise<Answer> {
  const headers: Record<string, string> = { ...(opts.key ? { authorization: `Bearer ${opts.key}` } : {}) };
  let body: string | undefined;
  if (opts.body !== undefined) {
    body = typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body);
    headers["content-type"] = "application/json";
  }
  if (opts.idempotencyKey) headers["idempotency-key"] = opts.idempotencyKey;
  Object.assign(headers, opts.headers ?? {});
  const response = await t.fetch(path, { method, headers, body });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null, headers: response.headers };
}

/** The documented website example, with a consent time an hour before now. */
function inquiry(extra: Record<string, unknown> = {}) {
  return { ...WEBSITE_INQUIRY_BODY, consent: WEBSITE_INQUIRY_BODY.consent.map((entry) => ({ ...entry, captured_at: new Date(NOW - HOUR).toISOString() })), ...extra };
}

const submit = (t: T, key: string, body: unknown, idempotencyKey: string) => call(t, "POST", "/v1/inquiries", { key, body, idempotencyKey });

type Received = { url: string; headers: Record<string, string>; body: string; redirect: RequestRedirect | undefined };

/** A webhook receiver and the DNS lookups before it. `answer` gives the status for the nth delivery. */
function receiver(answer: (n: number) => number | "throw" = () => 200, address = "93.184.216.34") {
  const received: Received[] = [];
  const lookups: string[] = [];
  setWebhookFetchForTests(async (url, init) => {
    if (url.startsWith("https://cloudflare-dns.com/dns-query")) {
      lookups.push(url);
      const type = new URL(url).searchParams.get("type");
      return new Response(JSON.stringify({ Answer: type === "A" ? [{ type: 1, data: address }] : [] }), { status: 200 });
    }
    received.push({ url, headers: Object.fromEntries(new Headers(init.headers).entries()), body: String(init.body), redirect: init.redirect });
    const result = answer(received.length);
    if (result === "throw") throw new TypeError("fetch failed");
    return new Response("thanks", { status: result, headers: result >= 300 && result < 400 ? { location: "http://169.254.169.254/" } : {} });
  });
  return { received, lookups };
}

async function deliveries(t: T, companyId?: Id<"companies">) {
  return t.run(async (ctx) => (await ctx.db.query("webhookDeliveries").collect()).filter((row) => !companyId || row.companyId === companyId));
}

/** Attempts every waiting delivery once, as the scheduler would. */
async function deliverPending(t: T) {
  const waiting = (await deliveries(t)).filter((row) => row.status === "pending");
  for (const row of waiting) await t.action(internal.developerWebhooks.deliver, { deliveryId: row._id });
  return waiting.length;
}

async function endpoint(c: Company, connectionId: Id<"integrationConnections">, input: { events?: string[]; mode?: "live" | "test"; url?: string } = {}) {
  return c.as.mutation(api.developer.createEndpoint, { companyId: c.companyId, connectionId, url: input.url ?? HOOK_URL, events: input.events ?? ["inquiry.created", "inquiry.status_changed", "application.received", "application.status_changed"], mode: input.mode ?? "live" });
}

async function openRole(c: Company, title = "House Cleaner") {
  return c.as.mutation(api.hiringNeeds.create, { companyId: c.companyId, title, responsibilities: "Homes in Austin.", location: "Austin, TX", requiredAvailability: "Weekdays.", engagement: "contractor", openings: 1 });
}

// ── Invitation ─────────────────────────────────────────────────────────────────────────────────

describe("developer access is by invitation", () => {
  it("lets nothing be made until Selestial grants the company's request, and shows the Owner each answer", async () => {
    const w = await world();
    const alpha = await company(w.t, "owner-a", "Alpha Cleaning");
    await w.t.run((ctx) => ctx.db.patch(alpha.companyId, { plan: "operate" }));

    expect((await alpha.as.query(api.developer.overview, { companyId: alpha.companyId })).access).toBeNull();
    expect(await refusal(alpha.as.mutation(api.developer.createConnection, { companyId: alpha.companyId, name: "Website", scopes: ["inquiries:write"] }))).toMatch(/isn't active/);

    const asked = await alpha.as.mutation(api.developer.requestAccess, { companyId: alpha.companyId, useCase: "Our website's quote form.", kind: "own" });
    // It reaches Selestial's team as an ordinary Help & Support request, which the Owner can follow.
    expect(asked.reference).toEqual(expect.any(String));
    const opened = await w.t.run((ctx) => ctx.db.query("supportRequests").collect());
    expect(opened).toMatchObject([{ area: "developer_access", reference: asked.reference, subject: "Developer access request", state: "new" }]);
    expect(opened[0].description).toContain("Our website's quote form.");
    expect((await alpha.as.query(api.developer.overview, { companyId: alpha.companyId })).access).toMatchObject({ status: "requested", supportReference: asked.reference });
    expect(await refusal(alpha.as.mutation(api.developer.requestAccess, { companyId: alpha.companyId, useCase: "Our website's quote form.", kind: "own" }))).toMatch(/with Selestial/);
    expect(await refusal(alpha.as.mutation(api.developer.createConnection, { companyId: alpha.companyId, name: "Website", scopes: ["inquiries:write"] }))).toMatch(/isn't active/);

    // Only Selestial staff decide; an Owner is told the function doesn't exist.
    expect(await refusal(alpha.as.mutation(api.developerStaff.decide, { companyId: alpha.companyId, status: "granted", reason: "Me." }))).toMatch(/not found/i);
    await w.staff.mutation(api.developerStaff.decide, { companyId: alpha.companyId, status: "declined", reason: "Tell us which form you'll connect." });
    expect((await alpha.as.query(api.developer.overview, { companyId: alpha.companyId })).access).toMatchObject({ status: "declined", reason: "Tell us which form you'll connect." });

    await alpha.as.mutation(api.developer.requestAccess, { companyId: alpha.companyId, useCase: "The quote form on our home page.", kind: "own" });
    await w.staff.mutation(api.developerStaff.decide, { companyId: alpha.companyId, status: "granted", reason: "Pilot customer." });
    const connectionId = await alpha.as.mutation(api.developer.createConnection, { companyId: alpha.companyId, name: "Website", scopes: ["inquiries:write"] });
    expect(connectionId).toEqual(expect.any(String));

    // Staff see who asked, who decided and why.
    const seen = await w.staff.query(api.developerStaff.company, { companyId: alpha.companyId });
    expect(JSON.stringify(seen)).toContain("Pilot customer.");
    expect(JSON.stringify(seen)).toContain("Riley Staff");
  });

  it("needs a paid plan as well", async () => {
    const w = await world();
    const alpha = await company(w.t, "owner-a", "Alpha Cleaning");
    await alpha.as.mutation(api.developer.requestAccess, { companyId: alpha.companyId, useCase: "Our website's quote form.", kind: "own" });
    await w.staff.mutation(api.developerStaff.decide, { companyId: alpha.companyId, status: "granted", reason: "Pilot customer." });
    expect(await refusal(alpha.as.mutation(api.developer.createConnection, { companyId: alpha.companyId, name: "Website", scopes: ["inquiries:write"] }))).toMatch(/paid plans/);
  });
});

// ── The pilot journey ──────────────────────────────────────────────────────────────────────────

describe("the pilot journey", () => {
  it("an invited Owner connects their website, sends an inquiry, reads its status, receives a verified webhook, then revokes", async () => {
    const w = await world();
    const alpha = await granted(w, "owner-a", "Alpha Cleaning");
    const conn = await connect(alpha);
    expect(conn.key).toMatch(/^sel_live_[a-z0-9]{12}_[A-Za-z0-9]{40}$/);
    expect(conn.hint).toMatch(/^sel_live_[a-z0-9]{12}_…[A-Za-z0-9]{4}$/);
    const hook = await endpoint(alpha, conn.connectionId);
    expect(hook.secret).toMatch(/^whsec_/);
    const inbox = receiver();

    const me = await call(w.t, "GET", "/v1/connection", { key: conn.key });
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({ object: "connection", name: "Website quote form", kind: "direct", partner: null, company: { name: "Alpha Cleaning" }, livemode: true, plan_covers: { inquiries: true, applications: true } });
    expect(me.headers.get("selestial-request-id")).toMatch(/^req_/);
    expect(me.headers.get("cache-control")).toContain("no-store");
    expect(me.headers.get("access-control-allow-origin")).toBeNull();

    // The documented website example, as sent.
    const sent = await submit(w.t, conn.key, inquiry(), "web-form-10482");
    expect(sent.status).toBe(202);
    expect(sent.body).toMatchObject({ object: "inquiry", id: expect.stringMatching(/^inq_/), external_id: "web-form-10482", status: "received", livemode: true, duplicate: false, consent: [{ channel: "sms", recorded: true }] });
    expect(sent.headers.get("ratelimit-limit")).toBe("120");
    const id = sent.body.id as string;

    // Filed by Sales' own intake: one customer, one opportunity, the same agent run the app's form starts.
    const filed = await w.t.run(async (ctx) => ({
      opportunities: await ctx.db.query("salesOpportunities").collect(),
      customers: await ctx.db.query("customers").collect(),
      runs: await ctx.db.query("salesRuns").collect(),
      events: await ctx.db.query("events").collect(),
    }));
    expect(filed.opportunities).toHaveLength(1);
    expect(filed.customers).toMatchObject([{ name: "Jordan Rivera", email: "jordan@example.com" }]);
    expect(filed.runs).toMatchObject([{ trigger: "inquiry", key: `inquiry:${filed.opportunities[0]._id}`, status: "queued" }]);
    const created = filed.events.find((event) => event.type === "opportunity.created")!;
    expect(created.actor).toEqual({ kind: "integration", connectionId: conn.connectionId, apiKeyId: conn.apiKeyId });
    // The Owner reads it as their integration, by the name they gave it.
    const words = await w.t.run(async (ctx) => describeEvents(ctx, (await ctx.db.get(alpha.companyId))!, [created], Date.now()));
    expect(words[0]).toMatchObject({ actor: { kind: "integration", label: "Website quote form (integration)" }, text: "submitted a new inquiry from Jordan Rivera" });

    // The text permission came from the evidence sent, as a web form permission naming the connection.
    const permission = await w.t.run((ctx) => currentPermission(ctx, alpha.companyId, { kind: "customer", id: filed.customers[0]._id }, "sms", "operational"));
    expect(permission).toMatchObject({ status: "granted", source: "web_form", disclosureText: WEBSITE_INQUIRY_BODY.consent[0].disclosure_text });
    expect(permission!.evidence).toContain("Website quote form through the Selestial API");
    // Nothing was granted for email: the form asked only about texts.
    expect(await w.t.run((ctx) => currentPermission(ctx, alpha.companyId, { kind: "customer", id: filed.customers[0]._id }, "email", "marketing"))).toBeNull();

    // A retry with the same Idempotency-Key gets the same answer, marked as a replay.
    const again = await submit(w.t, conn.key, inquiry(), "web-form-10482");
    expect(again.status).toBe(202);
    expect(again.headers.get("idempotent-replayed")).toBe("true");
    expect(again.body).toEqual(sent.body);
    // The same key with a different body is refused; the same external_id under a new key is the same inquiry.
    expect((await submit(w.t, conn.key, inquiry({ message: "Something else" }), "web-form-10482")).body.error.code).toBe("idempotency_key_reused");
    const resent = await submit(w.t, conn.key, inquiry(), "web-form-10482-retry");
    expect(resent.body).toMatchObject({ id, duplicate: true });
    expect(await w.t.run(async (ctx) => (await ctx.db.query("salesOpportunities").collect()).length)).toBe(1);

    // Status, by id and by external_id.
    expect((await call(w.t, "GET", `/v1/inquiries/${id}`, { key: conn.key })).body).toMatchObject({ id, status: "received" });
    expect((await call(w.t, "GET", "/v1/inquiries?external_id=web-form-10482", { key: conn.key })).body).toMatchObject({ object: "list", data: [{ id }], has_more: false });

    // The company works the inquiry; the change reaches the record and a status event is queued.
    await w.t.run((ctx) => ctx.db.patch(filed.opportunities[0]._id, { stage: "won" }));
    const record = await w.t.run(async (ctx) => (await ctx.db.query("apiRecords").collect())[0]);
    await w.t.mutation(internal.developerWebhooks.syncRecord, { recordId: record._id });
    expect((await call(w.t, "GET", `/v1/inquiries/${id}`, { key: conn.key })).body).toMatchObject({ id, status: "booked" });

    expect(await deliverPending(w.t)).toBe(2);
    expect(inbox.received.map((row) => JSON.parse(row.body).type)).toEqual(["inquiry.created", "inquiry.status_changed"]);
    for (const row of inbox.received) {
      expect(row.url).toBe(HOOK_URL);
      expect(row.redirect).toBe("manual");
      expect(await verifySignature(row.headers["selestial-signature"], row.body, hook.secret, Math.floor(Date.now() / 1000))).toBe(true);
      expect(await verifySignature(row.headers["selestial-signature"], `${row.body} `, hook.secret, Math.floor(Date.now() / 1000))).toBe(false);
      const payload = JSON.parse(row.body);
      expect(row.headers["selestial-event-id"]).toBe(payload.id);
      expect(payload).toMatchObject({ schema_version: "2026-12-01", livemode: true, data: { object: "inquiry", id, external_id: "web-form-10482" } });
      // Minimal: no contact details, message or consent ever travel in a webhook.
      // The inquiry's own phone number, not any "555": event and delivery ids are random and can contain it.
      expect(row.body).not.toMatch(/jordan|Rivera|555[\s.-]?0142|5125550142|deep clean/i);
    }
    expect(JSON.parse(inbox.received[1].body).data).toMatchObject({ status: "booked", previous_status: "received" });

    // A second inquiry queues a delivery; then the Owner revokes the connection.
    const second = await submit(w.t, conn.key, inquiry({ external_id: "web-form-10483", contact: { name: "Avery Chen", email: "avery@example.com" }, consent: undefined }), "web-form-10483");
    expect(second.status).toBe(202);
    const queued = (await deliveries(w.t)).filter((row) => row.status === "pending");
    expect(queued).toHaveLength(1);
    await alpha.as.mutation(api.developer.revokeConnection, { companyId: alpha.companyId, connectionId: conn.connectionId, reason: "Moving to a new website." });

    expect((await call(w.t, "GET", `/v1/inquiries/${id}`, { key: conn.key })).body.error.code).toBe("key_revoked");
    expect((await submit(w.t, conn.key, inquiry({ external_id: "web-form-10484" }), "web-form-10484")).status).toBe(401);
    expect((await deliveries(w.t)).find((row) => row._id === queued[0]._id)).toMatchObject({ status: "cancelled" });
    await deliverPending(w.t);
    expect(inbox.received).toHaveLength(2);

    // The Owner's log shows what happened, including the refused attempt with the revoked key.
    const usage = await alpha.as.query(api.developer.usage, { companyId: alpha.companyId });
    expect(usage.requests[0]).toMatchObject({ connection: "Website quote form", status: 401, code: "key_revoked", key: conn.hint });
    expect(usage.requests.some((row) => row.status === 202 && row.recordId === id)).toBe(true);
    const overview = await alpha.as.query(api.developer.overview, { companyId: alpha.companyId });
    expect(overview.connections[0]).toMatchObject({ status: "revoked", problem: "Access revoked." });

    // No raw key or signing secret is stored anywhere.
    const everything = await w.t.run(async (ctx) => {
      const rows: unknown[] = [];
      for (const table of Object.keys(schema.tables)) rows.push(...(await ctx.db.query(table as never).collect()));
      return JSON.stringify(rows);
    });
    expect(everything).not.toContain(conn.key);
    expect(everything).not.toContain(conn.key.split("_")[3]);
    expect(everything).not.toContain(hook.secret);
  });

  it("a partner serves two companies, each only with its own Owner's authorization and its own key", async () => {
    const w = await world();
    const partner = await w.staff.mutation(api.developerStaff.createPartner, { name: "Brightside Web Studio", website: "https://brightside.example.com" });
    expect(partner.code).toMatch(/^P-[A-Z0-9]{6}$/);
    const alpha = await granted(w, "owner-a", "Alpha Cleaning");
    const beta = await granted(w, "owner-b", "Beta Cleaning");
    const scopes = ["inquiries:write", "inquiries:read"];

    expect(await alpha.as.query(api.developer.partnerByCode, { companyId: alpha.companyId, code: partner.code.toLowerCase() })).toEqual({ name: "Brightside Web Studio", website: "https://brightside.example.com/", active: true });
    const toAlpha = await alpha.as.mutation(api.developer.connectPartner, { companyId: alpha.companyId, code: partner.code, scopes });
    expect(await refusal(alpha.as.mutation(api.developer.connectPartner, { companyId: alpha.companyId, code: partner.code, scopes }))).toMatch(/already connected/);
    const keyA = (await alpha.as.mutation(api.developer.createKey, { companyId: alpha.companyId, connectionId: toAlpha, mode: "live", label: "For Brightside", scopes })).key;
    // Beta has not authorized the partner: nothing of Alpha's key reaches Beta, and no key for Beta exists yet.
    const sentA = await submit(w.t, keyA, inquiry({ consent: undefined }), "a-1");
    expect(sentA.status).toBe(202);

    const toBeta = await beta.as.mutation(api.developer.connectPartner, { companyId: beta.companyId, code: partner.code, scopes });
    const keyB = (await beta.as.mutation(api.developer.createKey, { companyId: beta.companyId, connectionId: toBeta, mode: "live", label: "For Brightside", scopes })).key;

    // Each key sees only its own company's records, and a company id in the body changes nothing.
    expect((await call(w.t, "GET", `/v1/inquiries/${sentA.body.id}`, { key: keyB })).body.error.code).toBe("not_found");
    expect((await call(w.t, "GET", "/v1/inquiries", { key: keyB })).body.data).toEqual([]);
    const smuggled = await submit(w.t, keyB, { ...inquiry({ external_id: "b-1" }), company_id: alpha.companyId }, "b-1");
    expect(smuggled.status).toBe(422);
    expect(smuggled.body.error).toMatchObject({ code: "validation_failed", param: "company_id", message: "The company is set by your API key. It cannot be chosen in a request." });
    const sentB = await submit(w.t, keyB, inquiry({ external_id: "b-1", consent: undefined }), "b-1");
    const opportunities = await w.t.run((ctx) => ctx.db.query("salesOpportunities").collect());
    expect(opportunities.map((row) => row.companyId).sort()).toEqual([alpha.companyId, beta.companyId].sort());
    expect((await call(w.t, "GET", `/v1/inquiries/${sentB.body.id}`, { key: keyA })).status).toBe(404);
    // The same idempotency key in two companies is two separate submissions.
    expect((await submit(w.t, keyB, inquiry({ external_id: "a-1", consent: undefined }), "a-1")).body).toMatchObject({ duplicate: false });

    // Each Owner sees the partner by name and can revoke it for their company alone.
    expect((await alpha.as.query(api.developer.overview, { companyId: alpha.companyId })).connections[0]).toMatchObject({ kind: "partner", name: "Brightside Web Studio", partner: { name: "Brightside Web Studio", code: partner.code } });
    expect((await call(w.t, "GET", "/v1/connection", { key: keyA })).body).toMatchObject({ kind: "partner", partner: { name: "Brightside Web Studio" }, company: { name: "Alpha Cleaning" } });
    await beta.as.mutation(api.developer.revokeConnection, { companyId: beta.companyId, connectionId: toBeta });
    expect((await call(w.t, "GET", "/v1/inquiries", { key: keyB })).body.error.code).toBe("key_revoked");
    expect((await call(w.t, "GET", "/v1/inquiries", { key: keyA })).status).toBe(200);
    // Beta's Owner can't touch Alpha's connection.
    expect(await refusal(beta.as.mutation(api.developer.revokeConnection, { companyId: beta.companyId, connectionId: toAlpha }))).toMatch(/not found/i);

    // Selestial suspends the partner: every company's connection to it stops, and resumes when reinstated.
    await w.staff.mutation(api.developerStaff.setPartnerStatus, { partnerId: partner.id, status: "suspended", reason: "Security review." });
    expect((await call(w.t, "GET", "/v1/inquiries", { key: keyA })).body.error.code).toBe("partner_suspended");
    expect((await alpha.as.query(api.developer.overview, { companyId: alpha.companyId })).connections[0].problem).toMatch(/paused this partner/);
    await w.staff.mutation(api.developerStaff.setPartnerStatus, { partnerId: partner.id, status: "active", reason: "Review complete." });
    expect((await call(w.t, "GET", "/v1/inquiries", { key: keyA })).status).toBe(200);
  });
});

// ── Keys, scopes, plans and company state ──────────────────────────────────────────────────────

describe("every request is checked against the key, its connection, the company and its plan", () => {
  it("refuses missing, malformed, wrong, expired and revoked keys", async () => {
    const w = await world();
    const alpha = await granted(w, "owner-a", "Alpha Cleaning");
    const conn = await connect(alpha);
    const code = async (key?: string, headers?: Record<string, string>) => (await call(w.t, "GET", "/v1/connection", { key, headers })).body.error?.code ?? "ok";

    expect(await code()).toBe("missing_credentials");
    expect(await code(undefined, { authorization: `Basic ${conn.key}` })).toBe("missing_credentials");
    expect(await code("sk_live_whatever")).toBe("invalid_credentials");
    expect(await code(`${conn.key.slice(0, -1)}${conn.key.endsWith("A") ? "B" : "A"}`)).toBe("invalid_credentials");
    expect(await code(conn.key.replace("sel_live_", "sel_test_"))).toBe("invalid_credentials");
    // The key never belongs in a URL: one sent as a query parameter is not read.
    expect((await call(w.t, "GET", `/v1/connection?api_key=${conn.key}`)).body.error.code).toBe("missing_credentials");
    expect(await code(conn.key)).toBe("ok");

    // Rotation: the old key keeps working for a day beside the new one, then stops.
    const rotated = await alpha.as.mutation(api.developer.rotateKey, { companyId: alpha.companyId, apiKeyId: conn.apiKeyId });
    expect(await code(conn.key)).toBe("ok");
    expect(await code(rotated.key)).toBe("ok");
    vi.setSystemTime(NOW + 25 * HOUR);
    expect(await code(conn.key)).toBe("key_expired");
    expect(await code(rotated.key)).toBe("ok");

    const expiring = await alpha.as.mutation(api.developer.createKey, { companyId: alpha.companyId, connectionId: conn.connectionId, mode: "live", label: "Short", scopes: ["inquiries:read"], expiresInDays: 30 });
    expect(await code(expiring.key)).toBe("ok");
    vi.setSystemTime(NOW + 25 * HOUR + 31 * DAY);
    expect(await code(expiring.key)).toBe("key_expired");

    await alpha.as.mutation(api.developer.revokeKey, { companyId: alpha.companyId, apiKeyId: rotated.id, reason: "Pasted in a chat." });
    expect(await code(rotated.key)).toBe("key_revoked");
    const listed = await alpha.as.query(api.developer.keys, { companyId: alpha.companyId });
    expect(listed.find((row) => row.id === rotated.id)).toMatchObject({ state: "revoked" });
    expect(JSON.stringify(listed)).not.toContain(rotated.key);
  });

  it("grants only the scopes the key, its connection and the plan all allow", async () => {
    const w = await world();
    const alpha = await granted(w, "owner-a", "Alpha Cleaning");
    const writer = await connect(alpha, { name: "Quote form", scopes: ["inquiries:write"] });
    expect((await call(w.t, "GET", "/v1/inquiries", { key: writer.key })).body.error.code).toBe("insufficient_scope");
    expect((await call(w.t, "POST", "/v1/applications", { key: writer.key, body: APPLICATION_BODY, idempotencyKey: "x" })).body.error.code).toBe("insufficient_scope");
    const noConsent = await submit(w.t, writer.key, inquiry(), "c-1");
    expect(noConsent.status).toBe(403);
    expect(noConsent.body.error).toMatchObject({ code: "insufficient_scope", param: "consent" });
    expect((await submit(w.t, writer.key, inquiry({ consent: undefined }), "c-2")).status).toBe(202);
    // A key can't hold more than its connection.
    expect(await refusal(alpha.as.mutation(api.developer.createKey, { companyId: alpha.companyId, connectionId: writer.connectionId, mode: "live", label: "More", scopes: ["inquiries:read"] }))).toMatch(/only have permissions its connection has/);
    // Narrowing the connection narrows every key at once.
    const both = await connect(alpha, { name: "Both ways", scopes: ["inquiries:write", "inquiries:read"] });
    await alpha.as.mutation(api.developer.updateConnection, { companyId: alpha.companyId, connectionId: both.connectionId, scopes: ["inquiries:write"] });
    expect((await call(w.t, "GET", "/v1/inquiries", { key: both.key })).body.error.code).toBe("insufficient_scope");
  });

  it("keeps a Recruiter-only company to recruiting", async () => {
    const w = await world();
    const recruiter = await granted(w, "owner-r", "Rhea's Recruiting Co", "recruiter");
    const conn = await connect(recruiter);
    const refused = await submit(w.t, conn.key, inquiry(), "r-1");
    expect(refused.status).toBe(403);
    expect(refused.body.error.code).toBe("plan_not_included");
    expect(refused.body.error.message).toMatch(/Recruiter/);
    const me = await call(w.t, "GET", "/v1/connection", { key: conn.key });
    expect(me.body.plan_covers).toEqual({ inquiries: false, applications: true });
    expect(me.body.scopes_outside_plan).toEqual(expect.arrayContaining(["inquiries:write", "inquiries:read"]));
    await openRole(recruiter);
    const roles = await call(w.t, "GET", "/v1/roles", { key: conn.key });
    expect(roles.body.data).toHaveLength(1);
    const applied = await call(w.t, "POST", "/v1/applications", { key: conn.key, body: { ...APPLICATION_BODY, role_id: roles.body.data[0].id }, idempotencyKey: "app-1" });
    expect(applied.status).toBe(202);
    expect(await w.t.run((ctx) => ctx.db.query("salesOpportunities").collect())).toEqual([]);
  });

  it("stops at once when the plan lapses, the account is unpaid, access is suspended or revoked, or the company is closing", async () => {
    const w = await world();
    const alpha = await granted(w, "owner-a", "Alpha Cleaning");
    const conn = await connect(alpha);
    const code = async () => (await call(w.t, "GET", "/v1/inquiries", { key: conn.key })).body.error?.code ?? "ok";
    expect(await code()).toBe("ok");

    await w.t.run((ctx) => ctx.db.patch(alpha.companyId, { plan: undefined }));
    expect(await code()).toBe("plan_inactive");
    // Locked for an unpaid plan, the company's integrations keep running for 7 days; once its systems stop, so does the API.
    await w.t.run((ctx) => ctx.db.patch(alpha.companyId, { plan: "operate", billingLockedAt: Date.now() }));
    expect(await code()).toBe("ok");
    await w.t.run((ctx) => ctx.db.patch(alpha.companyId, { billingStoppedAt: Date.now() }));
    expect(await code()).toBe("plan_inactive");
    await w.t.run((ctx) => ctx.db.patch(alpha.companyId, { billingLockedAt: undefined, billingStoppedAt: undefined }));
    expect(await code()).toBe("ok");

    await w.staff.mutation(api.developerStaff.decide, { companyId: alpha.companyId, status: "suspended", reason: "Unusual traffic." });
    expect(await code()).toBe("access_not_granted");
    await w.staff.mutation(api.developerStaff.decide, { companyId: alpha.companyId, status: "granted", reason: "Resolved." });
    expect(await code()).toBe("ok");

    await w.t.run((ctx) => ctx.db.patch(alpha.companyId, { closingAt: Date.now() }));
    expect(await code()).toBe("company_unavailable");
    await w.t.run((ctx) => ctx.db.patch(alpha.companyId, { closingAt: undefined }));

    await w.staff.mutation(api.developerStaff.decide, { companyId: alpha.companyId, status: "revoked", reason: "Pilot ended." });
    expect(await code()).toBe("key_revoked");
    expect((await alpha.as.query(api.developer.overview, { companyId: alpha.companyId })).connections[0].status).toBe("revoked");
  });
});

// ── Submissions ────────────────────────────────────────────────────────────────────────────────

describe("submissions", () => {
  it("validate strictly and explain what to fix", async () => {
    const w = await world();
    const alpha = await granted(w, "owner-a", "Alpha Cleaning");
    const conn = await connect(alpha);
    let n = 0;
    const error = async (body: unknown, headers: Record<string, string> = {}, idempotencyKey: string | null = `k-${(n += 1)}`) =>
      (await call(w.t, "POST", "/v1/inquiries", { key: conn.key, body, idempotencyKey: idempotencyKey ?? undefined, headers })).body.error;

    expect(await error(inquiry(), {}, null)).toMatchObject({ code: "missing_idempotency_key" });
    expect(await error(inquiry(), { "content-type": "text/plain" })).toMatchObject({ code: "unsupported_media_type" });
    expect(await error("{not json")).toMatchObject({ code: "invalid_json" });
    expect(await error({ ...inquiry(), contact: {} })).toMatchObject({ code: "validation_failed", param: "contact.name" });
    expect(await error({ ...inquiry(), favourite_colour: "blue" })).toMatchObject({ code: "validation_failed", param: "favourite_colour" });
    // Consent is evidence, not a flag.
    expect(await error({ ...inquiry(), consent: true })).toMatchObject({ code: "validation_failed", param: "consent" });
    expect(await error(inquiry({ consent: [{ ...inquiry().consent[0], disclosure_text: "ok" }] }))).toMatchObject({ code: "validation_failed" });
    expect(await error(inquiry({ consent: [{ ...inquiry().consent[0], captured_at: new Date(NOW + HOUR).toISOString() }] }))).toMatchObject({ code: "validation_failed" });
    expect(await error(inquiry({ consent: [{ ...inquiry().consent[0], captured_at: new Date(NOW - 40 * DAY).toISOString() }] }))).toMatchObject({ code: "validation_failed" });
    expect(await error(inquiry({ contact: { name: "No Phone", email: "nophone@example.com" } }))).toMatchObject({ code: "validation_failed", param: "consent" });
    expect((await call(w.t, "POST", "/v1/inquiries", { key: conn.key, body: "x".repeat(70_000), idempotencyKey: "big" })).status).toBe(413);
    expect((await call(w.t, "DELETE", "/v1/inquiries", { key: conn.key })).body.error.code).toBe("method_not_allowed");
    expect((await call(w.t, "GET", "/v1/bookings", { key: conn.key })).body.error.code).toBe("route_not_found");
    // Nothing was filed by any of them.
    expect(await w.t.run((ctx) => ctx.db.query("salesOpportunities").collect())).toEqual([]);
  });

  it("never let consent sent through the API override a withdrawal or an opt-out, and never make one from contact details", async () => {
    const w = await world();
    const alpha = await granted(w, "owner-a", "Alpha Cleaning");
    const conn = await connect(alpha);
    // No consent field: contact details alone grant nothing.
    await submit(w.t, conn.key, inquiry({ external_id: "p-1", consent: undefined }), "p-1");
    const customer = (await w.t.run((ctx) => ctx.db.query("customers").collect()))[0];
    const recipient = { kind: "customer" as const, id: customer._id };
    expect(await w.t.run((ctx) => ctx.db.query("contactPermissions").collect())).toEqual([]);

    // The person later texts STOP.
    await w.t.run((ctx) => setPermission(ctx, { companyId: alpha.companyId, recipient, channel: "sms", category: "operational", status: "withdrawn", source: "text_reply", evidence: "Replied STOP.", stopKeyword: true, recordedBy: { kind: "recipient" }, at: Date.now(), actor: { kind: "system" } } as never));
    const after = await submit(w.t, conn.key, inquiry({ external_id: "p-2" }), "p-2");
    expect(after.status).toBe(202);
    expect(after.body.consent).toEqual([{ channel: "sms", recorded: false }]);
    expect(await w.t.run((ctx) => currentPermission(ctx, alpha.companyId, recipient, "sms", "operational"))).toMatchObject({ status: "withdrawn" });
  });

  it("files applications through Recruiter's own intake, with no offer, rejection or hire", async () => {
    const w = await world();
    const alpha = await granted(w, "owner-a", "Alpha Cleaning");
    const conn = await connect(alpha);
    const needId = await openRole(alpha);
    await openRole(alpha, "Office Cleaner");
    const roles = (await call(w.t, "GET", "/v1/roles", { key: conn.key })).body;
    expect(roles.data.map((role: { title: string }) => role.title).sort()).toEqual(["House Cleaner", "Office Cleaner"]);
    const roleId = roles.data.find((role: { title: string }) => role.title === "House Cleaner").id;

    const applied = await call(w.t, "POST", "/v1/applications", { key: conn.key, body: { ...APPLICATION_BODY, role_id: roleId }, idempotencyKey: "careers-7731" });
    expect(applied.status).toBe(202);
    expect(applied.body).toMatchObject({ object: "application", role_id: roleId, status: "received", external_id: "careers-7731" });
    const filed = await w.t.run(async (ctx) => ({ applications: await ctx.db.query("applications").collect(), applicants: await ctx.db.query("applicants").collect() }));
    expect(filed.applicants).toMatchObject([{ name: "Sam Okafor", email: "sam.okafor@example.com" }]);
    expect(filed.applications).toMatchObject([{ needId, source: "api", sourceApplicationId: "careers-7731" }]);
    expect(["offered", "hired", "rejected", "onboarding_handoff", "accepted"]).not.toContain(filed.applications[0].stage);
    // Applying lets the company email the applicant about this application; texts need their own consent.
    const recipient = { kind: "applicant" as const, id: filed.applicants[0]._id };
    expect(await w.t.run((ctx) => currentPermission(ctx, alpha.companyId, recipient, "email", "recruiting"))).toMatchObject({ status: "granted", source: "job_application" });
    expect(await w.t.run((ctx) => currentPermission(ctx, alpha.companyId, recipient, "sms", "recruiting"))).toBeNull();

    const twice = await call(w.t, "POST", "/v1/applications", { key: conn.key, body: { ...APPLICATION_BODY, external_id: "careers-7732", role_id: roleId }, idempotencyKey: "careers-7732" });
    expect(twice.body.error.code).toBe("duplicate_application");
    const closed = await call(w.t, "POST", "/v1/applications", { key: conn.key, body: { ...APPLICATION_BODY, external_id: "careers-7733", role_id: "role_00000000000000000000" }, idempotencyKey: "careers-7733" });
    expect(closed.body.error).toMatchObject({ code: "role_not_open", param: "role_id" });
    const emailConsent = await call(w.t, "POST", "/v1/applications", { key: conn.key, body: { ...APPLICATION_BODY, external_id: "c-9", role_id: roleId, consent: [{ ...inquiry().consent[0], channel: "email" }] }, idempotencyKey: "c-9" });
    expect(emailConsent.body.error).toMatchObject({ code: "validation_failed", param: "consent" });

    expect((await call(w.t, "GET", `/v1/applications/${applied.body.id}`, { key: conn.key })).body).toMatchObject({ id: applied.body.id, role_id: roleId });
    const event = (await w.t.run((ctx) => ctx.db.query("events").collect())).find((row) => row.type === "application.received")!;
    expect(event.actor).toMatchObject({ kind: "integration", connectionId: conn.connectionId });
  });

  it("leave agent work to the agents' own rules: a paused Sales holds the run, and an applicant is texted only with their own consent", async () => {
    const w = await world();
    const alpha = await granted(w, "owner-a", "Alpha Cleaning");
    const conn = await connect(alpha);
    await w.t.run((ctx) => ctx.db.patch(alpha.companyId, { pausedAgents: ["sales"] }));
    expect((await submit(w.t, conn.key, inquiry({ consent: undefined }), "h-1")).status).toBe(202);
    const [run] = await w.t.run((ctx) => ctx.db.query("salesRuns").collect());
    await w.t.mutation(internal.salesAgent.begin, { runId: run._id });
    expect(await w.t.run((ctx) => ctx.db.get(run._id))).toMatchObject({ status: "skipped", heldForPause: true });
    // The inquiry is on file as the customer's own message; nothing went out.
    expect((await w.t.run((ctx) => ctx.db.query("salesMessages").collect())).map((row) => row.direction)).toEqual(["in"]);
    // The only message on file is the Owner's own welcome notice from signing up.
    expect((await w.t.run((ctx) => ctx.db.query("messages").collect())).map((row) => row.purpose)).toEqual(["member_notice"]);

    await openRole(alpha);
    const roleId = (await call(w.t, "GET", "/v1/roles", { key: conn.key })).body.data[0].id as string;
    const textConsent = { ...inquiry().consent[0], disclosure_text: "I agree to receive texts from Alpha Cleaning about my application. Reply STOP to opt out." };
    await call(w.t, "POST", "/v1/applications", { key: conn.key, body: { ...APPLICATION_BODY, role_id: roleId, consent: [textConsent] }, idempotencyKey: "j-1" });
    await call(w.t, "POST", "/v1/applications", { key: conn.key, body: { ...APPLICATION_BODY, external_id: "j-2", role_id: roleId, applicant: { name: "Lee Park", email: "lee@example.com", phone: "+1 512 555 0177" } }, idempotencyKey: "j-2" });
    const applicants = await w.t.run((ctx) => ctx.db.query("applicants").collect());
    expect(applicants.find((row) => row.name === "Sam Okafor")!.smsConsent).toMatchObject({ phone: "15125550199", wording: textConsent.disclosure_text });
    // A phone number alone is not permission to text.
    expect(applicants.find((row) => row.name === "Lee Park")!.smsConsent).toBeUndefined();
  });

  it("lists a connection's own records newest first, a page at a time", async () => {
    const w = await world();
    const alpha = await granted(w, "owner-a", "Alpha Cleaning");
    const conn = await connect(alpha);
    const other = await connect(alpha, { name: "Landing page" });
    const ids: string[] = [];
    for (let i = 0; i < 5; i += 1) ids.push((await submit(w.t, conn.key, inquiry({ external_id: `l-${i}`, consent: undefined, contact: { name: `Person ${i}`, email: `p${i}@example.com` } }), `l-${i}`)).body.id);
    await submit(w.t, other.key, inquiry({ external_id: "o-1", consent: undefined, contact: { name: "Other", email: "other@example.com" } }), "o-1");

    const first = await call(w.t, "GET", "/v1/inquiries?limit=2", { key: conn.key });
    expect(first.body).toMatchObject({ has_more: true, next_starting_after: ids[3] });
    expect(first.body.data.map((row: { id: string }) => row.id)).toEqual([ids[4], ids[3]]);
    const second = await call(w.t, "GET", `/v1/inquiries?limit=2&starting_after=${first.body.next_starting_after}`, { key: conn.key });
    expect(second.body.data.map((row: { id: string }) => row.id)).toEqual([ids[2], ids[1]]);
    const third = await call(w.t, "GET", `/v1/inquiries?limit=2&starting_after=${second.body.next_starting_after}`, { key: conn.key });
    expect(third.body).toMatchObject({ has_more: false, next_starting_after: null, data: [{ id: ids[0] }] });
    // Another connection of the same company doesn't see these: status reads default to what a connection sent.
    expect((await call(w.t, "GET", "/v1/inquiries", { key: other.key })).body.data).toHaveLength(1);
    expect((await call(w.t, "GET", "/v1/inquiries?limit=500", { key: conn.key })).body.error.code).toBe("invalid_query");
  });

  it("test keys are checked like live ones but never make real records, messages or consent", async () => {
    const w = await world();
    const alpha = await granted(w, "owner-a", "Alpha Cleaning");
    const conn = await connect(alpha, { mode: "test" });
    expect(conn.key).toMatch(/^sel_test_/);
    const liveKey = (await alpha.as.mutation(api.developer.createKey, { companyId: alpha.companyId, connectionId: conn.connectionId, mode: "live", label: "Live", scopes: ALL_SCOPES })).key;
    const testHook = await endpoint(alpha, conn.connectionId, { mode: "test", url: "https://hooks.example.com/test" });
    await endpoint(alpha, conn.connectionId, { mode: "live" });
    const inbox = receiver();

    const sent = await submit(w.t, conn.key, inquiry(), "t-1");
    expect(sent.status).toBe(202);
    expect(sent.body).toMatchObject({ livemode: false, status: "received", consent: [{ channel: "sms", recorded: false }] });
    expect((await submit(w.t, conn.key, { ...inquiry(), consent: true }, "t-2")).status).toBe(422);
    const tables = await w.t.run(async (ctx) => ({
      customers: await ctx.db.query("customers").collect(),
      opportunities: await ctx.db.query("salesOpportunities").collect(),
      runs: await ctx.db.query("salesRuns").collect(),
      permissions: await ctx.db.query("contactPermissions").collect(),
    }));
    expect(tables).toEqual({ customers: [], opportunities: [], runs: [], permissions: [] });
    // Test and live records never mix.
    expect((await call(w.t, "GET", `/v1/inquiries/${sent.body.id}`, { key: liveKey })).status).toBe(404);
    expect((await call(w.t, "GET", `/v1/inquiries/${sent.body.id}`, { key: conn.key })).body).toMatchObject({ livemode: false });
    // The test event goes only to the test endpoint.
    await deliverPending(w.t);
    expect(inbox.received.map((row) => row.url)).toEqual(["https://hooks.example.com/test"]);
    expect(JSON.parse(inbox.received[0].body)).toMatchObject({ type: "inquiry.created", livemode: false });
    expect(await verifySignature(inbox.received[0].headers["selestial-signature"], inbox.received[0].body, testHook.secret, Math.floor(Date.now() / 1000))).toBe(true);
  });
});

// ── Limits ─────────────────────────────────────────────────────────────────────────────────────

describe("limits", () => {
  it("answer 429 with Retry-After, per key each minute and per company each day", async () => {
    const w = await world();
    const alpha = await granted(w, "owner-a", "Alpha Cleaning");
    await w.staff.mutation(api.developerStaff.setLimits, { companyId: alpha.companyId, requestsPerMinute: 2, testWritesPerDay: 1, reason: "Testing the limits." });
    const conn = await connect(alpha, { mode: "test" });
    expect((await call(w.t, "GET", "/v1/connection", { key: conn.key })).body.limits).toMatchObject({ requests_per_minute: 2, submissions_per_day: 1, submissions_remaining_today: 1 });
    expect((await call(w.t, "GET", "/v1/inquiries", { key: conn.key })).headers.get("ratelimit-remaining")).toBe("0");
    const limited = await call(w.t, "GET", "/v1/inquiries", { key: conn.key });
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
    vi.setSystemTime(NOW + MINUTE + 1000);
    expect((await submit(w.t, conn.key, inquiry({ consent: undefined }), "d-1")).status).toBe(202);
    const daily = await submit(w.t, conn.key, inquiry({ external_id: "d-2", consent: undefined }), "d-2");
    expect(daily.status).toBe(429);
    expect(daily.body.error.message).toMatch(/1 test submissions a day/);
    // Limits are proposals staff can set per company; an Owner can't.
    expect(await refusal(alpha.as.mutation(api.developerStaff.setLimits, { companyId: alpha.companyId, requestsPerMinute: 1000, reason: "More." }))).toMatch(/not found/i);
  });
});

// ── Webhooks ───────────────────────────────────────────────────────────────────────────────────

describe("webhooks", () => {
  it("refuse destinations that could reach a private network, at setup and again before each delivery", async () => {
    const w = await world();
    const alpha = await granted(w, "owner-a", "Alpha Cleaning");
    const conn = await connect(alpha);
    for (const url of ["http://hooks.example.com/x", "https://127.0.0.1/x", "https://[::1]/x", "https://localhost/x", "https://printer.local/x", "https://hooks.example.com:8443/x", "https://user:pw@hooks.example.com/x", "https://app.selestial.io/x", "https://happy-otter-123.convex.site/x"]) {
      expect(await refusal(endpoint(alpha, conn.connectionId, { url })), url).toBeTruthy();
    }
    await endpoint(alpha, conn.connectionId);
    // The name resolves to a private address: nothing is sent.
    const inbox = receiver(() => 200, "10.0.0.5");
    await submit(w.t, conn.key, inquiry({ consent: undefined }), "s-1");
    await deliverPending(w.t);
    expect(inbox.received).toEqual([]);
    expect((await deliveries(w.t))[0]).toMatchObject({ status: "pending", lastResult: "unsafe_destination" });
  });

  it("never follow a redirect, retry with backoff, give up after the last attempt, and turn off an endpoint that keeps failing", async () => {
    const w = await world();
    const alpha = await granted(w, "owner-a", "Alpha Cleaning");
    const conn = await connect(alpha);
    const hook = await endpoint(alpha, conn.connectionId, { events: ["inquiry.created"] });
    const inbox = receiver((n) => (n === 1 ? 302 : 500));
    await submit(w.t, conn.key, inquiry({ consent: undefined }), "r-1");
    const [delivery] = await deliveries(w.t);
    await w.t.action(internal.developerWebhooks.deliver, { deliveryId: delivery._id });
    expect(inbox.received).toHaveLength(1);
    const retrying = (await w.t.run((ctx) => ctx.db.get(delivery._id)))!;
    expect(retrying).toMatchObject({ status: "pending", attempts: 1, lastResult: "redirect" });
    expect(Math.abs(retrying.nextAttemptAt! - retrying.lastAttemptAt! - RETRY_SCHEDULE_MINUTES[0] * MINUTE)).toBeLessThan(1000);

    for (let attempt = 2; attempt <= RETRY_SCHEDULE_MINUTES.length + 1; attempt += 1) await w.t.action(internal.developerWebhooks.deliver, { deliveryId: delivery._id });
    expect(await w.t.run((ctx) => ctx.db.get(delivery._id))).toMatchObject({ status: "failed", attempts: RETRY_SCHEDULE_MINUTES.length + 1, lastResult: "500" });
    // The same event id every time: a receiver can tell a repeat.
    expect(new Set(inbox.received.map((row) => row.headers["selestial-event-id"])).size).toBe(1);
    // The failure never touched the inquiry itself.
    expect(await w.t.run((ctx) => ctx.db.query("salesOpportunities").collect())).toHaveLength(1);
    const view = (await alpha.as.query(api.developer.webhooks, { companyId: alpha.companyId }))[0];
    expect(view.deliveries[0]).toMatchObject({ status: "failed", result: expect.stringMatching(/error|500/i) });

    // Four more deliveries that fail for good turn the endpoint off and record why.
    for (let i = 2; i <= 5; i += 1) {
      await submit(w.t, conn.key, inquiry({ external_id: `r-${i}`, consent: undefined, contact: { name: `P ${i}`, email: `r${i}@example.com` } }), `r-${i}`);
      const next = (await deliveries(w.t)).find((row) => row.status === "pending")!;
      for (let attempt = 1; attempt <= RETRY_SCHEDULE_MINUTES.length + 1; attempt += 1) await w.t.action(internal.developerWebhooks.deliver, { deliveryId: next._id });
    }
    expect(await w.t.run((ctx) => ctx.db.get(hook.id))).toMatchObject({ status: "disabled", disabledReason: "failures" });
    const events = await w.t.run((ctx) => ctx.db.query("events").collect());
    expect(events.some((event) => event.type === "webhook_endpoint.disabled" && event.actor.kind === "system")).toBe(true);
    // A turned-off endpoint gets nothing new; a test event still reaches it so the Owner can check it.
    await submit(w.t, conn.key, inquiry({ external_id: "r-6", consent: undefined, contact: { name: "P 6", email: "r6@example.com" } }), "r-6");
    expect((await deliveries(w.t)).filter((row) => row.status === "pending")).toEqual([]);
    const sentBefore = inbox.received.length;
    await alpha.as.mutation(api.developer.sendTestEvent, { companyId: alpha.companyId, endpointId: hook.id });
    await deliverPending(w.t);
    expect(inbox.received).toHaveLength(sentBefore + 1);
    expect(JSON.parse(inbox.received.at(-1)!.body)).toMatchObject({ type: "endpoint.test" });
  });

  it("replay the same event, sign with both secrets while one is being replaced, and recheck access before every delivery", async () => {
    const w = await world();
    const alpha = await granted(w, "owner-a", "Alpha Cleaning");
    const conn = await connect(alpha);
    const hook = await endpoint(alpha, conn.connectionId, { events: ["inquiry.created"] });
    const inbox = receiver();
    await submit(w.t, conn.key, inquiry({ consent: undefined }), "x-1");
    await deliverPending(w.t);
    const [first] = await deliveries(w.t);
    expect(first.status).toBe("delivered");

    await alpha.as.mutation(api.developer.redeliver, { companyId: alpha.companyId, deliveryId: first._id });
    await deliverPending(w.t);
    expect(inbox.received).toHaveLength(2);
    expect(inbox.received[1].body).toBe(inbox.received[0].body);
    expect(inbox.received[1].headers["selestial-event-id"]).toBe(inbox.received[0].headers["selestial-event-id"]);
    expect(inbox.received[1].headers["selestial-delivery-id"]).not.toBe(inbox.received[0].headers["selestial-delivery-id"]);

    const rotated = await alpha.as.mutation(api.developer.rotateEndpointSecret, { companyId: alpha.companyId, endpointId: hook.id });
    await alpha.as.mutation(api.developer.redeliver, { companyId: alpha.companyId, deliveryId: first._id });
    await deliverPending(w.t);
    const signed = inbox.received[2];
    const now = Math.floor(Date.now() / 1000);
    expect(signed.headers["selestial-signature"].match(/v1=/g)).toHaveLength(2);
    expect(await verifySignature(signed.headers["selestial-signature"], signed.body, hook.secret, now)).toBe(true);
    expect(await verifySignature(signed.headers["selestial-signature"], signed.body, rotated.secret, now)).toBe(true);
    // A day later only the new secret signs.
    vi.setSystemTime(NOW + 25 * HOUR);
    await alpha.as.mutation(api.developer.redeliver, { companyId: alpha.companyId, deliveryId: first._id });
    await deliverPending(w.t);
    const later = inbox.received[3];
    expect(await verifySignature(later.headers["selestial-signature"], later.body, hook.secret, Math.floor(Date.now() / 1000))).toBe(false);
    expect(await verifySignature(later.headers["selestial-signature"], later.body, rotated.secret, Math.floor(Date.now() / 1000))).toBe(true);
    // A signature checked long after it was made is refused: the timestamp is signed too.
    expect(await verifySignature(later.headers["selestial-signature"], later.body, rotated.secret, Math.floor(Date.now() / 1000) + 3600)).toBe(false);

    // Access suspended after an event was queued: the delivery is cancelled, nothing is sent.
    await submit(w.t, conn.key, inquiry({ external_id: "x-2", consent: undefined, contact: { name: "Kai", email: "kai@example.com" } }), "x-2");
    await w.staff.mutation(api.developerStaff.decide, { companyId: alpha.companyId, status: "suspended", reason: "Checking traffic." });
    await deliverPending(w.t);
    expect(inbox.received).toHaveLength(4);
    expect((await deliveries(w.t)).find((row) => row.status === "cancelled")).toMatchObject({ cancelledReason: expect.any(String) });
    // Replays stop too while access is off.
    expect(await refusal(alpha.as.mutation(api.developer.redeliver, { companyId: alpha.companyId, deliveryId: first._id }))).toBeTruthy();
  });

  it("never show a signing secret or key again after it was made, to the Owner or to staff", async () => {
    const w = await world();
    const alpha = await granted(w, "owner-a", "Alpha Cleaning");
    const conn = await connect(alpha);
    const hook = await endpoint(alpha, conn.connectionId);
    const views = JSON.stringify([
      await alpha.as.query(api.developer.webhooks, { companyId: alpha.companyId }),
      await alpha.as.query(api.developer.keys, { companyId: alpha.companyId }),
      await alpha.as.query(api.developer.overview, { companyId: alpha.companyId }),
      await w.staff.query(api.developerStaff.company, { companyId: alpha.companyId }),
    ]);
    expect(views).not.toContain(hook.secret);
    expect(views).not.toContain(conn.key);
    expect(views).not.toMatch(/sealedSecret|secretHash/);
    await alpha.as.mutation(api.developer.deleteEndpoint, { companyId: alpha.companyId, endpointId: hook.id });
    expect(await alpha.as.query(api.developer.webhooks, { companyId: alpha.companyId })).toEqual([]);
  });
});

describe("removed endpoints and old logs", () => {
  it("a new endpoint gets events however many endpoints were added and removed before it", async () => {
    const w = await world();
    const alpha = await granted(w, "owner-a", "Alpha Cleaning");
    const conn = await connect(alpha);
    // More removed endpoints than one read of the connection's endpoints takes.
    for (let i = 0; i < 25; i += 1) {
      const old = await endpoint(alpha, conn.connectionId);
      await alpha.as.mutation(api.developer.deleteEndpoint, { companyId: alpha.companyId, endpointId: old.id });
    }
    const hook = await endpoint(alpha, conn.connectionId, { events: ["inquiry.created"] });
    const inbox = receiver();
    await submit(w.t, conn.key, inquiry({ consent: undefined }), "late-1");
    expect((await deliveries(w.t)).map((row) => row.endpointId)).toEqual([hook.id]);
    await deliverPending(w.t);
    expect(inbox.received).toHaveLength(1);
  });

  it("removed endpoints don't count toward the endpoint limit, and live ones still do", async () => {
    const w = await world();
    const alpha = await granted(w, "owner-a", "Alpha Cleaning");
    const conn = await connect(alpha);
    for (let i = 0; i < 55; i += 1) {
      const old = await endpoint(alpha, conn.connectionId);
      await alpha.as.mutation(api.developer.deleteEndpoint, { companyId: alpha.companyId, endpointId: old.id });
    }
    // Live endpoints are still counted, past the removed ones.
    let made = 0;
    let refused = "";
    for (let i = 0; i < 8; i += 1) {
      try {
        await endpoint(alpha, conn.connectionId);
        made += 1;
      } catch (error) {
        refused = String(error);
      }
    }
    // The limit is reached by live endpoints, not crowded out by the removed ones before them.
    expect(made).toBeGreaterThan(0);
    expect(made).toBeLessThan(8);
    expect(refused).toMatch(/webhook endpoints/);
    const live = (await w.t.run((ctx) => ctx.db.query("webhookEndpoints").collect())).filter((row) => row.deletedAt === undefined);
    expect(live.length).toBe(made);
  });

  it("the daily cleanup keeps going until every request log row past its keeping time is gone", async () => {
    const w = await world();
    const alpha = await granted(w, "owner-a", "Alpha Cleaning");
    const conn = await connect(alpha);
    const old = NOW - 40 * DAY;
    await w.t.run(async (ctx) => {
      for (let i = 0; i < 1234; i += 1) await ctx.db.insert("apiRequests", { companyId: alpha.companyId, connectionId: conn.connectionId, apiKeyId: conn.apiKeyId, mode: "live", requestId: `req_old_${i}`, method: "GET", route: "/v1/inquiries", status: 200, at: old + i });
      await ctx.db.insert("apiRequests", { companyId: alpha.companyId, connectionId: conn.connectionId, apiKeyId: conn.apiKeyId, mode: "live", requestId: "req_recent", method: "GET", route: "/v1/inquiries", status: 200, at: NOW - DAY });
    });
    await w.t.mutation(internal.developerWebhooks.cleanup, {});
    await w.t.finishAllScheduledFunctions(vi.runAllTimers);
    const left = await w.t.run((ctx) => ctx.db.query("apiRequests").collect());
    expect(left.filter((row) => row.at < NOW - 30 * DAY)).toEqual([]);
    expect(left.some((row) => row.requestId === "req_recent")).toBe(true);
  });
});
