import { describe, expect, it } from "vitest";

import { groupChecklist, flattenChecklist, checklistRules, checklistProblems } from "./agentic";
import { groupAreas, repeatedNames, reviewedWords, totalsOf, totalsWords } from "./areas";

describe("a checklist's areas", () => {
  const rows = [
    { id: "i1", section: "Kitchen", state: "done" as const, skipReason: null },
    { id: "i2", section: "Bath", state: "done" as const, skipReason: null },
    { id: "i3", section: " Kitchen ", state: "done" as const, skipReason: null },
    { id: "i4", section: null, state: "skipped" as const, skipReason: "Door locked" },
  ];

  it("brings an area's tasks together in first-seen order and keeps each row itself", () => {
    const areas = groupAreas(rows);
    expect(areas.map((area) => [area.name, area.rows.length])).toEqual([["Kitchen", 2], ["Bath", 1], ["General", 1]]);
    // The same objects, not copies, with where each was in the list it came from.
    expect(areas[0].rows.map(({ row, index }) => [row === rows[index], index])).toEqual([[true, 0], [true, 2]]);
  });

  it("never joins two areas that share a name, or an area with an id to one without", () => {
    const areas = groupAreas([{ section: "Restroom", areaKey: "north" }, { section: "Restroom", areaKey: "south" }, { section: "Restroom" }, { section: "Restroom", areaKey: "north" }]);
    expect(areas.map((area) => [area.id, area.rows.length])).toEqual([["north", 2], ["south", 1], [null, 1]]);
    expect(new Set(areas.map((area) => area.key)).size).toBe(3);
    // Said apart in words too; a name used once is left as it is.
    expect([...repeatedNames([...areas, { key: "name:Lobby", name: "Lobby" }])]).toEqual([["id:north", "Restroom (1 of 3)"], ["id:south", "Restroom (2 of 3)"], ["name:Restroom", "Restroom (3 of 3)"]]);
  });

  it("counts done, skipped and left apart, and never calls a reviewed list done", () => {
    const totals = totalsOf(rows);
    expect(totalsWords(totals)).toBe("3 done · 1 skipped · 0 left");
    expect(reviewedWords(totals)).toBe("4 of 4 reviewed");
    // A skip nobody gave a reason for is still to be answered.
    expect(totalsOf([{ state: "skipped", skipReason: " " }, { state: "pending" }])).toEqual({ total: 2, done: 0, skipped: 0, left: 2, reviewed: 0 });
    expect(totalsOf([])).toEqual({ total: 0, done: 0, skipped: 0, left: 0, reviewed: 0 });
  });

  it("takes a checklist through the editor and back with its areas and what they ask for", () => {
    const items = [{ label: "Fixtures", section: "Restroom", requiresPhoto: false, areaId: "n" }, { label: "Fixtures", section: "Restroom", requiresPhoto: true, areaId: "s" }, { label: "Bins", requiresPhoto: false }];
    const sections = groupChecklist(items, [{ id: "n", photos: true, confirm: true }]);
    expect(sections).toEqual([{ id: "n", name: "Restroom", items: [{ label: "Fixtures", requiresPhoto: false }], photos: true, confirm: true }, { id: "s", name: "Restroom", items: [{ label: "Fixtures", requiresPhoto: true }] }, { name: "", items: [{ label: "Bins", requiresPhoto: false }] }]);
    expect(flattenChecklist(sections)).toEqual(items);
    expect(checklistRules(sections)).toEqual([{ id: "n", photos: true, confirm: true }]);
    expect(checklistProblems([{ id: "x", name: " ", items: [{ label: "Fixtures", requiresPhoto: false }], photos: true }])).toEqual(["Name each room that asks for its own photos or confirmation."]);
  });
});
