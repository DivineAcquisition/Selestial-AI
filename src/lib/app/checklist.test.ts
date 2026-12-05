import { describe, expect, it } from "vitest";

import { checklistDiff, move, tasksFromPaste, toItems, toRooms } from "./checklist";

describe("checklist rooms and tasks", () => {
  const stored = [
    { label: "Wipe counters", section: "Kitchen" },
    { label: "Clean oven", section: "Kitchen", requiresPhoto: true },
    { label: "Scrub tub", section: "Bathrooms" },
    { label: "Take out trash" },
    { label: "Mop floor", section: "Kitchen" },
  ];

  it("opens every stored checklist unchanged: rooms in first-seen order, tasks in order", () => {
    const rooms = toRooms(stored);
    expect(rooms.map((room) => room.name)).toEqual(["Kitchen", "Bathrooms", ""]);
    expect(rooms[0].tasks.map((task) => [task.label, task.requiresPhoto])).toEqual([
      ["Wipe counters", false],
      ["Clean oven", true],
      ["Mop floor", false],
    ]);
    // Round trip keeps every item and its photo rule. Grouping by room is the only reordering.
    expect(toItems(rooms)).toEqual([
      { label: "Wipe counters", section: "Kitchen", requiresPhoto: false },
      { label: "Clean oven", section: "Kitchen", requiresPhoto: true },
      { label: "Mop floor", section: "Kitchen", requiresPhoto: false },
      { label: "Scrub tub", section: "Bathrooms", requiresPhoto: false },
      { label: "Take out trash", requiresPhoto: false },
    ]);
  });

  it("requiring a photo is a field on the task, never typed syntax", () => {
    const rooms = toRooms([{ label: "Mirror [photo]", section: "Bathrooms" }]);
    rooms[0].tasks[0].requiresPhoto = true;
    // Text that looks like the old syntax stays text; the switch decides.
    expect(toItems(rooms)).toEqual([{ label: "Mirror [photo]", section: "Bathrooms", requiresPhoto: true }]);
  });

  it("drops empty rows and stores a nameless room without a section", () => {
    const rooms = toRooms([]);
    expect(rooms).toEqual([]);
    expect(toItems([{ key: "r", name: "  ", tasks: [{ key: "a", label: " Dust ", requiresPhoto: false }, { key: "b", label: "", requiresPhoto: true }] }])).toEqual([{ label: "Dust", requiresPhoto: false }]);
  });

  it("turns pasted lines into tasks, removing bullets and numbers", () => {
    expect(tasksFromPaste("- Wipe counters\n2. Clean sink\n\n• Empty bins\n[ ] Mop").map((task) => task.label)).toEqual(["Wipe counters", "Clean sink", "Empty bins", "Mop"]);
  });

  it("moves within bounds only", () => {
    expect(move(["a", "b", "c"], 0, -1)).toEqual(["a", "b", "c"]);
    expect(move(["a", "b", "c"], 0, 1)).toEqual(["b", "a", "c"]);
    expect(move(["a", "b", "c"], 2, 1)).toEqual(["a", "b", "c"]);
  });

  it("describes a change for the review", () => {
    const after = [
      { label: "Wipe counters", section: "Kitchen", requiresPhoto: true },
      { label: "Clean oven", section: "Kitchen", requiresPhoto: true },
      { label: "Scrub tub", section: "Bathrooms" },
      { label: "Dust blinds", section: "Bedrooms" },
    ];
    expect(checklistDiff(stored, after)).toEqual({ added: 1, removed: 2, photoChanged: 1, reordered: false, photos: 2, total: 4 });
  });
});
