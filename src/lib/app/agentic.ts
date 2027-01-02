/**
 * The logic behind Selestial's shared agent interfaces (src/components/app/agentic): workflow timing in
 * words, where a value comes from, what a change changes, what a run's state means, and checklists as
 * rooms and tasks. Pure functions only, so every screen reads the same rules and tests can hold them.
 *
 * Nothing here decides business behavior. Validation that mirrors the backend says so and names the
 * function it mirrors; the server still checks every save.
 */

import { AREA_RULES, groupAreas } from "./areas";

export { groupAreas };

// ── Time in words ───────────────────────────────────────────────────────────────────────────────────

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** "3 hours", "2 days", "1 day 6 hours". Whole hours only, as the backends store them. */
export function hoursWords(hours: number): string {
  if (!Number.isFinite(hours) || hours < 0) return "—";
  const whole = Math.round(hours);
  if (whole < 24) return plural(whole, "hour");
  const days = Math.floor(whole / 24);
  const rest = whole % 24;
  return rest ? `${plural(days, "day")} ${plural(rest, "hour")}` : plural(days, "day");
}

/** "15 minutes", "2 hours", "1 hour 30 minutes". */
export function minutesWords(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes < 0) return "—";
  const whole = Math.round(minutes);
  if (whole < 60) return plural(whole, "minute");
  const hours = Math.floor(whole / 60);
  const rest = whole % 60;
  if (rest === 0 && hours % 24 === 0) return plural(hours / 24, "day");
  return rest ? `${plural(hours, "hour")} ${plural(rest, "minute")}` : plural(hours, "hour");
}

/** A wait the owner picks from: a number and a unit. Storage stays in hours. */
export type WaitUnit = "hours" | "days";
export function splitHours(hours: number): { amount: number; unit: WaitUnit } {
  return hours >= 24 && hours % 24 === 0 ? { amount: hours / 24, unit: "days" } : { amount: hours, unit: "hours" };
}
export function joinHours(amount: number, unit: WaitUnit): number {
  return unit === "days" ? amount * 24 : amount;
}

// ── Follow-up sequences (Sales) ─────────────────────────────────────────────────────────────────────

/** The backend's limits for one sequence: convex/lib/sales/settings.ts (`hours`, `LIMITS.reminders`). */
export const SEQUENCE_LIMITS = { reminders: 3, minHours: 1, maxHours: 24 * 60 } as const;

/**
 * Why a sequence would be refused on save, in the owner's words, or null. Mirrors `hours()` in
 * convex/lib/sales/settings.ts so the problem shows beside the step instead of after Save.
 */
export function sequenceProblem(hours: readonly number[]): { index: number | null; message: string } | null {
  if (hours.length > SEQUENCE_LIMITS.reminders) return { index: null, message: `At most ${SEQUENCE_LIMITS.reminders} reminders.` };
  for (let index = 0; index < hours.length; index += 1) {
    const value = hours[index];
    if (!Number.isInteger(value) || value < SEQUENCE_LIMITS.minHours || value > SEQUENCE_LIMITS.maxHours) return { index, message: "Choose a wait from 1 hour to 60 days." };
    if (index > 0 && value <= hours[index - 1]) return { index, message: `Wait longer than before reminder ${index} (${hoursWords(hours[index - 1])}), so reminders slow down rather than pile up.` };
  }
  return null;
}

/**
 * Where each reminder lands, counted from the first message. Each wait starts when the previous
 * message went out (convex/lib/sales/actions.ts plans the next reminder as the last one is sent), so the
 * earliest moment is the running total. Approval and quiet hours can only make it later.
 */
export function sequenceTimeline(hours: readonly number[]): { attempt: number; waitHours: number; earliestHours: number }[] {
  let total = 0;
  return hours.map((waitHours, index) => {
    total += waitHours;
    return { attempt: index + 1, waitHours, earliestHours: total };
  });
}

/** The next reminder's default wait: longer than the last, as the backend requires. */
export function nextReminderHours(hours: readonly number[]): number {
  const last = hours.at(-1);
  if (last === undefined) return 24;
  return Math.min(SEQUENCE_LIMITS.maxHours, Math.max(last + 24, last * 2));
}

// ── Where a value comes from ────────────────────────────────────────────────────────────────────────

/** Where a setting's value comes from, in the four ways an owner needs to tell apart. */
export type ValueOrigin = "company" | "approved" | "suggested" | "custom";

export const ORIGIN_WORDS: Record<ValueOrigin, string> = {
  company: "From company settings",
  approved: "From an approved record",
  suggested: "Suggested by Selestial",
  custom: "Customized here",
};

/**
 * A workflow value that may follow a shared one. `override` undefined means "follow the shared value";
 * anything else, including null or an empty list, is an explicit choice for this workflow.
 */
export function inherited<T>(input: { shared: T; override: T | undefined; sharedOrigin?: Exclude<ValueOrigin, "custom"> }): { value: T; origin: ValueOrigin; overridden: boolean; matchesShared: boolean } {
  const overridden = input.override !== undefined;
  const value = overridden ? (input.override as T) : input.shared;
  return { value, origin: overridden ? "custom" : (input.sharedOrigin ?? "company"), overridden, matchesShared: JSON.stringify(value) === JSON.stringify(input.shared) };
}

/**
 * When a shared value changes, which workflows follow it and which keep their own. Lets a screen say
 * "3 follow the change; 1 keeps its own value" before the owner saves the shared one.
 */
export function inheritanceImpact<T>(rows: readonly { label: string; override: T | undefined }[]): { follow: string[]; keep: string[] } {
  return {
    follow: rows.filter((row) => row.override === undefined).map((row) => row.label),
    keep: rows.filter((row) => row.override !== undefined).map((row) => row.label),
  };
}

// ── What a change changes ───────────────────────────────────────────────────────────────────────────

export type ChangeField<T> = { key: string; label: string; read: (value: T) => unknown; format?: (value: unknown) => string };
export type ChangeLine = { key: string; label: string; before: string; after: string };

const plainFormat = (value: unknown): string => {
  if (value === null || value === undefined || value === "") return "Not set";
  if (typeof value === "boolean") return value ? "On" : "Off";
  if (Array.isArray(value)) return value.length ? value.map(plainFormat).join(", ") : "None";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
};

/** The fields that differ between two versions of a settings object, before and after, in words. */
export function changeLines<T>(before: T, after: T, fields: readonly ChangeField<T>[]): ChangeLine[] {
  return fields.flatMap((field) => {
    const a = field.read(before);
    const b = field.read(after);
    if (JSON.stringify(a) === JSON.stringify(b)) return [];
    const format = field.format ?? plainFormat;
    return [{ key: field.key, label: field.label, before: format(a), after: format(b) }];
  });
}

/** A cost in words. Unknown stays unknown: it is never shown as $0. */
export function costWords(cents: number | null | undefined, unknown = "Not known yet"): string {
  if (cents === null || cents === undefined || !Number.isFinite(cents)) return unknown;
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}

// ── Run states ──────────────────────────────────────────────────────────────────────────────────────

/** The states a piece of background work can really be in. Screens map their own stored statuses onto these. */
export type RunState = "queued" | "running" | "waiting" | "completed" | "partial" | "failed" | "cancelled";

export const RUN_WORDS: Record<RunState, { label: string; meaning: string }> = {
  queued: { label: "Queued", meaning: "Waiting its turn. Nothing has happened yet." },
  running: { label: "Running", meaning: "Working now." },
  waiting: { label: "Waiting", meaning: "Paused until someone answers or approves." },
  completed: { label: "Done", meaning: "Finished." },
  partial: { label: "Partly done", meaning: "Some of it finished; the rest did not." },
  failed: { label: "Didn't finish", meaning: "It stopped before finishing." },
  cancelled: { label: "Stopped", meaning: "Stopped on purpose. Nothing more will happen." },
};

/** Whether a state is over, so a screen can stop showing progress for it. */
export const runSettled = (state: RunState) => state === "completed" || state === "partial" || state === "failed" || state === "cancelled";

// ── Checklists as rooms and tasks ───────────────────────────────────────────────────────────────────

/** A checklist item as Dispatch stores it (convex/schema.ts `checklistTemplates.items`). */
export type ChecklistItem = { label: string; section?: string; requiresPhoto: boolean; areaId?: string };
/**
 * A room in the editor. `id` is the area's own, kept from save to save, so two rooms with one name stay two. `photos`
 * and `confirm` ask for that area's own before and after photos, and for the crew lead to say how it was left.
 */
export type ChecklistSection = { name: string; items: { label: string; requiresPhoto: boolean }[]; id?: string; photos?: boolean; confirm?: boolean };
export type ChecklistAreaRule = { id: string; photos: boolean; confirm: boolean };

/** The backend's limits (convex/dispatchOps.ts `setChecklistTemplate`). */
export const CHECKLIST_LIMITS = { items: 200, label: 200, section: 80 } as const;

/**
 * Stored items as rooms with their tasks, in first-seen order. Items with no section are grouped under
 * "" (shown as "General"). Items of one room that were stored apart are brought together; the order of
 * tasks within a room is kept. For editing: a visit's own tasks are grouped whole by `groupAreas`.
 */
export function groupChecklist(items: readonly ChecklistItem[], rules: readonly ChecklistAreaRule[] = []): ChecklistSection[] {
  return groupAreas(
    items.map((item) => ({ ...item, areaKey: item.areaId })),
    "",
  ).map((area) => {
    const rule = area.id ? rules.find((row) => row.id === area.id) : undefined;
    return { name: area.name, items: area.rows.map(({ row }) => ({ label: row.label, requiresPhoto: row.requiresPhoto })), ...(area.id ? { id: area.id } : {}), ...(rule?.photos ? { photos: true } : {}), ...(rule?.confirm ? { confirm: true } : {}) };
  });
}

/** Rooms and tasks back to the stored shape. Blank tasks are dropped; a blank room name stores no section. */
export function flattenChecklist(sections: readonly ChecklistSection[]): ChecklistItem[] {
  return sections.flatMap((section) =>
    section.items
      .map((item) => ({ ...item, label: item.label.trim() }))
      .filter((item) => item.label)
      .map((item) => ({ label: item.label, ...(section.name.trim() ? { section: section.name.trim() } : {}), requiresPhoto: item.requiresPhoto, ...(section.id ? { areaId: section.id } : {}) })),
  );
}

/** The rooms that ask for something of their own, for a save. A room with no tasks left asks for nothing. */
export function checklistRules(sections: readonly ChecklistSection[]): ChecklistAreaRule[] {
  return sections.flatMap((section) => (section.id && (section.photos || section.confirm) && section.items.some((item) => item.label.trim()) ? [{ id: section.id, photos: true, confirm: section.confirm === true }] : []));
}

/** An id for a room made in the editor. It names the room, whatever the room is called. */
export const newAreaId = () => `a-${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;

/** What would stop a checklist from saving, before the server refuses it. */
export function checklistProblems(sections: readonly ChecklistSection[]): string[] {
  const items = flattenChecklist(sections);
  const problems: string[] = [];
  if (items.length === 0) problems.push("Add at least one task.");
  if (items.length > CHECKLIST_LIMITS.items) problems.push(`Keep it to ${CHECKLIST_LIMITS.items} tasks.`);
  if (items.some((item) => item.label.length > CHECKLIST_LIMITS.label)) problems.push(`Keep each task under ${CHECKLIST_LIMITS.label} characters.`);
  const rules = checklistRules(sections);
  if (sections.some((section) => (section.photos || section.confirm) && !section.name.trim())) problems.push("Name each room that asks for its own photos or confirmation.");
  if (rules.length > AREA_RULES) problems.push(`At most ${AREA_RULES} rooms can ask for their own photos or confirmation.`);
  if (sections.some((section) => section.name.trim().length > CHECKLIST_LIMITS.section)) problems.push(`Keep each room name under ${CHECKLIST_LIMITS.section} characters.`);
  return problems;
}

/**
 * The one-line-per-task text earlier versions of the Dispatch screen used (`Room: task [photo]`). Still
 * read, so a list pasted from that text or from a document becomes rooms and tasks. Never shown to owners.
 */
export function checklistFromText(text: string): ChecklistItem[] {
  return text
    .split("\n")
    .map((line) => line.trim().replace(/^[-*•]\s*/, ""))
    .filter(Boolean)
    .map((line) => {
      const requiresPhoto = /\[photo\]\s*$/i.test(line);
      const body = line.replace(/\[photo\]\s*$/i, "").trim();
      const split = body.indexOf(": ");
      return split > 0 ? { section: body.slice(0, split).trim(), label: body.slice(split + 2).trim(), requiresPhoto } : { label: body, requiresPhoto };
    })
    .filter((item) => item.label);
}

/** Counts for a checklist summary line. */
export function checklistSummary(items: readonly ChecklistItem[]): { rooms: number; tasks: number; photos: number } {
  return { rooms: groupChecklist(items).length, tasks: items.length, photos: items.filter((item) => item.requiresPhoto).length };
}
