import { describe, expect, it } from "vitest";

import { nextPayoutDate, RULES_V1 } from "../../../convex/lib/partners/rules";
import { money, payoutDay } from "./content";

describe("partner portal wording", () => {
  it("writes amounts in dollars, a negative one with a leading minus", () => {
    expect(money(7475)).toBe("$74.75");
    expect(money(10000)).toBe("$100");
    expect(money(123456789)).toBe("$1,234,567.89");
    expect(money(-3737)).toBe("−$37.37");
    expect(money(-2000)).toBe("−$20");
    expect(money(0)).toBe("$0");
  });

  it("shows the payout day as the 15th wherever the partner is", () => {
    // 7 December 2026, evening in New York: the next payout day is 15 December, never the 14th.
    const at = nextPayoutDate(RULES_V1, Date.UTC(2026, 11, 7, 23));
    expect(payoutDay(at)).toBe("Dec 15, 2026");
  });
});
