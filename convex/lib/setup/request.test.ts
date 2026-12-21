import { describe, expect, it } from "vitest";

import { suggestionLine, suggestionsFrom } from "./request";

describe("reading the Owner's request by rules", () => {
  it("reads the Baltimore request into chips the Owner confirms", () => {
    const rows = suggestionsFrom("Hire three weekday cleaners in Baltimore");
    expect(suggestionLine(rows)).toBe("3 openings · Weekdays · Baltimore");
    expect(rows.find((row) => row.key === "outcome:recruiter")).toBeTruthy();
    expect(rows.find((row) => row.key === "hiring.openings")?.apply).toEqual({ answers: { "hiring.openings": "3" } });
    expect(rows.find((row) => row.key === "hiring.days")?.apply).toEqual({ answers: { "hiring.days": ["weekdays"] } });
  });

  it("names more than one outcome, and commercial work, from one sentence", () => {
    const rows = suggestionsFrom("I want to hire 2 cleaners and quote office jobs");
    expect(rows.map((row) => row.key)).toEqual(expect.arrayContaining(["outcome:recruiter", "outcome:sales", "hiring.openings", "category:commercial"]));
  });

  it("never reads how a worker is engaged, pay, or anything that spends or sends", () => {
    const rows = suggestionsFrom("Hire 3 contractors at 45% paid weekly and text all my old customers");
    const keys = rows.map((row) => row.key);
    expect(keys.some((key) => key.includes("engagement") || key.includes("pay"))).toBe(false);
    expect(JSON.stringify(rows)).not.toMatch(/contractor|45|send|text/i);
  });

  it("leaves vague words open instead of guessing", () => {
    expect(suggestionsFrom("help me grow")).toEqual([]);
    expect(suggestionsFrom("")).toEqual([]);
    // A count without hiring isn't openings.
    expect(suggestionsFrom("We have 3 cleaners").find((row) => row.key === "hiring.openings")).toBeUndefined();
    // Lower-case words after "in" aren't a place.
    expect(suggestionsFrom("hire cleaners in the evenings").find((row) => row.key === "company.areas")).toBeUndefined();
  });
});
