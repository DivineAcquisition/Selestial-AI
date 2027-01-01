import { describe, expect, it } from "vitest";

import { shiftTime } from "./shifts";

describe("a shift's time in words", () => {
  it("names the day a night shift ends, and the clock when it isn't the company's", () => {
    const shift = { startsAt: Date.UTC(2027, 2, 3, 4), endsAt: Date.UTC(2027, 2, 3, 11) };
    expect(shiftTime(shift, "America/Chicago")).toBe("Tue, Mar 2, 10:00 PM to Wed, Mar 3, 5:00 AM");
    expect(shiftTime(shift, "America/Denver", "America/Chicago")).toBe("Tue, Mar 2, 9:00 PM to Wed, Mar 3, 4:00 AM MST");
    expect(shiftTime({ startsAt: Date.UTC(2027, 2, 3, 0), endsAt: Date.UTC(2027, 2, 3, 6) }, "America/Chicago")).toBe("Tue, Mar 2, 6:00 PM to 12:00 AM");
  });
});
