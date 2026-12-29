/**
 * Platform review (P2-124, P2-125, P3-113, P3-114, P3-115, P3-116): open questions decided by the Owner or by the
 * docs: a journey step under the emergency stop, partner notices per occurrence, queued webhooks for a removed event
 * type, the economics rollup at real sizes, the deleted company's tombstone, and teammate self-referral. Mock
 * providers and stand-ins only: nothing here reaches the network, a real prospect, partner or webhook receiver.
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dispatchTestEnv } from "../tests/dispatchHarness";
import { addMember, company, person, staffWith, start, TERMS, type T, readyForGrowthEmail } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { setWebhookFetchForTests } from "./developerWebhooks";
import { WEBSITE_INQUIRY_BODY } from "./lib/developer/examples";
import { mockEmailOutbox } from "./lib/email/provider";
import { setStripeTransportForTests } from "./lib/finance/stripe";
import { triggerJourneys } from "./lib/growth/records";
import { COMPANY_TOMBSTONE_CLEARS, COMPANY_TOMBSTONE_KEEPS, DELETED_COMPANY } from "./lib/trust/companyDeletion";
import schema from "./schema";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

// ── 1. Journey step during the emergency stop ──────────────────────────────────────────────────────

describe("A journey step that comes due under the emergency stop", () => {
  // Thursday 3 December 2026, 11:00 in Chicago: inside the default sending window.
  const NOW = Date.UTC(2026, 11, 3, 17);
  const ADMIN = { subject: "growth-admin", email: "admin@selestial.test", name: "Ada Admin" };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    process.env.MESSAGING_PROVIDER = "mock";
    process.env.EMAIL_PROVIDER = "mock";
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.MESSAGING_PROVIDER;
    delete process.env.EMAIL_PROVIDER;
  });

  async function liveTextEnrollment(t: T) {
    await t.run((ctx) => ctx.db.insert("staff", { userId: ADMIN.subject, email: ADMIN.email, name: ADMIN.name, role: "admin", status: "active", addedAt: Date.now(), addedBy: "console", capabilities: [] }));
    await readyForGrowthEmail(t);
    const as = t.withIdentity(person(ADMIN.subject, { email: ADMIN.email, name: ADMIN.name }));
    const { prospectId } = await as.mutation(api.growth.create, { name: "Lena Ortiz", phone: "+15125550141", source: "direct_outreach", consent: { sms: true, email: false, source: "verbal" as const, evidence: "Agreed to texts on the founder call." } });
    const journeyId = await as.mutation(api.growthJourneys.create, { name: "Nurture", trigger: { kind: "captured" } });
    const detail = (await as.query(api.growthJourneys.detail, { journeyId }))!;
    await as.mutation(api.growthJourneys.saveDraft, { journeyId, name: detail.name, description: "", onPublish: "finish_on_old", steps: [{ id: "hello", kind: "message", title: "Hello", channel: "sms", body: "Hi {{first_name}}, it's Malik at Selestial.", delayMinutes: 0, stages: [], conditions: [] }] });
    await as.mutation(api.growthJourneys.publish, { journeyId });
    await as.mutation(api.growthJourneys.setMode, { journeyId, mode: "live" });
    await as.mutation(api.growthSettings.setAutomation, { mode: "live", confirm: "SEND" });
    await t.run((ctx) => triggerJourneys(ctx, prospectId, "captured", "captured:test"));
    const [enrollment] = await t.run((ctx) => ctx.db.query("growthEnrollments").collect());
    expect(enrollment).toMatchObject({ mode: "live", state: "active" });
    return { as, prospectId, enrollmentId: enrollment._id };
  }

  const messagesOf = (t: T, prospectId: Id<"prospects">) =>
    t.run((ctx) =>
      ctx.db
        .query("growthMessages")
        .withIndex("by_prospect", (q) => q.eq("prospectId", prospectId))
        .collect(),
    );

  // P3-113. Before the repair: a step that came due under the emergency stop was marked skipped and the enrollment
  // moved on for good, so the message was never sent, although the stop "holds every send".
  it("waits while the stop is on, without spinning, and sends once the stop is lifted", async () => {
    const t = start();
    const { as, prospectId, enrollmentId } = await liveTextEnrollment(t);
    await as.mutation(api.growthSettings.stopAll, { reason: "Checking a complaint" });

    expect(await t.mutation(internal.growthJourneys.runStep, { enrollmentId })).toBe("waiting");
    const held = (await t.run((ctx) => ctx.db.get(enrollmentId)))!;
    expect(held).toMatchObject({ state: "active", stepIndex: 0 });
    // Checked again after a sensible delay, not straight away.
    expect(held.nextRunAt!).toBeGreaterThanOrEqual(NOW + 5 * MINUTE);
    expect(held.nextRunAt!).toBeLessThanOrEqual(NOW + HOUR);
    const [run] = await t.run((ctx) => ctx.db.query("growthStepRuns").collect());
    expect(run.state).toBe("waiting");
    expect(await messagesOf(t, prospectId)).toEqual([]);
    // No tight loop: run again at once, it is not due; the worker finds nothing due either.
    expect(await t.mutation(internal.growthJourneys.runStep, { enrollmentId })).toBe("not_due");
    expect(await t.mutation(internal.growthJourneys.kick, {})).toBe(0);

    // Still stopped when it comes due again: it waits again.
    vi.setSystemTime(held.nextRunAt!);
    expect(await t.mutation(internal.growthJourneys.runStep, { enrollmentId })).toBe("waiting");
    expect(await messagesOf(t, prospectId)).toEqual([]);

    // Lifted: at its next check the step runs and the message goes.
    await as.mutation(api.growthSettings.resumeAll, {});
    const again = (await t.run((ctx) => ctx.db.get(enrollmentId)))!;
    vi.setSystemTime(again.nextRunAt!);
    expect(await t.mutation(internal.growthJourneys.kick, {})).toBe(1);
    await settle(t);
    expect((await messagesOf(t, prospectId)).map((m) => m.status)).toEqual(["delivered"]);
    expect((await t.run((ctx) => ctx.db.get(enrollmentId)))!.state).toBe("completed");
  });
});

// ── Partners: shared setup for items 3 and 7 ──────────────────────────────────────────────────────

const PARTNER_SECRET = "test-only-public-form-secret-0123456789";
const PROFILE = { name: "Pat Promoter", kind: "individual" as const, channels: ["social" as const], country: "US" };
const PARTNER_STAFF = person("staff-1", { email: "staff-1@selestial.io" });

function partnerEnv() {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.UTC(2027, 0, 5, 12));
    vi.stubEnv("PUBLIC_FORM_SECRET", PARTNER_SECRET);
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_only_0123456789");
    vi.stubEnv("EMAIL_PROVIDER", "mock");
    mockEmailOutbox.length = 0;
    // No Stripe call is expected; any that happens is refused here rather than reaching the network.
    setStripeTransportForTests((() => Promise.resolve(new Response(JSON.stringify({ error: { message: "not in this test" } }), { status: 404 }))) as typeof fetch);
  });
  afterEach(() => {
    setStripeTransportForTests(null);
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });
}

async function partnerReviewer(t: T) {
  await t.run(async (ctx) => {
    if (!(await ctx.db.query("staff").first())) await ctx.db.insert("staff", { userId: PARTNER_STAFF.subject, email: PARTNER_STAFF.email, name: "Staff", role: "admin", status: "active", addedAt: Date.now(), addedBy: "console", capabilities: ["growth.partners", "growth.partnerReview"] as never });
  });
  return t.withIdentity(PARTNER_STAFF);
}

// ── 2. members by-user index ───────────────────────────────────────────────────────────────────────
// isPayingCustomer and ownsAnyCompany (convex/partners.ts) now read members through the by_user index instead of
// filtering the whole table. convex-test has no read limits, so no test here can show a full-table scan failing;
// convex/partners*.test.ts cover the behaviour, and item 7 below reads through the same index.

// ── 3. Partner notice idempotency ──────────────────────────────────────────────────────────────────

describe("Partner notices: one per occurrence", () => {
  partnerEnv();

  /** What the email provider actually sends: it drops a repeated idempotency key (as Resend does within a day). */
  function delivered(subject: string) {
    const seen = new Set<string>();
    return mockEmailOutbox.filter((row) => {
      if (row.subject !== subject || row.result !== "accepted" || seen.has(row.idempotencyKey ?? "")) return false;
      seen.add(row.idempotencyKey ?? "");
      return true;
    });
  }

  // P3-114. Before the repair: the notice key was the partner and the kind, so a second "changes requested" review's
  // notice carried the first one's key and was dropped.
  it("sends a second 'changes requested' notice for a second review, and a retry of one review still sends once", async () => {
    const t = start();
    const as = t.withIdentity(person("pat"));
    await as.mutation(api.partners.join, { ...PROFILE, acceptTerms: 1 });
    const partnerId = (await as.query(api.partners.me, {})).partner!.id;
    const reviewer = await partnerReviewer(t);

    await reviewer.mutation(api.partners.review, { partnerId, decision: "request_changes", reason: "Add the website you'll share links on." });
    await settle(t);
    await as.mutation(api.partners.updateProfile, { ...PROFILE, website: "https://pat.example.com" });
    await reviewer.mutation(api.partners.review, { partnerId, decision: "request_changes", reason: "Say who your audience is." });
    await settle(t);

    const SUBJECT = "Your Selestial Partners application needs a change";
    const notices = delivered(SUBJECT);
    expect(notices).toHaveLength(2);
    expect(notices[0].text).toContain("Add the website");
    expect(notices[1].text).toContain("Say who your audience is");

    // A retry of the second review's notice (the same scheduled call again) is dropped by its key.
    const scheduled = await t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((row) => row.name === "partnerNotices:send" && (row.args[0] as { kind: string }).kind === "changes_requested"));
    expect(scheduled).toHaveLength(2);
    await t.action(internal.partnerNotices.send, scheduled[1].args[0] as never);
    expect(delivered(SUBJECT)).toHaveLength(2);
    const keys = mockEmailOutbox.filter((row) => row.subject === SUBJECT).map((row) => row.idempotencyKey);
    expect(keys).toEqual([keys[0], keys[1], keys[1]]);
  });
});

// ── 4. Developer webhook event types ───────────────────────────────────────────────────────────────

describe("A queued webhook delivery whose event type the Owner removed", () => {
  const NOW = Date.UTC(2027, 2, 1, 12, 0);
  const STAFF = { subject: "staff-admin", email: "staff-admin@example.com", name: "Riley Staff" };
  const SCOPES = ["inquiries:write", "inquiries:read", "applications:write", "applications:read", "consent:write"];
  const HOOK_URL = "https://hooks.example.com/selestial";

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

  /** A stand-in receiver, and the DNS lookup before it: a public address. */
  function receiver() {
    const received: string[] = [];
    setWebhookFetchForTests(async (url, init) => {
      if (url.startsWith("https://cloudflare-dns.com/dns-query")) {
        const type = new URL(url).searchParams.get("type");
        return new Response(JSON.stringify({ Answer: type === "A" ? [{ type: 1, data: "93.184.216.34" }] : [] }), { status: 200 });
      }
      received.push(String(init.body));
      return new Response("thanks", { status: 200 });
    });
    return received;
  }

  async function submitInquiry(t: T, key: string, externalId: string) {
    const body = { ...WEBSITE_INQUIRY_BODY, external_id: externalId, consent: undefined, contact: { name: `Kai ${externalId}`, email: `${externalId}@example.com` } };
    const response = await t.fetch("/v1/inquiries", { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json", "idempotency-key": externalId }, body: JSON.stringify(body) });
    expect(response.status).toBeLessThan(300);
  }

  const deliveries = (t: T) => t.run((ctx) => ctx.db.query("webhookDeliveries").collect());
  async function deliverPending(t: T) {
    for (const row of (await deliveries(t)).filter((d) => d.status === "pending")) await t.action(internal.developerWebhooks.deliver, { deliveryId: row._id });
  }

  // P3-115. Before the repair: only a disabled endpoint was checked again, so an event the Owner had taken off the
  // endpoint was still sent.
  it("cancels it with a reason instead of sending it, and still sends types the endpoint keeps", async () => {
    const t = start();
    await staffWith(t, STAFF, []);
    const staff = t.withIdentity(person(STAFF.subject));
    const alpha = await company(t, "owner-a", "Alpha Cleaning");
    await t.run((ctx) => ctx.db.patch(alpha.companyId, { plan: "operate" }));
    await alpha.as.mutation(api.developer.requestAccess, { companyId: alpha.companyId, useCase: "Send quote requests from our own website to Selestial.", kind: "own" });
    await staff.mutation(api.developerStaff.decide, { companyId: alpha.companyId, status: "granted", reason: "Pilot customer." });
    const connectionId = await alpha.as.mutation(api.developer.createConnection, { companyId: alpha.companyId, name: "Website quote form", scopes: SCOPES });
    const { key } = await alpha.as.mutation(api.developer.createKey, { companyId: alpha.companyId, connectionId, mode: "live", label: "Web server", scopes: SCOPES });
    const hook = await alpha.as.mutation(api.developer.createEndpoint, { companyId: alpha.companyId, connectionId, url: HOOK_URL, events: ["inquiry.created", "inquiry.status_changed"], mode: "live" });
    const received = receiver();

    // An inquiry.created delivery is queued; then the Owner takes inquiry.created off the endpoint.
    await submitInquiry(t, key, "x-1");
    const [queued] = await deliveries(t);
    expect(queued).toMatchObject({ status: "pending" });
    await alpha.as.mutation(api.developer.updateEndpoint, { companyId: alpha.companyId, endpointId: hook.id, events: ["inquiry.status_changed"] });
    await deliverPending(t);
    expect(received).toHaveLength(0);
    expect((await t.run((ctx) => ctx.db.get(queued._id)))!).toMatchObject({ status: "cancelled", cancelledReason: "event_type_removed", attempts: 0 });

    // A type the endpoint takes again is sent as before.
    await alpha.as.mutation(api.developer.updateEndpoint, { companyId: alpha.companyId, endpointId: hook.id, events: ["inquiry.created", "inquiry.status_changed"] });
    await submitInquiry(t, key, "x-2");
    await deliverPending(t);
    expect(received).toHaveLength(1);
    expect(JSON.parse(received[0])).toMatchObject({ type: "inquiry.created" });
  });
});

// ── 5. Economics rollup size ──────────────────────────────────────────────────────────────────────

describe("A company's economics month with more rows than one transaction reads", () => {
  const NOW = Date.UTC(2027, 2, 20, 12);
  const MONTH = "2027-03";
  const FROM = Date.UTC(2027, 2, 1);

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  async function billed(t: T) {
    const { companyId } = await company(t, "owner-econ", "Gamma Cleaning");
    await t.run((ctx) =>
      ctx.db.insert("billingAccounts", { companyId, env: "sandbox", customerId: `company_${companyId}`, plan: "operate", autumnPlanId: "operate", subscription: { pastDue: false, startedAt: FROM, periodEnd: FROM + 30 * DAY, endsAt: null, scheduledPlan: null, scheduledAt: null }, credits: null, controls: { alertPercents: [50, 80, 100], autoTopUp: { enabled: false } }, alertsSent: { period: MONTH, percents: [] }, notices: [], invoices: [], syncedAt: NOW }),
    );
    return companyId;
  }

  const usage = (companyId: Id<"companies">, at: number, env: "sandbox" | "production" = "sandbox") => ({ companyId, feature: "agent_work" as const, capability: "chat" as never, provider: "anthropic", model: "m", units: { inputTokens: 100, outputTokens: 10 }, estimatedMicros: 1000, outcome: "ok" as const, agent: "sales", env, at });
  const charge = (companyId: Id<"companies">, createdAt: number, capturedAt: number, env: "sandbox" | "production" = "sandbox") => ({ companyId, env, kind: "sms_out" as const, channel: "sms" as const, count: 1, rateCardVersion: "test", unitPrice: 200, reserved: 200, amount: 200, state: "captured" as const, settlement: "confirmed" as const, settleAttempts: 0, providerCost: 50, history: [], createdAt, updatedAt: createdAt, capturedAt });

  const monthRow = (t: T, companyId: Id<"companies">) =>
    t.run((ctx) =>
      ctx.db
        .query("economicsMonthly")
        .withIndex("by_company_env_month", (q) => q.eq("companyId", companyId).eq("env", "sandbox").eq("month", MONTH))
        .unique(),
    );

  // P3-116. Before the repair: one transaction read at most 20,000 AI calls and 20,000 charges, so a large company's
  // month stopped at 20,000 calls and was marked short.
  it("counts every one of 20,001 AI calls in the month", { timeout: 120_000 }, async () => {
    const t = start();
    const companyId = await billed(t);
    await t.run(async (ctx) => {
      for (let i = 0; i < 20_001; i += 1) await ctx.db.insert("aiUsage", usage(companyId, FROM + i * 1000));
    });
    await t.mutation(internal.economics.rollupCompany, { companyId, month: MONTH });
    await settle(t);
    const row = (await monthRow(t, companyId))!;
    expect(row.truncated).toEqual([]);
    expect(row.ai.total.calls).toBe(20_001);
    expect(row.ai.total.estimatedMicros).toBe(20_001 * 1000);
    expect(row.ai.byAgent.sales.calls).toBe(20_001);
  });

  // P3-116. Before the repair: the rollup read everything in one transaction and took no page size.
  it("pages AI calls and messaging charges and still gets the exact month", async () => {
    const t = start();
    const companyId = await billed(t);
    await t.run(async (ctx) => {
      for (let i = 0; i < 10; i += 1) await ctx.db.insert("aiUsage", usage(companyId, FROM + i * HOUR));
      await ctx.db.insert("aiUsage", usage(companyId, FROM + 11 * HOUR, "production"));
      await ctx.db.insert("aiUsage", usage(companyId, FROM - HOUR));
      for (let i = 0; i < 9; i += 1) await ctx.db.insert("messagingCharges", charge(companyId, FROM + i * HOUR, FROM + i * HOUR + MINUTE));
      await ctx.db.insert("messagingCharges", charge(companyId, FROM + 10 * HOUR, FROM + 10 * HOUR, "production"));
      // Created and captured just before the month: read (the range starts a day early) but not counted.
      await ctx.db.insert("messagingCharges", charge(companyId, FROM - 12 * HOUR, FROM - 11 * HOUR));
    });
    await t.mutation(internal.economics.rollupCompany, { companyId, month: MONTH, pageSize: 4 });
    // Not finished in one transaction: more pages were scheduled.
    expect(await monthRow(t, companyId)).toBeNull();
    await settle(t);
    const row = (await monthRow(t, companyId))!;
    expect(row.truncated).toEqual([]);
    expect(row.ai.total).toEqual({ calls: 10, actualMicros: 0, estimatedMicros: 10_000, missingCalls: 0, failedCalls: 0 });
    expect(row.ai.agentMetered).toBe(10);
    expect(row.messaging).toEqual({ captured: 9, providerUnits: 450, missing: 0, byChannel: { sms: { captured: 9, providerUnits: 450, missing: 0 } } });
    // The month's messaging use, as the Owner's report counts it: 9 × 200 units = 18 cents.
    expect(row.revenue).toMatchObject({ available: true, attributedCents: 18 });

    // A small month still finishes in one transaction, and a rerun replaces it.
    await t.mutation(internal.economics.rollupCompany, { companyId, month: MONTH });
    const rows = await t.run((ctx) => ctx.db.query("economicsMonthly").collect());
    expect(rows).toHaveLength(1);
    expect(rows[0].ai.total.calls).toBe(10);
    expect(rows[0].messaging.captured).toBe(9);
  });
});

// ── 6. Company tombstone ──────────────────────────────────────────────────────────────────────────

describe("The companies row left after a company deletion", () => {
  const DESTROYER = { subject: "user_destroyer", email: "destroyer@selestial.example", name: "Dee Stroyer", emailVerified: true, fva: [1, 1] };
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
  });
  afterEach(() => {
    undo();
  });

  // P2-124. Before the repair: quality, ownershipOffer, security, messagingPause and foundingProfile (member ids, the
  // Owner's own words and business answers) survived on the deleted company's row.
  it("clears every settings object that can hold personal or operational data", { timeout: 60_000 }, async () => {
    const t = start();
    const a = await company(t, "owner-a", "Alpha Cleaning");
    await t.run(async (ctx) => {
      const owner = (await ctx.db
        .query("members")
        .withIndex("by_company", (q) => q.eq("companyId", a.companyId))
        .first())!;
      await ctx.db.patch(a.companyId, {
        quality: { linkDays: 9 },
        clientCare: { policy: { source: "Maria Lopez's own rules, section 4" } },
        fieldOps: { safetyPhone: "+15125550199" },
        residentialPlaybook: { on: true, revision: 1, appliedAt: 1, updatedAt: 1, updatedBy: owner._id, settings: { offerWindowMinutes: 15, travelBufferMinutes: 60 }, policy: { texts: { reminder: "Maria will meet you at {time}" } } },
        ownershipOffer: { to: owner._id, by: owner._id, at: 1, expiresAt: 2 },
        security: { requireTwoStep: true, changedAt: 1, changedBy: owner._id },
        messagingPause: { at: 1, by: owner._id, reason: "Maria is in hospital this week" },
        foundingProfile: { currentSoftware: "Jobber", teamSize: "6-10", priority: "Hiring cleaners", offerVersion: "v1" },
        payTiers: [],
        aiFeatures: { imageGeneration: false },
        controlsRevision: 3,
        settingsRevision: 4,
      });
    });

    const { reference } = await a.as.mutation(api.dataRights.requestCompanyDeletion, { companyId: a.companyId });
    const requestId = await t.run(async (ctx) => (await ctx.db.query("trustRequests").withIndex("by_reference", (q) => q.eq("reference", reference)).unique())!._id);
    await staffWith(t, DESTROYER, ["records.destroy"]);
    const { deletionId } = await t.withIdentity(DESTROYER).mutation(api.companyDeletion.start, { requestId, confirmName: "Alpha Cleaning" });
    await settle(t);
    expect((await t.run((ctx) => ctx.db.get(deletionId)))!.status).toBe("completed");

    const tomb = (await t.run((ctx) => ctx.db.get(a.companyId)))! as unknown as Record<string, unknown>;
    expect(tomb.name).toBe(DELETED_COMPANY);
    expect(tomb.deletedAt).toBeDefined();
    const left = ["residentialPlaybook", "quality", "clientCare", "fieldOps", "ownershipOffer", "security", "messagingPause", "foundingProfile", "payTiers", "aiFeatures", "controlsRevision", "settingsRevision", "createdBy", "setupKey"].filter((field) => tomb[field] !== undefined);
    expect(left).toEqual([]);
    // Nothing is left on the row but what the tombstone keeps.
    const kept = new Set(Object.keys(COMPANY_TOMBSTONE_KEEPS ?? {}));
    expect(Object.keys(tomb).filter((field) => !field.startsWith("_") && !kept.has(field))).toEqual([]);
  });

  // P2-124. Before the repair: the clear list was kept by hand and had missed fields added since, so a new settings
  // field could silently survive deletion.
  it("has a decision for every field of the companies table", () => {
    const fields = Object.keys((schema.tables.companies.validator as unknown as { fields: Record<string, { isOptional: string }> }).fields);
    const clears = new Set<string>(COMPANY_TOMBSTONE_CLEARS);
    const keeps = new Set(Object.keys(COMPANY_TOMBSTONE_KEEPS ?? {}));
    expect(fields.filter((field) => !clears.has(field) && !keeps.has(field))).toEqual([]);
    expect([...clears].filter((field) => keeps.has(field))).toEqual([]);
    expect([...clears].filter((field) => !fields.includes(field))).toEqual([]);
  });
});

// ── 7. Teammate self-referral ─────────────────────────────────────────────────────────────────────

describe("A referral from the partner's own teammate", () => {
  partnerEnv();

  // P2-125. Before the repair: only the partner's own sign-in and companies that had already paid were checked, so a
  // teammate's new company was a referral that would earn commission (the Owner decided it is a self-referral).
  it("is ineligible as a self-referral, while a stranger with the same code is registered", async () => {
    const t = start();
    const as = t.withIdentity(person("alice"));
    await as.mutation(api.partners.join, { ...PROFILE, name: "alice", acceptTerms: 1 });
    const me = (await as.query(api.partners.me, {})).partner!;
    const reviewer = await partnerReviewer(t);
    await reviewer.mutation(api.partners.review, { partnerId: me.id, decision: "approve", reason: "Looks good" });
    const code = (await as.query(api.partners.me, {})).partner!.code;

    // Alice's own company, where Mallory is a Manager.
    const aliceCo = await as.mutation(api.companies.create, { acceptTerms: TERMS, name: "Alice Co", timezone: "America/Chicago" });
    const mallory = await addMember(t, as, aliceCo, "mallory", "manager");
    const malloryCo = await mallory.mutation(api.companies.create, { acceptTerms: TERMS, name: "Mallory Maids", timezone: "America/Chicago", referral: { code } });
    const strangerCo = await t.withIdentity(person("stranger")).mutation(api.companies.create, { acceptTerms: TERMS, name: "Bright Maids", timezone: "America/Chicago", referral: { code } });

    const referral = (companyId: Id<"companies">) =>
      t.run((ctx) =>
        ctx.db
          .query("partnerReferrals")
          .withIndex("by_company", (q) => q.eq("companyId", companyId))
          .first(),
      );
    expect(await referral(malloryCo)).toMatchObject({ partnerId: me.id, status: "ineligible", ineligibleReason: "Self-referral: a teammate of the partner" });
    expect(await referral(strangerCo)).toMatchObject({ partnerId: me.id, status: "registered" });
    expect((await referral(strangerCo))!.ineligibleReason).toBeUndefined();
    await settle(t);
  });
});
