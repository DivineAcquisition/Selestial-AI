import { describe, expect, it } from "vitest";

import { DAYS, readWhen, sayWhen } from "./when";

describe("when a role works", () => {
  it("says the days the way a person would, and reads its own words back", () => {
    expect(sayWhen({ days: ["Friday", "Monday"], hours: "" })).toBe("Monday, Friday");
    expect(sayWhen({ days: [...DAYS].slice(0, 5), hours: "8am to 4pm" })).toBe("Weekdays, 8am to 4pm");
    expect(sayWhen({ days: [...DAYS], hours: "" })).toBe("Any day of the week");
    expect(sayWhen({ days: [], hours: "8am" })).toBe("");
    for (const words of ["Weekdays", "Weekends, mornings", "Monday, Friday, 8am to 4pm, some evenings", "Any day of the week"]) expect(sayWhen(readWhen(words)!)).toBe(words);
  });

  it("leaves the Owner's own sentence alone", () => {
    expect(readWhen("Weekdays, 8am to 4pm.")).toEqual({ days: DAYS.slice(0, 5), hours: "8am to 4pm." });
    expect(readWhen("Weekday mornings, and some Saturdays")).toBeNull();
    expect(readWhen("Friday, Monday")).toBeNull();
  });
});
