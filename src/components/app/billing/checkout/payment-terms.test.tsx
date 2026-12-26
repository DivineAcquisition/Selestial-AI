/** The refund terms are shown wherever someone can pay, before they do, and never beside a plan that charges nothing. */
import { readFileSync } from "node:fs";

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { PRICING } from "@/lib/marketing/content";
import { NO_REFUNDS, PLAN_PAYMENT_TERMS } from "@/lib/pricing/payment-terms";

vi.mock("@/components/app/billing/card-form", () => ({ CardForm: () => null }));
vi.mock("@/components/app/billing/hosted-card", () => ({ useHostedCardPage: () => ({}) }));

const { PaymentTerms, willCharge } = await import("./parts");

describe("the refund terms", () => {
  it("say how leaving a plan works, and that payments aren't refunded, with the two exceptions", () => {
    expect(renderToStaticMarkup(<PaymentTerms plan />)).toContain("Cancel any time. Your plan runs to the end of the period you’ve paid for. Payments aren’t refunded, except for our mistakes or where the law requires it.");
    expect(renderToStaticMarkup(<PaymentTerms plan={false} />)).toContain(NO_REFUNDS);
    expect(renderToStaticMarkup(<PaymentTerms plan={false} />)).not.toContain("Cancel any time");
  });

  it("cover a trial's first charge and a renewal, not only what is due today", () => {
    expect(willCharge({ dueNowCents: 4900, nextCycleCents: null })).toBe(true);
    expect(willCharge({ dueNowCents: 0, nextCycleCents: 34900 })).toBe(true);
    expect(willCharge({ dueNowCents: 0, nextCycleCents: null })).toBe(false);
    expect(willCharge({ dueNowCents: 0, nextCycleCents: 0 })).toBe(false);
  });

  it("are on the pricing page and in every checkout", () => {
    const source = (file: string) => readFileSync(`${process.cwd()}/src/components/${file}`, "utf8");
    expect(source("pricing/pricing.tsx")).toContain("{PLAN_PAYMENT_TERMS}");
    expect(source("app/settings/billing.tsx").match(/<PaymentTerms /g)).toHaveLength(2);
    expect(source("app/billing/checkout/credit-checkout.tsx").match(/<PaymentTerms /g)).toHaveLength(1);
    expect(PRICING.faqs.find((row) => row.q.includes("cancelling"))?.a).toContain(NO_REFUNDS);
    expect(PLAN_PAYMENT_TERMS).toContain(NO_REFUNDS);
  });
});
