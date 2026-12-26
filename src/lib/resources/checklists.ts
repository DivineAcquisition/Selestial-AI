/**
 * The four public checklists. The tasks, the photo marks and the "not included" lines are the product's own starting
 * scopes (convex/lib/services/templates.ts), so the page can't drift from what a new company starts with. What this file
 * adds is the finish line: what you'd see when the task is done. Built on the server; only the words reach the browser.
 */
import { TEMPLATES } from "../../../convex/lib/services/templates";

export const CHECKLIST_IDS = ["standard", "deep", "move-out", "rental"] as const;
export type ChecklistId = (typeof CHECKLIST_IDS)[number];
export type Task = { id: string; label: string; done: string; photo: boolean };
export type Checklist = { id: ChecklistId; name: string; when: string; rooms: { name: string; tasks: Task[] }[]; notIncluded: string[] };

const FROM: Record<ChecklistId, { template: string; name: string; when: string }> = {
  standard: { template: "res-standard", name: "Standard", when: "Regular visits to a lived-in home." },
  deep: { template: "res-deep", name: "Deep", when: "A first visit, or a home that needs more than upkeep." },
  "move-out": { template: "res-move", name: "Move-out", when: "An empty home, ready to hand over." },
  rental: { template: "str-turnover", name: "Short-term rental", when: "Between one guest’s checkout and the next check-in." },
};

/** What "done" looks like, for every task in the four scopes. A test fails if a task has none. */
export const DONE: Record<string, string> = {
  "Wipe counters and backsplash": "No crumbs behind the toaster, no splashes, no streaks when you look across it.",
  "Clean outside of appliances": "No fingerprints on the fridge, oven or dishwasher doors. Handles aren’t sticky.",
  "Clean sink and faucet": "Drain clear, no water spots, faucet shines right to its base.",
  "Wipe cabinet fronts": "No drips or handprints, most of all round the handles and under the sink.",
  "Empty trash": "New bag in, lid wiped, bin back where it was.",
  "Clean toilet, tub and shower": "No ring, no hair, no soap film. Behind the seat hinges too.",
  "Clean sink, mirror and counters": "No toothpaste, no streaks from any angle, items back where they were.",
  "Mop floor": "Behind the toilet and in the corners. No hair left at the edges.",
  "Replace liners": "A fresh liner in every bin.",
  "Dust reachable surfaces": "Run a finger along the shelf, the sill and the top of the TV. It comes up clean.",
  "Vacuum carpets and rugs": "Edges and under the bed done. No crumbs on the way out.",
  "Mop hard floors": "Dry with no streaks and no footprints.",
  "Make beds (linens on site)": "Corners tucked, no wrinkles across the top, pillows straight.",
  "Inside the microwave": "Turntable washed, no splashes on the ceiling of it.",
  "Degrease range hood": "Not sticky to touch. Filter wiped or washed.",
  "Scrub grout": "One even color from the floor to eye level.",
  "Descale fixtures": "No white crust on the faucet, shower head or glass.",
  "Wipe baseboards": "No dust line. Corners and behind the doors too.",
  "Dust ceiling fans and vents": "Turn the fan on. Nothing falls.",
  "Wipe doors, frames and switch plates": "No gray marks round the handles or switches.",
  "Inside all cabinets and drawers": "Empty, wiped, no crumbs in the corners or the hinges.",
  "Inside the oven": "Racks out and washed. No black flakes on the floor of it.",
  "Inside the fridge": "Shelves and drawers out and washed. The seal is clean. No smell.",
  "Inside vanities": "Empty, wiped, no hair and no powder.",
  "Vacuum and mop all floors": "Closets as well. You’re the last one to walk on it.",
  "Interior windows and tracks": "No streaks in daylight. Tracks free of grit.",
  "Run and empty dishwasher": "Everything dry and put away where a guest would look for it.",
  "Check for left-behind food": "Fridge, freezer, oven and cupboards. Only the host’s basics stay.",
  "Stage fresh towels": "Folded the same way every time, one set for each guest.",
  "Strip and make beds with fresh linens": "Check the mattress cover first. No hair, no stains, corners tucked.",
  "Dust surfaces": "Bedside tables, lamps, headboard and sills.",
  "Vacuum floors": "Under the beds too. That’s where the last guest’s things are.",
  "Photograph each room when done": "One photo from the doorway, lights on.",
  "Report damage or missing items": "A photo and one line to the host before you lock up.",
};

/** For every visit, whatever the list. */
export const LAST_LOOK: { label: string; done: string }[] = [
  { label: "Walk every room from the door", done: "Look from where the customer will. That’s what they’ll see first." },
  { label: "Lights, windows, taps", done: "Off, shut and off, or how the customer likes them left." },
  { label: "Count your kit", done: "Every bottle and cloth you brought is leaving with you." },
  { label: "Lock up and check it", done: "Alarm set, key back where it lives, handle tried." },
];

export const CHECKLISTS: Checklist[] = CHECKLIST_IDS.map((id) => {
  const { template, name, when } = FROM[id];
  const spec = TEMPLATES.find((row) => row.id === template)!.spec;
  const rooms: Checklist["rooms"] = [];
  for (const item of spec.included) {
    // Every item in these four scopes names its room.
    const name = item.section ?? "Whole home";
    let room = rooms.find((row) => row.name === name);
    if (!room) {
      room = { name, tasks: [] };
      rooms.push(room);
    }
    room.tasks.push({ id: `${id}-${item.id}`, label: item.label, done: DONE[item.label] ?? "", photo: item.requiresPhoto });
  }
  return { id, name, when, rooms, notIncluded: [...spec.excluded] };
});
