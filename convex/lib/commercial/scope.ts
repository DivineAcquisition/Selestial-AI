/**
 * A site's scope of work: what is promised, in which zone, and on which visits.
 *
 * It lives in the proposal's own task list (lib/sales/draft.ts `matrix`), so there is one record of the promise. A row
 * written before schedules existed has only a frequency word. "Each visit" says exactly when; "Weekly", "Monthly",
 * "Quarterly" and "As scheduled" don't say which day, so they stay listed as needing a day and are never guessed onto a
 * shift.
 *
 * Which visits a task falls on is worked out from the contract's own schedule, not from the visits that happened to be
 * made. When the first Friday is a closure, the task is still owed for that month and a person decides what to do; it
 * does not slide to another day by itself.
 */
import { cadenceDates, dayNumber, dayString, type Cadence } from "../sales/cadence";

export type Recurrence =
  | { kind: "every_visit" }
  /** 0 = Sunday. Only on visits that fall on these days. */
  | { kind: "weekdays"; days: number[] }
  /** The first scheduled visit on this weekday in each calendar month or quarter. */
  | { kind: "first_of_month"; weekday: number }
  | { kind: "first_of_quarter"; weekday: number }
  /** Agreed one by one. */
  | { kind: "dates"; dates: string[] };

export const LEGACY_FREQUENCIES = ["each_visit", "weekly", "monthly", "quarterly", "custom"] as const;
export type LegacyFrequency = (typeof LEGACY_FREQUENCIES)[number];

/** A row of the proposal's task list. Everything after `note` came later and is absent on older rows. */
export type ScopeRow = {
  task: string;
  frequency: LegacyFrequency;
  note?: string;
  id?: string;
  zone?: string;
  recurrence?: Recurrence;
  /** For the crew. */
  instruction?: string;
  quantity?: number;
  unit?: string;
  /** Person-minutes each time. Internal. */
  minutes?: number;
  requiresPhoto?: boolean;
  supplies?: "company" | "client";
  /** Quoted separately and not part of the price. Never put on a shift by itself. */
  extra?: boolean;
};

export type ScopeTask = { id: string; task: string; zone: string | null; recurrence: Recurrence; instruction: string | null; minutes: number | null; requiresPhoto: boolean; supplies: "company" | "client" | null; quantity: number | null; unit: string | null };

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const isWeekday = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 6;

/** Whether a row uses anything the scope builder adds, as opposed to the original task and frequency. */
export function isStructured(row: ScopeRow): boolean {
  return row.recurrence !== undefined || row.id !== undefined || row.zone !== undefined || row.minutes !== undefined || row.instruction !== undefined || row.requiresPhoto !== undefined || row.supplies !== undefined || row.extra !== undefined || row.quantity !== undefined || row.unit !== undefined;
}

/**
 * The first exact row makes the list the whole scope, so what the service already included comes with it, on every visit.
 * Without this, adding one monthly task would drop the rest of the service from the proposal and the crew's checklist.
 * A task already on the list, in any wording of its own, is left as the person wrote it.
 */
export function withService(before: readonly ScopeRow[], after: ScopeRow[], included: readonly { label: string; section?: string; requiresPhoto?: boolean }[], newId: () => string): ScopeRow[] {
  if (before.some(isStructured) || !after.some(isStructured)) return after;
  const there = new Set(after.map((row) => row.task.trim().toLowerCase()));
  const service = included.filter((item) => !there.has(item.label.trim().toLowerCase())).map((item): ScopeRow => ({ id: newId(), task: item.label, frequency: "each_visit", recurrence: { kind: "every_visit" }, ...(item.section ? { zone: item.section } : {}), ...(item.requiresPhoto ? { requiresPhoto: true } : {}) }));
  return [...service, ...after];
}

export function recurrenceProblem(recurrence: Recurrence): string | null {
  switch (recurrence.kind) {
    case "every_visit":
      return null;
    case "weekdays":
      return recurrence.days.length && new Set(recurrence.days).size === recurrence.days.length && recurrence.days.every(isWeekday) ? null : "Choose the days it's done.";
    case "first_of_month":
    case "first_of_quarter":
      return isWeekday(recurrence.weekday) ? null : "Choose the day of the week.";
    case "dates":
      return recurrence.dates.length && recurrence.dates.length <= 60 && recurrence.dates.every((date) => dayNumber(date) !== null) ? null : "Add the agreed dates.";
  }
}

export function recurrenceWords(recurrence: Recurrence): string {
  switch (recurrence.kind) {
    case "every_visit":
      return "Every visit";
    case "weekdays":
      return [...recurrence.days].sort((a, b) => a - b).map((day) => DAYS[day]).join(", ").replace(/, ([^,]*)$/, " and $1");
    case "first_of_month":
      return `First ${DAYS[recurrence.weekday]} of each month`;
    case "first_of_quarter":
      return `First ${DAYS[recurrence.weekday]} of each quarter`;
    case "dates":
      return `On agreed dates: ${[...recurrence.dates].sort().join(", ")}`;
  }
}

/** When a row is done, if it says. "Each visit" on an older row is exact; the other older words are not. */
export function recurrenceOf(row: ScopeRow): Recurrence | null {
  if (row.recurrence) return recurrenceProblem(row.recurrence) ? null : row.recurrence;
  return row.frequency === "each_visit" ? { kind: "every_visit" } : null;
}

/** The rows ready to be put on shifts, those still needing a day, and those sold separately. */
export function readScope(rows: readonly ScopeRow[]): { tasks: ScopeTask[]; undated: string[]; extras: string[] } {
  const tasks: ScopeTask[] = [];
  const undated: string[] = [];
  const extras: string[] = [];
  const used = new Set<string>();
  rows.forEach((row, index) => {
    const task = row.task.trim().slice(0, 200);
    if (!task) return;
    if (row.extra) return void extras.push(task);
    const recurrence = recurrenceOf(row);
    if (!recurrence) return void undated.push(task);
    // The id a task keeps through every later version. An older row has none, so it takes its place in the list.
    let id = (row.id ?? `row-${index + 1}`).slice(0, 40);
    while (used.has(id)) id = `${id}-${index + 1}`;
    used.add(id);
    tasks.push({
      id,
      task,
      zone: row.zone?.trim().slice(0, 80) || null,
      recurrence,
      instruction: (row.instruction ?? row.note)?.trim().slice(0, 500) || null,
      minutes: typeof row.minutes === "number" && Number.isFinite(row.minutes) && row.minutes > 0 ? row.minutes : null,
      requiresPhoto: row.requiresPhoto === true,
      supplies: row.supplies ?? null,
      quantity: typeof row.quantity === "number" && Number.isFinite(row.quantity) && row.quantity > 0 ? row.quantity : null,
      unit: row.unit?.trim().slice(0, 40) || null,
    });
  });
  return { tasks, undated, extras };
}

/** The calendar month or quarter a date is in: "2027-03", "2027-Q1". */
export function periodKey(kind: "first_of_month" | "first_of_quarter", date: string): string {
  return kind === "first_of_month" ? date.slice(0, 7) : `${date.slice(0, 4)}-Q${Math.ceil(Number(date.slice(5, 7)) / 3)}`;
}

function periodStart(kind: "first_of_month" | "first_of_quarter", date: string): string {
  if (kind === "first_of_month") return `${date.slice(0, 7)}-01`;
  const month = Math.floor((Number(date.slice(5, 7)) - 1) / 3) * 3 + 1;
  return `${date.slice(0, 4)}-${String(month).padStart(2, "0")}-01`;
}

const weekday = (date: string) => (((dayNumber(date)! + 4) % 7) + 7) % 7;

export type DueTask = { task: ScopeTask; /** Set for a task owed once a month or quarter. */ period: string | null };

/**
 * The tasks owed on one scheduled date. `schedule` is the cadence that date came from and the first date it applies to,
 * so the first Friday is the first Friday the crew is scheduled, not the first on the calendar.
 */
export function dueOn(tasks: readonly ScopeTask[], date: string, schedule: { cadence: Cadence; from: string }): DueTask[] {
  const day = weekday(date);
  const out: DueTask[] = [];
  for (const task of tasks) {
    const r = task.recurrence;
    if (r.kind === "every_visit" || (r.kind === "weekdays" && r.days.includes(day)) || (r.kind === "dates" && r.dates.includes(date))) out.push({ task, period: null });
    else if ((r.kind === "first_of_month" || r.kind === "first_of_quarter") && r.weekday === day) {
      const start = periodStart(r.kind, date);
      const before = dayString(dayNumber(date)! - 1);
      const earlier = start > before ? [] : cadenceDates(schedule.cadence, schedule.from, start, before, 100);
      if (!earlier.some((other) => weekday(other) === r.weekday)) out.push({ task, period: periodKey(r.kind, date) });
    }
  }
  return out;
}

/** Tasks whose day the crew never comes, so they would silently never be done. */
export function neverDue(tasks: readonly ScopeTask[], cadence: Cadence): string[] {
  if (cadence.kind === "monthly" || cadence.kind === "twice_monthly") return [];
  const comes = new Set(cadence.kind === "weekly" ? cadence.weekdays : [cadence.weekday]);
  return tasks
    .filter(({ recurrence: r }) => (r.kind === "weekdays" && r.days.some((day) => !comes.has(day))) || ((r.kind === "first_of_month" || r.kind === "first_of_quarter") && !comes.has(r.weekday)) || (r.kind === "dates" && r.dates.some((date) => !comes.has(weekday(date)))))
    .map((task) => task.task);
}

const FILLER = new Set(["and", "the", "for", "with", "all", "any", "from", "not", "our", "your"]);
/** The words that matter, cut short so "extraction" meets "extract" and "windows" meets "window". */
const roots = (words: string) => [...new Set((words.toLowerCase().match(/[a-z]{3,}/g) ?? []).filter((word) => !FILLER.has(word)).map((word) => word.slice(0, 5)))];

/**
 * The service's standard "not included" list, without what this scope does include. A service that never extracts carpet
 * says so on every proposal; a client whose scope has "Extract carpet" must not read that it is left out.
 */
export function stillExcluded(excluded: readonly string[], tasks: readonly string[]): string[] {
  const included = tasks.map((task) => new Set(roots(task)));
  return excluded.filter((item) => {
    const words = roots(item);
    return !words.length || !included.some((task) => words.every((word) => task.has(word)));
  });
}

/** A contract visit in words the crew reads: what the service is, that day's own tasks, and what isn't part of it. */
export function visitWords(spec: { name: string; summary: string; excluded: readonly string[] }, items: readonly { section?: string; label: string }[]): string {
  const excluded = stillExcluded(spec.excluded, items.map((item) => item.label));
  return `${spec.summary || spec.name}${items.map((item) => `\n- ${item.section ? `${item.section}: ` : ""}${item.label}`).join("")}${excluded.length ? `\nNot included: ${excluded.join("; ")}.` : ""}`.slice(0, 2000);
}
