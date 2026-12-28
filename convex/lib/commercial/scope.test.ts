import { describe, expect, it } from "vitest";

import { cadenceDates, type Cadence } from "../sales/cadence";
import { dueOn, isStructured, neverDue, readScope, recurrenceWords, stillExcluded, visitWords, withService, type ScopeRow } from "./scope";

const MWF: Cadence = { kind: "weekly", weekdays: [1, 3, 5] };
/** The brief's Monday, Wednesday and Friday office. */
export const OFFICE: ScopeRow[] = [
  { id: "trash", task: "Empty trash", frequency: "each_visit", recurrence: { kind: "every_visit" } },
  { id: "restrooms", task: "Clean restrooms", frequency: "each_visit", recurrence: { kind: "every_visit" } },
  { id: "dust", task: "Dust surfaces", frequency: "weekly", recurrence: { kind: "weekdays", days: [1, 5] } },
  { id: "glass", task: "Clean glass", frequency: "weekly", recurrence: { kind: "weekdays", days: [3] } },
  { id: "floors", task: "Detail floors", frequency: "monthly", recurrence: { kind: "first_of_month", weekday: 5 } },
  { id: "carpet", task: "Extract carpet", frequency: "quarterly", recurrence: { kind: "first_of_quarter", weekday: 5 } },
];
const { tasks } = readScope(OFFICE);
const on = (date: string, from = "2027-03-08", cadence = MWF) => dueOn(tasks, date, { cadence, from }).map((due) => due.task.id);

describe("a site's scope", () => {
  it("puts each task on the days it was promised", () => {
    const from = "2027-01-01";
    expect(on("2027-04-05", from)).toEqual(["trash", "restrooms", "dust"]);
    expect(on("2027-04-07", from)).toEqual(["trash", "restrooms", "glass"]);
    // April 2, 2027 is the first Friday of both the month and the quarter.
    expect(on("2027-04-02", from)).toEqual(["trash", "restrooms", "dust", "floors", "carpet"]);
    expect(on("2027-04-09", from)).toEqual(["trash", "restrooms", "dust"]);
    expect(on("2027-05-07", from)).toEqual(["trash", "restrooms", "dust", "floors"]);
  });

  it("owes monthly and quarterly work exactly once in every period of a year", () => {
    const owed = new Map<string, number>();
    for (const date of cadenceDates(MWF, "2027-01-01", "2027-01-01", "2027-12-31", 400)) for (const due of dueOn(tasks, date, { cadence: MWF, from: "2027-01-01" })) if (due.period) owed.set(`${due.task.id}:${due.period}`, (owed.get(`${due.task.id}:${due.period}`) ?? 0) + 1);
    expect(owed.size).toBe(12 + 4);
    expect([...owed.values()].every((count) => count === 1)).toBe(true);
  });

  it("counts from the first scheduled Friday when service starts mid-month", () => {
    expect(on("2027-03-12")).toContain("floors");
    expect(on("2027-03-19")).not.toContain("floors");
  });

  it("keeps older rows as written and never guesses a day for them", () => {
    const old: ScopeRow[] = [{ task: "Empty trash", frequency: "each_visit" }, { task: "Dust", frequency: "weekly", note: "Ask Pat" }, { task: "Windows", frequency: "custom" }];
    expect(old.some(isStructured)).toBe(false);
    const read = readScope(old);
    expect(read.tasks.map((task) => task.task)).toEqual(["Empty trash"]);
    expect(read.undated).toEqual(["Dust", "Windows"]);
  });

  it("keeps extras off every shift, and gives repeated ids their own", () => {
    const read = readScope([{ id: "a", task: "Trash", frequency: "each_visit" }, { id: "a", task: "Restrooms", frequency: "each_visit" }, { id: "x", task: "Window exteriors", frequency: "custom", extra: true }]);
    expect(new Set(read.tasks.map((task) => task.id)).size).toBe(2);
    expect(read.extras).toEqual(["Window exteriors"]);
  });

  it("names tasks promised on days the crew never comes", () => {
    expect(neverDue(tasks, MWF)).toEqual([]);
    expect(neverDue(tasks, { kind: "weekly", weekdays: [1, 3] })).toEqual(["Dust surfaces", "Detail floors", "Extract carpet"]);
  });

  it("brings the service's own tasks in when a list first gets exact days, and only then", () => {
    const included = [{ label: "Empty trash", section: "Offices" }, { label: "Vacuum" }];
    let n = 0;
    const id = () => `n${(n += 1)}`;
    const old: ScopeRow[] = [{ task: "empty trash", frequency: "each_visit" }];
    const blinds: ScopeRow = { id: "blinds", task: "Blinds", frequency: "monthly", recurrence: { kind: "first_of_month", weekday: 5 } };
    const first = withService(old, [...old, blinds], included, id);
    expect(first.map((row) => row.task)).toEqual(["Vacuum", "empty trash", "Blinds"]);
    // Once it is the whole scope, a task someone removes stays removed.
    expect(withService(first, first.slice(1), included, id).map((row) => row.task)).toEqual(["empty trash", "Blinds"]);
    expect(withService([], old, included, id)).toEqual(old);
  });

  it("says when in plain words", () => {
    expect(tasks.map((task) => recurrenceWords(task.recurrence))).toEqual(["Every visit", "Every visit", "Monday and Friday", "Wednesday", "First Friday of each month", "First Friday of each quarter"]);
  });

  it("doesn't say something is left out when the client's own list has it", () => {
    const excluded = ["Carpet extraction", "Inside refrigerators", "Window exteriors", "Floor stripping and waxing"];
    expect(stillExcluded(excluded, ["Extract carpet", "Detail floors", "Clean windows"])).toEqual(["Inside refrigerators", "Window exteriors", "Floor stripping and waxing"]);
    expect(stillExcluded(excluded, ["Clean the inside of the refrigerator"])).toEqual(["Carpet extraction", "Window exteriors", "Floor stripping and waxing"]);
    expect(stillExcluded(excluded, [])).toEqual(excluded);
  });

  it("describes a visit by that day's own tasks", () => {
    const spec = { name: "Office cleaning", summary: "Nightly cleaning.", excluded: ["Carpet extraction", "Electronics"] };
    expect(visitWords(spec, [{ section: "Offices", label: "Empty trash" }, { label: "Extract carpet" }])).toBe("Nightly cleaning.\n- Offices: Empty trash\n- Extract carpet\nNot included: Electronics.");
  });
});
