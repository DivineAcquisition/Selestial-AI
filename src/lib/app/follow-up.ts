/**
 * A follow-up sequence as an owner reads it: "Reminder 1 · 2 days after the quote", "Reminder 2 · 5 days after
 * reminder 1".
 *
 * How the server times it (convex/lib/sales/actions.ts, agentFollowUps.ts `planFollowUp`): reminder 1 is planned
 * when the first message is sent, reminder N when reminder N-1 is sent, each at "now + hours[N-1]". So each number is
 * a wait after the message before it, not a time since the start. The server also requires each number to be larger
 * than the one before (convex/lib/sales/settings.ts `hours`), from 1 hour to 60 days, at most four reminders, and it
 * moves a reminder that would land in quiet hours to when they end. These helpers say exactly that and nothing more.
 *
 * Pure and dependency-free.
 */

export const FOLLOW_UP_LIMITS = { reminders: 4, minHours: 1, maxHours: 24 * 60 } as const;

export type WaitUnit = "hours" | "days";
export type Wait = { amount: number; unit: WaitUnit };

/** Whole days when the hours divide evenly, otherwise hours. */
export function waitOf(hours: number): Wait {
  return hours >= 24 && hours % 24 === 0 ? { amount: hours / 24, unit: "days" } : { amount: hours, unit: "hours" };
}

export function hoursOf(wait: Wait): number {
  return Math.round(wait.unit === "days" ? wait.amount * 24 : wait.amount);
}

/** "2 days", "1 day", "36 hours", "1 hour". */
export function waitWords(hours: number): string {
  const { amount, unit } = waitOf(hours);
  if (unit === "days") return `${amount} ${amount === 1 ? "day" : "days"}`;
  return `${amount} ${amount === 1 ? "hour" : "hours"}`;
}

/**
 * The earliest each reminder can go, counted from the first message, if every message before it went out on time.
 * Approvals, quiet hours and the customer replying can only make it later or stop it.
 */
export function earliestOffsets(hours: readonly number[]): number[] {
  let total = 0;
  return hours.map((value) => (total += value));
}

/** "about day 3", "after about 18 hours". For a short hint beside each step. */
export function offsetWords(totalHours: number): string {
  if (totalHours < 24) return `about ${totalHours} ${totalHours === 1 ? "hour" : "hours"} in`;
  const days = Math.round((totalHours / 24) * 10) / 10;
  return `about day ${Number.isInteger(days) ? days : days.toFixed(1)}`;
}

/** Problems with one sequence, keyed by reminder index, in the owner's words. Matches the server's checks. */
export function sequenceProblems(hours: readonly number[]): Map<number, string> {
  const problems = new Map<number, string>();
  hours.forEach((value, index) => {
    if (!Number.isInteger(value) || value < FOLLOW_UP_LIMITS.minHours || value > FOLLOW_UP_LIMITS.maxHours) problems.set(index, "Choose from 1 hour to 60 days.");
    else if (index > 0 && value <= hours[index - 1]) problems.set(index, `Make this wait longer than the one before (${waitWords(hours[index - 1])}). Sales needs each wait to be longer than the last.`);
  });
  return problems;
}

/** The wait a newly added reminder starts with: longer than the last, inside the limits. */
export function nextReminderHours(hours: readonly number[]): number {
  const last = hours.at(-1);
  if (last === undefined) return 24;
  return Math.min(FOLLOW_UP_LIMITS.maxHours, Math.max(last + 24, last * 2 - (last * 2) % 24));
}

/** One line for a whole sequence: "2 reminders: after 2 days, then 5 days later", or "No reminders". */
export function sequenceWords(hours: readonly number[]): string {
  if (hours.length === 0) return "No reminders";
  const parts = hours.map((value, index) => (index === 0 ? `after ${waitWords(value)}` : `${waitWords(value)} later`));
  const joined = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")}, then ${parts.at(-1)}`;
  return `${hours.length} ${hours.length === 1 ? "reminder" : "reminders"}: ${joined}`;
}
