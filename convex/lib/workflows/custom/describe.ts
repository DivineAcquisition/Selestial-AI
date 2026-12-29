/** A workflow in the owner's words: each step, each rule, what publishing it means and what a new version changes. Pure. */
import { designSummary } from "../messageDesign";
import { actionOf, AGENT_LABELS, factOf, RECORD_TYPES, stopsOf, triggerOf, type RecordKind } from "./catalog";
import { claimsOf, mostMessages, reachable } from "./check";
import { waitWords } from "./engine";
import { exitsOf, stepById, type Condition, type Definition, type Group, type Step } from "./types";

export const money = (cents: number): string => `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
const OP_WORDS: Record<Condition["op"], string> = { is: "is", is_not: "is not", more_than: "is more than", at_least: "is at least", less_than: "is less than", at_most: "is at most", one_of: "is one of" };

export function conditionWords(condition: Condition, record: RecordKind): string {
  const fact = factOf(record, condition.fact);
  if (!fact) return "Something Selestial doesn't know";
  if (fact.type === "yes_no") return condition.value === false ? `Not: ${fact.label.charAt(0).toLowerCase()}${fact.label.slice(1)}` : fact.label;
  const one = (value: unknown) => (fact.type === "money" && typeof value === "number" ? money(value) : fact.type === "choice" ? (fact.choices?.find((choice) => choice.value === value)?.label ?? String(value)) : `${String(value)}${fact.unit ? ` ${fact.unit}` : ""}`);
  return `${fact.label} ${OP_WORDS[condition.op]} ${Array.isArray(condition.value) ? condition.value.map(one).join(" or ") : one(condition.value)}`;
}

const lower = (words: string): string => (/^[A-Z][a-z' ]/.test(words) ? words.charAt(0).toLowerCase() + words.slice(1) : words);
/** Conditions as one sentence, starting with a capital. `lead`: what comes before it, so it goes on from there. */
export const groupWords = (group: Group, record: RecordKind, lead = ""): string => {
  const words = group.conditions.map((condition, index) => (index || lead ? lower(conditionWords(condition, record)) : conditionWords(condition, record))).join(group.match === "all" ? ", and " : ", or ");
  return words && `${lead}${words}`;
};

const clock = (minute: number): string => {
  const hour = Math.floor(minute / 60) % 24;
  const rest = minute % 60;
  return `${hour % 12 === 0 ? 12 : hour % 12}${rest ? `:${String(rest).padStart(2, "0")}` : ""}${hour < 12 ? "am" : "pm"}`;
};
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
export function windowWords(window: Definition["settings"]["window"]): string {
  if (!window) return "The agent's own sending hours";
  const days = [...window.days].sort();
  const which = days.length === 7 ? "every day" : days.join() === "1,2,3,4,5" ? "Monday to Friday" : days.map((day) => DAYS[day]).join(", ");
  return `${clock(window.fromMinute)} to ${window.untilMinute === 1440 ? "midnight" : clock(window.untilMinute)}, ${which}, on your company's clock`;
}

/** The step's name on the canvas and the line under it. */
export function stepWords(step: Step, record: RecordKind): { title: string; detail: string; owner: string } {
  const title = (fallback: string) => step.title?.trim() || fallback;
  switch (step.kind) {
    case "wait":
      return { title: title(`Wait ${waitWords(step.wait)}`), detail: "Then everything is checked again", owner: "Selestial" };
    case "wait_for":
      return { title: title("Wait for something to happen"), detail: `${groupWords(step.until, record) || "Nothing chosen yet"}, for up to ${waitWords(step.within)}`, owner: "Selestial" };
    case "check":
      return { title: title("Yes or no"), detail: groupWords(step.when, record) || "Nothing chosen yet", owner: "Selestial" };
    case "choose":
      return { title: title("Choose a path"), detail: `The first that is true: ${step.options.map((option) => option.label).join(", ") || "nothing yet"}`, owner: "Selestial" };
    case "ask":
      return { title: title("Ask a person"), detail: step.question || "No question yet", owner: "You" };
    case "end":
      return { title: title(step.outcome === "person" ? "Hand to a person" : "End"), detail: step.note ?? (step.outcome === "person" ? "The workflow stops and a person decides" : "The workflow is finished with this record"), owner: step.outcome === "person" ? "You" : "Selestial" };
    case "action": {
      const action = actionOf(step.action);
      const parts: string[] = [];
      if (step.control === "manual") parts.push("A person does it");
      else if (step.control === "approval") parts.push("You approve it each time");
      else if (step.approvalOver) parts.push(`You approve it above ${money(step.approvalOver.amountCents)}`);
      if (action?.message) parts.push(designSummary(step.message));
      if (step.action === "team.ask_agent" && step.inputs?.then === "wait") parts.push("Waits until the agent has finished");
      return { title: title(action?.label ?? "Something Selestial can't do"), detail: parts.join(" · ") || (action?.detail ?? ""), owner: action?.agent ? AGENT_LABELS[action.agent] : step.action === "team.ask_agent" && typeof step.inputs?.agent === "string" ? (AGENT_LABELS[step.inputs.agent] ?? "An agent") : "Selestial" };
    }
  }
}

/** The agents whose work this workflow does, first the one the record belongs to. */
export function agentsOf(def: Definition): string[] {
  const record = triggerOf(def.trigger.key)?.record;
  const out = new Set<string>();
  for (const step of def.steps) {
    if (step.kind !== "action") continue;
    const agent = step.action === "team.ask_agent" ? step.inputs?.agent : actionOf(step.action)?.agent;
    if (typeof agent === "string") out.add(agent);
  }
  const home = record ? RECORD_TYPES[record].agent : null;
  return [...(home ? [home] : []), ...[...out].filter((agent) => agent !== home)];
}

export type Publication = {
  /** One sentence: what starts it and for which records. */
  starts: string;
  contacts: string[];
  mostMessages: number;
  hours: string;
  stops: string[];
  approvals: string[];
  /** What Selestial does by itself today that this takes over, for the records in it. */
  replaces: string[];
  usage: string[];
};

/** What publishing this means, before anyone publishes it. */
export function publicationOf(def: Definition): Publication | null {
  const trigger = triggerOf(def.trigger.key);
  if (!trigger) return null;
  const record = trigger.record;
  const reached = reachable(def);
  const steps = def.steps.filter((step) => reached.has(step.id));
  const actions = steps.flatMap((step) => {
    const action = step.kind === "action" ? actionOf(step.action) : undefined;
    return step.kind === "action" && action ? [{ step, action }] : [];
  });
  const most = Math.min(mostMessages(def), def.settings.maxMessages);
  const approvals = actions.flatMap(({ step, action }) => (step.control === "approval" ? [`${action.label}: every time`] : step.approvalOver ? [`${action.label}: above ${money(step.approvalOver.amountCents)}`] : step.control === "manual" ? [`${action.label}: a person does it`] : []));
  const ai = actions.filter(({ step, action }) => action.cost === "ai" || step.message?.mode === "personalize" || step.message?.mode === "instructions").length;
  const each = `for each ${RECORD_TYPES[record].label.toLowerCase()}`;
  // Cover is paid for as Dispatch's own texts, not as this workflow's messages, so the review says so beside them.
  const asked = actions.filter(({ step, action }) => action.alsoContacts && step.control !== "manual").reduce((sum, { step }) => sum + Number(step.inputs?.max_attempts ?? 0), 0);
  return {
    starts: `${trigger.label}${def.trigger.only ? groupWords(def.trigger.only, record, ", only when ") : ""}. It starts for new ones from the moment you publish; ${RECORD_TYPES[record].plural} from before are not added.`,
    contacts: [...new Set(actions.filter(({ step }) => step.control !== "manual").flatMap(({ action }) => [...(action.message ? [action.message.to] : []), ...(action.alsoContacts ? [action.alsoContacts] : [])]))],
    mostMessages: most,
    hours: windowWords(def.settings.window),
    stops: [...stopsOf(record, "always"), ...stopsOf(record, "offered").filter((fact) => def.settings.stopWhen.includes(fact.key))].map((fact) => fact.stopWords ?? fact.label),
    approvals: [...new Set(approvals), ...steps.flatMap((step) => (step.kind === "ask" ? [`Asks a person: ${step.question}`] : []))],
    replaces: [...new Set(actions.flatMap(({ action }) => action.replaces ?? []))],
    usage: [
      ...(most ? [`Up to ${most} ${most === 1 ? "message" : "messages"} ${each}, at your usual rates`] : asked ? [] : ["No messages"]),
      ...(asked ? [`Dispatch's texts to up to ${asked} ${asked === 1 ? "cleaner" : "cleaners"} ${each}, at your usual rates`] : []),
      ...(ai ? [`AI writes or works on up to ${ai} ${ai === 1 ? "step" : "steps"} ${each}, charged in credits when it does`] : []),
    ],
  };
}

export type Change = { label: string; before: string; after: string };

/** What a new version changes, step by step. Moving a step on the canvas is never listed: it changes nothing. */
export function changesBetween(before: Definition | null, after: Definition): Change[] {
  const record = triggerOf(after.trigger.key)?.record;
  if (!before || !record) return [];
  const out: Change[] = [];
  const add = (label: string, a: string, b: string) => {
    if (a !== b) out.push({ label, before: a || "None", after: b || "None" });
  };
  const start = (def: Definition) => {
    const trigger = triggerOf(def.trigger.key);
    return `${trigger?.label ?? "Nothing"}${def.trigger.only && trigger ? groupWords(def.trigger.only, trigger.record, ", only when ") : ""}`;
  };
  add("Starts when", start(before), start(after));
  const name = (def: Definition, id: string | null) => {
    const step = stepById(def, id);
    return step ? stepWords(step, record).title : id === null ? "Nothing" : "A missing step";
  };
  /** What a step says, a line for each part. `same` is what decides whether that part changed: a way out by where it leads, not by that step's name. */
  const parts = (def: Definition, step: Step): { words: string; same: string }[] => {
    const words = stepWords(step, record);
    const extra = step.kind === "action" ? [step.message && step.message.mode !== "standard" ? [step.message.subject, step.message.body, step.message.instructions].filter(Boolean).join("\n") : "", Object.entries(step.inputs ?? {}).map(([key, value]) => `${key}: ${value}`).join(", "), `if it fails: ${step.onFailure}`].filter(Boolean).join(" · ") : "";
    return [...[words.title, words.detail, extra].map((one) => ({ words: one, same: one })), { words: exitsOf(step).map((exit) => `${exit.label || "Then"}: ${name(def, exit.to)}`).join("; "), same: exitsOf(step).map((exit) => `${exit.label}|${exit.to}`).join() }];
  };
  const lines = (all: { words: string }[]) => all.map((part) => part.words).filter(Boolean).join("\n");
  const full = (def: Definition, step: Step) => lines(parts(def, step));
  for (const step of after.steps) {
    const old = stepById(before, step.id);
    if (!old) out.push({ label: "Added", before: "None", after: full(after, step) });
    else {
      const [was, is] = [parts(before, old), parts(after, step)];
      const differs = is.map((part, index) => part.same !== was[index].same);
      if (differs.some(Boolean)) out.push({ label: differs[0] ? "Changed" : stepWords(step, record).title, before: lines(was.filter((_, index) => differs[index])) || "None", after: lines(is.filter((_, index) => differs[index])) || "None" });
    }
  }
  for (const step of before.steps) if (!stepById(after, step.id)) out.push({ label: "Removed", before: full(before, step), after: "None" });
  if (before.start !== after.start) out.push({ label: "First step", before: name(before, before.start), after: name(after, after.start) });
  add("Sending hours", windowWords(before.settings.window), windowWords(after.settings.window));
  add("Most messages", String(before.settings.maxMessages), String(after.settings.maxMessages));
  add("Ends after", `${before.settings.endAfterDays} days`, `${after.settings.endAfterDays} days`);
  add("Runs again for the same record", before.settings.again ? "Yes" : "No", after.settings.again ? "Yes" : "No");
  const stops = (def: Definition) => def.settings.stopWhen.map((key) => factOf(record, key)?.stopWords ?? key).sort().join(", ");
  add("Also stops when", stops(before), stops(after));
  return out;
}

/** Whether two workflows would do the same work for the same kind of record. */
export function sameWork(a: Definition, b: Definition): string[] {
  const claims = new Set(claimsOf(b));
  return triggerOf(a.trigger.key)?.record === triggerOf(b.trigger.key)?.record ? claimsOf(a).filter((claim) => claims.has(claim)) : [];
}
