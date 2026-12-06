import { describe, expect, it } from "vitest";

import {
  changeLines,
  checklistFromText,
  checklistProblems,
  checklistSummary,
  costWords,
  flattenChecklist,
  groupChecklist,
  hoursWords,
  inherited,
  inheritanceImpact,
  joinHours,
  runSettled,
  sequenceProblem,
  sequenceTimeline,
  splitHours,
  type ChecklistItem,
} from "./agentic";

describe("waits in words", () => {
  it("says hours under a day and days after", () => {
    expect(hoursWords(1)).toBe("1 hour");
    expect(hoursWords(23)).toBe("23 hours");
    expect(hoursWords(48)).toBe("2 days");
    expect(hoursWords(30)).toBe("1 day 6 hours");
  });

  it("edits whole days as days and anything else as hours, and back", () => {
    expect(splitHours(72)).toEqual({ amount: 3, unit: "days" });
    expect(splitHours(36)).toEqual({ amount: 36, unit: "hours" });
    expect(joinHours(3, "days")).toBe(72);
    expect(joinHours(5, "hours")).toBe(5);
  });
});

describe("reminder sequences", () => {
  it("accepts what the backend accepts", () => {
    expect(sequenceProblem([24, 72])).toBeNull();
    expect(sequenceProblem([])).toBeNull();
    expect(sequenceProblem([1, 2, 3, 1440])).toBeNull();
  });

  it("refuses what the backend refuses, naming the reminder", () => {
    expect(sequenceProblem([24, 24])?.index).toBe(1);
    expect(sequenceProblem([72, 24])?.index).toBe(1);
    expect(sequenceProblem([0])?.index).toBe(0);
    expect(sequenceProblem([1441])?.index).toBe(0);
    expect(sequenceProblem([1.5])?.index).toBe(0);
    expect(sequenceProblem([1, 2, 3, 4, 5])).toEqual({ index: null, message: "At most 4 reminders." });
  });

  it("counts each wait from the message before it", () => {
    expect(sequenceTimeline([24, 72])).toEqual([
      { attempt: 1, waitHours: 24, earliestHours: 24 },
      { attempt: 2, waitHours: 72, earliestHours: 96 },
    ]);
  });
});

describe("where a value comes from", () => {
  it("follows the shared value until it is overridden", () => {
    expect(inherited({ shared: 2, override: undefined })).toEqual({ value: 2, origin: "company", overridden: false, matchesShared: true });
    expect(inherited({ shared: 2, override: 3, sharedOrigin: "approved" })).toEqual({ value: 3, origin: "custom", overridden: true, matchesShared: false });
    expect(inherited({ shared: 2, override: undefined, sharedOrigin: "approved" }).origin).toBe("approved");
  });

  it("says which rows follow a shared change and which keep their own", () => {
    expect(inheritanceImpact([{ label: "Deep clean", override: undefined }, { label: "Move-out", override: 5 }])).toEqual({ follow: ["Deep clean"], keep: ["Move-out"] });
  });
});

describe("change review", () => {
  type Form = { tone: string; waits: number[]; note: string };
  const fields = [
    { key: "tone", label: "Tone", read: (f: Form) => f.tone },
    { key: "waits", label: "Reminders", read: (f: Form) => f.waits, format: (v: unknown) => (v as number[]).map(hoursWords).join(", ") },
    { key: "note", label: "Note", read: (f: Form) => f.note },
  ];

  it("lists only what changed, before and after, in words", () => {
    const lines = changeLines<Form>({ tone: "warm", waits: [24, 72], note: "" }, { tone: "warm", waits: [24, 96], note: "" }, fields);
    expect(lines).toEqual([{ key: "waits", label: "Reminders", before: "1 day, 3 days", after: "1 day, 4 days" }]);
    expect(changeLines<Form>({ tone: "a", waits: [], note: "" }, { tone: "a", waits: [], note: "" }, fields)).toEqual([]);
  });

  it("never shows an unknown cost as nothing", () => {
    expect(costWords(null)).toBe("Not known yet");
    expect(costWords(undefined)).toBe("Not known yet");
    expect(costWords(0)).not.toBe("Not known yet");
    expect(costWords(1250)).toContain("12.50");
  });

  it("treats only finished states as settled", () => {
    expect(["queued", "running", "waiting"].map((s) => runSettled(s as never))).toEqual([false, false, false]);
    expect(["completed", "partial", "failed", "cancelled"].map((s) => runSettled(s as never))).toEqual([true, true, true, true]);
  });
});

describe("checklists as rooms and tasks", () => {
  const stored: ChecklistItem[] = [
    { label: "Wipe counters", section: "Kitchen", requiresPhoto: false },
    { label: "Clean sink", section: "Kitchen", requiresPhoto: true },
    { label: "Scrub tub", section: "Bathroom", requiresPhoto: true },
    { label: "Take out trash", requiresPhoto: false },
  ];

  it("round-trips the stored shape unchanged when rooms are already together", () => {
    expect(flattenChecklist(groupChecklist(stored))).toEqual(stored);
  });

  it("groups by room in first-seen order and keeps tasks with no room", () => {
    const sections = groupChecklist([...stored, { label: "Mop floor", section: "Kitchen", requiresPhoto: false }]);
    expect(sections.map((s) => s.name)).toEqual(["Kitchen", "Bathroom", ""]);
    expect(sections[0].items.map((i) => i.label)).toEqual(["Wipe counters", "Clean sink", "Mop floor"]);
  });

  it("drops blank tasks and stores a blank room as no room", () => {
    expect(flattenChecklist([{ name: "  ", items: [{ label: " Dust ", requiresPhoto: false }, { label: "", requiresPhoto: true }] }])).toEqual([{ label: "Dust", requiresPhoto: false }]);
  });

  it("says what would stop it saving", () => {
    expect(checklistProblems([])).toEqual(["Add at least one task."]);
    expect(checklistProblems([{ name: "x".repeat(81), items: [{ label: "a", requiresPhoto: false }] }])).toEqual(["Keep each room name under 80 characters."]);
    expect(checklistProblems(groupChecklist(stored))).toEqual([]);
  });

  it("reads the older one-line text and pasted lists", () => {
    expect(checklistFromText("Kitchen: Wipe counters\n- Kitchen: Clean sink [photo]\n\n• Take out trash")).toEqual([
      { section: "Kitchen", label: "Wipe counters", requiresPhoto: false },
      { section: "Kitchen", label: "Clean sink", requiresPhoto: true },
      { label: "Take out trash", requiresPhoto: false },
    ]);
  });

  it("summarizes rooms, tasks and photos", () => {
    expect(checklistSummary(stored)).toEqual({ rooms: 3, tasks: 4, photos: 2 });
  });
});
