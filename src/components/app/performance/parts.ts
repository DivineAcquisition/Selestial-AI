/**
 * How a whole on the Performance page divides, from the counts the server already returns. Every set of parts adds up to
 * the total it is drawn against; a count that can't be placed is left out of the bar rather than guessed at.
 */
import { count, hoursOf } from "./format";
import type { Part } from "./split-bar";
import type { CapacityData } from "./types";

type Cohort = { eligible: number; booked: number; stillBooked: number; cancelled: number; open: number };

/** What became of the inquiries received in the period. "Closed" is what is neither booked nor still open. */
export function inquiryParts(c: Cohort): Part[] {
  return [
    { key: "booked", label: "Booked", value: c.booked - c.cancelled, tone: "done" },
    { key: "cancelled", label: "Booked, since cancelled", value: c.cancelled, tone: "partly" },
    { key: "open", label: "Still open", value: c.open, tone: "open" },
    { key: "closed", label: "Closed without a booking", value: Math.max(0, c.eligible - c.booked - c.open), tone: "ended" },
  ];
}

/** Where the clients active on the first day stood at the end. */
export function clientParts(d: { cohort: number; retained: number; paused: number; ended: number }, ended?: string): Part[] {
  const rest = d.cohort - d.retained - d.paused - d.ended;
  return [
    { key: "active", label: "Still active", value: d.retained, tone: "done" },
    { key: "paused", label: "Paused", value: d.paused, tone: "partly" },
    { key: "ended", label: "Ended", value: d.ended, tone: "ended", detail: ended },
    ...(rest > 0 ? [{ key: "unknown", label: "End date not recorded", value: rest, tone: "unknown" as const }] : []),
  ];
}

export function outcomeParts(w: { verified: number; associated: number; notAchieved: number; open: number }): Part[] {
  return [
    { key: "verified", label: "Verified", value: w.verified, tone: "done" },
    { key: "associated", label: "Associated", value: w.associated, tone: "partly" },
    { key: "open", label: "Still open", value: w.open, tone: "open" },
    { key: "notAchieved", label: "Not achieved", value: w.notAchieved, tone: "ended" },
  ];
}

export type Week = { available: number; assigned: number; open: number; required: number; short: number; days: number; words: string };

/** The whole week in one line. A week with hours to spare can still have short days, so those are counted apart. */
export function weekOf(days: CapacityData["days"]): Week {
  const sum = (pick: (day: CapacityData["days"][number]) => number) => days.reduce((all, day) => all + pick(day), 0);
  const available = sum((d) => d.availableMinutes);
  const assigned = sum((d) => d.committedMinutes);
  const open = sum((d) => d.openMinutes);
  const required = assigned + open;
  const shortDays = days.filter((d) => d.committedMinutes + d.openMinutes > d.availableMinutes);
  const short = shortDays.reduce((all, d) => all + (d.committedMinutes + d.openMinutes - d.availableMinutes), 0);
  const words = shortDays.length ? `Short ${hoursOf(short)} on ${count(shortDays.length)} ${shortDays.length === 1 ? "day" : "days"}` : available === 0 ? "No hours are on file" : `${hoursOf(available - required)} to spare`;
  return { available, assigned, open, required, short, days: shortDays.length, words };
}
