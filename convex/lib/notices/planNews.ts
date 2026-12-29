/**
 * What a client hasn't heard yet about their plan (docs/notifications/00-architecture.md §4). A message about a pause can wait:
 * for sending hours, a reconnected inbox, the company's balance. If the plan is resumed, ended or given another time meanwhile,
 * two messages that contradict each other would go, in no particular order. So each change is added to what they haven't
 * heard, and one message says all of it, as it stands.
 *
 * It is worked out from what the client knows, never from what the office pressed: a visit a pause took away stays away on
 * some plans after it is resumed, so "nothing changed after all" is said only when nothing did.
 */
import { localParts } from "../availability";
import { longDay, shortDay } from "./facts";
import type { planNewsValidator } from "./schema";

export type PlanChange =
  | { kind: "skip"; date: number }
  | { kind: "pause"; from: number; until: number | null; dates: number[] }
  /** `again`: the visits the pause took from then on are booked again as they were. Null: they stay off. */
  | { kind: "resume"; from: number; again: number | null }
  /** `from`: the first day without service. */
  | { kind: "end"; from: number; lastDay: number | null; dates: number[] }
  | { kind: "change"; from: number; schedule: string; dates: number[] };

export type PlanNews = typeof planNewsValidator.type;

export const noNews = (knewPaused: boolean): PlanNews => ({ changes: [], paused: null, resumed: null, ended: null, off: [], knewPaused });
export const nothingNew = (news: PlanNews): boolean => !news.changes.length && !news.paused && !news.resumed && !news.ended && !news.off.length;
/** What they believe once they have heard it. */
export const believesPaused = (news: PlanNews): boolean => (news.paused ? true : news.resumed || news.ended ? false : news.knewPaused);
/** The visits it names, soonest first: past the first of them it has been no use. */
export const datesIn = (news: PlanNews): number[] => together(news.off, news.paused?.dates ?? [], news.ended?.dates ?? [], ...news.changes.map((change) => change.dates));

const together = (...lists: number[][]): number[] => [...new Set(lists.flat())].sort((a, b) => a - b);

/** The news without what is over: a visit that has been, a pause that ran out. */
export function upcoming(news: PlanNews, now: number): PlanNews {
  const ahead = (dates: number[]) => dates.filter((at) => at > now);
  return {
    ...news,
    changes: news.changes.map((change) => ({ ...change, dates: ahead(change.dates) })),
    paused: news.paused && (news.paused.until === null || news.paused.until > now) ? { ...news.paused, dates: ahead(news.paused.dates) } : null,
    ended: news.ended && { ...news.ended, dates: ahead(news.ended.dates) },
    off: ahead(news.off),
  };
}

/** One more change, on top of what they haven't heard. */
export function withChange(before: PlanNews, next: PlanChange, timezone: string): PlanNews {
  const day = (at: number) => localParts(at, timezone).day;
  const news: PlanNews = { ...before, changes: before.changes.map((change) => ({ ...change, made: [...change.made] })) };
  /** Visits called off that a schedule they haven't heard of had made: they matter only while that schedule is told too. */
  const calledOff = (dates: number[]) => {
    for (const at of dates) news.changes.filter((change) => day(change.from) <= day(at)).pop()?.made.push(at);
  };
  /**
   * A new schedule, or the end, from this day on takes the place of any later one they never heard of. The visits they knew
   * are the ones that one replaced; those it made are nothing to them.
   */
  const known = (from: number, dates: number[]): number[] => {
    const gone = news.changes.filter((change) => day(change.from) >= day(from));
    const made = new Set(gone.flatMap((change) => change.made));
    news.changes = news.changes.filter((change) => day(change.from) < day(from));
    news.off = news.off.filter((at) => !made.has(at));
    if (news.paused) news.paused = { ...news.paused, dates: news.paused.dates.filter((at) => !made.has(at)) };
    return together(dates.filter((at) => gone.every((change) => day(at) < day(change.from))), ...gone.map((change) => change.dates));
  };
  switch (next.kind) {
    case "skip":
      calledOff([next.date]);
      news.off = together(news.off, [next.date]);
      return news;
    case "pause": {
      calledOff(next.dates);
      const was = news.paused;
      const until = !was ? next.until : was.until === null || next.until === null ? null : Math.max(was.until, next.until);
      // A visit skipped on its own stays apart: it doesn't come back when the pause does.
      news.paused = { from: was ? Math.min(was.from, next.from) : next.from, until, dates: together(was?.dates ?? [], next.dates) };
      if (news.resumed && day(news.resumed.from) >= day(news.paused.from)) news.resumed = null;
      return news;
    }
    case "resume": {
      const was = news.paused;
      if (was) news.off = together(news.off, was.dates.filter((at) => next.again === null || day(at) < day(next.again)));
      news.paused = null;
      // A pause they never heard of didn't happen, but for the visits it cost. Otherwise they are waiting to hear this.
      if (!was || news.knewPaused) news.resumed ??= { from: next.from };
      return news;
    }
    case "end": {
      const dates = known(next.from, next.dates);
      news.ended = { from: next.from, lastDay: next.lastDay, dates: together(dates, news.paused?.dates ?? [], news.off) };
      news.paused = null;
      news.off = [];
      if (news.resumed && day(news.resumed.from) >= day(next.from)) news.resumed = null;
      return news;
    }
    case "change": {
      const dates = known(next.from, next.dates);
      // An earlier one they haven't heard of already names the visits they knew.
      news.changes.push({ from: next.from, schedule: next.schedule, dates: news.changes.length ? [] : dates, made: [] });
      return news;
    }
  }
}

function listDates(dates: number[], timezone: string): string {
  const words = [...new Set(dates.map((at) => shortDay(at, timezone)))];
  return words.length < 3 ? words.join(" and ") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

/** All of it, in sentences. */
export function newsWords(news: PlanNews, timezone: string): string {
  const gone = (dates: number[]) => (dates.length ? ` ${dates.length === 1 ? "This visit" : "These visits"} won't happen: ${listDates(dates, timezone)}.` : "");
  const out = news.changes.map(
    (change) => `From ${longDay(change.from, timezone)}, your visits are ${change.schedule}.${change.dates.length ? ` This replaces ${change.dates.length === 1 ? "the visit" : "the visits"} booked for ${listDates(change.dates, timezone)}.` : ""}`,
  );
  if (news.resumed) out.push(`Your service starts again from ${longDay(news.resumed.from, timezone)}.`);
  if (news.paused) out.push(`Your service is paused from ${longDay(news.paused.from, timezone)}${news.paused.until === null ? "" : `, and starts again on ${longDay(news.paused.until, timezone)}`}.${gone(news.paused.dates)}`);
  if (news.ended) out.push(`Your recurring service is ending.${news.ended.lastDay === null ? "" : ` The last day is ${longDay(news.ended.lastDay, timezone)}.`}${gone(news.ended.dates)}`);
  if (news.off.length) out.push(`${news.off.length === 1 ? `Your visit on ${longDay(news.off[0], timezone)} won't happen.` : gone(news.off).trim()}${out.length ? "" : " The rest of your visits stay as they are."}`);
  return out.join(" ");
}
