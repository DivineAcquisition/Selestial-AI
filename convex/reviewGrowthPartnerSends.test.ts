/**
 * Platform review (P1-013, P1-014, P2-112, P2-113, P2-114, P2-115, P3-104, P3-105): the Growth workspace's sends and
 * consent, and Selestial Partners' refunds and joining. Mock providers, reserved 555 test numbers, example.com
 * addresses and a Stripe stand-in only: nothing reaches a real person or moves real money.
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, person, start, type T, TERMS, readyForGrowthEmail } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { setStripeTransportForTests } from "./lib/finance/stripe";
import { checkSend } from "./lib/growth/outbound";
import { triggerJourneys } from "./lib/growth/records";
import { DAY_MS } from "./lib/partners/rules";
import { onRevenueEvent } from "./partners";

// ── Growth ──────────────────────────────────────────────────────────────────────────────────────

// Thursday 3 December 2026, 11:00 in Chicago: inside the default sending window.
const NOW = Date.UTC(2026, 11, 3, 17);
const GROWTH_NUMBER = "+15550109000"; // the mock acquisition sender (lib/growth/senders.ts)
const ADMIN = { subject: "growth-admin", email: "admin@selestial.test", name: "Ada Admin" };
// The mock carrier fails this number twice (retryable), then takes it (lib/messaging/provider.ts).
const FLAKY = "+15125550002";

async function growthAdmin(t: T) {
  await t.run((ctx) => ctx.db.insert("staff", { userId: ADMIN.subject, email: ADMIN.email, name: ADMIN.name, role: "admin", status: "active", addedAt: Date.now(), addedBy: "console", capabilities: [] }));
  await readyForGrowthEmail(t);
  return t.withIdentity(person(ADMIN.subject, { email: ADMIN.email, name: ADMIN.name }));
}
type As = Awaited<ReturnType<typeof growthAdmin>>;

async function textingContact(as: As, phone: string, consent = true) {
  const made = await as.mutation(api.growth.create, {
    name: "Lena Ortiz",
    phone,
    source: "direct_outreach",
    ...(consent ? { consent: { sms: true, email: false, source: "verbal" as const, evidence: "Agreed to texts on the founder call." } } : {}),
  });
  return made.prospectId;
}

async function liveSmsJourney(as: As, trigger: "captured" | "booked", stages: string[] = []) {
  const journeyId = await as.mutation(api.growthJourneys.create, { name: "Nurture", trigger: { kind: trigger } });
  const detail = (await as.query(api.growthJourneys.detail, { journeyId }))!;
  await as.mutation(api.growthJourneys.saveDraft, { journeyId, name: detail.name, description: "", onPublish: "finish_on_old", steps: [{ id: "hello", kind: "message", title: "Hello", channel: "sms", body: "Hi {{first_name}}, it's Malik at Selestial.", delayMinutes: 0, stages, conditions: [] }] });
  await as.mutation(api.growthJourneys.publish, { journeyId });
  await as.mutation(api.growthJourneys.setMode, { journeyId, mode: "live" });
  await as.mutation(api.growthSettings.setAutomation, { mode: "live", confirm: "SEND" });
  return journeyId;
}

async function outbound(t: T, prospectId: Id<"prospects">) {
  return (
    await t.run((ctx) =>
      ctx.db
        .query("growthMessages")
        .withIndex("by_prospect", (q) => q.eq("prospectId", prospectId))
        .collect(),
    )
  ).filter((m) => m.direction === "outbound");
}

function growthEnv() {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    process.env.MESSAGING_PROVIDER = "mock";
    process.env.EMAIL_PROVIDER = "mock";
    delete process.env.GROWTH_SMS_FROM;
    delete process.env.GROWTH_SMS_PROFILE_ID;
    delete process.env.ANTHROPIC_API_KEY;
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.MESSAGING_PROVIDER;
    delete process.env.EMAIL_PROVIDER;
  });
}

describe("growth: a queued journey message outlives its journey", () => {
  growthEnv();
  const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

  // P2-113. Before the repair: the send step re-checked only Growth's own mode, never the journey's, so a queued
  // journey text went after the journey was turned off.
  it("does not send a queued journey text after the journey is turned off", async () => {
    const t = start();
    const as = await growthAdmin(t);
    const prospectId = await textingContact(as, FLAKY);
    const journeyId = await liveSmsJourney(as, "captured");
    await t.run((ctx) => triggerJourneys(ctx, prospectId, "captured", "captured:review"));
    const [enrollment] = await t.run((ctx) => ctx.db.query("growthEnrollments").collect());
    expect(await t.mutation(internal.growthJourneys.runStep, { enrollmentId: enrollment._id })).toBe("queued");
    const [queued] = await outbound(t, prospectId);
    // The carrier doesn't answer the first try: the text waits in the queue for its retry.
    await t.action(internal.growthInbox.deliver, { messageId: queued._id });
    expect((await t.run((ctx) => ctx.db.get(queued._id)))!.status).toBe("queued");

    await as.mutation(api.growthJourneys.setMode, { journeyId, mode: "off" });
    await settle(t);

    expect((await t.run((ctx) => ctx.db.get(queued._id)))!.status).not.toMatch(/^(sent|delivered|sending|unconfirmed)$/);
  });

  // P2-114. Before the repair: leaving the booked-call stages only ended enrollments; the queued text stayed and was
  // sent.
  it("does not send a booked-call journey text after the call is cancelled", async () => {
    const t = start();
    const as = await growthAdmin(t);
    const prospectId = await textingContact(as, FLAKY);
    await liveSmsJourney(as, "booked", ["call_booked", "call_rescheduled"]);
    await as.mutation(api.growth.moveStage, { prospectId, stage: "call_booked" });
    const [enrollment] = await t.run((ctx) => ctx.db.query("growthEnrollments").collect());
    expect(enrollment).toMatchObject({ mode: "live", state: "active" });
    expect(await t.mutation(internal.growthJourneys.runStep, { enrollmentId: enrollment._id })).toBe("queued");
    const [queued] = await outbound(t, prospectId);
    await t.action(internal.growthInbox.deliver, { messageId: queued._id });
    expect((await t.run((ctx) => ctx.db.get(queued._id)))!.status).toBe("queued");

    await as.mutation(api.growth.moveStage, { prospectId, stage: "call_cancelled" });
    await settle(t);

    expect((await t.run((ctx) => ctx.db.get(queued._id)))!.status).not.toMatch(/^(sent|delivered|sending|unconfirmed)$/);
  });
});

describe("growth: a stakeholder's text is treated as the main contact's", () => {
  growthEnv();
  const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
  const OWNER_PHONE = "+15125550141";
  const OPS_PHONE = "+15125550177";

  // P1-013. Before the repair: a stakeholder's text was filed as the main contact's, so it became the basis to text
  // the main contact, who never texted or consented.
  it("never texts the main contact, who gave no consent, because a stakeholder texted", async () => {
    const t = start();
    const as = await growthAdmin(t);
    const prospectId = await textingContact(as, OWNER_PHONE, false);
    await as.mutation(api.growth.addStakeholder, { prospectId, name: "Ops Manager", phone: OPS_PHONE, role: "Operations" });
    await t.mutation(internal.inbound.sms, { to: GROWTH_NUMBER, from: OPS_PHONE, body: "Can you send me the pricing page?", receivedAt: NOW });
    await settle(t);

    await as.mutation(api.growthInbox.send, { prospectId, channel: "sms", body: "Here's the pricing page: https://www.selestial.io/pricing" }).catch(() => null);
    await settle(t);
    const toOwner = (await outbound(t, prospectId)).filter((m) => m.to === OWNER_PHONE && /^(sent|delivered)$/.test(m.status));
    expect(toOwner).toEqual([]);
    // Nor may automation use the colleague's text as the owner's basis.
    await t.run(async (ctx) => {
      const p = (await ctx.db.get(prospectId))!;
      expect((await checkSend(ctx, p, "sms", { automated: false })).kind).toBe("block");
    });
  });

  // P2-115. Before the repair: a stakeholder's STOP revoked the main contact's consent and suppressed the main
  // contact's number, never the stakeholder's own.
  it("suppresses the stakeholder's own number on their STOP, and leaves the main contact's consent alone", async () => {
    const t = start();
    const as = await growthAdmin(t);
    const prospectId = await textingContact(as, OWNER_PHONE, true);
    await as.mutation(api.growth.addStakeholder, { prospectId, name: "Ops Manager", phone: OPS_PHONE, role: "Operations" });
    await t.mutation(internal.inbound.sms, { to: GROWTH_NUMBER, from: OPS_PHONE, body: "STOP", receivedAt: NOW });
    await t.run(async (ctx) => {
      const suppressed = (await ctx.db.query("growthSuppressions").collect()).map((s) => s.address);
      expect(suppressed).toContain(OPS_PHONE);
      expect((await ctx.db.get(prospectId))!.consent.sms).toBe("granted");
    });
  });
});

describe("growth: the daily automated cap", () => {
  growthEnv();

  // P3-105. Before the repair: the daily cap counted sent automated messages among only the oldest 2,000 messages of
  // the day, so a later send was missed and the cap exceeded.
  it("counts today's sent automated message even when the day has more than 2,000 Growth messages", async () => {
    const t = start();
    const as = await growthAdmin(t);
    await as.mutation(api.growthSettings.setAutomation, { mode: "live", confirm: "SEND" });
    await t.run(async (ctx) => {
      const row = (await ctx.db.query("growthSettings").first())!;
      await ctx.db.patch(row._id, { limits: { ...row.limits, dailyAutomatedCap: 1 } });
    });
    const prospectId = await textingContact(as, "+15125550141");
    const other = await textingContact(as, "+15125550142");
    await t.run(async (ctx) => {
      const conversationId = await ctx.db.insert("growthConversations", { prospectId: other, status: "open", unread: 0, needsReply: false, lastMessageAt: NOW, createdAt: NOW });
      // A busy day: 2,000 dry-run records from the morning…
      for (let i = 0; i < 2000; i += 1) await ctx.db.insert("growthMessages", { conversationId, prospectId: other, direction: "outbound", channel: "sms", author: { kind: "ai" }, body: "Dry run", status: "dry_run", attempts: 0, createdAt: NOW - 3 * 3_600_000 + i });
      // …and the one automated text actually sent today, an hour ago.
      await ctx.db.insert("growthMessages", { conversationId, prospectId: other, direction: "outbound", channel: "sms", author: { kind: "ai" }, body: "Checking in", status: "delivered", attempts: 1, createdAt: NOW - 3_600_000, sentAt: NOW - 3_600_000 });
    });
    const verdict = await t.run(async (ctx) => checkSend(ctx, (await ctx.db.get(prospectId))!, "sms", { automated: true }));
    expect(verdict).toMatchObject({ kind: "wait", why: "Daily cap reached" });
  });
});

// ── Partners ────────────────────────────────────────────────────────────────────────────────────

const SECRET = "test-only-public-form-secret-0123456789";

type Transfer = { id: string; amount: number; destination: string; transfer_group: string; key: string };
let transfers: Transfer[] = [];
function stripe(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(String(input));
  const headers = new Headers(init?.headers);
  if (url.pathname === "/v1/transfers" && init?.method === "POST") {
    const body = new URLSearchParams(String(init.body));
    const key = headers.get("Idempotency-Key") ?? "";
    let row = transfers.find((x) => x.key === key);
    if (!row) {
      row = { id: `tr_${transfers.length + 1}`, amount: Number(body.get("amount")), destination: body.get("destination") ?? "", transfer_group: body.get("transfer_group") ?? "", key };
      transfers.push(row);
    }
    return Promise.resolve(new Response(JSON.stringify(row), { status: 200 }));
  }
  if (url.pathname === "/v1/transfers" && (init?.method ?? "GET") === "GET") {
    const group = url.searchParams.get("transfer_group");
    return Promise.resolve(new Response(JSON.stringify({ data: transfers.filter((x) => x.transfer_group === group) }), { status: 200 }));
  }
  return Promise.resolve(new Response(JSON.stringify({ error: { message: "unknown" } }), { status: 404 }));
}

const profile = { name: "Pat Promoter", kind: "individual" as const, channels: ["social" as const], country: "US", acceptTerms: 1 };
const staffIdentity = person("staff-1", { email: "staff-1@selestial.io" });

async function partnerStaff(t: T, capabilities: string[]) {
  await t.run(async (ctx) => {
    const row = await ctx.db.query("staff").first();
    if (row) await ctx.db.patch(row._id, { capabilities: capabilities as never });
    else await ctx.db.insert("staff", { userId: staffIdentity.subject, email: staffIdentity.email, name: "Staff", role: "admin", status: "active", addedAt: Date.now(), addedBy: "console", capabilities: capabilities as never });
  });
  return t.withIdentity(staffIdentity);
}

async function paidEvent(t: T, companyId: Id<"companies">, ref: string, valueCents: number, kind: "first_payment" | "renewal" | "refund" = "renewal", reason = "plan payment") {
  return t.run(async (ctx) => {
    const id = await ctx.db.insert("revenueEvents", { companyId, env: "sandbox", kind, product: "platform", ref, amountCents: valueCents, valueCents, taxCents: 0, currency: "usd", occurredAt: Date.now(), reason, createdAt: Date.now() });
    return onRevenueEvent(ctx, id);
  });
}

async function activePartner(t: T, subject: string) {
  const as = t.withIdentity(person(subject));
  await as.mutation(api.partners.join, { ...profile, name: subject });
  const reviewer = await partnerStaff(t, ["growth.partners", "growth.partnerReview"]);
  const me = await as.query(api.partners.me, {});
  if (me.partner?.status === "applied") await reviewer.mutation(api.partners.review, { partnerId: me.partner.id, decision: "approve", reason: "Looks good" });
  const after = await as.query(api.partners.me, {});
  return { as, partnerId: after.partner!.id, code: after.partner!.code };
}

function partnersEnv() {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.UTC(2027, 0, 5, 12));
    vi.stubEnv("PUBLIC_FORM_SECRET", SECRET);
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_only_0123456789");
    vi.stubEnv("EMAIL_PROVIDER", "mock");
    transfers = [];
    setStripeTransportForTests(stripe as typeof fetch);
  });
  afterEach(() => {
    setStripeTransportForTests(null);
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });
}

describe("partners: a refund between preparing and releasing a payout", () => {
  partnersEnv();
  const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

  // P1-014. Before the repair: a commission only reserved in an unsent batch was treated as paid, so the full
  // refunded amount was still transferred and the partner left owing it back.
  it("does not transfer a commission whose invoice was fully refunded before the batch was released", async () => {
    const t = start();
    const a = await activePartner(t, "alice");
    const owner = t.withIdentity(person("newco"));
    const companyId = await owner.mutation(api.companies.create, { acceptTerms: TERMS, name: "Bright Maids", timezone: "America/Chicago", referral: { code: a.code } });
    expect(await paidEvent(t, companyId, "in_1", 29900, "first_payment")).toBe("earned");
    const money = await partnerStaff(t, ["growth.partners", "growth.partnerReview", "growth.partnerRules", "growth.partnerPayouts"]);
    await money.mutation(api.partners.setProgram, { published: true, reason: "Legal reviewed" });
    await money.mutation(api.partners.approveForPayout, { partnerId: a.partnerId, reason: "Reviewed" });
    await t.run(async (ctx) => ctx.db.patch(a.partnerId, { stripeAccountId: "acct_partner", payoutsEnabled: true }));
    vi.advanceTimersByTime(31 * DAY_MS);
    const batch = await money.mutation(api.partners.prepareBatch, { period: "2027-02" });
    expect(batch.payouts).toBe(1);

    // The customer is refunded in full while the batch waits for release.
    expect(await paidEvent(t, companyId, "refund:in_1:29900", 29900, "refund", "refund of first_payment in_1")).toBe("reversed");
    await money.mutation(api.partners.releaseBatch, { batchId: batch.batchId, reason: "February payouts" });
    await settle(t);

    expect(transfers.reduce((sum, x) => sum + x.amount, 0)).toBe(0);
  });
});

describe("partners: refunds after staff mark a referral ineligible", () => {
  partnersEnv();

  // P2-112. Before the repair: a refund was ignored once the referral was marked ineligible, so the partner kept and
  // was paid the commission on a refunded invoice.
  it("still reverses an earned commission when its invoice is refunded", async () => {
    const t = start();
    const a = await activePartner(t, "alice");
    const owner = t.withIdentity(person("newco"));
    const companyId = await owner.mutation(api.companies.create, { acceptTerms: TERMS, name: "Bright Maids", timezone: "America/Chicago", referral: { code: a.code } });
    expect(await paidEvent(t, companyId, "in_1", 29900, "first_payment")).toBe("earned");
    const reviewer = await partnerStaff(t, ["growth.partners", "growth.partnerReview"]);
    await reviewer.mutation(api.partners.correctAttribution, { companyId, reason: "Owner is the partner's business partner" });

    await paidEvent(t, companyId, "refund:in_1:29900", 29900, "refund", "refund of first_payment in_1");
    const commission = await t.run((ctx) => ctx.db.query("partnerCommissions").first());
    expect(commission).toMatchObject({ cents: 7475, reversedCents: 7475 });
  });
});

describe("partners: who counts as a paying customer", () => {
  partnersEnv();

  // P3-104. Before the repair: any first payment made someone a paying customer, even one refunded in full, so they
  // joined as an active partner without review.
  it("makes a fully refunded buyer apply like any external promoter", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner", "Sparkle Cleaning");
    await t.run(async (ctx) => {
      const row = { companyId, env: "sandbox" as const, product: "platform" as const, amountCents: 29900, valueCents: 29900, taxCents: 0, currency: "usd", occurredAt: Date.now(), createdAt: Date.now() };
      await ctx.db.insert("revenueEvents", { ...row, kind: "first_payment", ref: "in_own", reason: "first plan invoice" });
      await ctx.db.insert("revenueEvents", { ...row, kind: "refund", ref: "refund:in_own:29900", reason: "refund of first_payment in_own" });
    });
    await as.mutation(api.partners.join, profile);
    expect((await as.query(api.partners.me, {})).partner).toMatchObject({ status: "applied" });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
  });

  // P3-104. Before the repair: as above through the in-app referral link.
  it("makes a fully refunded buyer who activates in the app apply for review", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner", "Sparkle Cleaning");
    await t.run(async (ctx) => {
      const row = { companyId, env: "sandbox" as const, product: "platform" as const, amountCents: 29900, valueCents: 29900, taxCents: 0, currency: "usd", occurredAt: Date.now(), createdAt: Date.now() };
      await ctx.db.insert("revenueEvents", { ...row, kind: "first_payment", ref: "in_own", reason: "first plan invoice" });
      await ctx.db.insert("revenueEvents", { ...row, kind: "refund", ref: "refund:in_own:29900", reason: "refund of first_payment in_own" });
    });
    await as.mutation(api.partners.activate, { acceptTerms: profile.acceptTerms, country: "US" });
    expect((await as.query(api.partners.me, {})).partner).toMatchObject({ status: "applied" });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
  });
});
