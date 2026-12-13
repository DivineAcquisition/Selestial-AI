/**
 * The quote follow-up workflow's pure parts: the owner's waits on the company's clock (lib/sales/quoteRule.ts), the
 * draft checks and change words (quoteFollowUp.ts) and the Test run (quoteSim.ts).
 */
import { describe, expect, it } from "vitest";

import { isBusinessDay, stepDueAt } from "../sales/quoteRule";
import { QUOTE_RULE_LIMITS, stepsProblem } from "../sales/quoteSteps";
import { LIMITS } from "../sales/settings";
import { atLocalMinute, startOfDate, startOfLocalDay } from "../time";
import { checkedQuoteFollowUp, quoteFingerprint, quoteNotes } from "./quoteFollowUp";
import { quoteChanges, stepsSummary, type QuoteFollowUpSettings } from "./quoteWords";
import { quoteScenarios, simulateQuote } from "./quoteSim";

const TZ = "America/Chicago";
const local = (date: string, hour: number, minute = 0) => atLocalMinute(startOfDate(date, TZ), hour * 60 + minute, TZ);
const HOMES: QuoteFollowUpSettings = { kinds: ["residential"], steps: [{ wait: 1, unit: "business_days" }, { wait: 3, unit: "days" }] };
const context = { companyName: "Oak Street Cleaning", timezone: TZ, tone: "warm" as const, signature: null, level: "execute" as const, hours: [], playbookSteps: [{ wait: 48, unit: "hours" as const }, { wait: 120, unit: "hours" as const }], validDays: 14 };

describe("the owner's waits", () => {
  it("counts the next business day from Friday as Monday, at 9 AM with no hours listed", () => {
    expect(stepDueAt({ wait: 1, unit: "business_days" }, local("2027-03-05", 16), TZ, [])).toBe(local("2027-03-08", 9));
    expect(stepDueAt({ wait: 1, unit: "business_days" }, local("2027-03-08", 16), TZ, [])).toBe(local("2027-03-09", 9));
    expect(stepDueAt({ wait: 2, unit: "business_days" }, local("2027-03-04", 11), TZ, [])).toBe(local("2027-03-08", 9));
  });

  it("uses the company's operating hours: their days are business days, and it opens when their first window starts", () => {
    // Open Tuesday to Saturday from 8 AM.
    const hours = [2, 3, 4, 5, 6].map((weekday) => ({ weekday, startMinute: 8 * 60, endMinute: 17 * 60 }));
    expect(stepDueAt({ wait: 1, unit: "business_days" }, local("2027-03-05", 16), TZ, hours)).toBe(local("2027-03-06", 8));
    expect(stepDueAt({ wait: 1, unit: "business_days" }, local("2027-03-06", 16), TZ, hours)).toBe(local("2027-03-09", 8));
    expect(isBusinessDay(startOfLocalDay(local("2027-03-08", 12), TZ), TZ, hours)).toBe(false);
  });

  it("keeps the clock time across daylight saving for a wait in days", () => {
    // US clocks go forward on Sunday 14 March 2027.
    expect(stepDueAt({ wait: 3, unit: "days" }, local("2027-03-12", 9), TZ, [])).toBe(local("2027-03-15", 9));
    expect(stepDueAt({ wait: 3, unit: "days" }, local("2027-03-12", 9), TZ, []) - local("2027-03-12", 9)).toBe(71 * 3_600_000);
    expect(stepDueAt({ wait: 6, unit: "hours" }, local("2027-03-12", 9), TZ, [])).toBe(local("2027-03-12", 15));
  });

  it("refuses waits out of range, and drafts with no kind of work", () => {
    // The screen checks a draft with a copy of the Playbook's reminder limit; the two must agree.
    expect(QUOTE_RULE_LIMITS.steps).toBe(LIMITS.reminders);
    expect(stepsProblem([{ wait: 0, unit: "days" }])).toMatch(/Reminder 1/);
    expect(stepsProblem([{ wait: 11, unit: "business_days" }])).toMatch(/1 to 10/);
    expect(stepsProblem([{ wait: 1.5, unit: "hours" }])).toMatch(/whole number/);
    expect(stepsProblem(Array.from({ length: 5 }, () => ({ wait: 1, unit: "days" as const })))).toMatch(/At most 4/);
    expect(() => checkedQuoteFollowUp({ kinds: [], steps: [] })).toThrow(/at least one kind/);
    expect(checkedQuoteFollowUp({ kinds: ["commercial", "residential", "commercial"], steps: [] }).kinds).toEqual(["residential", "commercial"]);
  });

  it("describes a change in the owner's words, and fingerprints the same settings the same way", () => {
    expect(stepsSummary(HOMES.steps)).toBe("The next business day, then 3 days later");
    const playbook: QuoteFollowUpSettings = { kinds: ["residential", "commercial", "short_term_rental"], steps: context.playbookSteps };
    expect(quoteChanges(playbook, HOMES)).toEqual([
      { field: "kinds", label: "Which quotes", before: "Every quote", after: "Homes", steps: ["quote", "playbook"] },
      { field: "steps", label: "Reminders", before: "48 hours later, then 120 hours later", after: "The next business day, then 3 days later", steps: ["wait", "remind", "you"] },
    ]);
    expect(quoteFingerprint({ ...HOMES, kinds: ["residential"] })).toBe(quoteFingerprint(HOMES));
    expect(quoteNotes(HOMES, { followUpLevel: "propose", hoursListed: false, validDays: 14, playbookSteps: context.playbookSteps }).join(" ")).toMatch(/Ask first.*Monday to Friday.*Commercial spaces and Short-term rentals keep your Playbook's quote timing/);
  });
});

describe("the Test run", () => {
  it("passes every case for the owner's sentence, with the reminders where the rule puts them", () => {
    const runs = quoteScenarios(context).map((scenario) => simulateQuote(HOMES, scenario));
    expect(runs.filter((run) => !run.passed).map((run) => [run.scenario, run.broken])).toEqual([]);
    const silent = runs.find((run) => run.scenario === "dana_no_reply")!;
    expect(silent.trace.filter((entry) => entry.step === "remind").map((entry) => entry.at)).toEqual([local("2027-03-08", 9), local("2027-03-11", 9)]);
    expect(silent.texts).toBe(2);
    expect(silent.trace.find((entry) => entry.step === "remind")!.message!.body).toContain("[secure link]");
    expect(JSON.stringify(silent.trace)).not.toMatch(/selestial\.io\/c\//);
  });

  it("stops a planned reminder when the customer replies, books or opts out, or a person takes over", () => {
    const runs = new Map(quoteScenarios(context).map((scenario) => [scenario.key, simulateQuote(HOMES, scenario)]));
    for (const key of ["dana_replies", "dana_books", "person_takes_over"]) {
      expect(runs.get(key)!.outcome.kind, key).toBe("stopped");
      expect(runs.get(key)!.texts, key).toBe(0);
    }
    // STOP on Tuesday: Monday's reminder went, Thursday's never does.
    expect(runs.get("dana_stop")!.texts).toBe(1);
    expect(runs.get("dana_stop")!.outcome.kind).toBe("stopped");
    // A quote open for two days closes before Monday: no reminder about a closed quote.
    expect(runs.get("short_quote")!.texts).toBe(0);
    // An office quote isn't covered by a rule for homes: the Playbook's timing.
    expect(runs.get("office_quote")!.trace[0].step).toBe("playbook");
    expect(runs.get("office_quote")!.trace.filter((entry) => entry.step === "remind")[0].at).toBe(local("2027-03-05", 16) + 48 * 3_600_000);
  });

  it("drafts each reminder for approval under Ask first, and sends none", () => {
    const runs = quoteScenarios({ ...context, level: "propose" }).map((scenario) => simulateQuote(HOMES, scenario));
    expect(runs.every((run) => run.passed)).toBe(true);
    expect(runs.reduce((sum, run) => sum + run.texts, 0)).toBe(0);
    expect(runs.find((run) => run.scenario === "dana_no_reply")!.outcome.kind).toBe("approval");
  });

  it("holds a reminder that would land in quiet hours until they end", () => {
    const late = { kinds: ["residential" as const], steps: [{ wait: 6, unit: "hours" as const }] };
    const run = simulateQuote(late, quoteScenarios({ ...context, quietHours: { start: "21:00", end: "08:00" } }).find((scenario) => scenario.key === "late_quote")!);
    expect(run.passed).toBe(true);
    expect(run.trace.find((entry) => entry.step === "remind")!.at).toBe(local("2027-03-06", 8));
  });

  it("flags a run whose outcome is not what the case expects", () => {
    const [first] = quoteScenarios(context);
    const run = simulateQuote(HOMES, { ...first, expect: ["stopped"] });
    expect(run.passed).toBe(false);
    expect(run.broken.join(" ")).toMatch(/Expected it to end stopped/);
  });
});
