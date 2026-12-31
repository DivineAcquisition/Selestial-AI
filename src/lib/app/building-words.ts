/**
 * What the Buildings pages say about a shift, read from its own records (convex/lib/commercial/shiftStory.ts): one short line, the
 * step it is at, and whose turn it is. An offer is never called cover, and a next step is only named when it will happen.
 */
import type { FunctionReturnType } from "convex/server";

import type { api } from "../../../convex/_generated/api";
import { dayWord, midway, plural, timeOf } from "./client-words";

export type Board = Extract<FunctionReturnType<typeof api.commercialFacilities.board>, { allowed: true }>;
export type BoardRow = Board["rows"][number];
export type WeekShift = BoardRow["week"][number];
export type Story = NonNullable<FunctionReturnType<typeof api.commercialFacilities.work>>;
export type Found = NonNullable<FunctionReturnType<typeof api.commercialFacilities.replacements>>;
export { plural };
export type ShiftState = Story["state"];

export const firstName = (name: string) => name.trim().split(/\s+/)[0]!;
export const and = (names: readonly string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
/** "Omar and Nia", "Omar, Nia and 2 others". */
export const few = (names: readonly string[]) => (names.length > 3 ? `${names.slice(0, 2).join(", ")} and ${names.length - 2} others` : and(names));
/** "11 AM", "6:30 PM". */
export const clock = (at: number, timezone: string) => timeOf(at, timezone).replace(":00", "");
/** "6 to 8 PM", "9 PM to 12 AM". */
export function hours(shift: { startsAt: number; endsAt: number }, timezone: string): string {
  const [from, to] = [clock(shift.startsAt, timezone), clock(shift.endsAt, timezone)];
  return from.slice(-2) === to.slice(-2) ? `${from.slice(0, -3)} to ${to}` : `${from} to ${to}`;
}
const evening = (at: number, timezone: string) => Number(new Intl.DateTimeFormat("en-US", { timeZone: timezone, hour: "numeric", hourCycle: "h23" }).format(new Date(at))) >= 17;
/** "tonight", "tomorrow", "Wednesday", "Dec 23". */
export function night(at: number, now: number, timezone: string): string {
  const day = dayWord(at, now, timezone);
  return day === "today" && evening(at, timezone) ? "tonight" : day;
}
export const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
/** "Tonight, 6 to 8 PM". */
export const nightAndHours = (shift: { startsAt: number; endsAt: number }, now: number, timezone: string) => `${upper(night(shift.startsAt, now, timezone))}, ${hours(shift, timezone)}`;

/** The states a person has to act on. */
export const needsPerson = (state: ShiftState) => state === "needs_yes" || state === "yours";
/** The order buildings and shifts are shown in: what needs a person, what is moving, what is settled. */
const RANK: Record<ShiftState, number> = { yours: 0, needs_yes: 0, under_way: 1, waiting: 2, looking: 3, covered: 4, later: 5, done: 6 };
export const rankOf = (state: ShiftState) => RANK[state];

type InWeek = { row: BoardRow; shift: WeekShift };
/** This week's shifts that need a person, soonest first. */
export const waitingForYou = (rows: readonly BoardRow[], days: readonly string[]): InWeek[] => rows.flatMap((row) => row.week.filter((shift) => days.includes(shift.date) && needsPerson(shift.state)).map((shift) => ({ row, shift }))).sort((a, b) => a.shift.startsAt - b.shift.startsAt);

const askedIn = (week: readonly WeekShift[]) => [...new Set(week.filter((shift) => shift.state === "waiting").flatMap((shift) => shift.people.filter((person) => person.stage === "offered").map((person) => firstName(person.name))))];

/** The page's one answer about the whole week. */
export function boardSays(rows: readonly BoardRow[], days: readonly string[]): string {
  const week = rows.flatMap((row) => row.week.filter((shift) => days.includes(shift.date)));
  const count = (state: ShiftState) => week.filter((shift) => shift.state === state).length;
  const [yes, yours] = [count("needs_yes"), count("yours")];
  if (yes && !yours) return yes === 1 ? "Dispatch needs one yes." : `${yes} need your yes.`;
  if (yes || yours) return yes + yours === 1 ? "One shift needs you." : `${yes + yours} shifts need you.`;
  if (count("looking")) return count("looking") === 1 ? "Dispatch is filling one shift." : `Dispatch is filling ${count("looking")} shifts.`;
  const asked = askedIn(week);
  if (asked.length) return asked.length < 3 ? `Dispatch is waiting on ${and(asked)}.` : `Dispatch is waiting on ${asked.length} answers.`;
  if (!week.length) return "No shifts this week.";
  return week.some((shift) => shift.state === "later") ? "Every shift asked for is covered." : "Every shift is covered.";
}

export type RowLine = { say: string; need: boolean; /** Dispatch has something in hand here. */ working: boolean };
/** One building in the list: the most pressing thing about its week. `alone`: it is the only one that needs a person. */
export function rowSays(row: BoardRow, days: readonly string[], now: number, { alone, mayDecide }: { alone: boolean; mayDecide: boolean }): RowLine {
  const week = row.week.filter((shift) => days.includes(shift.date));
  const first = [...week].sort((a, b) => rankOf(a.state) - rankOf(b.state) || a.startsAt - b.startsAt)[0];
  if (!first) return { say: row.planned ? "Not started yet" : "No shifts this week", need: false, working: false };
  const when = night(first.startsAt, now, row.timezone);
  if (first.state === "yours") return { say: `${upper(when)} needs someone`, need: true, working: false };
  if (first.state === "needs_yes") {
    const pick = first.picks[0]!.name;
    return { say: !mayDecide ? "Needs a yes" : alone || !pick ? "Needs your yes" : `${firstName(pick)} for ${when}`, need: true, working: true };
  }
  if (first.state === "waiting") return { say: `Asked ${few(askedIn(week))}, waiting`, need: false, working: true };
  if (first.state === "looking") return { say: `Dispatch is filling ${when}`, need: false, working: true };
  if (first.state === "under_way") return { say: "The crew is in", need: false, working: true };
  if (week.some((shift) => shift.state === "later")) return { say: first.state === "later" ? "Not asked for yet" : "Covered so far", need: false, working: false };
  return { say: week.length === 1 ? "Covered" : "All covered", need: false, working: false };
}

/** Whose yes it is, for a person who can't give it. */
export const THEIR_YES = "An Owner or Manager says yes. You’ll see it change here.";

export type Line = { title: string; /** The small words beside the agent's name. */ state?: string; tone: "you" | "wait" | "clear" };
/** Where one shift is, as its headline. */
export function shiftSays(story: Pick<Story, "state" | "picks" | "asked" | "out" | "next" | "startsAt" | "endsAt" | "opensAt" | "tonight" | "timezone">, now: number, mayDecide: boolean): Line {
  const zone = story.timezone;
  const when = night(story.startsAt, now, zone);
  const full = `${when}, ${hours(story, zone)}`;
  switch (story.state) {
    case "needs_yes": {
      const pick = story.picks[0]!;
      const state = mayDecide ? "Needs your yes" : "With an Owner or Manager";
      return { title: pick.name ? `${firstName(pick.name)} can take ${full}` : `Dispatch has a question about ${when}`, state, tone: mayDecide ? "you" : "wait" };
    }
    case "yours": {
      const no = story.asked.some((row) => row.state === "no" || row.state === "no_answer");
      return { title: no ? "It’s yours to decide" : `${upper(full)} needs someone`, state: mayDecide ? "Needs you" : "With an Owner or Manager", tone: mayDecide ? "you" : "wait" };
    }
    case "waiting": {
      const until = Math.min(...story.asked.filter((row) => row.state === "waiting").map((row) => row.until));
      return { title: upper(full), state: Number.isFinite(until) ? `Until ${clock(until, zone)}` : "Waiting", tone: "wait" };
    }
    case "looking":
      return { title: upper(full), state: "Looking for someone", tone: "wait" };
    case "later":
      return { title: upper(full), state: story.opensAt ? `Starts ${night(story.opensAt, now, zone)}` : "Later", tone: "clear" };
    case "under_way":
      return { title: upper(full), state: "Under way", tone: "wait" };
    case "done":
      return { title: `${upper(when)} is finished`, state: "Done", tone: "clear" };
    case "covered":
      // While a drop is news it is said as put right. Otherwise nothing is left to do, and what happens by itself is drawn under it.
      if (story.out.length) return { title: `${upper(when)} is covered`, state: "Done", tone: "clear" };
      return { title: story.next.remindsAt || story.next.quality ? `${upper(when)} runs by itself` : `${upper(when)} is covered`, tone: "clear" };
  }
}

/** One building's headline. */
export function buildingSays(story: Pick<Story, "state" | "picks" | "asked" | "startsAt" | "endsAt" | "opensAt" | "tonight" | "timezone" | "out"> | null, now: number, needing: number): string {
  if (!story) return "Nothing booked here.";
  const when = night(story.startsAt, now, story.timezone);
  if (needing > 1) return `${needing} shifts need you.`;
  switch (story.state) {
    case "needs_yes":
      return "Dispatch needs one yes.";
    case "yours":
      return story.asked.some((row) => row.state === "no" || row.state === "no_answer") ? `Nobody can take ${when}.` : `${upper(when)} needs someone.`;
    case "waiting": {
      const names = story.asked.filter((row) => row.state === "waiting").map((row) => firstName(row.name));
      return `Waiting on ${few(names)}.`;
    }
    case "looking":
      return `Dispatch is filling ${when}.`;
    case "under_way": {
      const names = story.tonight.arrived.map((row) => firstName(row.name));
      return names.length ? `${few(names)} ${names.length === 1 ? "is" : "are"} in.` : "The crew is on it.";
    }
    case "done":
      return `${upper(when)} is finished.`;
    case "later":
      return "Nothing needs you here.";
    case "covered": {
      const last = [...story.asked].reverse().find((row) => row.state === "yes");
      return story.out.length && last ? `${firstName(last.name)} said yes.` : "Nothing needs you here.";
    }
  }
}

/** Why Dispatch suggests someone, each in two or three words. */
export function why(row: Found["candidates"][number]): string[] {
  const words = row.reasons.map((reason) => {
    if (/regular crew/.test(reason)) return "Regular here";
    if (/a backup for/.test(reason)) return "Backup here";
    if (/is free then/.test(reason)) return "Free then";
    if (/has the skills/.test(reason)) return "Has the skills";
    const before = /has taken (\d+) visits? for this customer/.exec(reason);
    if (before) return `${plural(Number(before[1]), "visit")} for them before`;
    if (/no other visits that day/.test(reason)) return "Nothing else that day";
    const others = /has (\d+) other visits? that day/.exec(reason);
    if (others) return `${plural(Number(others[1]), "other visit")} that day`;
    return upper(reason.replace(/^(is|has) /, ""));
  });
  // Where they work comes last: it is true of everyone who could be asked.
  return [...new Set(words)].sort((a, b) => Number(/^Works in/.test(a)) - Number(/^Works in/.test(b)));
}
/** The first two of those as one line: "Backup here, free then". */
export const whyLine = (row: Found["candidates"][number]): string => why(row).slice(0, 2).map((words, i) => (i ? midway(words) : words)).join(", ");

/** Why a cleaner can't go, said of them: "Needs floor care", "Can't come". */
export function whyNot(reason: string): string {
  const skill = /does not have a skill the job needs: (.+)/.exec(reason);
  if (skill) return `Needs ${skill[1]}`;
  if (/cannot attend/.test(reason)) return "Said they can’t come";
  if (/has not said they can work/.test(reason)) return "Doesn’t work then";
  return upper(reason);
}
