/**
 * Platform review (P2-116): a partner whom staff suspend stops earning, as the Owner decided. No commission is
 * booked on an invoice paid while the partner is not active, and that invoice keeps its place among the first three;
 * reinstating resumes earning from the next invoice, with nothing back-filled. Commissions already earned are kept,
 * and refunds and lost disputes still reverse them. A Stripe stand-in and the mock email outbox only: nothing
 * reaches a real person or moves money.
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { person, start, type T, TERMS } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { setStripeTransportForTests } from "./lib/finance/stripe";
import { onRevenueEvent } from "./partners";

const SECRET = "test-only-public-form-secret-0123456789";
const profile = { name: "Pat Promoter", kind: "individual" as const, channels: ["social" as const], country: "US", acceptTerms: 1 };
const staffIdentity = person("staff-1", { email: "staff-1@selestial.io" });
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

function noStripe(): Promise<Response> {
  return Promise.resolve(new Response(JSON.stringify({ error: { message: "unknown" } }), { status: 404 }));
}

async function reviewer(t: T) {
  await t.run(async (ctx) => {
    const row = await ctx.db.query("staff").first();
    if (!row) await ctx.db.insert("staff", { userId: staffIdentity.subject, email: staffIdentity.email, name: "Staff", role: "admin", status: "active", addedAt: Date.now(), addedBy: "console", capabilities: ["growth.partners", "growth.partnerReview"] as never });
  });
  return t.withIdentity(staffIdentity);
}

async function activePartner(t: T, subject: string) {
  const as = t.withIdentity(person(subject));
  await as.mutation(api.partners.join, { ...profile, name: subject });
  const staff = await reviewer(t);
  const me = await as.query(api.partners.me, {});
  if (me.partner?.status === "applied") await staff.mutation(api.partners.review, { partnerId: me.partner.id, decision: "approve", reason: "Looks good" });
  const after = await as.query(api.partners.me, {});
  expect(after.partner).toMatchObject({ status: "active" });
  return { as, staff, partnerId: after.partner!.id, code: after.partner!.code };
}

async function paidEvent(t: T, companyId: Id<"companies">, ref: string, valueCents: number, kind: "first_payment" | "renewal" | "refund" = "renewal", reason = "plan payment") {
  return t.run(async (ctx) => {
    const id = await ctx.db.insert("revenueEvents", { companyId, env: "sandbox", kind, product: "platform", ref, amountCents: valueCents, valueCents, taxCents: 0, currency: "usd", occurredAt: Date.now(), reason, createdAt: Date.now() });
    return onRevenueEvent(ctx, id);
  });
}

const commissions = (t: T) => t.run((ctx) => ctx.db.query("partnerCommissions").collect());

describe("partners: a suspended partner stops earning", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.UTC(2027, 0, 5, 12));
    vi.stubEnv("PUBLIC_FORM_SECRET", SECRET);
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_only_0123456789");
    vi.stubEnv("EMAIL_PROVIDER", "mock");
    setStripeTransportForTests(noStripe as typeof fetch);
  });
  afterEach(() => {
    setStripeTransportForTests(null);
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  // P2-116. Before the repair: a suspended partner kept earning commission on every invoice their referrals paid.
  it("books nothing on an invoice paid while suspended, and earns again from the next invoice once reinstated", async () => {
    const t = start();
    const a = await activePartner(t, "alice");
    const companyId = await t.withIdentity(person("newco")).mutation(api.companies.create, { acceptTerms: TERMS, name: "Bright Maids", timezone: "America/Chicago", referral: { code: a.code } });
    expect(await t.run((ctx) => ctx.db.query("partnerReferrals").first())).toMatchObject({ partnerId: a.partnerId, status: "registered" });

    await a.staff.mutation(api.partners.review, { partnerId: a.partnerId, decision: "suspend", reason: "Misleading ads" });
    expect(await paidEvent(t, companyId, "in_1", 29900, "first_payment")).toBe("partner_not_active");
    expect(await commissions(t)).toEqual([]);

    const withheld = await t.run((ctx) => ctx.db.query("partnerAudit").collect());
    expect(withheld.filter((row) => row.kind === "commission_withheld")).toHaveLength(1);

    await a.staff.mutation(api.partners.review, { partnerId: a.partnerId, decision: "reinstate", reason: "Ads fixed" });
    // Reinstating back-fills nothing for the invoice paid while suspended; the next paid invoice earns.
    expect(await commissions(t)).toEqual([]);
    expect(await paidEvent(t, companyId, "in_2", 29900)).toBe("earned");
    expect((await commissions(t)).map((c) => [c.partnerId, c.invoiceRef, c.cents])).toEqual([[a.partnerId, "in_2", 7475]]);
    // The withheld invoice kept its place among the first three paid invoices: the window ends after the third.
    expect(await paidEvent(t, companyId, "in_3", 29900)).toBe("earned");
    expect(await paidEvent(t, companyId, "in_4", 29900)).toBe("earning window complete");
    expect((await commissions(t)).map((c) => [c.invoiceRef, c.ordinal])).toEqual([["in_2", 2], ["in_3", 3]]);
    await settle(t);
  });

  // P2-116. Before the repair: this held; it guards that suspension never stops a refund or lost dispute from
  // reversing what was earned.
  it("still reverses what was earned before the suspension on a refund or a lost dispute", async () => {
    const t = start();
    vi.stubEnv("AUTUMN_SECRET_KEY", "am_sk_test_only_0123456789");
    const a = await activePartner(t, "alice");
    const companyId = await t.withIdentity(person("newco")).mutation(api.companies.create, { acceptTerms: TERMS, name: "Bright Maids", timezone: "America/Chicago", referral: { code: a.code } });
    expect(await paidEvent(t, companyId, "in_1", 29900, "first_payment")).toBe("earned");
    expect(await paidEvent(t, companyId, "in_2", 29900)).toBe("earned");
    await a.staff.mutation(api.partners.review, { partnerId: a.partnerId, decision: "suspend", reason: "Misleading ads" });

    expect(await paidEvent(t, companyId, "refund:in_1:29900", 29900, "refund", "refund of first_payment in_1")).toBe("reversed");
    expect(await t.mutation(internal.partners.disputeClosed, { disputeId: "dp_1", invoiceId: "in_2", status: "lost", amountCents: 29900 })).toBe("reversed");
    expect((await commissions(t)).map((c) => [c.invoiceRef, c.cents, c.reversedCents])).toEqual([
      ["in_1", 7475, 7475],
      ["in_2", 7475, 7475],
    ]);
    await settle(t);
  });
});
