import { describe, expect, it } from "vitest";

import { balances, chooseAttribution, commissionCents, DAY_MS, decideCommission, destinationPath, nextPayoutDate, normalizeCode, payoutCheck, reversalCents, RULES_V1 } from "./rules";

const published = { ...RULES_V1, status: "published" as const };

describe("commission arithmetic", () => {
  it("is 25% of what was collected, rounded down to whole cents", () => {
    expect(commissionCents(29_900, 2500)).toBe(7475);
    expect(commissionCents(3_900, 2500)).toBe(975);
    expect(commissionCents(2_999, 2500)).toBe(749);
    expect(commissionCents(0, 2500)).toBe(0);
    expect(commissionCents(-100, 2500)).toBe(0);
  });

  it("earns on the first three paid plan invoices only", () => {
    const pay = { product: "platform", valueCents: 29_900, currency: "usd", kind: "renewal" };
    expect(decideCommission(RULES_V1, pay, 0)).toEqual({ earn: true, cents: 7475, ordinal: 1 });
    expect(decideCommission(RULES_V1, pay, 2)).toEqual({ earn: true, cents: 7475, ordinal: 3 });
    expect(decideCommission(RULES_V1, pay, 3)).toEqual({ earn: false, reason: "earning window complete" });
  });

  it("never earns on top-ups, other currencies or zero invoices", () => {
    expect(decideCommission(RULES_V1, { product: "credits", valueCents: 5000, currency: "usd", kind: "credit_purchase" }, 0).earn).toBe(false);
    expect(decideCommission(RULES_V1, { product: "messaging", valueCents: 5000, currency: "usd", kind: "messaging_purchase" }, 0).earn).toBe(false);
    expect(decideCommission(RULES_V1, { product: "platform", valueCents: 5000, currency: "eur", kind: "renewal" }, 0).earn).toBe(false);
    expect(decideCommission(RULES_V1, { product: "platform", valueCents: 0, currency: "usd", kind: "first_payment" }, 0).earn).toBe(false);
  });

  it("reverses refunds proportionally, fully on a full refund, never twice", () => {
    expect(reversalCents({ commissionCents: 7475, eligibleCents: 29_900, refundedCents: 29_900, alreadyReversedCents: 0 })).toBe(7475);
    expect(reversalCents({ commissionCents: 7475, eligibleCents: 29_900, refundedCents: 10_000, alreadyReversedCents: 0 })).toBe(2500);
    expect(reversalCents({ commissionCents: 7475, eligibleCents: 29_900, refundedCents: 29_900, alreadyReversedCents: 2500 })).toBe(4975);
    expect(reversalCents({ commissionCents: 7475, eligibleCents: 29_900, refundedCents: 100, alreadyReversedCents: 7475 })).toBe(0);
  });
});

describe("attribution", () => {
  const lock = 100 * DAY_MS;
  it("gives the referral to the last click within 60 days", () => {
    const clicks = [{ partnerId: "a", at: lock - 50 * DAY_MS }, { partnerId: "b", at: lock - 5 * DAY_MS }, { partnerId: "c", at: lock + DAY_MS }];
    expect(chooseAttribution(RULES_V1, clicks, lock)?.partnerId).toBe("b");
  });
  it("ignores clicks older than the window", () => {
    expect(chooseAttribution(RULES_V1, [{ partnerId: "a", at: lock - 61 * DAY_MS }], lock)).toBeNull();
  });
});

describe("balances", () => {
  const now = 1_000 * DAY_MS;
  it("puts each cent in exactly one bucket", () => {
    const b = balances(
      [
        { cents: 7475, reversedCents: 0, availableAt: now + DAY_MS },
        { cents: 7475, reversedCents: 2500, availableAt: now - DAY_MS },
        { cents: 975, reversedCents: 0, availableAt: now - DAY_MS, payoutStatus: "processing" },
        { cents: 5000, reversedCents: 0, availableAt: now - 40 * DAY_MS, payoutStatus: "paid" },
      ],
      [{ cents: -5000, reversal: true }],
      now,
    );
    expect(b).toEqual({ pendingCents: 7475, availableCents: 4975 - 5000, processingCents: 975, paidCents: 5000, reversedCents: 7500 });
  });
});

describe("payouts", () => {
  const ok = { availableCents: 6000, status: "active", approvedForPayout: true, country: "US", payoutsEnabled: true, held: false, globalHold: false };
  it("passes only when every condition holds", () => {
    expect(payoutCheck(published, ok)).toEqual({ ok: true, cents: 6000 });
    expect(payoutCheck(RULES_V1, ok).ok).toBe(false);
    expect(payoutCheck(published, { ...ok, availableCents: 4999 }).ok).toBe(false);
    expect(payoutCheck(published, { ...ok, approvedForPayout: false }).ok).toBe(false);
    expect(payoutCheck(published, { ...ok, country: "CA" }).ok).toBe(false);
    expect(payoutCheck(published, { ...ok, held: true }).ok).toBe(false);
    expect(payoutCheck(published, { ...ok, globalHold: true }).ok).toBe(false);
    expect(payoutCheck(published, { ...ok, payoutsEnabled: false }).ok).toBe(false);
  });
  it("schedules the 15th", () => {
    expect(new Date(nextPayoutDate(RULES_V1, Date.UTC(2026, 11, 7))).toISOString().slice(0, 10)).toBe("2026-12-15");
    expect(new Date(nextPayoutDate(RULES_V1, Date.UTC(2026, 11, 20))).toISOString().slice(0, 10)).toBe("2027-01-15");
  });
});

describe("links", () => {
  it("only sends people to approved destinations", () => {
    expect(destinationPath("recruiter")).toBe("/recruiter");
    expect(destinationPath("signup")).toBe("/signup");
    expect(destinationPath("https://evil.example")).toBe("/");
    expect(destinationPath("__proto__")).toBe("/");
  });
  it("normalizes codes", () => {
    expect(normalizeCode("Sparkle-Clean")).toBe("sparkle-clean");
    expect(normalizeCode("ab")).toBeNull();
    expect(normalizeCode("bad--code")).toBeNull();
  });
});
