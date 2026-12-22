/**
 * What a record does next in a workflow. One evaluator, used by the test run (simulate.ts) and the live run
 * (runner.ts); the only difference between them is who carries out what it asks for.
 *
 * `advance` walks from where the record is until there is something to wait for or to do, reading only the facts it is
 * given and the time it is told. Before every move, and again when a wait ends, it asks whether a stop condition is
 * true, so a reply or a booking during a wait ends the work before the next message is even prepared. A fact nobody
 * knows is its own answer: it takes the "Not known" way out, never "No", and a stop condition nobody can read holds
 * the record for a person instead of carrying on.
 *
 * Pure: no database, no clock of its own, no provider.
 */
import type { WeeklyWindow } from "../../availability";
import { localParts } from "../../availability";
import { addLocalDays, atLocalMinute, startOfLocalDay } from "../../time";
import { actionOf, factOf, stopsOf, triggerOf, type RecordKind } from "./catalog";
import { LIMITS, stepById, type Condition, type Definition, type Group, type Step, type StepOf, type Wait } from "./types";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** What is known about the record now. Null or missing: not known. */
export type Facts = Readonly<Record<string, string | number | boolean | null | undefined>>;
export type Truth = "yes" | "no" | "unknown";

export type RunState = {
  /** The step the record is on. Null before the first move and after the last. */
  at: string | null;
  /** arrive: just got here. waiting: until `wakeAt`. acting: an action or a question was handed over and hasn't been answered. */
  phase: "arrive" | "waiting" | "acting";
  /** When it arrived at this step, for waits measured from it. */
  arrivedAt: number;
  wakeAt?: number;
  /** When the record started, for the longest it may stay. */
  since: number;
  moves: number;
  visits: Record<string, number>;
  /** Messages that were handed to the outbox. */
  messages: number;
  /** Reasons to stop that a step of this same record brought about (catalog `makes`), so they don't end it. */
  own?: string[];
};

export const startState = (def: Definition, now: number): RunState => ({ at: def.start, phase: "arrive", arrivedAt: now, since: now, moves: 0, visits: {}, messages: 0 });

export type Trail = { stepId: string | null; at: number; kind: "arrived" | "waited" | "chose" | "started_wait" | "stopped" | "ended" | "held"; words: string; exit?: string };

export type Move =
  /** Nothing to do until this moment, unless something about the record changes first. */
  | { kind: "wait"; until: number; why: "wait" | "wait_for" | "window"; words: string }
  /** Carry out this action once. `opKey` names it: the same visit to the same step is the same operation however often it is asked. */
  | { kind: "act"; step: StepOf<"action">; opKey: string; ask: boolean; askWhy: string | null }
  | { kind: "ask"; step: StepOf<"ask">; opKey: string; until: number }
  | { kind: "stop"; fact: string; words: string }
  | { kind: "end"; words: string }
  /** The record needs a person. The workflow does nothing more with it until they decide. */
  | { kind: "person"; words: string };

export type Context = { now: number; timezone: string; hours: readonly WeeklyWindow[] };

// ── Conditions ─────────────────────────────────────────────────────────────────────────────────────

export function conditionTruth(condition: Condition, facts: Facts): Truth {
  const known = facts[condition.fact];
  if (known === null || known === undefined) return "unknown";
  const { op, value } = condition;
  const out = (answer: boolean): Truth => (answer ? "yes" : "no");
  if (op === "is") return out(known === value);
  if (op === "is_not") return out(known !== value);
  if (op === "one_of") return Array.isArray(value) ? out(value.includes(String(known))) : "unknown";
  if (typeof known !== "number" || typeof value !== "number") return "unknown";
  if (op === "more_than") return out(known > value);
  if (op === "at_least") return out(known >= value);
  if (op === "less_than") return out(known < value);
  return out(known <= value);
}

/** all: a no decides it even when another is not known. any: a yes decides it. No conditions: true. */
export function groupTruth(group: Group | undefined, facts: Facts): Truth {
  if (!group || !group.conditions.length) return "yes";
  const answers = group.conditions.map((condition) => conditionTruth(condition, facts));
  if (group.match === "all") return answers.includes("no") ? "no" : answers.includes("unknown") ? "unknown" : "yes";
  return answers.includes("yes") ? "yes" : answers.includes("unknown") ? "unknown" : "no";
}

// ── Time ───────────────────────────────────────────────────────────────────────────────────────────

const worksOn = (weekday: number, hours: readonly WeeklyWindow[]) => (hours.length ? hours.some((row) => row.weekday === weekday) : weekday >= 1 && weekday <= 5);

/**
 * When a wait that began at `from` is over. Minutes and hours are exact. Days keep the clock time, so a wait over a
 * clock change still ends at 9:00. Business days count the days the company is open (Monday to Friday when it has set
 * none), and keep the clock time too.
 */
export function waitEnds(wait: Wait, from: number, timezone: string, hours: readonly WeeklyWindow[]): number {
  if (wait.unit === "minutes") return from + wait.amount * MINUTE;
  if (wait.unit === "hours") return from + wait.amount * HOUR;
  const minute = localParts(from, timezone).minute;
  let day = startOfLocalDay(from, timezone);
  if (wait.unit === "days") return atLocalMinute(addLocalDays(day, wait.amount, timezone), minute, timezone);
  for (let counted = 0, i = 0; counted < wait.amount && i < 2000; i += 1) {
    day = addLocalDays(day, 1, timezone);
    if (worksOn(localParts(day, timezone).weekday, hours)) counted += 1;
  }
  return atLocalMinute(day, minute, timezone);
}

/** When a clock fact in this group next crosses the value it is compared with. Infinity: none does. */
export function nextCrossing(group: Group, record: RecordKind, facts: Facts, now: number): number {
  let soonest = Infinity;
  for (const { fact: key, op, value } of group.conditions) {
    const fact = factOf(record, key);
    const known = facts[key];
    if (!fact?.clock || !fact.unit || typeof known !== "number" || typeof value !== "number") continue;
    const ms = ((fact.clock === "down" ? known - value : value - known) * (fact.unit === "hours" ? HOUR : DAY)) + (op === "more_than" || op === "less_than" ? MINUTE : 0);
    if (ms > 0) soonest = Math.min(soonest, Math.ceil(now + ms));
  }
  return soonest;
}

export const waitWords = (wait: Wait): string => {
  const unit = wait.unit === "business_days" ? "business day" : wait.unit.slice(0, -1);
  return `${wait.amount} ${unit}${wait.amount === 1 ? "" : "s"}`;
};

/** The next moment messages may go under the workflow's own window: now, when it is open. Null: it never opens. */
export function windowOpens(window: Definition["settings"]["window"], now: number, timezone: string): number | null {
  if (!window) return now;
  if (!window.days.length || window.fromMinute >= window.untilMinute) return null;
  const here = localParts(now, timezone);
  if (window.days.includes(here.weekday) && here.minute >= window.fromMinute && here.minute < window.untilMinute) return now;
  let day = startOfLocalDay(now, timezone);
  for (let i = 0; i < 9; i += 1) {
    const opens = atLocalMinute(day, window.fromMinute, timezone);
    if (opens > now && window.days.includes(localParts(day, timezone).weekday)) return opens;
    day = addLocalDays(day, 1, timezone);
  }
  return null;
}

// ── Stops ──────────────────────────────────────────────────────────────────────────────────────────

/** The facts that end a record's time in this workflow: the catalog's own, always, and the owner's. */
export function stopFacts(def: Definition, record: RecordKind): string[] {
  return [...new Set([...stopsOf(record, "always").map((fact) => fact.key), ...def.settings.stopWhen])];
}

export type StopAnswer = { kind: "clear" } | { kind: "stop"; fact: string; words: string } | { kind: "unknown"; words: string };

export function stopAnswer(def: Definition, record: RecordKind, facts: Facts, own: readonly string[] = []): StopAnswer {
  let unknown: string | null = null;
  for (const key of stopFacts(def, record)) {
    const fact = factOf(record, key);
    if (!fact || own.includes(key)) continue;
    const known = facts[key];
    if (known === true) return { kind: "stop", fact: key, words: fact.stopWords ?? fact.label };
    if (known === null || known === undefined) unknown ??= fact.label;
  }
  return unknown ? { kind: "unknown", words: `Selestial couldn't tell whether this is true: ${unknown.charAt(0).toLowerCase()}${unknown.slice(1)}.` } : { kind: "clear" };
}

// ── The walk ───────────────────────────────────────────────────────────────────────────────────────

export function recordOf(def: Definition): RecordKind | null {
  return triggerOf(def.trigger.key)?.record ?? null;
}

const nameOf = (step: Step): string => step.title ?? (step.kind === "action" ? (actionOf(step.action)?.label ?? step.action) : step.kind);

/** A person approves this action first: the owner said so, or the record's amount is over the owner's limit. An amount nobody knows is over it. */
export function needsApproval(step: StepOf<"action">, record: RecordKind, facts: Facts, amountFact: string | undefined): { ask: boolean; why: string | null } {
  if (step.control === "approval") return { ask: true, why: "You chose to approve this step each time." };
  if (!step.approvalOver) return { ask: false, why: null };
  const amount = amountFact ? facts[amountFact] : undefined;
  if (typeof amount !== "number") return { ask: true, why: "The amount isn't known, so it needs your approval." };
  const limit = `$${(step.approvalOver.amountCents / 100).toLocaleString("en-US", { minimumFractionDigits: step.approvalOver.amountCents % 100 ? 2 : 0 })}`;
  return amount > step.approvalOver.amountCents ? { ask: true, why: `The amount is over your ${limit} limit.` } : { ask: false, why: null };
}

/**
 * Moves the record as far as it can go now. Returns the state to keep, what to do next and the trail of what it
 * passed. A record that is acting is not moved: `settle` moves it, once, when the answer is in.
 */
export function advance(def: Definition, record: RecordKind, before: RunState, known: Facts | ((step: Step | undefined) => Facts), ctx: Context, amountFact?: string): { state: RunState; move: Move; trail: Trail[] } {
  const { now, timezone } = ctx;
  const state: RunState = { ...before, visits: { ...before.visits } };
  const trail: Trail[] = [];
  const done = (move: Move) => ({ state, move, trail });

  for (let i = 0; i <= LIMITS.moves; i += 1) {
    // Live, the facts are one reading of the record. A test may say what is true at each step it reaches.
    const facts = typeof known === "function" ? known(stepById(def, state.at)) : known;
    const stop = stopAnswer(def, record, facts, state.own);
    if (stop.kind === "stop") {
      trail.push({ stepId: state.at, at: now, kind: "stopped", words: stop.words });
      return done({ kind: "stop", fact: stop.fact, words: stop.words });
    }
    if (now - state.since > def.settings.endAfterDays * DAY) return done({ kind: "person", words: `It has been in this workflow for more than ${def.settings.endAfterDays} days, which is as long as you allow.` });
    if (state.at === null) return done({ kind: "end", words: "It reached the end." });
    const step = stepById(def, state.at);
    if (!step) return done({ kind: "person", words: "The step it was on isn't in this revision." });

    if (state.phase === "arrive") {
      state.moves += 1;
      state.visits[step.id] = (state.visits[step.id] ?? 0) + 1;
      if (state.moves > LIMITS.moves || state.visits[step.id] > LIMITS.visitsPerStep) return done({ kind: "person", words: `It went around the same steps too many times and stopped at “${nameOf(step)}”.` });
    }
    // Nothing is done for a record while a reason to stop can't be read, whether it just got here or was waiting for sending hours.
    if (stop.kind === "unknown" && (step.kind === "action" || step.kind === "ask")) return done({ kind: "person", words: stop.words });
    const go = (to: string | null, words: string, exit: string, kind: Trail["kind"] = "chose") => {
      trail.push({ stepId: step.id, at: now, kind, words, exit });
      state.at = to;
      state.phase = "arrive";
      state.arrivedAt = now;
      state.wakeAt = undefined;
    };

    if (step.kind === "wait") {
      if (state.phase === "arrive") {
        state.phase = "waiting";
        state.wakeAt = waitEnds(step.wait, now, timezone, ctx.hours);
        trail.push({ stepId: step.id, at: now, kind: "started_wait", words: `Waiting ${waitWords(step.wait)}` });
      }
      if (now < state.wakeAt!) return done({ kind: "wait", until: state.wakeAt!, why: "wait", words: `Waiting ${waitWords(step.wait)}` });
      go(step.next, `Waited ${waitWords(step.wait)}`, "next", "waited");
      continue;
    }
    if (step.kind === "wait_for") {
      if (state.phase === "arrive") {
        state.phase = "waiting";
        state.wakeAt = waitEnds(step.within, now, timezone, ctx.hours);
        trail.push({ stepId: step.id, at: now, kind: "started_wait", words: `Waiting up to ${waitWords(step.within)}` });
      }
      if (groupTruth(step.until, facts) === "yes") {
        go(step.happened, "It happened", "happened", "waited");
        continue;
      }
      if (now < state.wakeAt!) return done({ kind: "wait", until: Math.min(state.wakeAt!, nextCrossing(step.until, record, facts, now)), why: "wait_for", words: `Waiting up to ${waitWords(step.within)}` });
      go(step.timedOut, `It didn't happen within ${waitWords(step.within)}`, "timedOut", "waited");
      continue;
    }
    if (step.kind === "check") {
      const answer = groupTruth(step.when, facts);
      go(answer === "yes" ? step.yes : answer === "no" ? step.no : step.unknown, answer === "yes" ? "Yes" : answer === "no" ? "No" : "Not known", answer);
      continue;
    }
    if (step.kind === "choose") {
      const match = step.options.find((option) => groupTruth(option.when, facts) === "yes");
      go(match ? match.next : step.otherwise, match ? match.label : "Otherwise", match ? `option:${match.id}` : "otherwise");
      continue;
    }
    if (step.kind === "end") {
      trail.push({ stepId: step.id, at: now, kind: "ended", words: step.note ?? (step.outcome === "person" ? "Handed to a person" : "Finished") });
      return done(step.outcome === "person" ? { kind: "person", words: step.note ?? "The workflow ends with a person here." } : { kind: "end", words: step.note ?? "Finished" });
    }
    const opKey = `${step.id}:${state.visits[step.id]}`;
    if (step.kind === "ask") {
      if (state.phase === "arrive") state.wakeAt = waitEnds(step.within, now, timezone, ctx.hours);
      state.phase = "acting";
      return done({ kind: "ask", step, opKey, until: state.wakeAt! });
    }
    // An action. A message waits for the workflow's own hours, and is counted before it is handed over.
    const def_ = actionOf(step.action);
    if (def_?.message && step.control !== "manual") {
      if (state.messages >= def.settings.maxMessages) return done({ kind: "person", words: `It has had ${state.messages} ${state.messages === 1 ? "message" : "messages"}, the most you allow, so nothing more is sent.` });
      const opens = windowOpens(def.settings.window, now, timezone);
      if (opens === null) return done({ kind: "person", words: "This workflow's sending hours never open." });
      if (opens > now) {
        state.phase = "waiting";
        state.wakeAt = opens;
        return done({ kind: "wait", until: opens, why: "window", words: "Waiting for your sending hours" });
      }
    }
    const approval = needsApproval(step, record, facts, amountFact);
    state.phase = "acting";
    state.wakeAt = undefined;
    return done({ kind: "act", step, opKey, ask: approval.ask, askWhy: approval.why });
  }
  return done({ kind: "person", words: "It passed too many steps at once and stopped." });
}

export type Outcome =
  /** Done. `message`: a message was handed to the outbox and went (it counts toward the most allowed). */
  | { kind: "done"; words: string; message?: boolean }
  /** Not done, and it won't be: refused, failed or skipped by a person. `message`: it may have gone, so it still counts. */
  | { kind: "failed"; words: string; message?: boolean }
  | { kind: "answered"; answer: "approved" | "declined" | "timedOut"; words: string };

/** Moves the record off the step it was acting on, with what came of it. Called once per operation. */
export function settle(def: Definition, before: RunState, outcome: Outcome, now: number): { state: RunState; trail: Trail[]; person: string | null; ended: string | null } {
  const step = stepById(def, before.at);
  const state: RunState = { ...before, visits: { ...before.visits }, phase: "arrive", arrivedAt: now, wakeAt: undefined };
  if (!step || (step.kind !== "action" && step.kind !== "ask")) return { state: before, trail: [], person: "The step it was on isn't in this revision.", ended: null };
  if (step.kind === "ask") {
    const answer = outcome.kind === "answered" ? outcome.answer : "timedOut";
    state.at = step[answer];
    return { state, trail: [{ stepId: step.id, at: now, kind: "chose", words: outcome.words, exit: answer }], person: null, ended: null };
  }
  if (outcome.kind !== "answered" && outcome.message) state.messages += 1;
  if (outcome.kind === "failed") {
    const trail: Trail[] = [{ stepId: step.id, at: now, kind: "held", words: outcome.words, ...(step.onFailure === "continue" ? { exit: "next" } : {}) }];
    if (step.onFailure === "continue") return { state: { ...state, at: step.next }, trail, person: null, ended: null };
    return { state: { ...state, phase: "acting" }, trail, person: step.onFailure === "person" ? outcome.words : null, ended: step.onFailure === "stop" ? outcome.words : null };
  }
  const makes = step.control === "manual" ? undefined : actionOf(step.action)?.makes;
  if (makes && !state.own?.includes(makes)) state.own = [...(state.own ?? []), makes];
  state.at = step.next;
  return { state, trail: [{ stepId: step.id, at: now, kind: "arrived", words: outcome.words, exit: "next" }], person: null, ended: null };
}
