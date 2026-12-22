/**
 * Whether a workflow can be published, and what to fix. Every problem names its step, so the canvas can point at it
 * and AI can be told exactly what it got wrong. Nothing here is a judgment of AI's: the same rules refuse a person's
 * draft and a generated one. Pure, and safe to load in the browser.
 */
import { designProblem, MESSAGE_SPECS } from "../messageDesign";
import { actionFits, actionOf, factOf, RECORD_TYPES, stopsOf, triggerOf, type ActionDef, type Fact, type RecordKind } from "./catalog";
import { exitsOf, LIMITS, stepById, type Condition, type Definition, type Group, type Op, type Step, type Wait } from "./types";

export type Problem = { stepId: string | null; level: "error" | "warning"; words: string };

export const OPS_FOR: Record<Fact["type"], readonly Op[]> = {
  yes_no: ["is"],
  number: ["more_than", "at_least", "less_than", "at_most", "is"],
  money: ["more_than", "at_least", "less_than", "at_most", "is"],
  choice: ["is", "is_not", "one_of"],
  text: ["is", "is_not"],
};

const ID = /^[a-z0-9_-]{1,40}$/i;
const WAIT_MINUTES = { minutes: 1, hours: 60, days: 1440, business_days: 1440 } as const;

export function waitProblem(wait: Wait): string | null {
  if (!Number.isInteger(wait.amount) || wait.amount < 1) return "Wait a whole number, at least 1.";
  if (wait.unit === "minutes" && wait.amount < 5) return "The shortest wait is 5 minutes.";
  if (wait.amount * WAIT_MINUTES[wait.unit] > LIMITS.waitDays * 1440) return `The longest wait is ${LIMITS.waitDays} days.`;
  return null;
}

export function conditionProblem(condition: Condition, record: RecordKind): string | null {
  const fact = factOf(record, condition.fact);
  if (!fact) return `“${condition.fact}” isn't something Selestial knows about ${RECORD_TYPES[record].plural}.`;
  if (!OPS_FOR[fact.type].includes(condition.op)) return `“${fact.label}” can't be compared that way.`;
  const { value } = condition;
  if (fact.type === "yes_no") return typeof value === "boolean" ? null : `“${fact.label}” is yes or no.`;
  if (fact.type === "number" || fact.type === "money") {
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return `“${fact.label}” needs a number.`;
    if (fact.type === "money" && !Number.isInteger(value)) return `“${fact.label}” needs an amount in whole cents.`;
    return null;
  }
  if (fact.type === "choice") {
    const known = new Set(fact.choices?.map((choice) => choice.value));
    const given = condition.op === "one_of" ? (Array.isArray(value) ? value : []) : [value];
    if (!given.length || given.some((one) => typeof one !== "string" || !known.has(one))) return `Choose from: ${fact.choices?.map((choice) => choice.label).join(", ")}.`;
    return null;
  }
  return typeof value === "string" && value.trim() && value.length <= 120 ? null : `“${fact.label}” needs a word or two to compare with.`;
}

export function groupProblem(group: Group, record: RecordKind): string | null {
  if (!group.conditions.length) return "Add at least one condition.";
  if (group.conditions.length > LIMITS.conditions) return `Use at most ${LIMITS.conditions} conditions here.`;
  for (const condition of group.conditions) {
    const problem = conditionProblem(condition, record);
    if (problem) return problem;
  }
  return null;
}

export function inputsProblem(action: ActionDef, inputs: Record<string, string | number | boolean> | undefined): string | null {
  const known = new Set(action.inputs.map((input) => input.key));
  for (const key of Object.keys(inputs ?? {})) if (!known.has(key)) return `“${key}” isn't a setting of “${action.label}”.`;
  for (const input of action.inputs) {
    const value = inputs?.[input.key];
    if (value === undefined || value === "") {
      if (input.required) return `Fill in “${input.label}”.`;
      continue;
    }
    if (input.type === "text") {
      if (typeof value !== "string" || !value.trim()) return `Fill in “${input.label}”.`;
      if (value.length > input.max) return `“${input.label}” is too long: at most ${input.max} characters.`;
    }
    if (input.type === "number" && (typeof value !== "number" || !Number.isInteger(value) || value < input.min || value > input.max)) return `“${input.label}” must be a whole number from ${input.min} to ${input.max}.`;
    if (input.type === "choice" && !input.choices.some((choice) => choice.value === value)) return `“${input.label}” must be one of: ${input.choices.map((choice) => choice.label).join(", ")}.`;
  }
  return null;
}

/** The steps a record can reach from the start. */
export function reachable(def: Definition): Set<string> {
  const seen = new Set<string>();
  const queue = def.start ? [def.start] : [];
  while (queue.length) {
    const id = queue.pop()!;
    const step = stepById(def, id);
    if (!step || seen.has(id)) continue;
    seen.add(id);
    for (const exit of exitsOf(step)) if (exit.to) queue.push(exit.to);
  }
  return seen;
}

const isMessage = (step: Step) => step.kind === "action" && step.control !== "manual" && actionOf(step.action)?.message !== undefined;

/** A circle a record could go around without waiting at least an hour each time. Returns a step on it. */
function busyCircle(def: Definition): string | null {
  const pauses = (step: Step) => (step.kind === "wait" && step.wait.amount * WAIT_MINUTES[step.wait.unit] >= 60) || (step.kind === "ask" && step.within.amount * WAIT_MINUTES[step.within.unit] >= 60);
  const state = new Map<string, "open" | "done">();
  const visit = (id: string): string | null => {
    const step = stepById(def, id);
    if (!step || pauses(step) || state.get(id) === "done") return null;
    if (state.get(id) === "open") return id;
    state.set(id, "open");
    for (const exit of exitsOf(step)) {
      const found = exit.to ? visit(exit.to) : null;
      if (found) return found;
    }
    state.set(id, "done");
    return null;
  };
  for (const step of def.steps) {
    const found = visit(step.id);
    if (found) return found;
  }
  return null;
}

/** The most messages one record could be sent along any path without going around a circle. */
export function mostMessages(def: Definition): number {
  const best = (id: string | null, seen: ReadonlySet<string>): number => {
    const step = stepById(def, id);
    if (!step || seen.has(step.id)) return 0;
    const next = new Set([...seen, step.id]);
    return (isMessage(step) ? 1 : 0) + Math.max(0, ...exitsOf(step).map((exit) => best(exit.to, next)));
  };
  // Bounded by the step limit; a graph this small has few enough paths for a direct walk except when every step
  // branches, so past a size the count of message steps is used instead, which is never too low.
  const branches = def.steps.filter((step) => exitsOf(step).length > 1).length;
  return branches > 12 ? def.steps.filter(isMessage).length : best(def.start, new Set());
}

export function checkDefinition(def: Definition, name = "Workflow"): Problem[] {
  const out: Problem[] = [];
  const error = (stepId: string | null, words: string) => out.push({ stepId, level: "error", words });
  const warn = (stepId: string | null, words: string) => out.push({ stepId, level: "warning", words });

  if (!name.trim()) error(null, "Give the workflow a name.");
  const trigger = triggerOf(def.trigger.key);
  if (!trigger) {
    error(null, def.trigger.key ? "What starts this workflow isn't something Selestial records." : "Choose what starts this workflow.");
    return out;
  }
  const record = trigger.record;
  if (def.trigger.only) {
    const problem = groupProblem(def.trigger.only, record);
    if (problem) error(null, `Which ${RECORD_TYPES[record].plural}: ${problem}`);
  }
  if (!def.steps.length || !def.start) error(null, "Add the first step.");
  if (def.steps.length > LIMITS.steps) error(null, `Use at most ${LIMITS.steps} steps.`);

  const ids = new Set<string>();
  for (const step of def.steps) {
    if (!ID.test(step.id)) error(step.id, "This step has no valid id.");
    if (ids.has(step.id)) error(step.id, "Two steps share an id.");
    ids.add(step.id);
  }
  if (def.start && !ids.has(def.start)) error(null, "The first step is missing.");

  for (const step of def.steps) {
    if (step.title !== undefined && (step.title.length > LIMITS.title || !step.title.trim())) error(step.id, `Keep the step's name under ${LIMITS.title} characters.`);
    for (const exit of exitsOf(step)) {
      if (exit.to === null) error(step.id, exit.label ? `Connect “${exit.label}” to a step, or to an End.` : "Connect this to the next step, or to an End.");
      else if (!ids.has(exit.to)) error(step.id, `${exit.label ? `“${exit.label}”` : "This"} leads to a step that isn't here.`);
    }
    if (step.kind === "wait") {
      const problem = waitProblem(step.wait);
      if (problem) error(step.id, problem);
    }
    if (step.kind === "wait_for") {
      const problem = groupProblem(step.until, record) ?? waitProblem(step.within);
      if (problem) error(step.id, problem);
    }
    if (step.kind === "check") {
      const problem = groupProblem(step.when, record);
      if (problem) error(step.id, problem);
      if (step.unknown !== null && step.unknown === step.yes && step.yes !== step.no) warn(step.id, "“Not known” does the same as “Yes”. Send it to a person if that isn't what you meant.");
    }
    if (step.kind === "choose") {
      if (step.options.length < 1 || step.options.length > LIMITS.options) error(step.id, `Use 1 to ${LIMITS.options} options.`);
      if (new Set(step.options.map((option) => option.id)).size !== step.options.length) error(step.id, "Two options share an id.");
      for (const option of step.options) {
        const problem = !option.label.trim() || option.label.length > 60 ? "Name each option in a few words." : groupProblem(option.when, record);
        if (problem) error(step.id, `${option.label.trim() ? `“${option.label}”: ` : ""}${problem}`);
      }
    }
    if (step.kind === "ask") {
      if (!step.question.trim() || step.question.length > 300) error(step.id, "Write the question, in up to 300 characters.");
      const problem = waitProblem(step.within);
      if (problem) error(step.id, problem);
    }
    if (step.kind === "end" && step.note !== undefined && step.note.length > 200) error(step.id, "Keep the note under 200 characters.");
    if (step.kind !== "action") continue;
    const action = actionOf(step.action);
    if (!action) {
      error(step.id, "Selestial doesn't have an action with that name.");
      continue;
    }
    const fits = actionFits(action, record);
    if (!fits.ok) {
      error(step.id, `${action.label}: ${fits.why}`);
      continue;
    }
    const problem = inputsProblem(action, step.inputs);
    if (problem) error(step.id, problem);
    if (action.message) {
      const design = designProblem(step.message, MESSAGE_SPECS[action.message.kind]);
      if (design) error(step.id, design);
    } else if (step.message) error(step.id, "This step doesn't send a message.");
    if (step.approvalOver) {
      if (!RECORD_TYPES[record].amount) error(step.id, `${RECORD_TYPES[record].label}s have no amount, so there is nothing to compare your approval limit with.`);
      if (!Number.isInteger(step.approvalOver.amountCents) || step.approvalOver.amountCents < 0 || step.approvalOver.amountCents > 100_000_000) error(step.id, "The approval limit must be an amount in dollars and cents, up to $1,000,000.");
    }
    if (step.onFailure === "continue" && action.message) warn(step.id, "If this message can't go, the workflow carries on without it.");
  }

  const reached = reachable(def);
  for (const step of def.steps) if (!reached.has(step.id)) warn(step.id, "Nothing leads to this step, so it never runs.");
  const circle = busyCircle(def);
  if (circle) error(circle, "Records could go around this circle without stopping. Add a wait of at least an hour inside it.");

  const { settings } = def;
  if (!Number.isInteger(settings.maxMessages) || settings.maxMessages < 0 || settings.maxMessages > LIMITS.messages) error(null, `Allow 0 to ${LIMITS.messages} messages for each ${RECORD_TYPES[record].label.toLowerCase()}.`);
  if (!Number.isInteger(settings.endAfterDays) || settings.endAfterDays < 1 || settings.endAfterDays > LIMITS.lifeDays) error(null, `End it after 1 to ${LIMITS.lifeDays} days.`);
  const offered = new Set(stopsOf(record, "offered").map((fact) => fact.key));
  for (const key of settings.stopWhen) if (!offered.has(key)) error(null, `“${factOf(record, key)?.label ?? key}” can't be a reason to stop here.`);
  if (settings.window) {
    const { fromMinute, untilMinute, days } = settings.window;
    if (![fromMinute, untilMinute].every((minute) => Number.isInteger(minute) && minute >= 0 && minute <= 1440) || fromMinute >= untilMinute || untilMinute - fromMinute < 60) error(null, "Sending hours must be at least an hour, and end after they start.");
    if (!days.length || days.some((day) => !Number.isInteger(day) || day < 0 || day > 6) || new Set(days).size !== days.length) error(null, "Choose at least one day to send on.");
  }
  if (!out.some((row) => row.level === "error")) {
    const most = mostMessages(def);
    if (most > settings.maxMessages) warn(null, `The steps could send ${most} messages, and you allow ${settings.maxMessages}. At the limit the ${RECORD_TYPES[record].label.toLowerCase()} goes to a person instead.`);
    if (most > 0 && settings.maxMessages === 0) error(null, "This workflow sends messages, and you allow none.");
  }
  return out;
}

export const publishable = (problems: readonly Problem[]) => !problems.some((problem) => problem.level === "error");

/** The pieces of work this workflow takes on for each record (catalog.ts `claim`). */
export function claimsOf(def: Definition): string[] {
  const reached = reachable(def);
  return [...new Set(def.steps.flatMap((step) => (step.kind === "action" && reached.has(step.id) ? (actionOf(step.action)?.claim ?? []) : [])))].sort();
}
