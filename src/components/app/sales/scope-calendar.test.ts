import { describe, expect, it } from "vitest";

import { monthAfter, monthGrid } from "./scope-calendar";

describe("the month a contract's tasks are drawn on", () => {
  it("puts dates under the right weekday and turns months across a year", () => {
    const april = monthGrid("2027-04");
    expect(april.indexOf("2027-04-02") % 7).toBe(4);
    expect(april.at(-1)).toBe("2027-04-30");
    expect(monthGrid("2028-02").at(-1)).toBe("2028-02-29");
    expect(monthAfter("2027-12", 1)).toBe("2028-01");
    expect(monthAfter("2027-01", -1)).toBe("2026-12");
  });
});
