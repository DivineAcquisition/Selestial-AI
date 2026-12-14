/**
 * Constrained reassessment and explanations (phase 6). Both are deterministic and side-effect free here:
 *
 *  - `recommend` looks at an objective that is behind and proposes one concrete change a person can review: a later
 *    date that matches the pace so far, or, for Sales with nothing counted yet, allowing discounts inside the
 *    company's own rules. It never applies anything: the engine stores the suggestion, and a person previews and
 *    confirms it through the normal change path (lib/objectives/actions.ts reviseObjective), which re-checks
 *    permissions and the plan. No suggestion ever widens authority: no new action, agent, budget or audience.
 *  - `explainWhy` answers "why is it here?" in a few plain lines from the objective's own record: pace against time,
 *    the level against its line, what is waiting on a person, what went wrong recently and what is suggested.
 */

const DAY = 24 * 60 * 60 * 1000;

export type Suggested = { deadline?: { kind: "date"; date: string }; allowDiscounts?: boolean };
export type Recommendation = { words: string; change: Suggested | null };

type Input = {
  kind: string;
  type: "once" | "target" | "standard";
  health: string;
  actual: number;
  target: number;
  startedAt: number;
  deadlineAt?: number;
  now: number;
  timezone: string;
  /** Sales only: whether discounts inside the company's rules are already allowed. */
  allowDiscounts?: boolean;
  amount: (value: number) => string;
};

const dateIn = (at: number, timezone: string) => new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at));
const dateWords = (at: number, timezone: string) => new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "short", month: "short", day: "numeric" }).format(new Date(at));

/** One suggestion for an objective behind its pace, or null. Pure. */
export function recommend(input: Input): Recommendation | null {
  if (input.type !== "target" || (input.health !== "behind" && input.health !== "at_risk") || input.deadlineAt === undefined) return null;
  const elapsed = input.now - input.startedAt;
  if (elapsed < DAY) return null;
  if (input.actual <= 0) {
    if (input.kind === "sales.net_recurring" && input.allowDiscounts === false) {
      return { words: "Nothing has counted yet. Allowing discounts inside your own rules may help open quotes close; anything past your rules still comes to you.", change: { allowDiscounts: true } };
    }
    return { words: "Nothing has counted yet, so there's no pace to project from. Check what's waiting on you, or give it more time.", change: null };
  }
  const rate = input.actual / elapsed;
  const finish = input.now + (input.target - input.actual) / rate;
  if (finish <= input.deadlineAt) return null;
  if (finish - input.startedAt > 366 * DAY) {
    return { words: `At this pace it wouldn't reach ${input.amount(input.target)} within a year. A smaller target, or more help, would make it reachable.`, change: null };
  }
  // Round up to the next whole day on the company's clock, so the suggestion is a date a person would pick.
  const at = finish + DAY;
  return { words: `At this pace it reaches ${input.amount(input.target)} around ${dateWords(at, input.timezone)}. Move the date to then, or keep it and add help.`, change: { deadline: { kind: "date", date: dateIn(at, input.timezone) } } };
}

type Explain = {
  type: "once" | "target" | "standard";
  state: string;
  health: string;
  actual: number;
  target: number;
  startedAt?: number;
  deadlineAt?: number;
  now: number;
  amount: (value: number) => string;
  standing?: { counted: number; eligible: number; excluded: number; exceptions: number };
  blocker?: string;
  recent: { type: string; words: string }[];
  recommendation?: string;
};

/** "Why is it here?", in a few lines. Pure, and reading it changes nothing. */
export function explainWhy(input: Explain): string[] {
  const lines: string[] = [];
  if (input.state === "draft") return ["It hasn't started: nothing runs until someone reviews the plan and presses Start."];
  if (input.state === "paused") lines.push("It's paused: no new work runs for it until it's resumed. Anything already sent stays sent.");
  if (input.state === "closed") lines.push("It has ended. The result below is final; corrections stay visible.");
  if (input.type === "standard") {
    const s = input.standing;
    if (!s || input.health === "insufficient_data") lines.push(`Too few checks so far to judge the level against the ${input.target}% standard.`);
    else lines.push(`The level is ${input.actual}% against a ${input.target}% standard, from ${s.counted} of ${s.eligible} checks met in the window${s.excluded ? ` (${s.excluded} left out, with why)` : ""}.`);
    if (s?.exceptions) lines.push(`${s.exceptions} ${s.exceptions === 1 ? "exception is" : "exceptions are"} open right now.`);
  } else if (input.startedAt !== undefined && input.deadlineAt !== undefined) {
    const span = Math.max(1, input.deadlineAt - input.startedAt);
    const time = Math.min(100, Math.max(0, Math.round(((input.now - input.startedAt) / span) * 100)));
    const done = input.target > 0 ? Math.max(0, Math.round((input.actual / input.target) * 100)) : 0;
    lines.push(`${time}% of the time has passed and ${input.amount(input.actual)} of ${input.amount(input.target)} is verified (${done}%).`);
    if (input.health === "behind" || input.health === "at_risk") lines.push(done < time ? "That's behind an even pace to the date." : "It's close to an even pace, but not ahead of it.");
    else if (input.health === "on_track") lines.push("That's at or ahead of an even pace to the date.");
    else if (input.health === "insufficient_data") lines.push("It's too early to tell how the pace will go.");
  }
  if (input.blocker) lines.push(`Waiting on a person: ${input.blocker}`);
  const setbacks = input.recent.filter((row) => row.type === "missed" || row.type === "correction" || row.type === "budget").slice(0, 3);
  for (const row of setbacks) lines.push(`Recently: ${row.words}`);
  if (input.recommendation) lines.push(`Suggested: ${input.recommendation}`);
  return lines;
}
