/**
 * What the Dispatch Board and the Schedule say, worked out from the records and nothing else: whose move a visit is, who is in
 * two places at once, how much of a cleaner's day is taken, and which day of the week is short. No screen in here.
 */
import type { FunctionReturnType } from "convex/server";

import type { api } from "../../../convex/_generated/api";
import { addLocalDays, clock, until } from "./format";

export type Visit = FunctionReturnType<typeof api.dispatchViews.board>["jobs"][number];
type Schedule = FunctionReturnType<typeof api.dispatchViews.schedule>;
export type Cleaner = Schedule["cleaners"][number];
export type Commitment = Cleaner["commitments"][number];

const MINUTE = 60_000;
const DAY_MINUTES = 1440;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const first = (name: string) => name.split(" ")[0];
const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
/** "Ana", "Ana and Jo", "Ana, Jo and 2 more". */
export function namesOf(names: readonly string[]): string {
  const short = names.map(first);
  if (short.length <= 2) return short.join(" and ");
  return `${short.slice(0, 2).join(", ")} and ${short.length === 3 ? short[2] : `${short.length - 2} more`}`;
}

/** "3:00 to 6:00 PM", or both halves of the day when it crosses noon. */
export function spanWords(startsAt: number, endsAt: number, timezone: string): string {
  const [start, end] = [clock(startsAt, timezone), clock(endsAt, timezone)];
  return `${start.slice(-2) === end.slice(-2) ? start.slice(0, -3) : start} to ${end}`;
}

// ── The Dispatch Board: whose move it is ─────────────────────────────────────────────────────────

export type Move = "yours" | "nobody" | "asking" | "covered" | "finished";
export type Standing = { move: Move; say: string; /** Something went wrong, or can't happen as it stands. */ bad?: boolean; /** What the press on it is called. */ press?: string };

const isOver = (row: Visit) => row.status === "cancelled" || row.group === "closed";

/** Who said yes to two visits that run at the same time, on the later of the two. An offer nobody answered is not a clash. */
export function clashesIn(rows: readonly Visit[], timezone: string): Map<string, string> {
  const byCleaner = new Map<string, { row: Visit; name: string }[]>();
  for (const row of rows) if (!isOver(row) && row.group !== "awaiting_completion_review") for (const member of row.crew) byCleaner.set(member.cleanerId, [...(byCleaner.get(member.cleanerId) ?? []), { row, name: member.name }]);
  const out = new Map<string, string>();
  for (const mine of byCleaner.values()) {
    mine.sort((a, b) => a.row.startsAt - b.row.startsAt);
    // The one that keeps them longest so far, so a short visit inside a long one doesn't hide the next clash.
    let longest = mine[0];
    for (const next of mine.slice(1)) {
      if (next.row.startsAt < longest.row.endsAt && !out.has(next.row.jobId)) out.set(next.row.jobId, `${first(next.name)} is at ${longest.row.customer ?? "another visit"} until ${clock(longest.row.endsAt, timezone)}`);
      if (next.row.endsAt > longest.row.endsAt) longest = next;
    }
  }
  return out;
}

const DIDNT_ARRIVE = ["failed", "not_sent", "unconfirmed"];

/** Whose move a visit is, and why, in as few words as say it. */
export function standingOf(row: Visit, clash: string | undefined, timezone: string): Standing {
  if (isOver(row)) return { move: "finished", say: row.status === "cancelled" ? "Cancelled" : "Finished" };
  if (row.group === "awaiting_completion_review") return { move: "yours", say: "Done. Look it over", press: "Review" };
  if (row.group === "awaiting_approval") return { move: "yours", say: "Needs your yes", press: "Decide" };
  if (clash) return { move: "yours", say: clash, bad: true, press: "Move one" };
  if (row.openPlaces > 0 && row.status === "scheduled") {
    if (row.task?.withPerson) return { move: "yours", say: "Someone here has this one", press: "See it" };
    if (row.offers.length === 0) return { move: "nobody", say: "Nobody asked yet", press: "Find someone" };
    const lost = row.offers.filter((offer) => !offer.text || DIDNT_ARRIVE.includes(offer.text.status));
    if (lost.length) return { move: "asking", say: `${namesOf(lost.map((offer) => offer.name))} may not have the text`, bad: true, press: "See it" };
    return { move: "asking", say: `${namesOf(row.offers.map((offer) => offer.name))}, until ${clock(Math.min(...row.offers.map((offer) => offer.respondBy)), timezone)}` };
  }
  const late = row.crew.filter((member) => member.late && member.checkedInAt === null);
  if (late.length) return { move: "covered", say: `${namesOf(late.map((member) => member.name))} ${late.length === 1 ? "is" : "are"} running late`, bad: true };
  const there = row.crew.filter((member) => member.checkedInAt !== null && member.completion === null);
  if (row.status === "in_progress") return { move: "covered", say: there.length ? `${namesOf(there.map((member) => member.name))} ${there.length === 1 ? "is" : "are"} there now` : "Under way" };
  return { move: "covered", say: namesOf(row.crew.map((member) => member.name)) || "Covered" };
}

/** What else can't wait on a visit, each its own few words. */
export function flagsOf(row: Visit, now: number, timezone: string): { say: string; bad: boolean }[] {
  if (isOver(row)) return [];
  const out: { say: string; bad: boolean }[] = [];
  if (row.hardDeadlineAt !== null && row.hardDeadlineAt < row.endsAt) out.push({ say: `Must be done by ${clock(row.hardDeadlineAt, timezone)}`, bad: true });
  if (row.status === "scheduled" && row.openPlaces > 0 && now) {
    const left = until(row.startsAt, now);
    if (left.late) out.push({ say: "Should have started", bad: true });
    else if (left.soon) out.push({ say: `Starts ${left.text}`, bad: false });
  }
  if (row.requiredCrew > 1 && row.acceptedCrew > 0 && !row.hasLead) out.push({ say: "Nobody leads it yet", bad: false });
  return out;
}

/** What to press first: a decision or a clash, then a visit someone holds, then a finished one to look over. Earliest first. */
export function yourMoveOrder(a: Visit, b: Visit): number {
  const rank = (row: Visit) => (row.group === "awaiting_completion_review" ? 1 : 0);
  return rank(a) - rank(b) || a.startsAt - b.startsAt;
}

/** The board's answer: how many need the reader, or else how many places are left to fill. */
export function boardTitle(rows: readonly Visit[], yours: number, when: string): string {
  if (yours) return `${yours.toLocaleString("en-US")} ${yours === 1 ? "needs" : "need"} you.`;
  const live = rows.filter((row) => !isOver(row));
  const places = live.reduce((sum, row) => sum + (row.status === "scheduled" ? row.openPlaces : 0), 0);
  if (places) return `${count(places, "place")} to fill ${when}.`;
  return live.length ? `Everyone’s covered ${when}.` : rows.length ? `Nothing left to do ${when}.` : `Nothing booked ${when}.`;
}

// ── The Schedule: how full a day is ──────────────────────────────────────────────────────────────

/** Minutes from midnight on the company's clock, read from the clock so a clock-change day is still right. */
export function minuteOf(at: number, timezone: string): number {
  // Making a formatter is the slow part, and a week of a big team reads the clock thousands of times, so one is kept.
  if (reader?.timezone !== timezone) reader = { timezone, format: new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }) };
  const [hours, minutes] = reader.format.format(at).split(":").map(Number);
  return hours * 60 + minutes;
}
let reader: { timezone: string; format: Intl.DateTimeFormat } | null = null;
export function weekdayOf(at: number, timezone: string): number {
  return WEEKDAYS.indexOf(new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "short" }).format(new Date(at)));
}
export const weekdayName = (at: number, timezone: string) => new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "long" }).format(new Date(at));

export type Problem = { kind: "clash" | "asked" | "tight" | "outside" | "off"; words: string };
export type Day = { from: number; to: number; /** Sunday is 0. */ weekday: number };
/** The days a range covers, on the company's clock. */
export function daysOf(from: number, length: number, timezone: string): Day[] {
  return Array.from({ length }, (_, index) => {
    const start = addLocalDays(from, index, timezone);
    return { from: start, to: addLocalDays(from, index + 1, timezone), weekday: weekdayOf(start, timezone) };
  });
}

/**
 * What is wrong with a cleaner's day, from the record: two visits at once, two they were asked for at once, two closer together than
 * the time the company keeps between visits, or one outside the hours or inside the time off they gave.
 * The time between visits is the company's setting. It is not a measured drive. Someone who gave no hours at all is not
 * outside them: nothing is known, and the screen says so.
 */
export function problemsFor(cleaner: Cleaner, day: Day, buffer: number, timezone: string): Map<string, Problem[]> {
  const out = new Map<string, Problem[]>();
  const add = (id: string, problem: Problem) => out.set(id, [...(out.get(id) ?? []), problem]);
  const mine = commitmentsOn(cleaner, day);
  const windows = cleaner.windows.filter((row) => row.weekday === day.weekday);
  for (const [index, row] of mine.entries()) {
    const next = mine[index + 1];
    if (next) {
      if (next.startsAt < row.endsAt) {
        // An offer nobody answered is not a yes, so two visits clash only once both were accepted.
        const problem: Problem = row.kind === "accepted" && next.kind === "accepted" ? { kind: "clash", words: "Overlaps another visit" } : { kind: "asked", words: "Asked for two at once" };
        add(row.assignmentId, problem);
        add(next.assignmentId, problem);
      } else if (next.startsAt - row.endsAt < buffer * MINUTE) {
        add(next.assignmentId, { kind: "tight", words: `${Math.round((next.startsAt - row.endsAt) / MINUTE)} minutes after the one before. You keep ${buffer}.` });
      }
    }
    const [start, end] = [minuteOf(row.startsAt, timezone), minuteOf(row.endsAt, timezone)];
    if (cleaner.windows.length > 0 && !windows.some((window) => window.startMinute <= start && end <= window.endMinute)) add(row.assignmentId, { kind: "outside", words: windows.length === 0 ? "They don’t work this day" : "Outside the hours they gave" });
    if (cleaner.timeOff.some((off) => off.startsAt < row.endsAt && off.endsAt > row.startsAt)) add(row.assignmentId, { kind: "off", words: "During their time off" });
  }
  return out;
}

export const commitmentsOn = (cleaner: Cleaner, day: Day): Commitment[] => cleaner.commitments.filter((row) => row.startsAt < day.to && row.endsAt > day.from).sort((a, b) => a.startsAt - b.startsAt);

type Part = [start: number, end: number];
/** The parts that are left once others are taken out of them. */
function without(parts: readonly Part[], taken: readonly Part[]): Part[] {
  return taken.reduce<Part[]>((left, [from, to]) => left.flatMap(([start, end]): Part[] => (to <= start || from >= end ? [[start, end]] : [...(from > start ? [[start, from] as Part] : []), ...(to < end ? [[to, end] as Part] : [])])), [...parts]);
}
const total = (parts: readonly Part[]) => parts.reduce((sum, [start, end]) => sum + end - start, 0);

export type Load = {
  /** They gave their working hours, so what is free can be known. */
  known: boolean;
  /** Minutes they can work that day, time off taken out. */
  hours: number;
  booked: number;
  /** Kept for them by an offer they haven't answered. */
  held: number;
  /** Offers they haven't answered. */
  asked: number;
  /** Minutes nobody has taken, from now on when it is today. */
  free: number;
  /** The free stretches, in minutes from midnight. */
  gaps: Part[];
  off: "all" | "part" | null;
  problems: Problem[];
};

/** How much of one cleaner's day is taken. */
export function loadOf(cleaner: Cleaner, day: Day, buffer: number, timezone: string, now: number): Load {
  const part = (row: { startsAt: number; endsAt: number }): Part => [row.startsAt <= day.from ? 0 : minuteOf(row.startsAt, timezone), row.endsAt >= day.to ? DAY_MINUTES : minuteOf(row.endsAt, timezone)];
  const windows = cleaner.windows.filter((row) => row.weekday === day.weekday).map((row): Part => [row.startMinute, row.endMinute]);
  const away = cleaner.timeOff.filter((row) => row.startsAt < day.to && row.endsAt > day.from).map(part);
  const mine = commitmentsOn(cleaner, day);
  const able = without(windows, away);
  const past: Part[] = now >= day.to ? [[0, DAY_MINUTES]] : now > day.from ? [[0, minuteOf(now, timezone)]] : [];
  const gaps = without(able, [...mine.map(part), ...past]);
  const minutes = (kind: Commitment["kind"]) => total(mine.filter((row) => row.kind === kind).map(part));
  return { known: cleaner.windows.length > 0, hours: total(able), booked: minutes("accepted"), held: minutes("offered"), asked: mine.filter((row) => row.kind === "offered").length, free: total(gaps), gaps, off: away.length === 0 ? null : total(able) === 0 ? "all" : "part", problems: [...problemsFor(cleaner, day, buffer, timezone).values()].flat() };
}

/** Hours to the nearest half: "6", "6.5". */
export const hoursOf = (minutes: number): string => String(Math.round(minutes / 30) / 2);
export const PROBLEM_WORDS: Record<Problem["kind"], string> = { clash: "Clash", asked: "Asked twice", off: "Time off", outside: "Outside hours", tight: "Tight" };
const WORST: Problem["kind"][] = ["clash", "off", "outside", "asked", "tight"];
export const worstOf = (problems: readonly Problem[]): Problem | null => WORST.flatMap((kind) => problems.filter((row) => row.kind === kind))[0] ?? null;

/** Two places at once, or booked on their time off, can't happen as it stands. The rest is for a person to look at. */
export const isBad = (problem: Problem) => problem.kind === "clash" || problem.kind === "off";

/** One cleaner's day in two or three words. */
export function loadWords(load: Load): { say: string; tone: "bad" | "free" | "plain" | "none" } {
  const worst = worstOf(load.problems);
  if (worst) return { say: PROBLEM_WORDS[worst.kind], tone: isBad(worst) ? "bad" : "free" };
  const taken = load.booked + load.held;
  if (!load.known) return taken ? { say: `${hoursOf(taken)} h`, tone: "plain" } : { say: "No hours", tone: "none" };
  if (load.hours === 0) return { say: load.off ? "Time off" : "Off", tone: "none" };
  if (taken === 0) return { say: "Free", tone: "free" };
  if (taken >= load.hours) return { say: "Full", tone: "plain" };
  return { say: `${hoursOf(taken)} of ${hoursOf(load.hours)} h`, tone: taken < load.hours * 0.6 ? "free" : "plain" };
}

/** "8", "5:30". */
export const hourWords = (minute: number) => {
  const [hour, rest] = [Math.floor(minute / 60) % 24, minute % 60];
  return `${hour % 12 === 0 ? 12 : hour % 12}${rest ? `:${String(rest).padStart(2, "0")}` : ""}`;
};
/** The same on a phone, where there is room for a sentence: "Free 12 to 3", "2 answers to come". */
export function dayWords(load: Load): { say: string; tone: "bad" | "free" | "none" } {
  const worst = worstOf(load.problems);
  if (worst) return { say: worst.kind === "clash" ? "Two visits at once" : worst.words, tone: isBad(worst) ? "bad" : "free" };
  if (!load.known) return { say: load.booked + load.held ? `${hoursOf(load.booked + load.held)} hours booked` : "No working hours yet", tone: "none" };
  if (load.hours === 0) return { say: load.off ? "Time off" : "Off", tone: "none" };
  if (load.asked) return { say: `${count(load.asked, "answer")} to come`, tone: "none" };
  const longest = [...load.gaps].sort((a, b) => b[1] - b[0] - (a[1] - a[0]))[0];
  if (!longest || longest[1] - longest[0] < 60) return { say: "Full", tone: "none" };
  return { say: `Free ${hourWords(longest[0])} to ${hourWords(longest[1])}`, tone: "free" };
}

export type DayPlan = Day & { /** Visits still short a cleaner. */ short: Visit[]; /** Minutes of work those places need. */ need: number; /** Minutes the team has left. Null when nobody has given their hours. */ free: number | null; clashes: number };

/** The range worked out once: each day's gaps and the time left for them, and each cleaner's load on each day. */
export function planOf(data: Pick<Schedule, "jobs" | "cleaners" | "travelBufferMinutes">, days: readonly Day[], timezone: string, now: number): { days: DayPlan[]; loads: Load[][] } {
  const loads = data.cleaners.map((cleaner) => days.map((day) => loadOf(cleaner, day, data.travelBufferMinutes, timezone, now)));
  const known = loads.some((row) => row.some((load) => load.known));
  return {
    loads,
    days: days.map((day, index) => {
      const short = data.jobs.filter((row) => row.status === "scheduled" && row.openPlaces > 0 && row.startsAt >= day.from && row.startsAt < day.to).sort((a, b) => a.startsAt - b.startsAt);
      const mine = loads.map((row) => row[index]);
      return { ...day, short, need: short.reduce((sum, row) => sum + (row.openPlaces * (row.endsAt - row.startsAt)) / MINUTE, 0), free: known ? mine.reduce((sum, load) => sum + load.free, 0) : null, clashes: mine.filter((load) => load.problems.some((row) => row.kind === "clash")).length };
    }),
  };
}

/** The day to see to first: the one whose work is furthest past the time left for it, or else the one with the most to fill. */
export function shortestDay(days: readonly DayPlan[]): { day: DayPlan; thin: boolean } | null {
  const open = days.filter((day) => day.short.length > 0);
  if (!open.length) return null;
  const over = (day: DayPlan) => (day.free === null ? 0 : day.need - day.free);
  const thin = open.filter((day) => over(day) > 0).sort((a, b) => over(b) - over(a) || a.from - b.from)[0];
  return thin ? { day: thin, thin: true } : { day: [...open].sort((a, b) => b.short.length - a.short.length || a.from - b.from)[0], thin: false };
}

/** The headline over a week or a day. */
export function scheduleTitle(days: readonly DayPlan[], visits: number, when: string, timezone: string): string {
  const worst = shortestDay(days);
  const clashes = days.reduce((sum, day) => sum + day.clashes, 0);
  if (days.length > 1 && worst?.thin) return `${weekdayName(worst.day.from, timezone)} is thin.`;
  if (days.length === 1 && clashes) return `${clashes === 1 ? "One clash" : `${clashes} clashes`} ${when}.`;
  if (worst) return `${count(days.reduce((sum, day) => sum + day.short.length, 0), "visit")} to fill ${when}.`;
  if (clashes) return `${clashes === 1 ? "One clash" : `${clashes} clashes`} ${when}.`;
  return visits ? `Everyone’s covered ${when}.` : `Nothing booked ${when}.`;
}
/** Under it, for the day to see to first. */
export function fillWords(day: DayPlan, timezone: string): { title: string; detail: string } {
  return { title: `${count(day.short.length, "visit")} ${day.short.length === 1 ? "is" : "are"} short a cleaner on ${weekdayName(day.from, timezone)}.`, detail: day.free === null ? `${count(Number(hoursOf(day.need)), "hour")} to fill. Nobody has given their working hours yet.` : `${count(Number(hoursOf(day.free)), "hour")} free across the team, and ${hoursOf(day.need)} to fill.` };
}
