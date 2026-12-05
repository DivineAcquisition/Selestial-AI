/**
 * A checklist as the owner sees it: rooms (sections) holding task rows, each with "Require photo". It is
 * stored exactly as before, as a flat list of { label, section?, requiresPhoto } (dispatchOps.setChecklistTemplate),
 * so every checklist already saved opens here unchanged, and visits keep reading the same shape.
 */
export type StoredItem = { label: string; section?: string; requiresPhoto?: boolean };
export type Task = { key: string; label: string; requiresPhoto: boolean };
export type Room = { key: string; name: string; tasks: Task[] };

/** Tasks with no room are shown under this heading and stored without a section. */
export const NO_ROOM = "Whole home";

/** Room names offered as one-tap starting points. They're names only; tasks are always the owner's. */
export const ROOM_SUGGESTIONS = ["Kitchen", "Bathrooms", "Bedrooms", "Living areas", "Entry and hallways", "Laundry", "Outdoor areas"] as const;

let counter = 0;
export const newKey = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${(counter += 1)}`;

/** Stored items to rooms, keeping the first-seen order of rooms and the order of tasks inside each. */
export function toRooms(items: readonly StoredItem[]): Room[] {
  const rooms: Room[] = [];
  const byName = new Map<string, Room>();
  for (const item of items) {
    const name = item.section?.trim() || "";
    let room = byName.get(name);
    if (!room) {
      room = { key: newKey("room"), name, tasks: [] };
      byName.set(name, room);
      rooms.push(room);
    }
    room.tasks.push({ key: newKey("task"), label: item.label, requiresPhoto: item.requiresPhoto === true });
  }
  return rooms;
}

/** Rooms back to the stored list. Empty task rows are dropped; a room with no name stores no section. */
export function toItems(rooms: readonly Room[]): { label: string; section?: string; requiresPhoto: boolean }[] {
  const out: { label: string; section?: string; requiresPhoto: boolean }[] = [];
  for (const room of rooms) {
    const section = room.name.trim();
    for (const task of room.tasks) {
      const label = task.label.trim();
      if (!label) continue;
      out.push(section ? { label, section, requiresPhoto: task.requiresPhoto } : { label, requiresPhoto: task.requiresPhoto });
    }
  }
  return out;
}

/** Several pasted lines become task rows, one per line. Bullets and numbering are removed. */
export function tasksFromPaste(text: string): Task[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:[-*•▪◦]|\d+[.)]|\[\s?\])\s*/, "").trim())
    .filter(Boolean)
    .map((label) => ({ key: newKey("task"), label: label.slice(0, 200), requiresPhoto: false }));
}

/** Moves one entry in a list up (-1) or down (+1); out of range is a no-op. */
export function move<T>(list: readonly T[], index: number, by: -1 | 1): T[] {
  const to = index + by;
  if (to < 0 || to >= list.length) return [...list];
  const next = [...list];
  [next[index], next[to]] = [next[to], next[index]];
  return next;
}

/** What a save would change, in counts the review shows. */
export function checklistDiff(before: readonly StoredItem[], after: readonly StoredItem[]) {
  const key = (item: StoredItem) => `${item.section?.trim() ?? ""}::${item.label.trim().toLowerCase()}`;
  const old = new Map(before.map((item) => [key(item), item]));
  const now = new Map(after.map((item) => [key(item), item]));
  let added = 0;
  let removed = 0;
  let photoChanged = 0;
  for (const [k, item] of now) {
    const was = old.get(k);
    if (!was) added += 1;
    else if ((was.requiresPhoto === true) !== (item.requiresPhoto === true)) photoChanged += 1;
  }
  for (const k of old.keys()) if (!now.has(k)) removed += 1;
  const moved = before.length === after.length && added === 0 && removed === 0 && before.some((item, index) => key(item) !== key(after[index]));
  return { added, removed, photoChanged, reordered: moved, photos: after.filter((item) => item.requiresPhoto).length, total: after.length };
}
