import { describe, expect, it } from "vitest";

import { reminderHoursProblem } from "../recruiter/reminderRule";
import { atLocalMinute, startOfDate } from "../time";
import { applicationChanges, applicationFingerprint, applicationNotes, checkedApplicationReminders, remindersSummary, sendingWords, type ApplicationFacts } from "./applicationReminders";
import { applicationScenarios, simulateApplication } from "./applicationSim";

const TZ = "America/Chicago";
const at = (date: string, hour: number, minute = 0) => atLocalMinute(startOfDate(date, TZ), hour * 60 + minute, TZ);
const FACTS: ApplicationFacts = { linksAutomatic: true, remindersAutomatic: true, declinesAutomatic: false, sendFromMinute: 9 * 60, sendUntilMinute: 18 * 60, sendDays: [1, 2, 3, 4, 5], linkTtlDays: 14 };
const scenarios = (facts: Partial<ApplicationFacts> = {}) => applicationScenarios({ companyName: "Oak Street Cleaning", fromName: "Oak Street Cleaning Hiring Team", timezone: TZ, facts: { ...FACTS, ...facts } });
const run = (hours: number[], key: string, facts: Partial<ApplicationFacts> = {}) => simulateApplication({ hours }, scenarios(facts).find((row) => row.key === key)!);

describe("the owner's reminder times", () => {
  it("are said the way an owner would say them", () => {
    expect(remindersSummary([24])).toBe("1 day after the link");
    expect(remindersSummary([36])).toBe("36 hours after the link");
    expect(remindersSummary([48, 120])).toBe("2 days and 5 days after the link");
    expect(remindersSummary([24, 72, 168])).toBe("1 day, 3 days and 7 days after the link");
    expect(remindersSummary([])).toBe("No reminders");
    expect(sendingWords(FACTS)).toBe("Monday to Friday, 9:00 AM to 6:00 PM");
  });

  it("are refused out of range, out of order or more than five, with the Playbook's own limits", () => {
    expect(reminderHoursProblem([6])).toMatch(/12 hours to 30 days/);
    expect(reminderHoursProblem([721])).toMatch(/12 hours to 30 days/);
    expect(reminderHoursProblem([24.5])).toMatch(/whole hours/);
    expect(reminderHoursProblem([48, 24])).toMatch(/after reminder 1/);
    expect(reminderHoursProblem([24, 48, 72, 96, 120, 144])).toMatch(/At most 5/);
    expect(reminderHoursProblem([])).toBeNull();
    expect(() => checkedApplicationReminders({ hours: [24, 24] })).toThrow(/after reminder 1/);
  });

  it("describe a change in the owner's words, and fingerprint the same times the same way", () => {
    expect(applicationChanges({ hours: [48, 120] }, { hours: [24] })).toEqual([{ field: "hours", label: "Reminders", before: "2 days and 5 days after the link", after: "1 day after the link", steps: ["wait", "remind", "you"] }]);
    expect(applicationChanges({ hours: [24] }, { hours: [24] })).toEqual([]);
    expect(applicationFingerprint({ hours: [24] })).toBe(applicationFingerprint({ hours: [24] }));
    expect(applicationFingerprint({ hours: [24] })).not.toBe(applicationFingerprint({ hours: [48] }));
  });

  it("note who sends, the sending hours and a link that closes before the last reminder", () => {
    const notes = applicationNotes({ hours: [24, 400] }, { ...FACTS, linksAutomatic: false, remindersAutomatic: false, linkTtlDays: 14 });
    expect(notes.join("\n")).toMatch(/prepared for you to send: automatic links are off/);
    expect(notes.join("\n")).toMatch(/Reminders are prepared for you to send/);
    expect(notes.join("\n")).toMatch(/Monday to Friday, 9:00 AM to 6:00 PM/);
    expect(notes.join("\n")).toMatch(/works for 14 days/);
    expect(applicationNotes({ hours: [24] }, { ...FACTS, declinesAutomatic: true }).join("\n")).toMatch(/decline an applicant who misses a fixed requirement/);
  });
});

describe("the Test run", () => {
  it("passes every case for the owner's sentence: the link right away, one reminder after 24 hours, then you decide", () => {
    for (const scenario of scenarios()) expect(simulateApplication({ hours: [24] }, scenario).broken, scenario.key).toEqual([]);
    const quiet = run([24], "maria_never_finishes");
    expect(quiet.trace.filter((row) => row.step === "link").map((row) => row.at)).toEqual([at("2027-03-01", 10)]);
    expect(quiet.trace.filter((row) => row.step === "remind").map((row) => row.at)).toEqual([at("2027-03-02", 10)]);
    expect(quiet.trace.at(-1)).toMatchObject({ step: "you", at: at("2027-03-04", 10) });
    expect(quiet).toMatchObject({ outcome: { kind: "with_person" }, emails: 2, texts: 0 });
    // The reminder is a preview with a placeholder link, never a live one.
    const message = quiet.trace.find((row) => row.step === "remind")!.message!;
    expect(message).toMatchObject({ channel: "email", subject: "Reminder: your House Cleaner (sample role) application at Oak Street Cleaning" });
    expect(message.body).toContain("[secure link]");
    expect(message.body).not.toMatch(/\/c\/apply\//);
  });

  it("does not send a reminder held for sending hours once the form is finished: it is checked again just before it goes", () => {
    const sunday = run([24], "maria_finishes_on_sunday");
    expect(sunday.trace.map((row) => [row.step, row.title])).toEqual([
      ["arrives", "Maria Test (fictional) applies for House Cleaner (sample role)"],
      ["link", "Application link emailed to Maria"],
      ["wait", expect.stringMatching(/^Reminder 1 of 1 due Sat, Mar 6/)],
      ["wait", "Reminder 1 planned, held for your sending hours"],
      ["finished", "Reminder 1 not sent"],
    ]);
    expect(sunday.trace.at(-1)).toMatchObject({ at: at("2027-03-08", 9), detail: "Checked again just before it went: the application was already submitted." });
    expect(sunday).toMatchObject({ outcome: { kind: "finished" }, emails: 1, passed: true });
    expect(sunday.outcome.words).toMatch(/you decide who advances/);
    // A reminder due after they finish is never planned at all.
    expect(run([72], "maria_finishes_on_sunday").trace.at(-1)).toMatchObject({ step: "finished", title: "Reminder 1 is never planned" });
  });

  it("prepares links and reminders for you where they don't go by themselves, and sends none", () => {
    const manual = run([24], "maria_never_finishes", { linksAutomatic: false, remindersAutomatic: false });
    expect(manual.trace.map((row) => row.step)).toEqual(["arrives", "send_link", "link", "wait", "send_reminder"]);
    expect(manual.trace[2].at).toBe(at("2027-03-01", 10, 30));
    expect(manual).toMatchObject({ outcome: { kind: "approval" }, emails: 1, passed: true });
  });

  it("holds a late application's link for sending hours, and counts the reminder from when it went", () => {
    const late = run([24], "late_application");
    expect(late.trace.find((row) => row.step === "link")!.at).toBe(at("2027-03-05", 9));
    expect(late.trace.find((row) => row.step === "remind")!.at).toBe(at("2027-03-08", 9));
    expect(late.passed).toBe(true);
  });

  it("stops for a question, STOP, a person or a closed role, and never sends after the link closes", () => {
    expect(run([24], "maria_asks").outcome.kind).toBe("with_person");
    expect(run([24], "maria_stop").outcome.kind).toBe("stopped");
    expect(run([24], "person_takes_over").outcome.kind).toBe("stopped");
    const closed = run([12], "role_closes");
    expect(closed.trace.at(-1)).toMatchObject({ step: "stopped", title: "Reminder 1 not sent" });
    const short = run([24, 72], "short_link");
    expect(short.trace.filter((row) => row.step === "remind")).toHaveLength(1);
    expect(short.trace.at(-1)).toMatchObject({ step: "you", title: "The link closed before reminder 2" });
    expect(short.passed).toBe(true);
  });

  it("flags a case that ends differently than expected", () => {
    const scenario = { ...scenarios().find((row) => row.key === "maria_never_finishes")!, expect: ["finished" as const] };
    expect(simulateApplication({ hours: [24] }, scenario).broken).toEqual(["Expected it to end finished, but it ended with_person."]);
  });
});
