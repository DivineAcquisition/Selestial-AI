/**
 * A service checklist as owners edit it: rooms with task rows, each task with a "Require photo" switch.
 *
 * Stored checklists are a flat list of items (`checklistTemplates.items`: label, optional section, requiresPhoto).
 * These helpers turn that list into rooms and back without any typed syntax, so an owner never writes
 * "Kitchen: Wipe counters [photo]". Reading keeps every stored item; a stored list that is already grouped by room
 * comes back unchanged. A list whose rooms are interleaved (Kitchen, Bath, Kitchen) is grouped by room, in the order
 * each room first appears, which is how the cleaner's page shows it.
 *
 * Pure and dependency-free: the editor, the tests and the server's limits all agree on it.
 */

export type ChecklistItem = { label: string; section?: string; requiresPhoto?: boolean };
export type ChecklistTask = { id: string; label: string; requiresPhoto: boolean };
export type ChecklistRoom = { id: string; name: string; tasks: ChecklistTask[] };

/** The server's limits (convex/dispatchOps.ts setChecklistTemplate). */
export const CHECKLIST_LIMITS = { items: 200, label: 200, room: 80 } as const;

let counter = 0;
/** Stable-enough ids for React keys within one editing session. Never stored. */
export function localId(prefix: string): string {
  counter += 1;
  return `${prefix}${counter.toString(36)}`;
}

const tidy = (value: string | undefined) => (value ?? "").replace(/\s+/g, " ").trim();
const roomKey = (name: string) => tidy(name).toLowerCase();

/** Stored items → rooms. Items with no section go to one unnamed room, kept where it first appears. */
export function roomsFromItems(items: readonly ChecklistItem[]): ChecklistRoom[] {
  const rooms: ChecklistRoom[] = [];
  const byKey = new Map<string, ChecklistRoom>();
  for (const item of items) {
    const name = tidy(item.section);
    const key = roomKey(name);
    let room = byKey.get(key);
    if (!room) {
      room = { id: localId("r"), name, tasks: [] };
      byKey.set(key, room);
      rooms.push(room);
    }
    room.tasks.push({ id: localId("t"), label: item.label, requiresPhoto: item.requiresPhoto === true });
  }
  return rooms;
}

/** Rooms → the items the server stores. Blank tasks are dropped; a blank room name means "no room". */
export function itemsFromRooms(rooms: readonly ChecklistRoom[]): { label: string; section?: string; requiresPhoto: boolean }[] {
  const out: { label: string; section?: string; requiresPhoto: boolean }[] = [];
  for (const room of rooms) {
    const section = tidy(room.name);
    for (const task of room.tasks) {
      const label = tidy(task.label);
      if (!label) continue;
      out.push(section ? { label, section, requiresPhoto: task.requiresPhoto } : { label, requiresPhoto: task.requiresPhoto });
    }
  }
  return out;
}

/** What would stop the server saving these rooms, in the owner's words. Empty when it can be saved. */
export function checklistProblems(rooms: readonly ChecklistRoom[]): string[] {
  const problems: string[] = [];
  const items = itemsFromRooms(rooms);
  if (items.length === 0) problems.push("Add at least one task. To stop using a checklist, choose Stop using instead.");
  if (items.length > CHECKLIST_LIMITS.items) problems.push(`A checklist can have up to ${CHECKLIST_LIMITS.items} tasks. This one has ${items.length}.`);
  const long = items.filter((item) => item.label.length > CHECKLIST_LIMITS.label).length;
  if (long > 0) problems.push(`${long === 1 ? "One task is" : `${long} tasks are`} longer than ${CHECKLIST_LIMITS.label} characters.`);
  const seen = new Set<string>();
  for (const room of rooms) {
    const name = tidy(room.name);
    if (name.length > CHECKLIST_LIMITS.room) problems.push(`The room name "${name.slice(0, 24)}…" is longer than ${CHECKLIST_LIMITS.room} characters.`);
    const key = roomKey(name);
    if (room.tasks.some((task) => tidy(task.label))) {
      if (seen.has(key)) problems.push(name ? `There are two rooms called "${name}". Merge them or rename one.` : "There are two groups of tasks without a room. Give one of them a room name.");
      seen.add(key);
    }
  }
  return problems;
}

export type ChecklistSummary = { tasks: number; photos: number; rooms: number };

export function checklistSummary(items: readonly ChecklistItem[]): ChecklistSummary {
  const rooms = new Set(items.map((item) => roomKey(item.section ?? "")).filter(Boolean));
  return { tasks: items.length, photos: items.filter((item) => item.requiresPhoto === true).length, rooms: rooms.size };
}

export function summaryWords(summary: ChecklistSummary): string {
  const tasks = `${summary.tasks} ${summary.tasks === 1 ? "task" : "tasks"}`;
  const rooms = summary.rooms > 0 ? ` in ${summary.rooms} ${summary.rooms === 1 ? "room" : "rooms"}` : "";
  const photos = summary.photos > 0 ? ` · ${summary.photos} ${summary.photos === 1 ? "needs a photo" : "need a photo"}` : "";
  return `${tasks}${rooms}${photos}`;
}

/** What a save changes, for the review before it: tasks added, removed, and photo requirements turned on or off. */
export function checklistChanges(before: readonly ChecklistItem[], after: readonly ChecklistItem[]): string[] {
  const key = (item: ChecklistItem) => `${roomKey(item.section ?? "")}\u0000${tidy(item.label).toLowerCase()}`;
  const old = new Map(before.map((item) => [key(item), item]));
  const next = new Map(after.map((item) => [key(item), item]));
  let added = 0;
  let removed = 0;
  let photoOn = 0;
  let photoOff = 0;
  for (const [k, item] of next) {
    const was = old.get(k);
    if (!was) added += 1;
    else if ((was.requiresPhoto === true) !== (item.requiresPhoto === true)) item.requiresPhoto ? (photoOn += 1) : (photoOff += 1);
  }
  for (const k of old.keys()) if (!next.has(k)) removed += 1;
  const words: string[] = [];
  const n = (count: number, one: string) => `${count} ${count === 1 ? one : `${one}s`}`;
  if (added) words.push(`${n(added, "task")} added`);
  if (removed) words.push(`${n(removed, "task")} removed`);
  if (photoOn) words.push(`Photo now required on ${n(photoOn, "task")}`);
  if (photoOff) words.push(`Photo no longer required on ${n(photoOff, "task")}`);
  const order = (list: readonly ChecklistItem[]) => list.map(key).join("\u0001");
  if (!words.length && order(before) !== order(after)) words.push("Tasks reordered");
  return words;
}

// ── Editing operations: each returns new rooms, never mutating the old ones ─────────────────────────

export function addRoom(rooms: readonly ChecklistRoom[], name = ""): ChecklistRoom[] {
  return [...rooms, { id: localId("r"), name, tasks: [{ id: localId("t"), label: "", requiresPhoto: false }] }];
}

export function updateRoom(rooms: readonly ChecklistRoom[], roomId: string, change: Partial<Pick<ChecklistRoom, "name">>): ChecklistRoom[] {
  return rooms.map((room) => (room.id === roomId ? { ...room, ...change } : room));
}

export function removeRoom(rooms: readonly ChecklistRoom[], roomId: string): ChecklistRoom[] {
  return rooms.filter((room) => room.id !== roomId);
}

export function moveRoom(rooms: readonly ChecklistRoom[], roomId: string, by: -1 | 1): ChecklistRoom[] {
  return move(rooms, rooms.findIndex((room) => room.id === roomId), by);
}

export function addTask(rooms: readonly ChecklistRoom[], roomId: string): ChecklistRoom[] {
  return rooms.map((room) => (room.id === roomId ? { ...room, tasks: [...room.tasks, { id: localId("t"), label: "", requiresPhoto: false }] } : room));
}

export function updateTask(rooms: readonly ChecklistRoom[], roomId: string, taskId: string, change: Partial<Omit<ChecklistTask, "id">>): ChecklistRoom[] {
  return rooms.map((room) => (room.id === roomId ? { ...room, tasks: room.tasks.map((task) => (task.id === taskId ? { ...task, ...change } : task)) } : room));
}

export function removeTask(rooms: readonly ChecklistRoom[], roomId: string, taskId: string): ChecklistRoom[] {
  return rooms.map((room) => (room.id === roomId ? { ...room, tasks: room.tasks.filter((task) => task.id !== taskId) } : room));
}

export function moveTask(rooms: readonly ChecklistRoom[], roomId: string, taskId: string, by: -1 | 1): ChecklistRoom[] {
  return rooms.map((room) => (room.id === roomId ? { ...room, tasks: move(room.tasks, room.tasks.findIndex((task) => task.id === taskId), by) } : room));
}

function move<T>(list: readonly T[], index: number, by: -1 | 1): T[] {
  const to = index + by;
  if (index < 0 || to < 0 || to >= list.length) return [...list];
  const next = [...list];
  [next[index], next[to]] = [next[to], next[index]];
  return next;
}
