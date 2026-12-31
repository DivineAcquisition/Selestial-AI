import { describe, expect, it } from "vitest";

import { nextBill } from "./next-bill";

const operate = { id: "operate", name: "Operate", monthlyCents: 29900 };
const launch = { id: "essentials", name: "Launch", monthlyCents: 14900 };
const at = Date.UTC(2027, 0, 3);
const base = { plan: operate, free: false, subscription: { periodEnd: at }, next: { at, cents: 29900, discounted: false }, trialCents: null, earlyMove: false, plans: [operate, launch] };

describe("the next bill", () => {
  it("is what billing says the next payment is, discount included", () => {
    expect(nextBill(base)).toEqual({ kind: "bill", at, cents: 29900, planName: "Operate", first: false, discounted: false });
    expect(nextBill({ ...base, next: { at, cents: 22425, discounted: true } })).toMatchObject({ cents: 22425, discounted: true });
  });

  it("gives no amount until billing answers, nor when billing can't say", () => {
    expect(nextBill({ ...base, next: undefined })).toEqual({ kind: "loading" });
    expect(nextBill({ ...base, next: null })).toEqual({ kind: "renews", at });
  });

  it("is a trial's first charge, at the price the trial carries", () => {
    const trial = { ...base, subscription: { periodEnd: at, trialEndsAt: at } };
    expect(nextBill(trial)).toMatchObject({ kind: "bill", first: true, cents: 29900 });
    expect(nextBill({ ...trial, trialCents: 24900 })).toMatchObject({ first: true, cents: 24900 });
  });

  it("is the new plan's price when a move is waiting for the renewal", () => {
    const moving = { ...base, subscription: { periodEnd: at, scheduledPlan: "essentials", scheduledAt: at } };
    expect(nextBill(moving)).toMatchObject({ kind: "bill", cents: 14900, planName: "Launch" });
    // A discount may not carry over, so nothing is claimed.
    expect(nextBill({ ...moving, next: { at, cents: 22425, discounted: true } })).toEqual({ kind: "renews", at });
    // The early-user price ending is the same plan at its own price, which billing's answer has.
    expect(nextBill({ ...moving, subscription: { periodEnd: at, scheduledPlan: "operate", scheduledAt: at }, earlyMove: true })).toMatchObject({ cents: 29900, planName: "Operate" });
  });

  it("promises no bill when there is none to come, and never hides one that failed", () => {
    expect(nextBill({ ...base, plan: null })).toEqual({ kind: "none" });
    expect(nextBill({ ...base, free: true })).toEqual({ kind: "free" });
    expect(nextBill({ ...base, subscription: { periodEnd: at, endsAt: at } })).toEqual({ kind: "ending", at });
    expect(nextBill({ ...base, subscription: { periodEnd: at, pastDue: true } })).toEqual({ kind: "overdue" });
  });
});
