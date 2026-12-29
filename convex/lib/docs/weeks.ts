/**
 * Notes gathered by the week they shipped in, for the weekly updates page (docs/releases/00-runbook.md, "The updates
 * page"). A week runs Monday to Sunday and is named by its Monday, so its address never changes. Pure, and by calendar day
 * alone: a note's date is already the day it shipped, so no clock or time zone is involved.
 */
import type { ChangelogEntry } from "./changelog";
import { CATEGORY_LABEL, isCalendarDate, newestFirst } from "./releaseNotes";

const DAY = 86_400_000;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const at = (day: string) => Date.parse(`${day}T00:00:00Z`);
const day = (time: number) => new Date(time).toISOString().slice(0, 10);

/** The Monday of the week this day is in. */
export function weekOf(date: string): string {
  const time = at(date);
  return day(time - ((new Date(time).getUTCDay() + 6) % 7) * DAY);
}

export const isWeek = (value: string): boolean => isCalendarDate(value) && weekOf(value) === value;

/** "December 28, 2026 – January 3, 2027", "December 7–13, 2026". */
export function weekWords(week: string): string {
  const [from, to] = [new Date(at(week)), new Date(at(week) + 6 * DAY)];
  const [first, last] = [`${MONTHS[from.getUTCMonth()]} ${from.getUTCDate()}`, `${MONTHS[to.getUTCMonth()]} ${to.getUTCDate()}`];
  if (from.getUTCFullYear() !== to.getUTCFullYear()) return `${first}, ${from.getUTCFullYear()} – ${last}, ${to.getUTCFullYear()}`;
  return from.getUTCMonth() === to.getUTCMonth() ? `${first}–${to.getUTCDate()}, ${to.getUTCFullYear()}` : `${first} – ${last}, ${to.getUTCFullYear()}`;
}

export type Week = { week: string; words: string; entries: ChangelogEntry[] };

/** What someone has to do comes first, then what is new, better and fixed. Notes of one kind stay newest first. */
const KINDS = ["action_required", "new", "improved", "fixed"] as const;
const rank = (entry: ChangelogEntry) => (entry.category ? KINDS.indexOf(entry.category) : KINDS.length);

/** Every week with a note for people using Selestial, newest first. A week with nothing in it isn't shown. Developer notes stay on the changelog. */
export function weeksOf(entries: readonly ChangelogEntry[]): Week[] {
  const weeks = new Map<string, ChangelogEntry[]>();
  for (const entry of newestFirst(entries)) if (entry.audience === "product") weeks.set(weekOf(entry.date), [...(weeks.get(weekOf(entry.date)) ?? []), entry]);
  return [...weeks].map(([week, list]) => ({ week, words: weekWords(week), entries: list.map((entry, i) => ({ entry, i })).sort((a, b) => rank(a.entry) - rank(b.entry) || a.i - b.i).map((row) => row.entry) }));
}

/** "1 action required, 1 new, 3 improved", or how many updates when none says its kind. */
export function weekSummary(week: Pick<Week, "entries">): string {
  const counts = KINDS.map((kind) => ({ kind, count: week.entries.filter((entry) => entry.category === kind).length })).filter((row) => row.count);
  if (counts.reduce((sum, row) => sum + row.count, 0) < week.entries.length) return week.entries.length === 1 ? "1 update" : `${week.entries.length} updates`;
  return counts.map((row) => `${row.count} ${CATEGORY_LABEL[row.kind].toLowerCase()}`).join(", ");
}

/** Where a note is on the updates page: its week, at the note. */
export const updateHref = (entry: Pick<ChangelogEntry, "id" | "date">) => `/updates/${weekOf(entry.date)}#${entry.id}`;
