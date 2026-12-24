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

describe("HQ › Sales › Ad tracking", () => {
  it("shows delivery state, events with actual values, and acquisition numbers, never a token or a match score", () => {
    data["metaConversions:health"] = {
      environment: "production",
      datasetId: "1177194188060448",
      pixelConfigured: true,
      tokenConfigured: true,
      switchedOn: true,
      graphVersion: "v27.0",
      testMode: false,
      delivering: true,
      heldReason: null,
      counts: { pending: 1, held: 0, failed: 1, accepted: 3, suppressedConsent: 2, suppressedDuplicate: 0, withdrawn: 1, otherDataset: 0 },
      lastCheck: { ok: true, datasetId: "1177194188060448", datasetName: "Selestial", message: "The token can read dataset 1177194188060448 (Selestial).", at: T, current: true },
      sampleSize: 7,
      lastAccepted: { eventName: "Purchase", at: T, test: false },
      events: [
        { id: "e1", eventName: "Purchase", eventId: "purchase_abc123", company: "Alpha Cleaning", product: "recruiter", valueCents: 2900, currency: "USD", status: "accepted", attempts: 1, occurredAt: T, nextAttemptAt: null, lastError: null, test: false, browserIdIssued: false, retryable: false, datasetId: "1177194188060448" },
        { id: "e5", eventName: "Schedule", eventId: "schedule_0123456789abcdef01234567", company: "Demo booking", product: null, valueCents: null, currency: null, status: "withdrawn", attempts: 0, occurredAt: T, nextAttemptAt: null, lastError: "The booking was cancelled before the event was sent.", test: false, browserIdIssued: true, retryable: false, datasetId: "1177194188060448" },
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
    data["acquisitionFunnel:funnel"] = {
      month: "2027-03",
      env: "production",
      websiteVisitors: null,
      appointments: { confirmed: 8, cancelled: 1, attended: 5, noShow: 1, unrecorded: 2, qualified: 3, withAdsChoice: 6, capped: false },
      registrations: 10,
      trials: 4,
      firstApplicants: 2,
      paying: 4,
      revenue: { usd: 13600 },
      spend: { cents: 200000, currency: "usd", note: null, updatedAt: T },
      costs: { perAppointment: 25000, perRegistration: 20000, perPayingCustomer: 50000 },
      delivery: { failed: 1, scheduleQueued: 6, scheduleAccepted: 5 },
      byCampaign: [{ label: "facebook / paid_social / platform_calls", appointments: 6, attended: 4, registrations: 7, trials: 3, paying: 3, cents: { usd: 10700 } }],
    };
    const html = renderToStaticMarkup(<TrackingHealth />);
    if (process.env.VISUAL_OUT) writeFileSync(`${process.env.VISUAL_OUT}/staff-tracking.html`, html);
    for (const words of ["Set (value hidden)", "Accepted by Meta", "$29.00", "Retry scheduled", "Suppressed: consent", "Send again", "fb / paid_social / selestial_recruiter_39", "not Meta’s attribution", "1 of 4 new paying companies have no campaign record", "1177194188060448", "Check connection", "Verified", "Withdrawn", "Demo booking", "Campaign funnel", "Confirmed appointments", "Qualified sales calls", "$250.00", "$200.00", "$500.00", "facebook / paid_social / platform_calls", "In Vercel Web Analytics"]) expect(html).toContain(words);
    expect(html.toLowerCase()).not.toContain("match quality");
    expect(html).not.toMatch(/EAA[A-Za-z0-9]{10,}/);
  });
});
