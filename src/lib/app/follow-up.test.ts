import { describe, expect, it } from "vitest";

import { earliestOffsets, hoursOf, nextReminderHours, offsetWords, sequenceProblems, sequenceWords, waitOf, waitWords } from "./follow-up";

describe("follow-up sequences in an owner's words", () => {
  it("shows whole days as days and anything else as hours, and converts back", () => {
    expect(waitOf(48)).toEqual({ amount: 2, unit: "days" });
    expect(waitOf(36)).toEqual({ amount: 36, unit: "hours" });
    expect(hoursOf({ amount: 3, unit: "days" })).toBe(72);
    expect(waitWords(24)).toBe("1 day");
    expect(waitWords(1)).toBe("1 hour");
  });

  it("counts each wait from the message before it, as the server plans them", () => {
    // Sales's default quote sequence: 48 h after the quote, then 120 h after reminder 1.
    expect(earliestOffsets([48, 120])).toEqual([48, 168]);
    expect(offsetWords(168)).toBe("about day 7");
    expect(offsetWords(18)).toBe("about 18 hours in");
    expect(sequenceWords([48, 120])).toBe("2 reminders: after 2 days, then 5 days later");
    expect(sequenceWords([])).toBe("No reminders");
  });

  it("refuses what the server refuses, on the reminder that has the problem", () => {
    expect([...sequenceProblems([48, 120])]).toEqual([]);
    expect(sequenceProblems([48, 24]).get(1)).toContain("longer than the one before (2 days)");
    expect(sequenceProblems([0]).get(0)).toBe("Choose from 1 hour to 60 days.");
    expect(sequenceProblems([24 * 61]).get(0)).toBe("Choose from 1 hour to 60 days.");
  });

  it("starts a new reminder longer than the last one", () => {
    expect(nextReminderHours([])).toBe(24);
    const next = nextReminderHours([48, 120]);
    expect(next > 120).toBe(true);
    expect([...sequenceProblems([48, 120, next])]).toEqual([]);
  });
});
