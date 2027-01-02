import { describe, expect, it } from "vitest";

import { runFee, stripeTakes } from "./connectFees";

/** What Stripe bills Selestial for paying these people: 0.25% of it all, 25¢ each, and $2 for each one first paid this month. */
const billed = (going: { cents: number; first: boolean }[]) => going.reduce((sum, g) => sum + g.cents, 0) / 400 + going.reduce((sum, g) => sum + 25 + (g.first ? 200 : 0), 0);

describe("what a run costs a company", () => {
  it("is a transfer fee of 1%, from $2 to $6", () => {
    const own = (cents: number) => runFee([{ cents, first: false }]).cents;
    expect([1, 5000, 20000, 20001, 35000, 58000, 60000, 118000, 1_000_000].map(own)).toEqual([200, 200, 200, 201, 350, 580, 600, 600, 600]);
    expect(runFee([])).toEqual({ cents: 0, payoutCents: 0 });
  });
  it("and what Stripe charges to pay them, with $2 for each contractor the first time in a month", () => {
    expect(runFee([{ cents: 35000, first: true }, { cents: 23000, first: true }])).toEqual({ cents: 580, payoutCents: 595 });
    expect(runFee([{ cents: 35000, first: false }, { cents: 23000, first: false }])).toEqual({ cents: 580, payoutCents: 195 });
    expect(runFee([{ cents: 35000, first: false }, { cents: 23000, first: true }])).toEqual({ cents: 580, payoutCents: 395 });
  });
  it("never leaves Selestial paying any of it, however many are paid, however little, and whatever an earlier run left", () => {
    for (let people = 1; people <= 50; people += people < 6 ? 1 : 11)
      for (const first of [true, false])
        for (const due of [0, 400, 1965, 5000])
          for (let each = 1; each * people <= 1_000_000; each = Math.ceil(each * 1.07) + 1) {
            const going = Array.from({ length: people }, () => ({ cents: each, first }));
            const fee = runFee(going, due);
            const whole = each * people + fee.cents + fee.payoutCents + due;
            if (fee.cents + fee.payoutCents < stripeTakes(whole) + billed(going)) throw new Error(`${people} people at ${each} cents (${first}, ${due} due) isn't covered`);
          }
  });
});
