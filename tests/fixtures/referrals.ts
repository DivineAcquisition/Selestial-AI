/**
 * Refer & earn fixtures: made-up partner data for rendering /app/referrals in tests and previews. Never real people
 * or real amounts; the labels are masked the way the backend masks them.
 */
import type { Me, Overview } from "@/components/app/referrals/refer-earn";

const DAY = 86_400_000;
export const NOW = Date.UTC(2027, 2, 10, 12);

export const RULES = { rateBps: 2500, paidInvoices: 3, holdDays: 30, minimumPayoutCents: 5000, payoutDayOfMonth: 15, attributionDays: 60, countries: ["US"] };

const base = { customer: true, emailVerified: true, name: "Dana Rivers", email: "dana@example.test", termsVersion: 1, rulesPublished: true, rules: RULES };

export const newcomer = { ...base, partner: null } as unknown as Me;
export const unpublished = { ...base, rulesPublished: false, rules: null, partner: null } as unknown as Me;

const partner = {
  id: "p1",
  code: "dana-3f2a",
  status: "active",
  statusNote: null,
  name: "Dana Rivers",
  kind: "individual",
  publicName: null,
  website: null,
  channels: ["other"],
  audience: null,
  country: "US",
  approvedForPayout: false,
  held: false,
  payoutsEnabled: false,
  payoutDetailsSubmitted: false,
  payoutProblem: null,
  hasPayoutAccount: false,
  emailOptOut: false,
};

export const activePartner = { ...base, partner } as unknown as Me;
export const appliedPartner = { ...base, customer: false, partner: { ...partner, status: "applied" } } as unknown as Me;
export const readyPartner = { ...base, partner: { ...partner, payoutsEnabled: true, payoutDetailsSubmitted: true, hasPayoutAccount: true, approvedForPayout: true } } as unknown as Me;

export const emptyOverview = {
  totals: { pendingCents: 0, availableCents: 0, processingCents: 0, paidCents: 0, reversedCents: 0 },
  nextPayoutAt: Date.UTC(2027, 2, 15),
  payoutBlocked: "Payout setup with Stripe is not complete.",
  rules: { rateBps: 2500, paidInvoices: 3, holdDays: 30, minimumPayoutCents: 5000, published: true },
  referrals: [],
  commissions: [],
  adjustments: [],
  payouts: [],
} as unknown as Overview;

export const busyOverview = {
  ...emptyOverview,
  totals: { pendingCents: 7475, availableCents: 7475, processingCents: 0, paidCents: 7475, reversedCents: 0 },
  referrals: [
    { id: "r1", label: "B••• Cleaning", status: "subscribed", ineligibleReason: null, lockedAt: NOW - 20 * DAY, commissions: 1 },
    { id: "r2", label: "S••• Maids", status: "subscribed", ineligibleReason: null, lockedAt: NOW - 70 * DAY, commissions: 2 },
    { id: "r3", label: "H•••", status: "registered", ineligibleReason: null, lockedAt: NOW - 3 * DAY, commissions: 0 },
    { id: "r4", label: "C••• Services", status: "ineligible", ineligibleReason: "Already a Selestial customer.", lockedAt: NOW - 9 * DAY, commissions: 0 },
  ],
  commissions: [
    { id: "c1", referralId: "r1", label: "B••• Cleaning", ordinal: 1, eligibleCents: 29900, cents: 7475, reversedCents: 0, earnedAt: NOW - 10 * DAY, availableAt: NOW + 20 * DAY, state: "pending" },
    { id: "c2", referralId: "r2", label: "S••• Maids", ordinal: 1, eligibleCents: 29900, cents: 7475, reversedCents: 0, earnedAt: NOW - 65 * DAY, availableAt: NOW - 35 * DAY, state: "transferred" },
    { id: "c3", referralId: "r2", label: "S••• Maids", ordinal: 2, eligibleCents: 29900, cents: 7475, reversedCents: 0, earnedAt: NOW - 35 * DAY, availableAt: NOW - 5 * DAY, state: "available" },
  ],
  payouts: [{ id: "po1", cents: 7475, status: "transferred", problem: null, createdAt: NOW - 25 * DAY, updatedAt: NOW - 25 * DAY }],
} as unknown as Overview;
