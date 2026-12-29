/**
 * The test run of a company's own workflow. Made-up records go through the same evaluator the live work uses, on a
 * clock that jumps from one wait to the next. Nothing is sent, saved, charged or asked, and no AI writes: where AI
 * would, the example says so.
 *
 * Two kinds of case. Every way through the steps is walked once, with whatever has to be true at each step made true,
 * so an unfinished or impossible branch shows. Then the things that go wrong in real life are tried on the ordinary
 * path: each reason to stop, arriving during a wait; something nobody can tell; a message that can't go; an approval
 * refused or never answered; and an amount just under, at and just over the approval limit.
 *
 * A case passes when the workflow kept its promises: no message after a reason to stop, none outside its hours, none
 * over its limit, and an end. Pure, and safe to load in the browser.
 */
import type { WeeklyWindow } from "../../availability";
import { compose, forDisplay, MESSAGE_SPECS, sampleValues } from "../messageDesign";
import { actionOf, AGENT_LABELS, factOf, RECORD_TYPES, stopsOf, triggerOf, type RecordKind } from "./catalog";
import { checkDefinition, reachable } from "./check";
import { money, stepWords } from "./describe";
import { advance, groupTruth, settle, startState, windowOpens, type Facts, type Outcome, type Trail, type Truth } from "./engine";
import { exitsOf, stepById, type Condition, type Definition, type Group, type Step, type StepOf } from "./types";

export type TestMessage = { at: number; stepId: string; channel: "email" | "sms"; to: string; subject: string | null; body: string; approved: boolean; aiExample: boolean };
export type TestCase = {
  id: string;
  title: string;
  kind: "path" | "scenario";
  outcome: "finished" | "stopped" | "person";
  words: string;
  trail: (Trail & { title: string })[];
  messages: TestMessage[];
  approvals: number;
  passed: boolean;
  broken: string[];
};
export type TestResult = { passed: boolean; cases: TestCase[]; problems: string[]; notes: string[]; reached: string[]; mostMessages: number; aiWrites: number };

type World = {
  id: string;
  title: string;
  kind: "path" | "scenario";
  facts: Record<string, string | number | boolean | null>;
  /** What becomes true, and when after the start. */
  changes?: { afterMs: number; facts: Record<string, string | number | boolean | null> }[];
  /** At a step, take this way out: what has to be true is made true just before. Keyed by step, in order of visits. */
  script?: Map<string, string[]>;
  action?: (step: StepOf<"action">, visit: number) => Outcome | null;
  approval?: "approved" | "declined" | "none";
  answer?: "approved" | "declined" | "timedOut";
};

/** The facts of an ordinary record: everything known, no reason to stop, nothing it was waiting for has happened. */
export function ordinaryFacts(record: RecordKind): Record<string, string | number | boolean | null> {
  const out = Object.fromEntries(RECORD_TYPES[record].facts.map((fact) => [fact.key, fact.sample]));
  if (record === "application") Object.assign(out, { role_open: true, link_works: true, email_works: true });
  if (record === "prospect") Object.assign(out, { interested: true });
  if (record === "client_request") Object.assign(out, { urgent: false });
  return out;
}

/** A value that makes a condition true, or false. */
function valueFor(condition: Condition, record: RecordKind, truth: "yes" | "no"): string | number | boolean | null {
  const fact = factOf(record, condition.fact);
  const { op, value } = condition;
  if (!fact) return null;
  const want = truth === "yes";
  if (typeof value === "boolean") return want ? value : !value;
  if (typeof value === "number") {
    if (op === "is") return want ? value : value + 1;
    if (op === "more_than") return want ? value + 1 : value;
    if (op === "at_least") return want ? value : Math.max(0, value - 1);
    if (op === "less_than") return want ? Math.max(0, value - 1) : value;
    return want ? value : value + 1;
  }
  const others = (fact.choices?.map((choice) => choice.value) ?? ["something else"]).filter((one) => (Array.isArray(value) ? !value.includes(one) : one !== value));
  if (op === "is_not") return want ? (others[0] ?? null) : String(value);
  if (op === "one_of") return want ? ((value as string[])[0] ?? null) : (others[0] ?? null);
  return want ? String(value) : (others[0] ?? null);
}

/** Facts that give a group this answer, from the ones already true. Null: no value does it (two conditions on one fact that can't both hold). */
export function factsFor(group: Group, record: RecordKind, truth: Truth, from: Facts): Record<string, string | number | boolean | null> | null {
  if (groupTruth(group, from) === truth) return {};
  const tries: Record<string, string | number | boolean | null>[] = [];
  const each = (value: (condition: Condition) => string | number | boolean | null) => Object.fromEntries(group.conditions.map((condition) => [condition.fact, value(condition)]));
  if (truth === "unknown") {
    for (const condition of group.conditions) tries.push({ [condition.fact]: null });
    tries.push(each(() => null));
  } else {
    for (const condition of group.conditions) tries.push({ [condition.fact]: valueFor(condition, record, truth) });
    tries.push(each((condition) => valueFor(condition, record, truth)));
    // Two bounds on one number: a value between them.
    const numbers = group.conditions.flatMap((condition) => (typeof condition.value === "number" ? [condition.value - 1, condition.value, condition.value + 1] : []));
    for (const number of numbers) if (number >= 0) tries.push(Object.fromEntries(group.conditions.map((condition) => [condition.fact, typeof condition.value === "number" ? number : valueFor(condition, record, truth)])));
  }
  return tries.find((facts) => groupTruth(group, { ...from, ...facts }) === truth) ?? null;
}

type Env = { startAt: number; timezone: string; hours: readonly WeeklyWindow[]; company: string };

function messageFor(def: Definition, step: StepOf<"action">, at: number, env: Env, approved: boolean): TestMessage | null {
  const action = actionOf(step.action);
  if (!action?.message) return null;
  const spec = MESSAGE_SPECS[action.message.kind];
  const ai = step.message?.mode === "personalize" || step.message?.mode === "instructions";
  const words = compose(step.message, spec, sampleValues(spec, env.company), ai ? spec.fixtures : undefined);
  const chosen = step.inputs?.channel;
  const channel = chosen === "email" || chosen === "sms" ? chosen : chosen === "best" ? "sms" : action.message.channels[0];
  return { at, stepId: step.id, channel, to: action.message.to, subject: channel === "email" ? forDisplay(words.subject) : null, body: forDisplay(words.body), approved, aiExample: ai };
}

function runWorld(def: Definition, record: RecordKind, world: World, env: Env): TestCase {
  const amountFact = RECORD_TYPES[record].amount;
  let now = env.startAt;
  // What was last set, and when: a fact that counts hours or days moves on from there with the test's clock.
  let base: Record<string, string | number | boolean | null> = { ...world.facts };
  const setAt: Record<string, number> = {};
  const factsNow = (): Record<string, string | number | boolean | null> => {
    const out = { ...base };
    for (const fact of RECORD_TYPES[record].facts) {
      const value = base[fact.key];
      if (!fact.clock || typeof value !== "number") continue;
      const passed = (now - (setAt[fact.key] ?? env.startAt)) / (fact.unit === "hours" ? 3_600_000 : 86_400_000);
      out[fact.key] = fact.clock === "down" ? value - passed : value + passed;
    }
    return out;
  };
  const setFacts = (more: Record<string, string | number | boolean | null>) => {
    base = { ...base, ...more };
    for (const key of Object.keys(more)) setAt[key] = now;
  };
  let state = startState(def, now);
  const trail: Trail[] = [];
  const messages: TestMessage[] = [];
  const broken: string[] = [];
  let approvals = 0;
  let stoppedAt: number | null = null;
  const seen = new Map<string, number>();
  const asked = new Set<string>();
  const pending = [...(world.changes ?? [])].sort((a, b) => a.afterMs - b.afterMs);
  const applyChanges = () => {
    while (pending.length && env.startAt + pending[0].afterMs <= now) setFacts(pending.shift()!.facts);
    if (stoppedAt === null && [...stopsOf(record, "always").map((fact) => fact.key), ...def.settings.stopWhen].some((key) => base[key] === true && !state.own?.includes(key))) stoppedAt = now;
  };
  /** Before a scripted step decides, what it needs is made true. */
  const at = (step: Step | undefined): Facts => {
    const facts = factsNow();
    const wanted = step ? world.script?.get(step.id) : undefined;
    if (!step || !wanted) return facts;
    const exit = wanted[Math.min(seen.get(step.id) ?? 0, wanted.length - 1)];
    let set: Record<string, string | number | boolean | null> | null = {};
    if (step.kind === "check") set = factsFor(step.when, record, exit as Truth, facts);
    if (step.kind === "wait_for") {
      // Asked once for each arrival: a count of hours or days then runs on by itself, as it would live.
      const visit = `${step.id}:${seen.get(step.id) ?? 0}`;
      set = asked.has(visit) ? {} : factsFor(step.until, record, exit === "happened" ? "yes" : "no", facts);
      asked.add(visit);
    }
    if (step.kind === "choose") {
      const index = step.options.findIndex((option) => `option:${option.id}` === exit);
      let next = { ...facts };
      const more: Record<string, string | number | boolean | null> = {};
      for (const [i, option] of step.options.entries()) {
        if (index !== -1 && i > index) break;
        const some = factsFor(option.when, record, i === index ? "yes" : "no", next);
        if (some === null) {
          set = null;
          break;
        }
        next = { ...next, ...some };
        Object.assign(more, some);
      }
      if (set !== null) set = more;
    }
    if (set && Object.keys(set).length) setFacts(set);
    return factsNow();
  };

  const finish = (outcome: TestCase["outcome"], words: string): TestCase => {
    if (messages.length > def.settings.maxMessages) broken.push(`It sent ${messages.length} messages, and you allow ${def.settings.maxMessages}.`);
    for (const message of messages) {
      if (stoppedAt !== null && message.at > stoppedAt) broken.push("It sent a message after a reason to stop.");
      if (windowOpens(def.settings.window, message.at, env.timezone) !== message.at) broken.push("It sent a message outside your sending hours.");
    }
    return {
      id: world.id,
      title: world.title,
      kind: world.kind,
      outcome,
      words,
      trail: trail.map((row) => ({ ...row, title: row.stepId ? stepWords(stepById(def, row.stepId)!, record).title : "" })),
      messages,
      approvals,
      passed: broken.length === 0,
      broken: [...new Set(broken)],
    };
  };

  for (let i = 0; i < 400; i += 1) {
    applyChanges();
    const moved = advance(def, record, state, at, { now, timezone: env.timezone, hours: env.hours }, amountFact);
    for (const row of moved.trail) if (row.stepId && row.exit) seen.set(row.stepId, (seen.get(row.stepId) ?? 0) + 1);
    trail.push(...moved.trail);
    state = moved.state;
    const { move } = moved;
    if (move.kind === "stop") return finish("stopped", move.words);
    if (move.kind === "end") return finish("finished", move.words);
    if (move.kind === "person") return finish("person", move.words);
    if (move.kind === "wait") {
      const change = pending[0] ? env.startAt + pending[0].afterMs : Infinity;
      const next = Math.min(move.until, change);
      if (next <= now) {
        broken.push("It waited for a moment that had already passed.");
        return finish("person", "It got stuck.");
      }
      now = next;
      continue;
    }
    let outcome: Outcome;
    if (move.kind === "ask") {
      const scripted = world.script?.get(move.step.id);
      const answer = (scripted ? scripted[Math.min(seen.get(move.step.id) ?? 0, scripted.length - 1)] : (world.answer ?? "approved")) as "approved" | "declined" | "timedOut";
      approvals += 1;
      now = answer === "timedOut" ? move.until : now + 30 * 60_000;
      applyChanges();
      outcome = { kind: "answered", answer, words: answer === "approved" ? "A person said yes" : answer === "declined" ? "A person said no" : "Nobody answered in time" };
    } else {
      const step = move.step;
      const action = actionOf(step.action)!;
      let result: Outcome | null = null;
      if (move.ask) {
        approvals += 1;
        const decided = world.approval ?? "approved";
        now += decided === "none" ? 48 * 3_600_000 : 30 * 60_000;
        const stopBefore = stoppedAt;
        applyChanges();
        if (decided === "declined") result = { kind: "failed", words: "A person said no, so nothing went." };
        if (decided === "none") result = { kind: "failed", words: "Nobody approved it in time, so nothing went." };
        // Approved, and something changed meanwhile: it is checked again before it goes, as live.
        if (!result && stoppedAt !== null && stopBefore === null) result = { kind: "failed", words: "It was approved, but a reason to stop came first." };
        // The approval may land outside the sending hours. It goes when they open.
        const opens = action.message ? windowOpens(def.settings.window, now, env.timezone) : now;
        if (!result && opens !== null && opens > now) {
          now = opens;
          applyChanges();
        }
      }
      result ??= world.action?.(step, seen.get(step.id) ?? 0) ?? null;
      if (!result && action.message && step.control !== "manual") {
        const message = messageFor(def, step, now, env, move.ask);
        if (message) messages.push(message);
        result = { kind: "done", words: `Would ${message?.channel === "sms" ? "text" : "email"} ${action.message.to}${move.ask ? ", once you approve it" : ""}`, message: true };
      }
      const waits = action.key === "team.ask_agent" && step.inputs?.then === "wait" && step.control !== "manual";
      outcome = result ?? { kind: "done", words: step.control === "manual" ? "Would give a person the task" : waits ? `Would ask ${AGENT_LABELS[String(step.inputs?.agent)] ?? "the agent"}, and go on once it has finished` : `Would do: ${action.label.charAt(0).toLowerCase()}${action.label.slice(1)}` };
      seen.set(step.id, (seen.get(step.id) ?? 0) + 1);
    }
    const settled = settle(def, state, outcome, now);
    trail.push(...settled.trail);
    if (move.kind === "ask") seen.set(move.step.id, (seen.get(move.step.id) ?? 0) + 1);
    state = settled.state;
    // What the step itself brings about is true from here on, as it is live.
    for (const made of state.own ?? []) if (base[made] !== true) setFacts({ [made]: true });
    if (settled.person) return finish("person", settled.person);
    if (settled.ended) return finish("finished", settled.ended);
  }
  broken.push("It never reached an end.");
  return finish("person", "It never reached an end.");
}

type Route = { exits: { stepId: string; key: string }[] };

/** Ways through the steps, each taking at least one way out no earlier one took, so every way out is walked. */
function routes(def: Definition, most = 60): Route[] {
  const taken = new Set<string>();
  const out: Route[] = [];
  /** The way out to take from a step: one not taken yet, else one that leads to one not taken, else any. */
  const leads = (id: string | null, seen: Set<string>): boolean => {
    const step = stepById(def, id);
    if (!step || seen.has(step.id)) return false;
    const next = new Set([...seen, step.id]);
    return exitsOf(step).some((exit) => !taken.has(`${step.id}:${exit.key}`) || leads(exit.to, next));
  };
  for (let i = 0; i < most; i += 1) {
    if (!leads(def.start, new Set())) break;
    const exits: Route["exits"] = [];
    const visits = new Map<string, number>();
    let step = stepById(def, def.start);
    while (step && (visits.get(step.id) ?? 0) < 3 && exits.length < 120) {
      visits.set(step.id, (visits.get(step.id) ?? 0) + 1);
      const ways = exitsOf(step);
      if (!ways.length) break;
      const at: Step = step;
      const pick = ways.find((exit) => !taken.has(`${at.id}:${exit.key}`)) ?? ways.find((exit) => leads(exit.to, new Set([at.id]))) ?? ways[(visits.get(at.id)! - 1) % ways.length];
      taken.add(`${at.id}:${pick.key}`);
      exits.push({ stepId: at.id, key: pick.key });
      step = stepById(def, pick.to);
    }
    out.push({ exits });
  }
  return out;
}

/** Runs the whole test. `startAt` is a fixed weekday morning unless told, so the same draft always gives the same result. */
export function testWorkflow(def: Definition, name: string, env: Partial<Env> = {}): TestResult {
  const problems = checkDefinition(def, name).filter((row) => row.level === "error").map((row) => row.words);
  const trigger = triggerOf(def.trigger.key);
  if (problems.length || !trigger) return { passed: false, cases: [], problems, notes: [], reached: [], mostMessages: 0, aiWrites: 0 };
  const record = trigger.record;
  const full: Env = { startAt: env.startAt ?? Date.UTC(2027, 2, 2, 16, 0), timezone: env.timezone ?? "America/Chicago", hours: env.hours ?? [], company: env.company ?? "Your company" };
  const start = ordinaryFacts(record);
  if (def.trigger.only) Object.assign(start, factsFor(def.trigger.only, record, "yes", start) ?? {});
  const cases: TestCase[] = [];
  const add = (world: World) => cases.push(runWorld(def, record, world, full));

  // ── The ordinary path, then what goes wrong on it ──
  add({ id: "ordinary", title: "Nothing changes", kind: "scenario", facts: start });
  const ordinary = cases[0];
  const stopKeys = [...stopsOf(record, "always"), ...stopsOf(record, "offered").filter((fact) => def.settings.stopWhen.includes(fact.key))];
  const firstMessage = ordinary.messages[0]?.at;
  const acts = ordinary.trail.filter((row) => row.kind === "arrived" && row.at > full.startAt);
  // Just before the first thing it would do, or right after the start when it acts at once.
  const during = Math.max(60_000, (firstMessage ?? acts[0]?.at ?? full.startAt) - full.startAt - 60_000);
  for (const fact of stopKeys) add({ id: `stop:${fact.key}`, title: `${fact.stopWords ?? fact.label}, just before the first step it would take`, kind: "scenario", facts: start, changes: [{ afterMs: during, facts: { [fact.key]: true } }] });
  if (stopKeys[0]) add({ id: "unknown", title: "Selestial can't tell whether it should stop", kind: "scenario", facts: { ...start, [stopKeys[0].key]: null } });
  const actions = def.steps.filter((step): step is StepOf<"action"> => step.kind === "action" && reachable(def).has(step.id));
  if (actions.length) add({ id: "failure", title: "A step can't be done", kind: "scenario", facts: start, action: () => ({ kind: "failed", words: "It couldn't be done." }) });
  if (actions.some((step) => step.control === "approval" || step.approvalOver)) {
    const amount = RECORD_TYPES[record].amount;
    const limit = actions.find((step) => step.approvalOver)?.approvalOver?.amountCents;
    const over = amount && limit !== undefined ? { ...start, [amount]: limit + 1 } : start;
    add({ id: "declined", title: "A person says no to an approval", kind: "scenario", facts: over, approval: "declined" });
    add({ id: "unanswered", title: "Nobody answers an approval", kind: "scenario", facts: over, approval: "none" });
    if (amount && limit !== undefined) {
      for (const [id, cents, ask] of [["under", limit - 1, false], ["at", limit, false], ["over", limit + 1, true]] as const) {
        if (cents < 0) continue;
        const world: World = { id: `limit:${id}`, title: `The amount is ${money(cents)}, ${id === "at" ? "exactly your limit" : id === "under" ? "just under your limit" : "just over your limit"}`, kind: "scenario", facts: { ...start, [amount]: cents } };
        const one = runWorld(def, record, world, full);
        const wants = actions.every((step) => step.control !== "approval" && (!step.approvalOver || step.approvalOver.amountCents === limit));
        const did = one.trail.some((row) => actions.some((step) => step.id === row.stepId && step.approvalOver));
        if (wants && did && one.approvals > 0 !== ask && !def.steps.some((step) => step.kind === "ask")) one.broken.push(ask ? "It went without your approval." : "It asked for approval below your limit.");
        cases.push({ ...one, passed: one.broken.length === 0 });
      }
    }
  }

  // ── Every way through ──
  const notes: string[] = [];
  const walked = new Set<string>();
  for (const [index, route] of routes(def).entries()) {
    const script = new Map<string, string[]>();
    for (const exit of route.exits) script.set(exit.stepId, [...(script.get(exit.stepId) ?? []), exit.key]);
    const labels = route.exits.flatMap((exit) => {
      const step = stepById(def, exit.stepId)!;
      const ways = exitsOf(step);
      return ways.length > 1 ? [`${stepWords(step, record).title}: ${ways.find((way) => way.key === exit.key)?.label}`] : [];
    });
    const one = runWorld(def, record, { id: `path:${index + 1}`, title: labels.length ? labels.join(" · ") : "Straight through", kind: "path", facts: start, script }, full);
    for (const row of one.trail) if (row.stepId) walked.add(`${row.stepId}${row.exit ? `:${row.exit}` : ""}`);
    cases.push(one);
  }
  for (const one of cases) for (const row of one.trail) if (row.stepId) walked.add(`${row.stepId}${row.exit ? `:${row.exit}` : ""}`);
  const reached = new Set([...walked].map((key) => key.split(":")[0]));
  for (const step of def.steps) {
    if (!reachable(def).has(step.id)) continue;
    const words = stepWords(step, record).title;
    if (!reached.has(step.id)) notes.push(`“${words}” was never reached: a reason to stop always comes first.`);
    else for (const exit of exitsOf(step)) if (exitsOf(step).length > 1 && !walked.has(`${step.id}:${exit.key}`)) notes.push(`“${words}” never goes to “${exit.label}”: a reason to stop comes first, or an earlier rule already decides it.`);
  }
  return {
    passed: cases.every((one) => one.passed),
    cases,
    problems: [...new Set(cases.flatMap((one) => one.broken))],
    notes,
    reached: [...reached],
    mostMessages: Math.max(0, ...cases.map((one) => one.messages.length)),
    aiWrites: Math.max(0, ...cases.map((one) => one.messages.filter((message) => message.aiExample).length)),
  };
}
