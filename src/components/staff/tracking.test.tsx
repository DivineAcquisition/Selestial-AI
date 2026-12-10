import { writeFileSync } from "node:fs";

import { getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const data: Record<string, unknown> = {};
vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0]) => data[getFunctionName(ref)],
  useMutation: () => async () => undefined,
}));

const { TrackingHealth } = await import("./tracking");

const T = Date.UTC(2027, 2, 1, 15);

describe("Staff › Tracking", () => {
  it("shows delivery state, events with actual values, and acquisition numbers, never a token or a match score", () => {
    data["metaConversions:health"] = {
      environment: "production",
      pixelConfigured: true,
      tokenConfigured: true,
      switchedOn: true,
      graphVersion: "v27.0",
      testMode: false,
      delivering: true,
      heldReason: null,
      counts: { pending: 1, held: 0, failed: 1, accepted: 3, suppressedConsent: 2, suppressedDuplicate: 0 },
      sampleSize: 7,
      lastAccepted: { eventName: "Purchase", at: T, test: false },
      events: [
        { id: "e1", eventName: "Purchase", eventId: "purchase_abc123", company: "Alpha Cleaning", product: "recruiter", valueCents: 2900, currency: "USD", status: "accepted", attempts: 1, occurredAt: T, nextAttemptAt: null, lastError: null, test: false, browserIdIssued: false, retryable: false },
        { id: "e2", eventName: "InitiateCheckout", eventId: "checkout_def456", company: "Bright Homes", product: "platform", valueCents: null, currency: null, status: "retry", attempts: 2, occurredAt: T - 3_600_000, nextAttemptAt: T + 1_800_000, lastError: "Meta is busy or having a problem.", test: false, browserIdIssued: false, retryable: false },
        { id: "e3", eventName: "CompleteRegistration", eventId: "registration_ghi789", company: "Clean Co", product: null, valueCents: null, currency: null, status: "failed", attempts: 5, occurredAt: T - 86_400_000, nextAttemptAt: null, lastError: "Gave up after 5 tries: Meta could not be reached.", test: false, browserIdIssued: false, retryable: true },
        { id: "e4", eventName: "CompleteRegistration", eventId: "registration_jkl012", company: "Dana's Maids", product: null, valueCents: null, currency: null, status: "suppressed_consent", attempts: 0, occurredAt: T - 2 * 86_400_000, nextAttemptAt: null, lastError: null, test: false, browserIdIssued: false, retryable: false },
      ],
    };
    data["acquisition:report"] = {
      env: "production",
      days: 90,
      newPayingCompanies: 4,
      firstPaymentRevenue: { usd: 13600 },
      recruiterFirstPurchases: 3,
      platformFirstPurchases: 1,
      activatedRecruiterCustomers: 2,
      withFirstApplicant: 1,
      unattributed: 1,
      byFirstTouch: [
        { label: "fb / paid_social / selestial_recruiter_39", companies: 3, cents: { usd: 10700 } },
        { label: "Unattributed", companies: 1, cents: { usd: 2900 } },
      ],
      other: { upgrade: { count: 1, cents: { usd: 26000 } }, refund: { count: 0, cents: {} }, cancellation: { count: 1, cents: {} }, renewal: { count: 2, cents: { usd: 7800 } }, credit_purchase: { count: 0, cents: {} }, messaging_purchase: { count: 0, cents: {} }, plan_change: { count: 0, cents: {} } },
      recent: [],
    };
    const html = renderToStaticMarkup(<TrackingHealth />);
    if (process.env.VISUAL_OUT) writeFileSync(`${process.env.VISUAL_OUT}/staff-tracking.html`, html);
    for (const words of ["Set (value hidden)", "Accepted by Meta", "$29.00", "Retry scheduled", "Suppressed: consent", "Send again", "fb / paid_social / selestial_recruiter_39", "not Meta’s attribution", "1 of 4 new paying companies have no campaign record"]) expect(html).toContain(words);
    expect(html.toLowerCase()).not.toContain("match quality");
    expect(html).not.toMatch(/EAA[A-Za-z0-9]{10,}/);
  });
});
