import { describe, expect, it } from "vitest";

import { stripeTakes, transferFee } from "./connectFees";

describe("the transfer fee", () => {
  it("is 1%, from $2 to $6", () => {
    expect([1, 5000, 20000, 20001, 35000, 58000, 60000, 118000, 1_000_000].map(transferFee)).toEqual([200, 200, 200, 201, 350, 580, 600, 600, 600]);
    expect(transferFee(0)).toBe(0);
  });
  it("always covers what Stripe takes for the whole charge, the fee included", () => {
    for (let pay = 1; pay <= 1_000_000; pay += pay < 80_000 ? 1 : 997) if (transferFee(pay) <= stripeTakes(pay + transferFee(pay))) throw new Error(`${pay} isn't covered`);
  });
});
