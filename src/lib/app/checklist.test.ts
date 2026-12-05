import { describe, expect, it } from "vitest";

import { addRoom, addTask, checklistChanges, checklistProblems, checklistSummary, itemsFromRooms, moveTask, removeTask, roomsFromItems, summaryWords, updateRoom, updateTask } from "./checklist";

const stored = [
  { label: "Wipe counters", section: "Kitchen", requiresPhoto: false },
  { label: "Clean oven", section: "Kitchen", requiresPhoto: true },
  { label: "Scrub tub", section: "Bathroom", requiresPhoto: true },
  { label: "Empty bins", requiresPhoto: false },
];

describe("checklists as rooms and tasks, with no typed syntax", () => {
  it("reads a stored checklist into rooms and writes back exactly what was stored", () => {
    const rooms = roomsFromItems(stored);
    expect(rooms.map((room) => room.name)).toEqual(["Kitchen", "Bathroom", ""]);
    expect(rooms[0].tasks.map((task) => [task.label, task.requiresPhoto])).toEqual([
      ["Wipe counters", false],
      ["Clean oven", true],
    ]);
    expect(itemsFromRooms(rooms)).toEqual(stored);
  });

  it("keeps items saved before photos were a field, and items with no section", () => {
    const old = [{ label: "Dust shelves" }, { label: "Mop", section: "Kitchen" }];
    expect(itemsFromRooms(roomsFromItems(old))).toEqual([
      { label: "Dust shelves", requiresPhoto: false },
      { label: "Mop", section: "Kitchen", requiresPhoto: false },
    ]);
  });

  it("groups a room that appeared twice, in the order rooms first appear, ignoring case and spacing", () => {
    const interleaved = [
      { label: "Counters", section: "Kitchen" },
      { label: "Tub", section: "Bathroom" },
      { label: "Floor", section: " kitchen " },
    ];
    const rooms = roomsFromItems(interleaved);
    expect(rooms.map((room) => [room.name, room.tasks.length])).toEqual([
      ["Kitchen", 2],
      ["Bathroom", 1],
    ]);
  });

  it("turns a photo on with a switch and never needs [photo] in the text", () => {
    let rooms = roomsFromItems(stored);
    const kitchen = rooms[0];
    rooms = updateTask(rooms, kitchen.id, kitchen.tasks[0].id, { requiresPhoto: true });
    const items = itemsFromRooms(rooms);
    expect(items[0]).toEqual({ label: "Wipe counters", section: "Kitchen", requiresPhoto: true });
    expect(items.some((item) => item.label.includes("["))).toBe(false);
    expect(checklistChanges(stored, items)).toEqual(["Photo now required on 1 task"]);
  });

  it("adds rooms and tasks, drops blank rows, and reorders", () => {
    let rooms = addRoom([], "Bedroom");
    rooms = updateTask(rooms, rooms[0].id, rooms[0].tasks[0].id, { label: "Make bed" });
    rooms = addTask(rooms, rooms[0].id);
    // The new, blank row is not saved.
    expect(itemsFromRooms(rooms)).toEqual([{ label: "Make bed", section: "Bedroom", requiresPhoto: false }]);
    rooms = updateTask(rooms, rooms[0].id, rooms[0].tasks[1].id, { label: "Vacuum" });
    rooms = moveTask(rooms, rooms[0].id, rooms[0].tasks[1].id, -1);
    expect(itemsFromRooms(rooms).map((item) => item.label)).toEqual(["Vacuum", "Make bed"]);
    rooms = removeTask(rooms, rooms[0].id, rooms[0].tasks[0].id);
    expect(itemsFromRooms(rooms).map((item) => item.label)).toEqual(["Make bed"]);
  });

  it("says what would stop a save, in the same limits as the server", () => {
    expect(checklistProblems([])).toEqual(["Add at least one task. To stop using a checklist, choose Stop using instead."]);
    let rooms = roomsFromItems(stored);
    rooms = updateRoom(rooms, rooms[1].id, { name: "kitchen" });
    expect(checklistProblems(rooms)).toEqual(['There are two rooms called "kitchen". Merge them or rename one.']);
    const many = roomsFromItems(Array.from({ length: 201 }, (_, index) => ({ label: `Task ${index}` })));
    expect(checklistProblems(many)[0]).toContain("up to 200 tasks");
  });

  it("summarizes a checklist and what a save changes", () => {
    expect(summaryWords(checklistSummary(stored))).toBe("4 tasks in 2 rooms · 2 need a photo");
    expect(checklistChanges(stored, stored.slice(1))).toEqual(["1 task removed"]);
    expect(checklistChanges(stored, [...stored].reverse())).toEqual(["Tasks reordered"]);
    expect(checklistChanges(stored, stored)).toEqual([]);
  });
});
