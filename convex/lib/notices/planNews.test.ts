/**
 * One message says everything a client hasn't heard about their plan. Checked against a plain calendar: the visits the
 * client knows of, the visits that will really happen, and changes made in random order, some heard and some not.
 */
import { describe, expect, it, vi } from "vitest";

import { believesPaused, datesIn, newsWords, noNews, nothingNew, upcoming, withChange, type PlanChange, type PlanNews } from "./planNews";

vi.setConfig({ testTimeout: 30_000 });

const TZ = "America/Chicago";
const DAY = 86_400_000;
/** 10 AM in Chicago on Monday, March 1, 2027, and that many days later. Before the clocks change on the 14th or after, it is worked out per day. */
const at = (day: number, hour = 10) => Date.UTC(2027, 2, 1 + day, hour + (day >= 13 ? 5 : 6));
const said = (changes: PlanChange[], knewPaused = false) => newsWords(changes.reduce((news, change) => withChange(news, change, TZ), noNews(knewPaused)), TZ);

function dice(seed: number) {
  let x = seed;
  return (n: number) => {
    x = (Math.imul(x, 1103515245) + 12345) & 0x7fffffff;
    return Math.floor((x / 0x7fffffff) * n) % n;
  };
}

describe("what a client hasn't heard about their plan", () => {
  it("one change reads as it always did", () => {
    expect(said([{ kind: "skip", date: at(8) }])).toBe("Your visit on Tuesday, March 9 won't happen. The rest of your visits stay as they are.");
    expect(said([{ kind: "pause", from: at(7), until: at(19), dates: [at(8), at(15)] }])).toBe("Your service is paused from Monday, March 8, and starts again on Saturday, March 20. These visits won't happen: Mar 9 and Mar 16.");
    expect(said([{ kind: "resume", from: at(22), again: null }], true)).toBe("Your service starts again from Tuesday, March 23.");
    expect(said([{ kind: "end", from: at(14), lastDay: at(13), dates: [at(15)] }])).toBe("Your recurring service is ending. The last day is Sunday, March 14. This visit won't happen: Mar 16.");
  });

  it("a pause taken back leaves nothing to say only where its visits are booked again", () => {
    const pause: PlanChange = { kind: "pause", from: at(7), until: null, dates: [at(8), at(15)] };
    const news = (again: number | null) => [pause, { kind: "resume", from: at(0), again } as PlanChange].reduce((all, change) => withChange(all, change, TZ), noNews(false));
    expect(nothingNew(news(at(0)))).toBe(true);
    expect(newsWords(news(null), TZ)).toBe("These visits won't happen: Mar 9 and Mar 16. The rest of your visits stay as they are.");
  });

  it("a later new time leaves the earlier one standing for the weeks before it", () => {
    expect(said([{ kind: "change", from: at(7), schedule: "weekly at 1 PM", dates: [at(8), at(15), at(22)] }, { kind: "change", from: at(21), schedule: "weekly at 3 PM", dates: [at(22, 13)] }])).toBe(
      "From Monday, March 8, your visits are weekly at 1 PM. This replaces the visits booked for Mar 9, Mar 16 and Mar 23. From Monday, March 22, your visits are weekly at 3 PM.",
    );
  });

  it("what is over is left out", () => {
    const news = withChange(withChange(noNews(false), { kind: "pause", from: at(1), until: at(5), dates: [at(1)] }, TZ), { kind: "skip", date: at(8) }, TZ);
    expect(newsWords(upcoming(news, at(6)), TZ)).toBe("Your visit on Tuesday, March 9 won't happen. The rest of your visits stay as they are.");
  });

  it("is complete and true after any run of changes, whichever of them were heard", () => {
    let quiet = 0;
    const broken: string[] = [];
    for (let seed = 1; seed <= 4000; seed += 1) {
      const roll = dice(seed * 7919);
      // Two plan systems: one books a paused day again on resuming, the other never does.
      const books = roll(2) === 0;
      const real = new Set([1, 8, 15, 22, 29, 36].map((day) => at(day)));
      let knows = new Set(real);
      const dayOf = (instant: number) => Math.round((instant - at(0)) / DAY);
      /** Every day they were ever told of a visit on, called off or not. The words name days. */
      const heardOf = new Set([...real].map(dayOf));
      let hour = 10;
      const retimed: { from: number; hour: number }[] = [];
      /** The newest change that covers a day gives its time. */
      const timeOn = (day: number) => at(day, retimed.filter((one) => one.from <= day).pop()?.hour ?? 10);
      let paused: { from: number; until: number | null; took: number[] } | null = null;
      let ended = false;
      let news: PlanNews = noNews(false);
      const steps: string[] = [];
      for (let step = 0; step < 2 + roll(5) && !ended; step += 1) {
        const from = 1 + roll(34);
        const pick = roll(10);
        let change: PlanChange | null = null;
        if (pick < 2 && real.size) {
          const date = [...real][roll(real.size)];
          real.delete(date);
          change = { kind: "skip", date };
        } else if (pick < 5 && !paused) {
          const until = roll(2) ? null : from + 1 + roll(12);
          const took = [...real].filter((one) => dayOf(one) >= from && (until === null || dayOf(one) < until));
          for (const one of took) real.delete(one);
          paused = { from, until, took };
          change = { kind: "pause", from: at(from), until: until === null ? null : at(until), dates: took };
        } else if (pick < 7 && paused) {
          const again = books ? roll(20) : null;
          if (again !== null) for (const one of paused.took) if (dayOf(one) >= again) real.add(timeOn(dayOf(one)));
          paused = null;
          change = { kind: "resume", from: at(again ?? 0), again: again === null ? null : at(again) };
        } else if (pick < 9) {
          hour = 10 + ((hour - 9) % 8);
          retimed.push({ from, hour });
          const dates = [...real].filter((one) => dayOf(one) >= from);
          for (const one of dates) {
            real.delete(one);
            real.add(at(dayOf(one), hour));
          }
          change = { kind: "change", from: at(from), schedule: `at ${hour}`, dates };
        } else if (pick === 9) {
          const dates = [...real].filter((one) => dayOf(one) >= from);
          for (const one of dates) real.delete(one);
          ended = true;
          paused = null;
          change = { kind: "end", from: at(from), lastDay: at(from - 1), dates };
        }
        if (!change) continue;
        news = withChange(news, change, TZ);
        steps.push(change.kind);

        const words = newsWords(news, TZ);
        const names = datesIn(news);
        const lost = [...knows].filter((one) => !real.has(one));
        const listed = words.split(". ").map((sentence) => sentence.match(/(Mar|Apr) \d+/g) ?? []);
        const rules: Record<string, boolean> = {
          "every visit they expect and won't get is named, or falls under a new schedule they are told of": lost.every((one) => names.includes(one) || news.changes.some((next) => dayOf(next.from) <= dayOf(one))),
          "nothing that will happen is called off": names.every((one) => !real.has(one)),
          "a day is never listed twice in one sentence": listed.every((days) => days.length === new Set(days).size),
          "they hear only of visits they know, or of a schedule or a resuming that made them": news.changes.length > 0 || news.resumed !== null || names.every((one) => heardOf.has(dayOf(one))),
          "paused, running or ended, they end up believing what is so": ended ? news.ended !== null : believesPaused(news) === (paused !== null),
          "silent only when nothing they know of is different": nothingNew(news) ? lost.length === 0 && words === "" : words !== "",
          "never \u201cstay as they are\u201d beside something that changes them": !(news.changes.length || news.paused || news.ended) || !words.includes("stay as they are"),
        };
        if (nothingNew(news)) quiet += 1;
        for (const [rule, holds] of Object.entries(rules)) if (!holds) broken.push(`seed ${seed}, ${steps.join(", ")}: ${rule}. Said: ${words}`);

        if (roll(3) === 0) {
          // It went, and they heard it.
          for (const one of [...datesIn(news), ...real]) heardOf.add(dayOf(one));
          news = noNews(believesPaused(news));
          knows = new Set(real);
        }
      }
    }
    expect(broken.slice(0, 5)).toEqual([]);
    // The silent case really came up.
    expect(quiet).toBeGreaterThan(50);
  });
});
