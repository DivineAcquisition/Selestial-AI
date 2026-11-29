import { describe, expect, it } from "vitest";

import { cleanUserAgent, deliveryState, eventSourceUrl, fbcFromClick, hashedEmail, metaConfig, sanitizeError, validFbc } from "../meta/capi";
import { classifyPaidInvoice, reportedValueCents } from "../acquisition/classify";
import { checkAttribution, merge, parseAttribution, serializeAttribution, touchFromSearch, withoutClickIds } from "./model";

const NOW = Date.UTC(2027, 2, 1, 12);
const META_URL = "?utm_source=fb&utm_medium=paid_social&utm_campaign=selestial_recruiter_39&utm_id=120200000000001&utm_term=120200000000002&utm_content=120200000000003&placement=Facebook_Mobile_Feed&fbclid=IwAR2F4-dbP0l7Mn1IawQQGCINEz7PYX";

describe("campaign attribution", () => {
  it("reads Selestial's Meta URL convention into one campaign visit", () => {
    expect(touchFromSearch(META_URL, { landing: "/recruiter", at: NOW, advertising: true })).toEqual({
      source: "fb",
      medium: "paid_social",
      campaign: "selestial_recruiter_39",
      campaignId: "120200000000001",
      term: "120200000000002",
      content: "120200000000003",
      placement: "Facebook_Mobile_Feed",
      fbclid: "IwAR2F4-dbP0l7Mn1IawQQGCINEz7PYX",
      landing: "/recruiter",
      at: NOW,
    });
  });

  it("drops the ad click id when advertising isn't allowed, and keeps the campaign", () => {
    const touch = touchFromSearch(META_URL, { landing: "/recruiter", at: NOW, advertising: false });
    expect(touch?.fbclid).toBeUndefined();
    expect(touch?.campaign).toBe("selestial_recruiter_39");
  });

  it("treats every value as untrusted: too long, personal-looking or unfilled placeholders are dropped", () => {
    const touch = touchFromSearch(`?utm_source=${"x".repeat(200)}&utm_medium=someone@example.com&utm_campaign={{campaign.name}}&utm_term=555-123-4567&utm_content=ok&fbclid=<script>`, { landing: "/x?token=secret", at: NOW, advertising: true });
    expect(touch).toBeNull();
    const kept = touchFromSearch("?utm_source=fb&utm_campaign=c&utm_medium=someone@example.com", { landing: "/recruiter?token=abc#k", at: NOW, advertising: true });
    expect(kept).toEqual({ source: "fb", campaign: "c", landing: "/recruiter", at: NOW });
  });

  it("keeps the first campaign forever; the latest moves only for another campaign; a direct visit changes nothing", () => {
    const first = touchFromSearch("?utm_source=fb&utm_campaign=a", { landing: "/recruiter", at: NOW, advertising: true });
    const second = touchFromSearch("?utm_source=google&utm_campaign=b", { landing: "/", at: NOW + 1000, advertising: true });
    const direct = touchFromSearch("", { landing: "/", at: NOW + 2000, advertising: true });
    let record = merge(null, first);
    record = merge(record, second);
    record = merge(record, direct);
    expect(record.first?.campaign).toBe("a");
    expect(record.last?.campaign).toBe("b");
  });

  it("round-trips through the cookie and refuses anything malformed", () => {
    const record = merge(null, touchFromSearch(META_URL, { landing: "/recruiter", at: NOW, advertising: true }), { ads: true, at: NOW });
    expect(parseAttribution(serializeAttribution(record), NOW)).toEqual(record);
    expect(parseAttribution("not json", NOW)).toBeNull();
    expect(checkAttribution({ v: 1, first: { source: "fb", at: NOW + 86_400_000 } }, NOW)).toBeNull();
    // A record that says advertising wasn't allowed never carries a click id, whatever it claims.
    expect(checkAttribution({ ...record, consent: { ads: false, at: NOW } }, NOW)?.first?.fbclid).toBeUndefined();
    expect(withoutClickIds(record).last?.fbclid).toBeUndefined();
  });
});

describe("Meta matching data", () => {
  it("normalizes and hashes email exactly as Meta's documentation shows", async () => {
    // Meta's own example (Customer Information Parameters): John_Smith@gmail.com.
    expect(await hashedEmail("  John_Smith@gmail.com ")).toBe("62a14e44f765419d10fea99367361a727c12365e2520f32218d505ed9aa0f62f");
    expect(await hashedEmail("not an email")).toBeNull();
  });

  it("builds fbc only from a real click id, in Meta's server format, and never hashes it", () => {
    expect(fbcFromClick("IwAR2F4-dbP0l7Mn1IawQQGCINEz7PYX", 1554763741205)).toBe("fb.1.1554763741205.IwAR2F4-dbP0l7Mn1IawQQGCINEz7PYX");
    expect(fbcFromClick(undefined, NOW)).toBeNull();
    expect(validFbc("fb.1.1554763741205.AbCdEfGhIjKlMnOpQrStUvWxYz1234567890")).not.toBeNull();
    expect(validFbc("forged")).toBeNull();
  });

  it("says where an event happened by path only, never with a query string or fragment", () => {
    expect(eventSourceUrl("https://app.selestial.io", "/app/recruiter-start?handoff=secret#x")).toBe("https://app.selestial.io/app/recruiter-start");
    expect(cleanUserAgent("Mozilla/5.0\u0000 test")).toBe("Mozilla/5.0 test");
  });

  it("keeps the token out of diagnostics", () => {
    const token = "EAAsecret_value_that_must_not_leak_123456";
    expect(sanitizeError(`bad request access_token=${token} for owner@example.com`, token)).toBe("bad request access_token=[token] for [email]");
  });

  it("sends only from production, or with a test code anywhere else", () => {
    const base = { META_PIXEL_ID: "1234567890123", META_CONVERSIONS_API_ACCESS_TOKEN: "EAAtoken_long_enough_000000", META_CONVERSIONS_API_ENABLED: "1" };
    expect(deliveryState(metaConfig({ ...base, CONVEX_CLOUD_URL: "https://stoic-gazelle-731.convex.cloud" }))).toEqual({ ok: true, testEventCode: null });
    expect(deliveryState(metaConfig({ ...base, CONVEX_CLOUD_URL: "https://terrific-avocet-835.convex.cloud" }))).toEqual({ ok: false, reason: "needs_test_code" });
    expect(deliveryState(metaConfig({ ...base, META_CONVERSIONS_API_ENABLED: "" }))).toEqual({ ok: false, reason: "switched_off" });
    expect(deliveryState(metaConfig({}))).toEqual({ ok: false, reason: "not_configured" });
    expect(metaConfig(base).version).toBe("v27.0");
  });
});

describe("what a paid invoice is", () => {
  const invoice = { invoiceId: "in_1", status: "paid", billingReason: "subscription_create", subscription: true, amountPaid: 2900, tax: 0, currency: "usd", paidAt: NOW };
  const context = { acquiredBefore: false, paidPlanBefore: false, planProduct: "recruiter" as const, previousProduct: null, oneOffProduct: null };

  it("reports the actual amount paid, without tax, never a list price", () => {
    expect(reportedValueCents({ amountPaid: 3120, tax: 220 })).toBe(2900);
    expect(classifyPaidInvoice(invoice, context)).toMatchObject({ kind: "first_payment", product: "recruiter" });
  });

  it("is never a purchase when nothing was paid or the invoice isn't paid", () => {
    expect(classifyPaidInvoice({ ...invoice, amountPaid: 0 }, context).kind).toBeNull();
    expect(classifyPaidInvoice({ ...invoice, status: "open" }, context).kind).toBeNull();
  });

  it("never counts an existing customer again", () => {
    expect(classifyPaidInvoice({ ...invoice, billingReason: "subscription_cycle" }, { ...context, acquiredBefore: true, previousProduct: "recruiter" }).kind).toBe("renewal");
    expect(classifyPaidInvoice(invoice, { ...context, acquiredBefore: true, previousProduct: "recruiter", planProduct: "platform" }).kind).toBe("upgrade");
    expect(classifyPaidInvoice(invoice, { ...context, acquiredBefore: true, previousProduct: "recruiter" }).kind).toBe("plan_change");
    expect(classifyPaidInvoice(invoice, { ...context, paidPlanBefore: true }).kind).toBe("plan_change");
  });
});
