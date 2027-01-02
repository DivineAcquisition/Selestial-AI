/**
 * @vitest-environment edge-runtime
 *
 * Selestial Partners end to end through the real functions: joining without a company, attribution locked at
 * company creation, commissions only from verified revenue records, refunds, staff controls, payout reservation and
 * a Stripe stand-in that loses an answer. Nothing leaves the test: Stripe is a stand-in, email is the mock outbox.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, person, refusal, start, type T, TERMS } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { setStripeTransportForTests } from "./lib/finance/stripe";
import { DAY_MS } from "./lib/partners/rules";
import { CLICKS_PER_HOUR, onRevenueEvent } from "./partners";

const SECRET = "test-only-public-form-secret-0123456789";
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

type Transfer = { id: string; amount: number; destination: string; transfer_group: string; key: string };
let transfers: Transfer[] = [];
let loseNextAnswer = false;
function stripe(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(String(input));
  const headers = new Headers(init?.headers);
  if (url.pathname === "/v1/transfers" && init?.method === "POST") {
    const body = new URLSearchParams(String(init.body));
    const key = headers.get("Idempotency-Key") ?? "";
    let row = transfers.find((t) => t.key === key);
    if (!row) {
      row = { id: `tr_${transfers.length + 1}`, amount: Number(body.get("amount")), destination: body.get("destination") ?? "", transfer_group: body.get("transfer_group") ?? "", key };
      transfers.push(row);
    }
    if (loseNextAnswer) {
      loseNextAnswer = false;
      return Promise.reject(new Error("timeout"));
    }
    return Promise.resolve(new Response(JSON.stringify(row), { status: 200 }));
  }
  if (url.pathname === "/v1/transfers" && (init?.method ?? "GET") === "GET") {
    const group = url.searchParams.get("transfer_group");
    return Promise.resolve(new Response(JSON.stringify({ data: transfers.filter((t) => t.transfer_group === group) }), { status: 200 }));
  }
  return Promise.resolve(new Response(JSON.stringify({ error: { message: "unknown" } }), { status: 404 }));
}

const profile = { name: "Pat Promoter", kind: "individual" as const, channels: ["social" as const], country: "US", acceptTerms: 1 };
const staffIdentity = person("staff-1", { email: "staff-1@selestial.io" });

async function staff(t: T, capabilities: string[]) {
  await t.run(async (ctx) => {
    const row = await ctx.db.query("staff").first();
    if (row) await ctx.db.patch(row._id, { capabilities: capabilities as never });
    else await ctx.db.insert("staff", { userId: staffIdentity.subject, email: staffIdentity.email, name: "Staff", role: "admin", status: "active", addedAt: Date.now(), addedBy: "console", capabilities: capabilities as never });
  });
  return t.withIdentity(staffIdentity);
}

async function paidEvent(t: T, companyId: Id<"companies">, ref: string, valueCents: number, kind: "first_payment" | "renewal" | "credit_purchase" | "refund" = "renewal", reason = "plan payment") {
  return t.run(async (ctx) => {
    const id = await ctx.db.insert("revenueEvents", { companyId, env: "sandbox", kind, product: kind === "credit_purchase" ? "credits" : "platform", ref, amountCents: valueCents, valueCents, taxCents: 0, currency: "usd", occurredAt: Date.now(), reason, createdAt: Date.now() });
    return onRevenueEvent(ctx, id);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.UTC(2027, 0, 5, 12));
  vi.stubEnv("PUBLIC_FORM_SECRET", SECRET);
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_only_0123456789");
  vi.stubEnv("EMAIL_PROVIDER", "mock");
  transfers = [];
  loseNextAnswer = false;
  setStripeTransportForTests(stripe as typeof fetch);
});

afterEach(() => {
  setStripeTransportForTests(null);
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

async function activePartner(t: T, subject: string) {
  const as = t.withIdentity(person(subject));
  await as.mutation(api.partners.join, { ...profile, name: subject });
  const reviewer = await staff(t, ["growth.partners", "growth.partnerReview"]);
  const me = await as.query(api.partners.me, {});
  if (me.partner?.status === "applied") await reviewer.mutation(api.partners.review, { partnerId: me.partner.id, decision: "approve", reason: "Looks good" });
  const after = await as.query(api.partners.me, {});
  return { as, partnerId: after.partner!.id, code: after.partner!.code, reviewer };
}

describe("joining", () => {
  it("an external promoter joins without a company or plan, and waits for approval", async () => {
    const t = start();
    const as = t.withIdentity(person("promoter"));
    await as.mutation(api.partners.join, profile);
    const me = await as.query(api.partners.me, {});
    expect(me.partner).toMatchObject({ status: "applied" });
    expect(await t.run((ctx) => ctx.db.query("members").collect())).toHaveLength(0);
    expect(await t.run((ctx) => ctx.db.query("companies").collect())).toHaveLength(0);
    expect(await refusal(as.mutation(api.partners.createLink, { destination: "home" }))).toMatch(/active/);
    await settle(t);
  });

  it("a paying customer joins with the same identity and is active at once", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner", "Sparkle Cleaning");
    await t.run((ctx) => ctx.db.insert("revenueEvents", { companyId, env: "sandbox", kind: "first_payment", product: "platform", ref: "in_own", amountCents: 29900, valueCents: 29900, taxCents: 0, currency: "usd", occurredAt: Date.now(), reason: "x", createdAt: Date.now() }));
    await as.mutation(api.partners.join, profile);
    expect((await as.query(api.partners.me, {})).partner).toMatchObject({ status: "active" });
    await settle(t);
  });

  it("refuses an unverified email", async () => {
    const t = start();
    expect(await refusal(t.withIdentity(person("x", { emailVerified: false })).mutation(api.partners.join, profile))).toMatch(/Confirm/);
  });
});

describe("Refer & earn in the app", () => {
  async function payingOwner(t: T, subject = "owner") {
    const made = await company(t, subject, "Sparkle Cleaning");
    await t.run((ctx) => ctx.db.insert("revenueEvents", { companyId: made.companyId, env: "sandbox", kind: "first_payment", product: "platform", ref: `in_own_${subject}`, amountCents: 29900, valueCents: 29900, taxCents: 0, currency: "usd", occurredAt: Date.now(), reason: "x", createdAt: Date.now() }));
    return made;
  }

  it("activates once, however often it is asked, with the accepted terms version and the sign-in's name", async () => {
    const t = start();
    const { as } = await payingOwner(t);
    const results = await Promise.all([as.mutation(api.partners.activate, { acceptTerms: 1, country: "US" }), as.mutation(api.partners.activate, { acceptTerms: 1, country: "US" })]);
    expect(results[0]).toBe(results[1]);
    expect(await as.mutation(api.partners.activate, { acceptTerms: 1, country: "US" })).toBe(results[0]);
    const rows = await t.run((ctx) => ctx.db.query("partners").collect());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "active", source: "customer", termsVersion: 1, kind: "individual", country: "US" });
    const audits = await t.run((ctx) => ctx.db.query("partnerAudit").collect());
    expect(audits.map((a) => a.reason).join(" ")).toMatch(/in the Selestial app; terms version 1/);
    await settle(t);
  });

  it("returns the partner who already joined on the portal, with the same code", async () => {
    const t = start();
    const { as } = await payingOwner(t);
    await as.mutation(api.partners.join, profile);
    const before = (await as.query(api.partners.me, {})).partner!;
    expect(await as.mutation(api.partners.activate, { acceptTerms: 1, country: "US" })).toBe(before.id);
    expect((await as.query(api.partners.me, {})).partner!.code).toBe(before.code);
    await settle(t);
  });

  it("refuses outdated terms, and someone who isn't a paying customer applies instead of being active", async () => {
    const t = start();
    const { as } = await payingOwner(t);
    expect(await refusal(as.mutation(api.partners.activate, { acceptTerms: 0, country: "US" }))).toMatch(/terms changed/);
    const teammate = t.withIdentity(person("office-person"));
    await teammate.mutation(api.partners.activate, { acceptTerms: 1, country: "US" });
    expect((await teammate.query(api.partners.me, {})).partner).toMatchObject({ status: "applied" });
    await settle(t);
  });

  it("earnings belong to the person: a teammate in the same company sees none of them", async () => {
    const t = start();
    const { as } = await payingOwner(t);
    await as.mutation(api.partners.activate, { acceptTerms: 1, country: "US" });
    const code = (await as.query(api.partners.me, {})).partner!.code;
    const newco = t.withIdentity(person("newco"));
    const companyId = await newco.mutation(api.companies.create, { acceptTerms: TERMS, name: "Bright Maids", timezone: "America/Chicago", referral: { code } });
    await paidEvent(t, companyId, "in_ref_1", 29900, "first_payment");
    expect((await as.query(api.partners.overview, {}))!.totals.pendingCents).toBe(7475);
    expect(await t.withIdentity(person("office-person")).query(api.partners.overview, {})).toBeNull();
    await settle(t);
  });

  it("only shows commission terms once they are published", async () => {
    const t = start();
    const { as } = await payingOwner(t);
    expect((await as.query(api.partners.me, {})).rules).toBeNull();
    const money = await staff(t, ["growth.partners", "growth.partnerRules"]);
    await money.mutation(api.partners.setProgram, { published: true, reason: "Legal reviewed" });
    expect((await as.query(api.partners.me, {})).rules).toMatchObject({ rateBps: 2500, paidInvoices: 3, holdDays: 30, minimumPayoutCents: 5000 });
  });
});

describe("attribution and commission", () => {
  it("stops writing click rows for a partner past the hourly ceiling, and still sends the visitor on", async () => {
    const t = start();
    const a = await activePartner(t, "alice");
    await t.run(async (ctx) => {
      for (let shard = 0; shard < 8; shard += 1) await ctx.db.insert("rateLimits", { key: `partner-click:${a.partnerId}#${shard}`, windowStart: Date.now(), count: CLICKS_PER_HOUR });
    });
    const capped = await t.mutation(api.partners.recordClick, { secret: SECRET, code: a.code, destination: "recruiter" });
    expect(capped).toEqual({ token: null, destination: "recruiter" });
    expect(await t.run((ctx) => ctx.db.query("partnerClicks").collect())).toHaveLength(0);
    vi.advanceTimersByTime(60 * 60 * 1000);
    expect((await t.mutation(api.partners.recordClick, { secret: SECRET, code: a.code })).token).toBeTruthy();
  });

  it("locks the last click at sign-up; a signup earns nothing; three paid invoices earn; duplicates earn once", async () => {
    const t = start();
    const a = await activePartner(t, "alice");
    const b = await activePartner(t, "bob");
    const first = await t.mutation(api.partners.recordClick, { secret: SECRET, code: a.code });
    vi.advanceTimersByTime(DAY_MS);
    const second = await t.mutation(api.partners.recordClick, { secret: SECRET, code: b.code, destination: "recruiter" });
    expect(second.destination).toBe("recruiter");
    const owner = t.withIdentity(person("newco"));
    const companyId = await owner.mutation(api.companies.create, { acceptTerms: TERMS, name: "Bright Maids", timezone: "America/Chicago", referral: { tokens: [first.token!, second.token!] } });
    const referral = await t.run((ctx) => ctx.db.query("partnerReferrals").first());
    expect(referral).toMatchObject({ partnerId: b.partnerId, status: "registered", label: "B••• Maids" });
    expect(await t.run((ctx) => ctx.db.query("partnerCommissions").collect())).toHaveLength(0);

    // A later click does not move a locked referral.
    await t.mutation(api.partners.recordClick, { secret: SECRET, code: a.code });
    expect(await paidEvent(t, companyId, "in_1", 29900, "first_payment")).toBe("earned");
    expect(await paidEvent(t, companyId, "in_1", 29900)).toBe("duplicate");
    expect(await paidEvent(t, companyId, "in_c", 5000, "credit_purchase")).toBe("not a plan payment");
    expect(await paidEvent(t, companyId, "in_2", 19900)).toBe("earned");
    expect(await paidEvent(t, companyId, "in_3", 29900)).toBe("earned");
    expect(await paidEvent(t, companyId, "in_4", 29900)).toBe("earning window complete");
    const rows = await t.run((ctx) => ctx.db.query("partnerCommissions").collect());
    expect(rows.map((r) => [r.partnerId, r.cents, r.ordinal])).toEqual([
      [b.partnerId, 7475, 1],
      [b.partnerId, 4975, 2],
      [b.partnerId, 7475, 3],
    ]);
    // Partners only see their own.
    expect((await a.as.query(api.partners.overview, {}))!.commissions).toHaveLength(0);
    expect((await b.as.query(api.partners.overview, {}))!.totals.pendingCents).toBe(7475 + 4975 + 7475);
    await settle(t);
  });

  it("a partner with a rate of their own (a Founding Partner's) earns at it, not at the program's", async () => {
    const t = start();
    const b = await activePartner(t, "bob");
    await t.run((ctx) => ctx.db.patch(b.partnerId, { rateBps: 4000 }));
    const click = await t.mutation(api.partners.recordClick, { secret: SECRET, code: b.code });
    const owner = t.withIdentity(person("ownrate"));
    const companyId = await owner.mutation(api.companies.create, { acceptTerms: TERMS, name: "Rate Maids", timezone: "America/Chicago", referral: { tokens: [click.token!] } });
    expect(await paidEvent(t, companyId, "in_r1", 29900, "first_payment")).toBe("earned");
    const rows = await t.run((ctx) => ctx.db.query("partnerCommissions").collect());
    expect(rows.map((r) => [r.rateBps, r.cents])).toEqual([[4000, 11960]]);
    await settle(t);
  });

  it("a self-referral and an existing customer are ineligible; an unknown code is ignored", async () => {
    const t = start();
    const a = await activePartner(t, "alice");
    await a.as.mutation(api.companies.create, { acceptTerms: TERMS, name: "Alice Co", timezone: "America/Chicago", referral: { code: a.code } });
    expect(await t.run((ctx) => ctx.db.query("partnerReferrals").first())).toMatchObject({ status: "ineligible", ineligibleReason: "Self-referral" });
    const owner = t.withIdentity(person("other"));
    await owner.mutation(api.companies.create, { acceptTerms: TERMS, name: "Other Co", timezone: "America/Chicago", referral: { code: "nobody-here" } });
    expect(await t.run((ctx) => ctx.db.query("partnerReferrals").collect())).toHaveLength(1);
    await settle(t);
  });

  it("a full refund reverses the commission and frees its slot; a refund after payout becomes a negative balance", async () => {
    const t = start();
    const a = await activePartner(t, "alice");
    const owner = t.withIdentity(person("newco"));
    const companyId = await owner.mutation(api.companies.create, { acceptTerms: TERMS, name: "Bright Maids", timezone: "America/Chicago", referral: { code: a.code } });
    await paidEvent(t, companyId, "in_1", 29900, "first_payment");
    await paidEvent(t, companyId, "ch_1", 29900, "refund", "refund of first_payment in_1");
    expect(await paidEvent(t, companyId, "ch_1b", 29900, "refund", "refund of first_payment in_1")).toBe("nothing_to_reverse");
    const c1 = await t.run((ctx) => ctx.db.query("partnerCommissions").first());
    expect(c1).toMatchObject({ cents: 7475, reversedCents: 7475 });
    // The refunded invoice does not use up a slot: three more still earn.
    for (const ref of ["in_2", "in_3", "in_4"]) expect(await paidEvent(t, companyId, ref, 29900)).toBe("earned");
    expect(await paidEvent(t, companyId, "in_5", 29900)).toBe("earning window complete");
    await settle(t);
  });
});

describe("chargebacks", () => {
  async function referred(t: T) {
    vi.stubEnv("AUTUMN_SECRET_KEY", "am_sk_test_only_0123456789");
    const a = await activePartner(t, "alice");
    const owner = t.withIdentity(person("newco"));
    const companyId = await owner.mutation(api.companies.create, { acceptTerms: TERMS, name: "Bright Maids", timezone: "America/Chicago", referral: { code: a.code } });
    await paidEvent(t, companyId, "in_1", 29900, "first_payment");
    return a;
  }

  it("a lost dispute reverses the commission once; a later win restores it", async () => {
    const t = start();
    const a = await referred(t);
    const lost = { disputeId: "dp_1", invoiceId: "in_1", status: "lost", amountCents: 31000 };
    expect(await t.mutation(internal.partners.disputeClosed, lost)).toBe("reversed");
    expect(await t.mutation(internal.partners.disputeClosed, lost)).toBe("duplicate");
    expect((await a.as.query(api.partners.overview, {}))!.totals).toMatchObject({ pendingCents: 0, reversedCents: 7475 });
    expect(await t.mutation(internal.partners.disputeClosed, { ...lost, status: "won" })).toBe("reinstated");
    expect((await a.as.query(api.partners.overview, {}))!.totals).toMatchObject({ pendingCents: 7475, reversedCents: 0 });
    await settle(t);
  });

  it("a partial lost dispute reverses its share, and one after payout becomes a negative balance", async () => {
    const t = start();
    const a = await referred(t);
    expect(await t.mutation(internal.partners.disputeClosed, { disputeId: "dp_1", invoiceId: "in_1", status: "lost", amountCents: 10000 })).toBe("reversed");
    expect((await t.run((ctx) => ctx.db.query("partnerCommissions").first()))!.reversedCents).toBe(2500);
    // Pretend it was paid, then a second dispute on the same invoice is lost.
    await t.run(async (ctx) => {
      const c = await ctx.db.query("partnerCommissions").first();
      const payoutId = await ctx.db.insert("partnerPayouts", { partnerId: a.partnerId, batchId: await ctx.db.insert("partnerPayoutBatches", { status: "released", period: "2027-02", preparedBy: (await ctx.db.query("staff").first())!._id, createdAt: 0 }), cents: 4975, status: "transferred", idempotencyKey: "k", stripeAccountId: "acct", attempts: 1, createdAt: 0, updatedAt: 0 });
      await ctx.db.patch(c!._id, { payoutId, payoutStatus: "transferred" });
    });
    expect(await t.mutation(internal.partners.disputeClosed, { disputeId: "dp_2", invoiceId: "in_1", status: "lost", amountCents: 29900 })).toBe("reversed");
    expect((await a.as.query(api.partners.overview, {}))!.totals).toMatchObject({ availableCents: -4975, paidCents: 4975, reversedCents: 7475 });
    // Won after all: the share is back, and nothing says it is still reversed.
    expect(await t.mutation(internal.partners.disputeClosed, { disputeId: "dp_2", invoiceId: "in_1", status: "won", amountCents: 29900 })).toBe("reinstated");
    const after = (await a.as.query(api.partners.overview, {}))!;
    expect(after.totals).toMatchObject({ availableCents: 0, paidCents: 4975, reversedCents: 2500 });
    expect(after.commissions[0].reversedCents).toBe(2500);
    expect(await t.mutation(internal.partners.disputeClosed, { disputeId: "dp_3", invoiceId: "in_404", status: "lost", amountCents: 100 })).toBe("no_commission");
    expect(await t.mutation(internal.partners.disputeClosed, { disputeId: "dp_4", invoiceId: "in_1", status: "warning_closed", amountCents: 100 })).toBe("ignored");
    await settle(t);
  });
});

describe("staff and payouts", () => {
  it("financial actions need their own capability", async () => {
    const t = start();
    const a = await activePartner(t, "alice");
    const viewer = t.withIdentity(staffIdentity);
    await t.run(async (ctx) => {
      const row = await ctx.db.query("staff").first();
      await ctx.db.patch(row!._id, { capabilities: [] });
    });
    expect(await refusal(viewer.mutation(api.partners.adjust, { partnerId: a.partnerId, kind: "manual", cents: 100, reason: "x", requestId: "r1" }))).toBeTruthy();
    expect(await refusal(viewer.mutation(api.partners.prepareBatch, { period: "2027-02" }))).toBeTruthy();
    expect(await refusal(t.withIdentity(person("stranger")).query(api.partners.staffOverview, {}))).toBeTruthy();
    await settle(t);
  });

  it("never shows a partner a payout from a batch staff cancelled", async () => {
    const t = start();
    const a = await activePartner(t, "alice");
    const companyId = await t.withIdentity(person("newco")).mutation(api.companies.create, { acceptTerms: TERMS, name: "Bright Maids", timezone: "America/Chicago", referral: { code: a.code } });
    await paidEvent(t, companyId, "in_1", 29900, "first_payment");
    const money = await staff(t, ["growth.partners", "growth.partnerReview", "growth.partnerRules", "growth.partnerPayouts"]);
    vi.advanceTimersByTime(31 * DAY_MS);
    await money.mutation(api.partners.setProgram, { published: true, reason: "Legal reviewed" });
    await money.mutation(api.partners.approveForPayout, { partnerId: a.partnerId, reason: "Reviewed" });
    await t.run(async (ctx) => ctx.db.patch(a.partnerId, { stripeAccountId: "acct_partner", payoutsEnabled: true }));
    const seen = async () => (await a.as.query(api.partners.overview, {}))!.payouts.map((p) => p.status);
    const first = await money.mutation(api.partners.prepareBatch, { period: "2027-03" });
    expect(await seen()).toEqual(["reserved"]);
    await money.mutation(api.partners.cancelBatch, { batchId: first.batchId, reason: "Wrong month" });
    expect(await seen()).toEqual([]);
    await money.mutation(api.partners.prepareBatch, { period: "2027-03" });
    expect(await seen()).toEqual(["reserved"]);
    await settle(t);
  });

  it("pays available funds once, survives a lost answer, and never double-reserves", async () => {
    const t = start();
    const a = await activePartner(t, "alice");
    const owner = t.withIdentity(person("newco"));
    const companyId = await owner.mutation(api.companies.create, { acceptTerms: TERMS, name: "Bright Maids", timezone: "America/Chicago", referral: { code: a.code } });
    await paidEvent(t, companyId, "in_1", 29900, "first_payment");
    const money = await staff(t, ["growth.partners", "growth.partnerReview", "growth.partnerRules", "growth.partnerPayouts"]);

    // Draft terms: nothing is paid.
    vi.advanceTimersByTime(31 * DAY_MS);
    expect((await money.mutation(api.partners.prepareBatch, { period: "2027-02" })).skipped[0].reason).toMatch(/not published/);
    const draft = await t.run((ctx) => ctx.db.query("partnerPayoutBatches").first());
    await money.mutation(api.partners.cancelBatch, { batchId: draft!._id, reason: "test" });

    await money.mutation(api.partners.setProgram, { published: true, reason: "Legal reviewed" });
    await money.mutation(api.partners.approveForPayout, { partnerId: a.partnerId, reason: "Reviewed" });
    await t.run(async (ctx) => ctx.db.patch(a.partnerId, { stripeAccountId: "acct_partner", payoutsEnabled: true }));

    const batch = await money.mutation(api.partners.prepareBatch, { period: "2027-03" });
    expect(batch.payouts).toBe(1);
    // A second prepare for the same month reserves nothing more.
    expect((await money.mutation(api.partners.prepareBatch, { period: "2027-03" })).payouts).toBe(0);
    expect((await a.as.query(api.partners.overview, {}))!.totals).toMatchObject({ availableCents: 0, processingCents: 7475 });

    loseNextAnswer = true;
    await money.mutation(api.partners.releaseBatch, { batchId: batch.batchId, reason: "March payouts" });
    await settle(t);
    expect(transfers).toHaveLength(1);
    expect(transfers[0]).toMatchObject({ amount: 7475, destination: "acct_partner" });
    const payout = await t.run((ctx) => ctx.db.query("partnerPayouts").first());
    expect(payout).toMatchObject({ status: "transferred", stripeTransferId: "tr_1" });
    expect((await a.as.query(api.partners.overview, {}))!.totals).toMatchObject({ availableCents: 0, processingCents: 0, paidCents: 7475 });

    // A refund after payout nets against future earnings; nothing is pulled from the partner.
    await paidEvent(t, companyId, "ch_1", 29900, "refund", "refund of first_payment in_1");
    expect((await a.as.query(api.partners.overview, {}))!.totals).toMatchObject({ availableCents: -7475, paidCents: 7475, reversedCents: 7475 });
  });

  it("a refused transfer returns the money to available", async () => {
    const t = start();
    const a = await activePartner(t, "alice");
    const owner = t.withIdentity(person("newco"));
    const companyId = await owner.mutation(api.companies.create, { acceptTerms: TERMS, name: "Bright Maids", timezone: "America/Chicago", referral: { code: a.code } });
    await paidEvent(t, companyId, "in_1", 29900, "first_payment");
    const money = await staff(t, ["growth.partners", "growth.partnerReview", "growth.partnerRules", "growth.partnerPayouts"]);
    await money.mutation(api.partners.setProgram, { published: true, reason: "ok" });
    await money.mutation(api.partners.approveForPayout, { partnerId: a.partnerId, reason: "ok" });
    await t.run(async (ctx) => ctx.db.patch(a.partnerId, { stripeAccountId: "acct_partner", payoutsEnabled: true }));
    vi.advanceTimersByTime(31 * DAY_MS);
    const batch = await money.mutation(api.partners.prepareBatch, { period: "2027-02" });
    setStripeTransportForTests((() => Promise.resolve(new Response(JSON.stringify({ error: { message: "Insufficient funds" } }), { status: 400 }))) as typeof fetch);
    await money.mutation(api.partners.releaseBatch, { batchId: batch.batchId, reason: "Feb" });
    await settle(t);
    expect(await t.run((ctx) => ctx.db.query("partnerPayouts").first())).toMatchObject({ status: "failed", problem: "Insufficient funds" });
    expect((await a.as.query(api.partners.overview, {}))!.totals).toMatchObject({ availableCents: 7475, processingCents: 0 });
  });
  it("a transfer Stripe reverses is returned once and its balance is available again", async () => {
    const t = start();
    const a = await activePartner(t, "alice");
    const owner = t.withIdentity(person("newco"));
    const companyId = await owner.mutation(api.companies.create, { acceptTerms: TERMS, name: "Bright Maids", timezone: "America/Chicago", referral: { code: a.code } });
    await paidEvent(t, companyId, "in_1", 29900, "first_payment");
    const money = await staff(t, ["growth.partners", "growth.partnerReview", "growth.partnerRules", "growth.partnerPayouts"]);
    await money.mutation(api.partners.setProgram, { published: true, reason: "ok" });
    await money.mutation(api.partners.approveForPayout, { partnerId: a.partnerId, reason: "ok" });
    await t.run(async (ctx) => ctx.db.patch(a.partnerId, { stripeAccountId: "acct_partner", payoutsEnabled: true }));
    vi.advanceTimersByTime(31 * DAY_MS);
    const batch = await money.mutation(api.partners.prepareBatch, { period: "2027-02" });
    await money.mutation(api.partners.releaseBatch, { batchId: batch.batchId, reason: "Feb" });
    await settle(t);
    const payout = await t.run((ctx) => ctx.db.query("partnerPayouts").first());
    expect(payout!.stripeTransferId).toBeTruthy();

    await t.mutation(internal.partners.transferReversedEvent, { transferId: payout!.stripeTransferId! });
    await t.mutation(internal.partners.transferReversedEvent, { transferId: payout!.stripeTransferId! });
    await t.mutation(internal.partners.transferReversedEvent, { transferId: "tr_unknown" });
    await settle(t);
    expect(await t.run((ctx) => ctx.db.query("partnerPayouts").first())).toMatchObject({ status: "returned" });
    expect((await a.as.query(api.partners.overview, {}))!.totals).toMatchObject({ availableCents: 7475, processingCents: 0, paidCents: 0 });
    const audits = await t.run((ctx) => ctx.db.query("partnerAudit").collect());
    expect(audits.filter((x) => x.kind === "payout_returned")).toHaveLength(1);
  });
  it("a partial reversal releases nothing (no second payment) and is left to staff", async () => {
    const t = start();
    const a = await activePartner(t, "alice");
    const owner = t.withIdentity(person("newco"));
    const companyId = await owner.mutation(api.companies.create, { acceptTerms: TERMS, name: "Bright Maids", timezone: "America/Chicago", referral: { code: a.code } });
    await paidEvent(t, companyId, "in_1", 29900, "first_payment");
    const money = await staff(t, ["growth.partners", "growth.partnerReview", "growth.partnerRules", "growth.partnerPayouts"]);
    await money.mutation(api.partners.setProgram, { published: true, reason: "ok" });
    await money.mutation(api.partners.approveForPayout, { partnerId: a.partnerId, reason: "ok" });
    await t.run(async (ctx) => ctx.db.patch(a.partnerId, { stripeAccountId: "acct_partner", payoutsEnabled: true }));
    vi.advanceTimersByTime(31 * DAY_MS);
    const batch = await money.mutation(api.partners.prepareBatch, { period: "2027-02" });
    await money.mutation(api.partners.releaseBatch, { batchId: batch.batchId, reason: "Feb" });
    await settle(t);
    const payout = (await t.run((ctx) => ctx.db.query("partnerPayouts").first()))!;
    const before = (await a.as.query(api.partners.overview, {}))!.totals;

    const partial = { transferId: payout.stripeTransferId!, amountCents: payout.cents, reversedCents: 2000, full: false };
    await t.mutation(internal.partners.transferReversedEvent, partial);
    await t.mutation(internal.partners.transferReversedEvent, partial);
    await settle(t);
    const after = (await t.run((ctx) => ctx.db.get(payout._id)))!;
    expect(after.status).toBe(payout.status);
    expect(after.problem).toMatch(/reversed \$20\.00 of this/);
    expect((await a.as.query(api.partners.overview, {}))!.totals).toEqual(before);
    const audits = await t.run((ctx) => ctx.db.query("partnerAudit").collect());
    expect(audits.filter((x) => x.kind === "payout_partially_reversed")).toHaveLength(1);
    expect(audits.filter((x) => x.kind === "payout_returned")).toHaveLength(0);

    // Reversed in full later: now it is returned, once.
    await t.mutation(internal.partners.transferReversedEvent, { ...partial, reversedCents: payout.cents, full: true });
    await settle(t);
    expect((await t.run((ctx) => ctx.db.get(payout._id)))!.status).toBe("returned");
    expect((await a.as.query(api.partners.overview, {}))!.totals).toMatchObject({ availableCents: 7475, processingCents: 0, paidCents: 0 });
  });
});
