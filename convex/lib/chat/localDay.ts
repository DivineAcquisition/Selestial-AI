import { userError } from "../errors";
import { startOfDate } from "../time";

/**
 * "2027-03-02" on the company's clock, as the instant that day begins. Kept in its own module so a tool
 * set can use it without importing the tool registry (convex/lib/chat/tools.ts), which imports every tool
 * set: a value imported back from the registry makes the load order matter.
 */
export function localDay(date: string, timezone: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) throw userError(`"${date}" is not a date written as YYYY-MM-DD.`);
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  // A day that does not exist ("2027-04-31") is refused, never rolled over into the next month (platform review P4-085).
  const back = new Date(Date.UTC(y, m - 1, d, 12));
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== m - 1 || back.getUTCDate() !== d) throw userError(`"${date}" is not a date.`);
  return startOfDate(date, timezone);
}
