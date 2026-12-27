import { describe, expect, it } from "vitest";

import { DraftStore, newSlot, threadSlot } from "./drafts";
import { dayGroup, groupByDay, rowTime } from "./history";

const file = (id: string) => ({ id, name: `${id}.png`, preview: null, storageId: `s-${id}`, error: null });

describe("drafts", () => {
  it("keeps each conversation's words and files to itself", () => {
    const drafts = new DraftStore();
    drafts.update(threadSlot("agent", "m1"), { text: "And by week?", uploads: [file("a")] });
    drafts.update(newSlot("recruiter"), { text: "Who applied?" });
    expect(drafts.get(threadSlot("agent", "m1"))).toMatchObject({ text: "And by week?", uploads: [{ id: "a" }] });
    expect(drafts.get(newSlot("recruiter")).uploads).toEqual([]);
    drafts.sent(newSlot("recruiter"));
    expect(drafts.waiting(newSlot("recruiter"))).toBe(false);
    expect(drafts.waiting(threadSlot("agent", "m1"))).toBe(true);
  });

  it("moves words, never files, to a new recipient, and never over words already there", () => {
    const drafts = new DraftStore();
    drafts.update(newSlot("selestial"), { text: "Cover Friday", uploads: [file("a")] });
    drafts.readdress(newSlot("selestial"), newSlot("dispatch"));
    expect([drafts.get(newSlot("dispatch")).text, drafts.get(newSlot("dispatch")).uploads.length]).toEqual(["Cover Friday", 0]);
    expect([drafts.get(newSlot("selestial")).text, drafts.get(newSlot("selestial")).uploads.length]).toEqual(["", 1]);
    drafts.update(newSlot("sales"), { text: "Quote for Dana" });
    drafts.readdress(newSlot("dispatch"), newSlot("sales"));
    expect([drafts.get(newSlot("dispatch")).text, drafts.get(newSlot("sales")).text]).toEqual(["Cover Friday", "Quote for Dana"]);
  });

  it("uses one key for one message however often it is tried, and another once it is changed", () => {
    const drafts = new DraftStore();
    const key = drafts.keyFor("new:dispatch", "Cover Friday");
    expect(drafts.keyFor("new:dispatch", "Cover Friday")).toBe(key);
    expect(drafts.keyFor("new:dispatch", "Cover Friday and Saturday")).not.toBe(key);
  });

  it("adds a suggestion to words already written instead of replacing them", () => {
    const drafts = new DraftStore();
    drafts.suggest("new:sales", "Which quotes are open?");
    drafts.suggest("new:sales", "Which quotes are open?");
    expect(drafts.get("new:sales").text).toBe("Which quotes are open?");
    drafts.suggest("new:sales", "Draft a follow-up.");
    expect(drafts.get("new:sales").text).toBe("Which quotes are open?\n\nDraft a follow-up.");
  });
});

describe("history by date", () => {
  const zone = "America/Chicago";
  const now = Date.parse("2026-12-10T05:30:00Z"); // December 9, 11:30 PM in Chicago.
  it("uses the company's own days", () => {
    expect(dayGroup(Date.parse("2026-12-09T07:00:00Z"), now, zone)).toBe("Today");
    expect(dayGroup(Date.parse("2026-12-09T05:00:00Z"), now, zone)).toBe("Yesterday");
    expect(dayGroup(Date.parse("2026-12-04T18:00:00Z"), now, zone)).toBe("Previous 7 days");
    expect(dayGroup(Date.parse("2026-11-20T18:00:00Z"), now, zone)).toBe("November");
    expect(dayGroup(Date.parse("2025-11-20T18:00:00Z"), now, zone)).toBe("November 2025");
    expect(rowTime(Date.parse("2026-12-10T02:14:00Z"), now, zone)).toBe("8:14 PM");
  });
  it("keeps the order it was given", () => {
    const rows = [{ lastAt: now, id: 1 }, { lastAt: now - 1, id: 2 }, { lastAt: Date.parse("2026-12-08T18:00:00Z"), id: 3 }];
    expect(groupByDay(rows, now, zone).map((group) => [group.label, group.rows.map((row) => row.id)])).toEqual([["Today", [1, 2]], ["Yesterday", [3]]]);
  });
});
