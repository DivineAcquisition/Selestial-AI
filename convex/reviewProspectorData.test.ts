/**
 * Platform review (P2-126, P2-127, P2-128, P2-129, P3-117, P3-118, P3-119, P3-120, P3-121, P3-122, P3-123, P3-124,
 * P4-100): Prospector's data, research, imports, handoff and workspace. All network traffic goes to the `.example`
 * fixtures in tests/prospectorFixtures.ts; keys are fake.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { billing } from "../tests/setupBilling";
import { addMember, company, drainScheduled, start, type T } from "../tests/harness";
import { homeSpec, publish } from "../tests/salesHarness";
import { fixtures, page, prospectorTransport, type Fixtures } from "../tests/prospectorFixtures";
import { setProspectorTransportForTests } from "./lib/prospector/providers/transport";
import { blankSpec } from "./lib/services/spec";
import { releaseAgentForTests } from "./lib/billing/catalog";

// Prospector is coming soon (the Owner's decision of December 7, 2026): these tests run its workflows as they will
// run once released (convex/prospector.test.ts checks that, unreleased, it starts and sends nothing).
beforeAll(() => releaseAgentForTests("prospector"));
afterAll(() => releaseAgentForTests("prospector", false));

const AREAS = ["78701", "78702", "78703"];
const DAY = 24 * 60 * 60 * 1000;
// Monday 1 March 2027, 10:00 in Austin.
const MONDAY_10AM = Date.UTC(2027, 2, 1, 16, 0);

async function setup(t: T, subject = "owner-review", name = "Juniper Commercial Cleaning") {
  const owner = await company(t, subject, name);
  billing.seed(owner.companyId, { plan: "operate", grant: 1000 });
  await t.action(internal.billing.syncCompany, { companyId: owner.companyId });
  await t.run(async (ctx) => {
    const row = (await ctx.db.get(owner.companyId))!;
    await ctx.db.patch(owner.companyId, { businessSettings: { ...(row.businessSettings ?? {}), serviceAreas: AREAS } });
  });
  await owner.as.mutation(api.compliance.updateIdentity, { companyId: owner.companyId, tradingName: name, address: { line1: "100 Congress Ave", city: "Austin", region: "TX", postalCode: "78701", country: "US" } });
  await publish(owner.as, owner.companyId, homeSpec({ ...blankSpec("commercial"), name: "Office cleaning", summary: "Offices and clinics.", category: "commercial", pricing: { method: "custom_quote", fromCents: 25000, laborMinutes: null } }));
  return { t, ...owner };
}
type S = Awaited<ReturnType<typeof setup>>;

async function answers(s: S, change: Record<string, unknown> = {}) {
  await s.as.mutation(api.prospector.start, { companyId: s.companyId });
  const view = await s.as.query(api.prospector.onboarding, { companyId: s.companyId });
  const saved = view.settings!;
  return {
    companyId: s.companyId,
    mode: saved.mode,
    targets: ["office", "medical"],
    customSegments: saved.customSegments,
    roles: saved.roles,
    serviceIds: saved.serviceIds,
    claims: saved.claims,
    excludedPostalCodes: saved.excludedPostalCodes,
    limits: saved.limits,
    senderName: saved.senderName,
    postalAddress: saved.postalAddress,
    sources: saved.sources,
    ...change,
  } as unknown as Record<string, unknown> & { limits: Record<string, number>; sources: { hunter: boolean; apollo: boolean; dataAxle: boolean }; serviceIds: Id<"services">[] };
}

async function confirm(s: S, change: Record<string, unknown> = {}) {
  const args = await answers(s, change);
  return s.as.mutation(api.prospector.confirm, { ...args, acknowledged: true } as never) as Promise<{ runId: Id<"prospectorRuns">; already: boolean }>;
}

async function settle(t: T, runId: Id<"prospectorRuns">) {
  for (let i = 0; i < 80; i += 1) {
    await drainScheduled(t);
    const run = await t.run((ctx) => ctx.db.get(runId));
    if (run && run.status !== "queued" && run.status !== "running") return run;
  }
  throw new Error("The batch never settled.");
}

async function orgNamed(t: T, companyId: Id<"companies">, name: string) {
  return t.run(async (ctx) => (await ctx.db.query("prospectorOrganizations").collect()).find((row) => row.companyId === companyId && row.name === name) ?? null);
}

/** The fixture transport, with one kind of request answering an outage status until `state.failing` is turned off. */
function withOutage(fx: Fixtures, match: (url: URL) => boolean, status = 503) {
  const base = prospectorTransport(fx);
  const state = { failing: true };
  setProspectorTransportForTests(async (input, init) => {
    const url = new URL(input);
    if (match(url)) {
      if (state.failing) {
        fx.calls.push(`${(init.method ?? "GET").toUpperCase()} ${url.hostname}${url.pathname}`);
        return new Response(JSON.stringify({ errors: [{ id: "fixture", details: "fixture outage" }] }), { status, headers: { "content-type": "application/json" } });
      }
      if (url.hostname === "api.apollo.io") {
        fx.calls.push(`${(init.method ?? "GET").toUpperCase()} ${url.hostname}${url.pathname}`);
        return new Response(JSON.stringify({ organizations: [], people: [] }), { status: 200, headers: { "content-type": "application/json" } });
      }
    }
    return base(input, init);
  });
  return state;
}

/** One office in the area with a verified facilities manager, found through Hunter. */
function mapleViaHunter(fx: Fixtures) {
  fx.discover = [{ domain: "maple-offices.example", organization: "Maple Offices" }];
  fx.companies = { "maple-offices.example": { name: "Maple Offices", street: "200 Lamar Blvd", city: "Austin", state: "TX", postalCode: "78701", employees: 40 } };
  fx.people = { "maple-offices.example": [{ first: "Jordan", last: "Reyes", email: "jordan.reyes@maple-offices.example", position: "Facilities Manager" }] };
  fx.verify = { "jordan.reyes@maple-offices.example": "valid" };
  fx.sites["maple-offices.example"] = { home: page("Maple Offices", "Office space downtown.") };
}

const MAPLE_ROW = { name: "Maple Offices", website: "maple-offices.example", city: "Austin", state: "TX", postalCode: "78701" };

describe("Prospector imports", () => {
  let t: T;
  let fx: Fixtures;
  beforeEach(() => {
    t = start();
    fx = fixtures();
    setProspectorTransportForTests(prospectorTransport(fx));
  });
  afterEach(async () => {
    await drainScheduled(t);
    setProspectorTransportForTests(null);
    vi.unstubAllEnvs();
  });

  // P2-126. Before the repair: the upload card sends no industry, and a business with none failed the industry check,
  // so every business uploaded from the screen was set aside.
  it("researches an in-area business uploaded the way the upload card sends it (no industry)", async () => {
    const s = await setup(t);
    const { runId } = await confirm(s);
    expect((await settle(t, runId)).status).toBe("blocked");
    // Exactly the call src/components/app/prospector/upload.tsx makes: no `target`.
    await s.as.mutation(api.prospectorImports.importRows, { companyId: s.companyId, key: "list-ui", fileName: "austin.csv", rows: [{ name: "Harbor Dental", website: "harbor-dental.example", city: "Austin", state: "TX", postalCode: "78701" }], dryRun: false });
    await settle(t, runId);
    const harbor = (await orgNamed(t, s.companyId, "Harbor Dental"))!;
    expect(harbor.setAsideReason ?? "").not.toMatch(/Not one of the industries you chose/);
    expect(harbor.stage).not.toBe("set_aside");
  });

  // P3-117. Before the repair: rows in one file were keyed by domain or else by name, so the same business with and
  // without a website was imported twice.
  it("counts the same business twice in one file, once with a website and once without, as one", async () => {
    const s = await setup(t);
    await s.as.mutation(api.prospector.start, { companyId: s.companyId });
    const rows = [
      { name: "Harbor Dental", website: "harbor-dental.example", postalCode: "78701" },
      { name: "Harbor Dental", postalCode: "78701" },
    ];
    const preview = await s.as.mutation(api.prospectorImports.importRows, { companyId: s.companyId, key: "dupes", fileName: "dupes.csv", target: "medical", rows, dryRun: true });
    expect(preview).toMatchObject({ rows: 2, kept: 1, duplicates: 1 });
  });

  // P3-118. Before the repair: an address listed under two businesses was imported twice, verified and charged twice
  // and given two first emails.
  it("verifies and writes to an address listed under two businesses only once", async () => {
    vi.stubEnv("HUNTER_API_KEY", "hunter-fixture-key");
    vi.stubEnv("HUNTER_PLATFORM_USE", "approved");
    const s = await setup(t);
    fx.verify = { "sam@acme-pm.example": "valid" };
    await answers(s);
    const rows = [
      { name: "Oak Plaza", website: "oak-plaza.example", email: "sam@acme-pm.example", contactName: "Sam Ortiz", title: "Facilities Manager", postalCode: "78701" },
      { name: "Elm Tower", website: "elm-tower.example", email: "sam@acme-pm.example", contactName: "Sam Ortiz", title: "Facilities Manager", postalCode: "78702" },
    ];
    expect(await s.as.mutation(api.prospectorImports.importRows, { companyId: s.companyId, key: "pm", fileName: "pm.csv", target: "office", rows, dryRun: false })).toMatchObject({ kept: 2 });
    const { runId } = await confirm(s);
    await settle(t, runId);
    expect(fx.calls.filter((call) => call.endsWith("/v2/email-verifier"))).toHaveLength(1);
    const toSam = await t.run(async (ctx) => (await ctx.db.query("prospectorMessages").collect()).filter((m) => m.companyId === s.companyId && m.to === "sam@acme-pm.example"));
    expect(toSam).toHaveLength(1);
  });

  // P3-123. Before the repair: an address on the company's suppression list was imported, verified (spending credits)
  // and prepared for approval; only the send gate refused it.
  it("skips addresses on the company's suppression list: not imported, and never verified", async () => {
    vi.stubEnv("HUNTER_API_KEY", "hunter-fixture-key");
    vi.stubEnv("HUNTER_PLATFORM_USE", "approved");
    mapleViaHunter(fx);
    const s = await setup(t);
    fx.verify["sam@acme-pm.example"] = "valid";
    await answers(s);
    const suppressed = ["sam@acme-pm.example", "jordan.reyes@maple-offices.example"];
    await t.run(async (ctx) => {
      for (const address of suppressed) await ctx.db.insert("suppressions", { companyId: s.companyId, channel: "email", address, scope: "marketing", reason: "unsubscribe", at: Date.now() });
    });
    const rows = [{ name: "Oak Plaza", website: "oak-plaza.example", email: "sam@acme-pm.example", contactName: "Sam Ortiz", title: "Facilities Manager", postalCode: "78701" }];
    expect(await s.as.mutation(api.prospectorImports.importRows, { companyId: s.companyId, key: "suppressed", fileName: "pm.csv", target: "office", rows, dryRun: false })).toMatchObject({ kept: 1 });
    const contactWith = (email: string) => t.run(async (ctx) => (await ctx.db.query("prospectorContacts").collect()).find((c) => c.companyId === s.companyId && c.email === email) ?? null);
    expect(await contactWith("sam@acme-pm.example")).toBeNull();

    // Jordan is found through Hunter in the batch; the verify step skips the address and says why.
    const { runId } = await confirm(s);
    await settle(t, runId);
    expect(fx.calls.filter((call) => call.endsWith("/v2/email-verifier"))).toHaveLength(0);
    expect((await contactWith("jordan.reyes@maple-offices.example"))?.eligibility).toMatchObject({ ok: false, reason: expect.stringMatching(/suppression list/) });
    const written = await t.run(async (ctx) => (await ctx.db.query("prospectorMessages").collect()).filter((m) => m.companyId === s.companyId && suppressed.includes(m.to ?? "")));
    expect(written).toHaveLength(0);
  });
});

describe("Prospector research: paid lookups after a stop", () => {
  let t: T;
  let fx: Fixtures;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(MONDAY_10AM);
    t = start();
    fx = fixtures();
    setProspectorTransportForTests(prospectorTransport(fx));
    vi.stubEnv("HUNTER_API_KEY", "hunter-fixture-key");
    vi.stubEnv("HUNTER_PLATFORM_USE", "approved");
  });
  afterEach(async () => {
    await drainScheduled(t);
    setProspectorTransportForTests(null);
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  function mapleUpload() {
    fx.discover = [];
    fx.sites["maple-offices.example"] = { home: page("Maple Offices", "Office space downtown.") };
    fx.people = { "maple-offices.example": [{ first: "Jordan", last: "Reyes", email: "jordan.reyes@maple-offices.example", position: "Facilities Manager" }] };
    fx.verify = { "jordan.reyes@maple-offices.example": "valid" };
  }
  const jordan = (companyId: Id<"companies">) => t.run(async (ctx) => (await ctx.db.query("prospectorContacts").collect()).find((c) => c.companyId === companyId && c.email === "jordan.reyes@maple-offices.example") ?? null);

  // P3-119. Before the repair: a lookup refused at the monthly limit still marked its businesses "No email address
  // found", so the run resumed after the limit was raised never looked them up.
  it("looks a business up once the Owner raises the limit that stopped its lookup", async () => {
    mapleUpload();
    const s = await setup(t);
    const base = await answers(s);
    await s.as.mutation(api.prospectorImports.importRows, { companyId: s.companyId, key: "maple", fileName: "maple.csv", target: "office", rows: [MAPLE_ROW], dryRun: false });
    const { runId } = await confirm(s, { limits: { ...base.limits, monthlyCreditCap: 1 } });
    const blocked = await settle(t, runId);
    expect(blocked.status).toBe("blocked");
    expect(blocked.blockedReason).toMatch(/1-credit limit this month/);
    expect(fx.calls.some((call) => call.endsWith("/v2/domain-search"))).toBe(false);

    expect(await s.as.mutation(api.prospector.adjustStrategy, { ...(await answers(s)), limits: { ...base.limits, monthlyCreditCap: 1000 }, confirmWidening: true } as never)).toMatchObject({ applied: true });
    await settle(t, runId);
    expect(fx.calls.some((call) => call.endsWith("/v2/domain-search"))).toBe(true);
    expect(await jordan(s.companyId)).not.toBeNull();
  });

  // P3-120. Before the repair: a temporary Hunter outage marked the business researched with no contact, and its
  // released receipt counted as already done, so no later run tried again.
  it("tries a failed email lookup again once Hunter answers", async () => {
    mapleUpload();
    const outage = withOutage(fx, (url) => url.hostname === "api.hunter.io" && url.pathname.endsWith("/domain-search"));
    const s = await setup(t);
    await answers(s);
    await s.as.mutation(api.prospectorImports.importRows, { companyId: s.companyId, key: "maple", fileName: "maple.csv", target: "office", rows: [MAPLE_ROW], dryRun: false });
    const { runId } = await confirm(s);
    expect((await settle(t, runId)).blockedReason).toMatch(/Hunter isn't answering right now/);
    expect(fx.calls.filter((call) => call.endsWith("/v2/domain-search"))).toHaveLength(1);

    // Hunter answers again; well past the six hours the outage is remembered, the sweep picks the batch up.
    outage.failing = false;
    vi.setSystemTime(MONDAY_10AM + 7 * 60 * 60 * 1000);
    await t.mutation(internal.prospectorWork.sweep, {});
    await settle(t, runId);
    expect(fx.calls.filter((call) => call.endsWith("/v2/domain-search")).length).toBeGreaterThanOrEqual(2);
    expect(await jordan(s.companyId)).not.toBeNull();
  });
});

describe("Prospector and the company's own Apollo account", () => {
  const KEY = btoa(String.fromCharCode(...new Uint8Array(32).map((_, i) => i + 7)));
  const ENV = { APOLLO_CLIENT_ID: "apollo-client-test", APOLLO_CLIENT_SECRET: "apollo-secret-not-real", MAILBOX_TOKEN_KEY: KEY, CONVEX_SITE_URL: "https://deployment.convex.site.test", APP_ORIGIN: "https://app.selestial.test", APOLLO_PARTNER_USE: "approved" };
  let t: T;
  let fx: Fixtures;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(MONDAY_10AM);
    t = start();
    fx = fixtures();
    setProspectorTransportForTests(prospectorTransport(fx));
    for (const [key, value] of Object.entries(ENV)) vi.stubEnv(key, value);
  });
  afterEach(async () => {
    await drainScheduled(t);
    setProspectorTransportForTests(null);
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  async function connectApollo(s: S) {
    await s.as.mutation(api.prospector.start, { companyId: s.companyId });
    const { url } = await s.as.mutation(api.prospectorProviders.startApollo, { companyId: s.companyId });
    const state = new URLSearchParams(url.slice(url.indexOf("?") + 1)).get("state")!;
    const back = await t.fetch(`/oauth/apollo/callback?state=${encodeURIComponent(state)}&code=fixture-code`, { method: "GET" });
    expect(back.headers.get("location")).toMatch(/result=connected$/);
  }

  // P2-127. Before the repair: one temporary Apollo error replaced "connected" for good, so the company's Apollo
  // account was unused until it was reconnected.
  it("searches Apollo again after a passing outage, without reconnecting", async () => {
    const s = await setup(t);
    await connectApollo(s);
    const outage = withOutage(fx, (url) => url.hostname === "api.apollo.io");
    const { runId } = await confirm(s, { sources: { hunter: false, apollo: true, dataAxle: false } });
    expect((await settle(t, runId)).blockedReason).toMatch(/Apollo isn't answering right now/);
    const searches = () => fx.calls.filter((call) => call === "POST api.apollo.io/api/v1/mixed_companies/search").length;
    const before = searches();
    expect(before).toBeGreaterThan(0);

    outage.failing = false;
    vi.setSystemTime(MONDAY_10AM + 7 * 60 * 60 * 1000);
    await t.mutation(internal.prospectorWork.sweep, {});
    await settle(t, runId);
    expect(searches()).toBeGreaterThan(before);
  });

  // P2-128. Before the repair: turning a source on wasn't a widening, so a Manager could switch on the company's
  // Apollo account, which spends its own Apollo credits.
  it("lets only the Owner turn on the company's Apollo account as a source", async () => {
    const s = await setup(t);
    await connectApollo(s);
    await confirm(s);
    const manager = await addMember(t, s.as, s.companyId, "manager-review", "manager");
    // Apollo is on by default (decision 10); the Owner turns it off, which only narrows, and a manager may not turn it back on.
    const base = { ...(await answers(s)), sources: { hunter: true, apollo: false, dataAxle: true } };
    await s.as.mutation(api.prospector.adjustStrategy, base as never);
    expect((await s.as.query(api.prospector.onboarding, { companyId: s.companyId })).settings!.sources.apollo).toBe(false);
    await manager.mutation(api.prospector.adjustStrategy, { ...base, sources: { ...base.sources, apollo: true } } as never).catch(() => null);
    const after = await s.as.query(api.prospector.onboarding, { companyId: s.companyId });
    expect(after.settings!.sources.apollo).toBe(false);
  });
});

describe("Prospector workspace", () => {
  let t: T;
  let fx: Fixtures;
  beforeEach(() => {
    t = start();
    fx = fixtures();
    setProspectorTransportForTests(prospectorTransport(fx));
  });
  afterEach(async () => {
    await drainScheduled(t);
    setProspectorTransportForTests(null);
    vi.unstubAllEnvs();
  });

  // P3-121. Before the repair: search filtered only the 1,000 most recently updated accounts, though the page said to
  // search for one not shown.
  it("finds an older account by searching when there are more than 1,000", async () => {
    const s = await setup(t);
    await s.as.mutation(api.prospector.start, { companyId: s.companyId });
    const rows = [{ name: "Zephyr Oldest Offices", postalCode: "78701" }, ...Array.from({ length: 1000 }, (_, i) => ({ name: `Office Block ${i + 1}`, postalCode: "78701" }))];
    expect(await s.as.mutation(api.prospectorImports.importRows, { companyId: s.companyId, key: "big", fileName: "big.csv", target: "office", rows, dryRun: false })).toMatchObject({ kept: 1001 });
    const zephyr = (await orgNamed(t, s.companyId, "Zephyr Oldest Offices"))!;
    await t.run((ctx) => ctx.db.patch(zephyr._id, { updatedAt: Date.now() - DAY }));
    const found = await s.as.query(api.prospectorAccounts.accounts, { companyId: s.companyId, search: "zephyr" });
    expect(found.started && found.rows.map((row) => row.name)).toEqual(["Zephyr Oldest Offices"]);
  });

  // P3-122. Before the repair: one account's activity read only events about the account itself, so its emails' and
  // threads' events never showed.
  it("shows a declined first email in that account's own activity", async () => {
    vi.stubEnv("HUNTER_API_KEY", "hunter-fixture-key");
    vi.stubEnv("HUNTER_PLATFORM_USE", "approved");
    mapleViaHunter(fx);
    const s = await setup(t);
    const { runId } = await confirm(s);
    expect((await settle(t, runId)).counts).toMatchObject({ prepared: 1 });
    const approval = (await t.run(async (ctx) => (await ctx.db.query("approvals").collect()).find((row) => row.proposal?.kind === "prospector_outreach")))!;
    await s.as.mutation(api.approvals.decide, { companyId: s.companyId, approvalId: approval._id, decision: "skipped" });
    const maple = (await orgNamed(t, s.companyId, "Maple Offices"))!;
    const words = "A first email to Maple Offices was declined.";
    const everything = await s.as.query(api.prospectorActivity.activity, { companyId: s.companyId });
    expect(everything.started && everything.rows.map((row) => row.words)).toContain(words);
    const one = await s.as.query(api.prospectorActivity.activity, { companyId: s.companyId, organizationId: maple._id });
    expect(one.started && one.rows.map((row) => row.words)).toContain(words);
  });

  // P3-124. Before the repair: a "write to the person they pointed to" run verified and wrote to the best-ranked
  // contact at the business, not the person the reply named.
  it("writes only to the person a reply pointed to, never to a better-ranked contact at the business", async () => {
    vi.stubEnv("HUNTER_API_KEY", "hunter-fixture-key");
    vi.stubEnv("HUNTER_PLATFORM_USE", "approved");
    mapleViaHunter(fx);
    const s = await setup(t);
    const { runId } = await confirm(s);
    expect((await settle(t, runId)).counts).toMatchObject({ prepared: 1 });
    const approval = (await t.run(async (ctx) => (await ctx.db.query("approvals").collect()).find((row) => row.proposal?.kind === "prospector_outreach")))!;
    await s.as.mutation(api.approvals.decide, { companyId: s.companyId, approvalId: approval._id, decision: "skipped" });
    const maple = (await orgNamed(t, s.companyId, "Maple Offices"))!;

    // Sam is kept the way a referral reply keeps a person (lib/prospector/inbound.ts keepReferral).
    fx.verify["sam.ortiz@maple-offices.example"] = "valid";
    const sam = await t.run(async (ctx) => {
      const now = Date.now();
      return ctx.db.insert("prospectorContacts", {
        companyId: s.companyId,
        organizationId: maple._id,
        role: "other",
        roleBasis: "stated",
        central: false,
        email: "sam.ortiz@maple-offices.example",
        emailOrigin: "provided",
        emailSource: { kind: "referral", words: "Named in a reply.", at: now },
        state: "candidate",
        source: { kind: "referral", ref: maple._id, at: now },
        createdAt: now,
        updatedAt: now,
      });
    });
    const jordan = () => t.run(async (ctx) => (await ctx.db.query("prospectorContacts").collect()).find((c) => c.companyId === s.companyId && c.email === "jordan.reyes@maple-offices.example")!);
    // Jordan could still be written to, and ranks above Sam.
    expect(await jordan()).toMatchObject({ state: "candidate", verification: expect.objectContaining({ result: "valid" }) });

    const referred = await s.as.mutation(api.prospectorAccounts.writeToReferred, { companyId: s.companyId, organizationId: maple._id, contactId: sam });
    expect((await settle(t, referred.runId)).counts).toMatchObject({ prepared: 1 });
    const messages = await t.run(async (ctx) => (await ctx.db.query("prospectorMessages").collect()).filter((m) => m.companyId === s.companyId));
    expect(messages.filter((m) => m.to === "sam.ortiz@maple-offices.example")).toHaveLength(1);
    // Only the first email that was declined.
    expect(messages.filter((m) => m.to === "jordan.reyes@maple-offices.example")).toHaveLength(1);
  });
});

describe("Prospector in the company's data export", () => {
  let t: T;
  let fx: Fixtures;
  beforeEach(() => {
    t = start();
    fx = fixtures();
    setProspectorTransportForTests(prospectorTransport(fx));
  });
  afterEach(async () => {
    await drainScheduled(t);
    setProspectorTransportForTests(null);
    vi.unstubAllEnvs();
  });

  // P2-129. Before the repair: the export left the reply key out of the thread but kept it in every email's opt-out
  // link and reply address.
  it("leaves the thread's reply key out of the exported emails", async () => {
    vi.stubEnv("HUNTER_API_KEY", "hunter-fixture-key");
    vi.stubEnv("HUNTER_PLATFORM_USE", "approved");
    vi.stubEnv("CONVEX_SITE_URL", "https://deployment.convex.site.test");
    mapleViaHunter(fx);
    const s = await setup(t);
    const { runId } = await confirm(s);
    expect((await settle(t, runId)).counts).toMatchObject({ prepared: 1 });
    const sequence = (await t.run(async (ctx) => (await ctx.db.query("prospectorSequences").collect()).find((row) => row.companyId === s.companyId)))!;
    const exportedSequences = await t.query(internal.dataRights.exportPage, { companyId: s.companyId, table: "prospectorSequences", cursor: null });
    expect(JSON.stringify(exportedSequences.rows)).not.toContain(sequence.replyKey);
    const exportedMessages = await t.query(internal.dataRights.exportPage, { companyId: s.companyId, table: "prospectorMessages", cursor: null });
    expect(exportedMessages.rows).toHaveLength(1);
    expect(JSON.stringify(exportedMessages.rows)).not.toContain(sequence.replyKey);
  });
});

describe("Prospector strategy: services it may offer", () => {
  let t: T;
  beforeEach(() => {
    t = start();
    setProspectorTransportForTests(prospectorTransport(fixtures()));
  });
  afterEach(async () => {
    await drainScheduled(t);
    setProspectorTransportForTests(null);
  });

  // P4-100. Before the repair: any active service could be saved as something Prospector offers to businesses,
  // residential ones included.
  it("keeps residential services out of what Prospector offers", async () => {
    const s = await setup(t);
    await publish(s.as, s.companyId, homeSpec());
    const residential = (await t.run(async (ctx) => (await ctx.db.query("services").collect()).find((row) => row.companyId === s.companyId && row.category === "residential")))!;
    const base = await answers(s);
    await confirm(s, { serviceIds: [...base.serviceIds, residential._id] });
    const view = await s.as.query(api.prospector.onboarding, { companyId: s.companyId });
    expect(view.settings!.serviceIds).not.toContain(residential._id);
  });
});
