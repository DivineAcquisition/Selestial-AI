/**
 * Sales follow-up sequences, as the owner edits them. The stored shape is unchanged: each sequence is a list
 * of whole hours (convex/lib/sales/settings.ts). Each reminder is planned when the message before it is sent
 * (convex/lib/sales/actions.ts → planFollowUp), so each number is a wait after the previous message.
 * The server refuses a list with more than 4 reminders, a value outside 1 hour to 60 days, or a wait that is
 * not longer than the one before. `sequenceProblem` says the same thing first, so a save never surprises.
 */
export const MAX_REMINDERS = 4;
export const MAX_HOURS = 24 * 60;

/** One-tap waits, in hours. */
export const WAIT_PRESETS: readonly { hours: number; label: string }[] = [
  { hours: 4, label: "4 hours" },
  { hours: 24, label: "1 day" },
  { hours: 48, label: "2 days" },
  { hours: 72, label: "3 days" },
  { hours: 120, label: "5 days" },
  { hours: 168, label: "1 week" },
];

export function sequenceProblem(hours: readonly number[]): string | null {
  if (hours.length > MAX_REMINDERS) return `At most ${MAX_REMINDERS} reminders.`;
  let last = 0;
  for (const [index, value] of hours.entries()) {
    if (!Number.isInteger(value) || value < 1 || value > MAX_HOURS) return `Reminder ${index + 1}: choose a wait from 1 hour to 60 days.`;
    if (value <= last) return `Reminder ${index + 1} must wait longer than reminder ${index}.`;
    last = value;
  }
  return null;
}

/** A sensible next reminder: longer than the last wait, within the limit. Null when the sequence is full. */
export function nextReminder(hours: readonly number[]): number | null {
  if (hours.length >= MAX_REMINDERS) return null;
  const last = hours.at(-1);
  if (last === undefined) return 48;
  if (last >= MAX_HOURS) return null;
  return Math.min(MAX_HOURS, Math.max(last + 24, last * 2));
}

/** Hours since the first message at which each reminder would go, before quiet hours move it. */
export function cumulative(hours: readonly number[]): number[] {
  let total = 0;
  return hours.map((value) => (total += value));
}

/** Days and hours in words: "2 days", "1 day 6 hours", "5 hours". */
export function waitWords(hours: number): string {
  if (hours < 24) return `${hours} ${hours === 1 ? "hour" : "hours"}`;
  const days = Math.floor(hours / 24);
  const rest = hours % 24;
  return `${days} ${days === 1 ? "day" : "days"}${rest ? ` ${rest} ${rest === 1 ? "hour" : "hours"}` : ""}`;
}

/** A wait typed as a number and a unit, back to whole hours. */
export function toHours(amount: number, unit: "hours" | "days"): number {
  return Math.round(unit === "days" ? amount * 24 : amount);
}
