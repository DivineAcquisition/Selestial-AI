import { describe, expect, it } from "vitest";

import { cumulative, nextReminder, sequenceProblem, toHours, waitWords } from "./sales-followups";

describe("Sales follow-up sequences", () => {
  it("refuses what the server refuses, in the owner's words", () => {
    expect(sequenceProblem([48, 120])).toBeNull();
    expect(sequenceProblem([])).toBeNull();
    expect(sequenceProblem([48, 24])).toBe("Reminder 2 must wait longer than reminder 1.");
    expect(sequenceProblem([0])).toContain("from 1 hour to 60 days");
    expect(sequenceProblem([24 * 61])).toContain("from 1 hour to 60 days");
    expect(sequenceProblem([1.5])).toContain("from 1 hour to 60 days");
    expect(sequenceProblem([1, 2, 3, 4, 5])).toBe("At most 4 reminders.");
  });

  it("suggests a later reminder and stops at the limit", () => {
    expect(nextReminder([])).toBe(48);
    expect(nextReminder([48])).toBe(96);
    expect(nextReminder([4])).toBe(28);
    expect(nextReminder([1, 2, 3, 4])).toBeNull();
    expect(nextReminder([24 * 60])).toBeNull();
    expect(nextReminder([24 * 50])).toBe(24 * 60);
    // Whatever it suggests is something the server accepts.
    for (const start of [[], [4], [48], [48, 120], [24 * 40]]) {
      const next = nextReminder(start);
      if (next !== null) expect(sequenceProblem([...start, next])).toBeNull();
    }
  });

  it("shows when each reminder goes, counted from the first message", () => {
    expect(cumulative([48, 120])).toEqual([48, 168]);
    expect(waitWords(30)).toBe("1 day 6 hours");
    expect(waitWords(168)).toBe("7 days");
    expect(waitWords(1)).toBe("1 hour");
    expect(toHours(2, "days")).toBe(48);
    expect(toHours(5, "hours")).toBe(5);
  });
});
