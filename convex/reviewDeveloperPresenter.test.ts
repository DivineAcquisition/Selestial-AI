/**
 * @vitest-environment edge-runtime
 *
 * Platform review (P2-103, P2-104, P3-096, P3-097, P3-098, P4-098): Developer API v1 and outbound webhooks, and the
 * presenter demo's reset. Nothing reaches the network: webhook deliveries go to a stand-in receiver, and the
 * presenter demo runs on its simulated providers.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, HOUR, NOW, person, refusal, staffWith, start, type T } from "../tests/harness";
import { DEMO_ENV, demoBackendForEachTest, presenter, settle } from "../tests/presenterHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { setWebhookFetchForTests } from "./developerWebhooks";
import { WEBSITE_INQUIRY_BODY } from "./lib/developer/examples";

type As = ReturnType<T["withIdentity"]>;
type Company = { as: As; companyId: Id<"companies"> };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Answer = { status: number; body: any; headers: Headers };

const STAFF = { subject: "staff-admin", email: "staff-admin@example.com", name: "Riley Staff" };
const ALL_SCOPES = ["inquiries:write", "inquiries:read", "applications:write", "applications:read", "consent:write"];
const HOOK_URL = "https://hooks.example.com/selestial";
const MINUTE = 60_000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  process.env.MAILBOX_TOKEN_KEY = btoa(String.fromCharCode(...new Uint8Array(32).map((_, i) => i + 1)));
});

afterEach(() => {
  setWebhookFetchForTests(null);
  delete process.env.MAILBOX_TOKEN_KEY;
  vi.useRealTimers();
});

// ── Helpers (as in convex/developer.test.ts) ───────────────────────────────────────────────────

async function world() {
  const t = start();
  await staffWith(t, STAFF, []);
  return { t, staff: t.withIdentity(person(STAFF.subject)) };
}
type World = Awaited<ReturnType<typeof world>>;

async function granted(w: World, subject: string, name: string): Promise<Company> {
  const made = await company(w.t, subject, name);
  await w.t.run((ctx) => ctx.db.patch(made.companyId, { plan: "operate" }));
  await made.as.mutation(api.developer.requestAccess, { companyId: made.companyId, useCase: "Send quote requests from our own website to Selestial.", kind: "own" });
  await w.staff.mutation(api.developerStaff.decide, { companyId: made.companyId, status: "granted", reason: "Pilot customer." });
  return made;
}

async function connect(c: Company) {
  const connectionId = await c.as.mutation(api.developer.createConnection, { companyId: c.companyId, name: "Website quote form", scopes: ALL_SCOPES });
  const made = await c.as.mutation(api.developer.createKey, { companyId: c.companyId, connectionId, mode: "live", label: "Web server", scopes: ALL_SCOPES });
  return { connectionId, key: made.key };
}

async function call(t: T, method: string, path: string, opts: { key?: string; body?: unknown; idempotencyKey?: string } = {}): Promise<Answer> {
  const headers: Record<string, string> = { ...(opts.key ? { authorization: `Bearer ${opts.key}` } : {}) };
  let body: string | undefined;
  if (opts.body !== undefined) {
    body = JSON.stringify(opts.body);
    headers["content-type"] = "application/json";
  }
  if (opts.idempotencyKey) headers["idempotency-key"] = opts.idempotencyKey;
  const response = await t.fetch(path, { method, headers, body });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null, headers: response.headers };
}

function inquiry(extra: Record<string, unknown> = {}) {
  return { ...WEBSITE_INQUIRY_BODY, consent: WEBSITE_INQUIRY_BODY.consent.map((entry) => ({ ...entry, captured_at: new Date(NOW - HOUR).toISOString() })), ...extra };
}

const submit = (t: T, key: string, body: unknown, idempotencyKey: string) => call(t, "POST", "/v1/inquiries", { key, body, idempotencyKey });

function receiver(address = "93.184.216.34") {
  const received: { url: string; body: string }[] = [];
  setWebhookFetchForTests(async (url, init) => {
    if (url.startsWith("https://cloudflare-dns.com/dns-query")) {
      const type = new URL(url).searchParams.get("type");
      return new Response(JSON.stringify({ Answer: type === "A" ? [{ type: 1, data: address }] : [] }), { status: 200 });
    }
    received.push({ url, body: String(init.body) });
    return new Response("thanks", { status: 200 });
  });
  return { received };
}

async function deliveries(t: T) {
  return t.run(async (ctx) => await ctx.db.query("webhookDeliveries").collect());
}

async function deliverPending(t: T) {
  const waiting = (await deliveries(t)).filter((row) => row.status === "pending");
  for (const row of waiting) await t.action(internal.developerWebhooks.deliver, { deliveryId: row._id });
  return waiting.length;
}

// ── A company Selestial suspended ─────────────────────────────────────────────────────────────

describe("a company Selestial suspended (suspendedAt)", { timeout: 30_000 }, () => {
  // P2-103. Before the repair: a suspended company's key still read and wrote (200/202 and a new opportunity), though the
  // docs say a request needs "the company is not suspended, closing or deleted".
  it("refuses API requests while the company is suspended", async () => {
    const w = await world();
    const alpha = await granted(w, "owner-a", "Alpha Cleaning");
    const { key } = await connect(alpha);
    await w.t.run((ctx) => ctx.db.patch(alpha.companyId, { suspendedAt: Date.now() }));

    const described = await call(w.t, "GET", "/v1/connection", { key });
    expect(described.status).toBe(403);
    const sent = await submit(w.t, key, inquiry({ consent: undefined }), "suspended-1");
    expect(sent.status).toBe(403);
    expect(sent.body.error.code).toBe("company_unavailable");
    const opportunities = await w.t.run(async (ctx) => (await ctx.db.query("salesOpportunities").collect()).filter((row) => row.companyId === alpha.companyId));
    expect(opportunities).toHaveLength(0);
  });

  // P2-104. Before the repair: an event queued before the suspension was still POSTed to the receiver.
  it("sends no webhook for a company suspended after the event was queued", async () => {
    const w = await world();
    const alpha = await granted(w, "owner-a", "Alpha Cleaning");
    const { key, connectionId } = await connect(alpha);
    await alpha.as.mutation(api.developer.createEndpoint, { companyId: alpha.companyId, connectionId, url: HOOK_URL, events: ["inquiry.created"], mode: "live" });
    const inbox = receiver();
    const sent = await submit(w.t, key, inquiry({ consent: undefined }), "before-suspension");
    expect(sent.status).toBe(202);
    await w.t.run((ctx) => ctx.db.patch(alpha.companyId, { suspendedAt: Date.now() }));

    expect(await deliverPending(w.t)).toBeGreaterThan(0);
    expect(inbox.received).toHaveLength(0);
  });
});

// ── status_changed_at ──────────────────────────────────────────────────────────────────────────

describe("status_changed_at", { timeout: 30_000 }, () => {
  // P3-096. Before the repair: the half-hourly sweep moved an unchanged record to the back of its line by rewriting
  // statusAt, so status_changed_at ("When the status last changed.") showed the sweep's time.
  it("does not move when the sweep finds the status unchanged", async () => {
    const w = await world();
    const alpha = await granted(w, "owner-a", "Alpha Cleaning");
    const { key } = await connect(alpha);
    const sent = await submit(w.t, key, inquiry({ consent: undefined }), "drift-1");
    expect(sent.status).toBe(202);

    vi.setSystemTime(NOW + 31 * MINUTE);
    await w.t.mutation(internal.developerWebhooks.sweep, {});

    const read = await call(w.t, "GET", `/v1/inquiries/${sent.body.id}`, { key });
    expect(read.status).toBe(200);
    expect(read.body.status).toBe(sent.body.status);
    expect(read.body.status_changed_at).toBe(sent.body.status_changed_at);
  });
});

// ── An Idempotency-Key used again after its 24 hours ───────────────────────────────────────────

describe("an Idempotency-Key after its keeping time", { timeout: 30_000 }, () => {
  // P3-097. Before the repair: inquiries without an external_id were deduplicated on the Idempotency-Key for good, so a
  // different person's inquiry sent with a reused key after 24 hours was answered duplicate: true and never reached Sales.
  it("files a different inquiry sent with the same key more than 24 hours later", async () => {
    const w = await world();
    const alpha = await granted(w, "owner-a", "Alpha Cleaning");
    const { key } = await connect(alpha);
    const first = await submit(w.t, key, inquiry({ external_id: undefined, consent: undefined }), "order-1");
    expect(first.status).toBe(202);

    vi.setSystemTime(NOW + 25 * HOUR);
    const second = await submit(
      w.t,
      key,
      inquiry({ external_id: undefined, consent: undefined, contact: { name: "Avery Chen", email: "avery@example.com" }, message: "A move-out clean for a two bedroom apartment." }),
      "order-1",
    );
    expect(second.body.duplicate).not.toBe(true);
    expect(second.body.id).not.toBe(first.body.id);
    const opportunities = await w.t.run(async (ctx) => (await ctx.db.query("salesOpportunities").collect()).filter((row) => row.companyId === alpha.companyId));
    expect(opportunities).toHaveLength(2);
  });
});

// ── A presenter reset that fails after making its company ──────────────────────────────────────

describe("a presenter reset that fails after creating the company", { timeout: 30_000 }, () => {
  demoBackendForEachTest();

  // P3-098. Before the repair: preparing the company rolled back before the run recorded it, so the failed run's clean-up
  // skipped it and it stayed open for good (not paused, not excluded from counts, in the presenter's company list).
  it("closes the company it made when preparing it fails", async () => {
    const t = start();
    // A company outside the demo to hang the taken numbers on (made with the demo settings off for a moment).
    const saved = { PRESENTER_DEMO: process.env.PRESENTER_DEMO, DEMO_DEPLOYMENT: process.env.DEMO_DEPLOYMENT };
    delete process.env.PRESENTER_DEMO;
    delete process.env.DEMO_DEPLOYMENT;
    const filler = await company(t, "filler", "Filler Co");
    Object.assign(process.env, DEMO_ENV, saved);
    // Every fictional demo number is in use, so prepareCompany's freeNumber() refuses.
    await t.run(async (ctx) => {
      for (let n = 50; n < 100; n += 1) {
        await ctx.db.insert("complianceProfiles", {
          companyId: filler.companyId,
          identity: {},
          messaging: { senderName: "Filler", smsNumber: `+125455501${n}`, emailFromAddress: "filler@example.com", registration: { status: "approved", updatedAt: Date.now(), updatedBy: "staff" }, quietHours: { start: "21:00", end: "08:00", appliesToOperational: false }, frequency: { marketingPerWeek: 2, recruitingPerWeek: 7 } },
          updatedAt: Date.now(),
        });
      }
    });

    const said = await refusal(t.withIdentity(presenter).action(api.presenter.reset, { confirm: "RESET" }));
    expect(said).toMatch(/did not finish/);
    expect(said).toMatch(/Every demo texting number is in use/);
    const presenters = () => t.run(async (ctx) => (await ctx.db.query("companies").collect()).filter((row) => row.createdBy === presenter.subject));
    // The reset did make its company before it failed.
    expect(await presenters()).toHaveLength(1);
    await settle(t);

    // Once the failed run is cleaned up, none of the presenter's companies is left open (closed, or purged away).
    expect((await presenters()).filter((row) => row.closingAt === undefined)).toEqual([]);
  });
});

// ── What a failed reset says ───────────────────────────────────────────────────────────────────

describe("the words a failed presenter reset shows", { timeout: 30_000 }, () => {
  demoBackendForEachTest();

  // P4-098. Before the repair: the refusal and the run showed the error's data as JSON ({"code":"invalid","message":…}).
  it("says why in plain words, without the error's JSON", async () => {
    const t = start();
    const saved = { PRESENTER_DEMO: process.env.PRESENTER_DEMO, DEMO_DEPLOYMENT: process.env.DEMO_DEPLOYMENT };
    delete process.env.PRESENTER_DEMO;
    delete process.env.DEMO_DEPLOYMENT;
    const filler = await company(t, "filler", "Filler Co");
    Object.assign(process.env, DEMO_ENV, saved);
    await t.run(async (ctx) => {
      for (let n = 50; n < 100; n += 1) {
        await ctx.db.insert("complianceProfiles", {
          companyId: filler.companyId,
          identity: {},
          messaging: { senderName: "Filler", smsNumber: `+125455501${n}`, emailFromAddress: "filler@example.com", registration: { status: "approved", updatedAt: Date.now(), updatedBy: "staff" }, quietHours: { start: "21:00", end: "08:00", appliesToOperational: false }, frequency: { marketingPerWeek: 2, recruitingPerWeek: 7 } },
          updatedAt: Date.now(),
        });
      }
    });

    const said = await refusal(t.withIdentity(presenter).action(api.presenter.reset, { confirm: "RESET" }));
    expect(said).toMatch(/^The reset did not finish: Every demo texting number is in use\./);
    const runs = await t.run(async (ctx) => await ctx.db.query("presenterRuns").collect());
    expect(runs.map((row) => row.problem)).toEqual([expect.stringMatching(/^Every demo texting number is in use\./)]);
  });
});
