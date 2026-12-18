import { describe, expect, it } from "vitest";

import { ageOn, birthDateProblem } from "@/lib/auth/birth";

const TODAY = new Date(Date.UTC(2026, 11, 18));

describe("the date of birth on sign-up", () => {
  it("counts whole years, turning on the birthday", () => {
    expect(ageOn("2008-12-18", TODAY)).toBe(18);
    expect(ageOn("2008-12-19", TODAY)).toBe(17);
  });
  it("accepts an adult and refuses anyone under 18", () => {
    expect(birthDateProblem("1985-04-02", TODAY)).toBeNull();
    expect(birthDateProblem("2008-12-19", TODAY)).toBe("You need to be 18 or older to create an account.");
  });
  it("refuses an empty, impossible or future date", () => {
    expect(birthDateProblem("", TODAY)).toBe("Enter your date of birth.");
    expect(birthDateProblem("1990-02-30", TODAY)).toBe("Enter a real date of birth.");
    expect(birthDateProblem("2030-01-01", TODAY)).toBe("Enter a real date of birth.");
    expect(birthDateProblem("1800-01-01", TODAY)).toBe("Enter a real date of birth.");
  });
});
