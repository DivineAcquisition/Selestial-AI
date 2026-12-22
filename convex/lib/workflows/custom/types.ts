/**
 * A workflow a company makes itself (docs/workflows/16-workspace-build.md). The five workflows Selestial built each
 * compile to one setting; these are real paths: steps joined by connections, each step naming one thing Selestial can
 * do (catalog.ts). The same definition is checked (check.ts), tested (simulate.ts) and run (runner.ts), always through
 * the same evaluator (engine.ts), so a test and the live work can't disagree about what comes next.
 *
 * Where a step sits on the canvas is stored apart from this (`Layout`): moving a step changes nothing about what
 * runs, so it never undoes a test. Reconnecting one does. Pure, and safe to load in the browser.
 */
import { v } from "convex/values";

import { literals } from "../../statuses";
import { messageDesignValidator } from "../messageDesign";

export const LIMITS = {
  steps: 40,
  conditions: 8,
  options: 6,
  name: 80,
  title: 80,
  text: 600,
  messages: 10,
  /** The longest one wait may be, and the longest a record may stay in a workflow. */
  waitDays: 180,
  lifeDays: 365,
  /** How many times one record may pass one step, and all steps, before it stops for a person. */
  visitsPerStep: 12,
  moves: 200,
} as const;

export const WAIT_UNITS = ["minutes", "hours", "days", "business_days"] as const;
export const waitValidator = v.object({ amount: v.number(), unit: literals(WAIT_UNITS) });
export type Wait = typeof waitValidator.type;

export const OPS = ["is", "is_not", "more_than", "at_least", "less_than", "at_most", "one_of"] as const;
export type Op = (typeof OPS)[number];
export const conditionValidator = v.object({ fact: v.string(), op: literals(OPS), value: v.union(v.string(), v.number(), v.boolean(), v.array(v.string())) });
export type Condition = typeof conditionValidator.type;

/** `all`: every one must be true. `any`: one is enough. */
export const groupValidator = v.object({ match: v.union(v.literal("all"), v.literal("any")), conditions: v.array(conditionValidator) });
export type Group = typeof groupValidator.type;

/** How much a person decides before a step goes. The words themselves are the message design's (standard, exact, AI). */
export const CONTROLS = ["automatic", "approval", "manual"] as const;
export type Control = (typeof CONTROLS)[number];

const to = v.union(v.string(), v.null());
const base = { id: v.string(), title: v.optional(v.string()) };

export const stepValidator = v.union(
  v.object({ ...base, kind: v.literal("wait"), wait: waitValidator, next: to }),
  /** Waits until something is true, for at most `within`. */
  v.object({ ...base, kind: v.literal("wait_for"), until: groupValidator, within: waitValidator, happened: to, timedOut: to }),
  /** Yes, no, or not known. Not known is its own way out and is never read as no. */
  v.object({ ...base, kind: v.literal("check"), when: groupValidator, yes: to, no: to, unknown: to }),
  /** The first option that is true, in order; otherwise the fallback. */
  v.object({ ...base, kind: v.literal("choose"), options: v.array(v.object({ id: v.string(), label: v.string(), when: groupValidator, next: to })), otherwise: to }),
  /** Does one thing from the catalog. */
  v.object({
    ...base,
    kind: v.literal("action"),
    action: v.string(),
    inputs: v.optional(v.record(v.string(), v.union(v.string(), v.number(), v.boolean()))),
    message: v.optional(messageDesignValidator),
    control: literals(CONTROLS),
    /** A person approves first when the record's amount is above this, whatever `control` says. */
    approvalOver: v.optional(v.object({ amountCents: v.number(), currency: v.literal("USD") })),
    next: to,
    /** When it can't be done: hand the record to a person, carry on to the next step, or stop. */
    onFailure: v.union(v.literal("person"), v.literal("continue"), v.literal("stop")),
  }),
  /** Asks a person a yes or no question and waits for the answer. */
  v.object({ ...base, kind: v.literal("ask"), question: v.string(), within: waitValidator, approved: to, declined: to, timedOut: to }),
  v.object({ ...base, kind: v.literal("end"), outcome: v.union(v.literal("done"), v.literal("person")), note: v.optional(v.string()) }),
);
export type Step = typeof stepValidator.type;
export type StepKind = Step["kind"];
export type StepOf<K extends StepKind> = Extract<Step, { kind: K }>;

export const definitionValidator = v.object({
  trigger: v.object({ key: v.string(), only: v.optional(groupValidator) }),
  start: to,
  steps: v.array(stepValidator),
  settings: v.object({
    /** The stop conditions the owner added, by fact. The catalog's own (`stop: "always"`) apply whatever is here. */
    stopWhen: v.array(v.string()),
    /** When messages may go, on the company's clock. Absent: the agent's own sending hours alone. Never widens them. */
    window: v.optional(v.object({ fromMinute: v.number(), untilMinute: v.number(), days: v.array(v.number()) })),
    /** The most messages one record gets from this workflow. */
    maxMessages: v.number(),
    /** A record still in the workflow after this many days stops for a person. */
    endAfterDays: v.number(),
    /** Whether a record that finished may start again when the trigger happens again. */
    again: v.boolean(),
  }),
});
export type Definition = typeof definitionValidator.type;

export const layoutValidator = v.object({
  positions: v.record(v.string(), v.object({ x: v.number(), y: v.number() })),
  collapsed: v.array(v.string()),
});
export type Layout = typeof layoutValidator.type;
export const NO_LAYOUT: Layout = { positions: {}, collapsed: [] };

/** Every way out of a step: its key on the step, and what a person reads on the line. */
export type Exit = { key: string; label: string; to: string | null };

export function exitsOf(step: Step): Exit[] {
  switch (step.kind) {
    case "wait":
      return [{ key: "next", label: "", to: step.next }];
    case "wait_for":
      return [
        { key: "happened", label: "Happened", to: step.happened },
        { key: "timedOut", label: "Didn't in time", to: step.timedOut },
      ];
    case "check":
      return [
        { key: "yes", label: "Yes", to: step.yes },
        { key: "no", label: "No", to: step.no },
        { key: "unknown", label: "Not known", to: step.unknown },
      ];
    case "choose":
      return [...step.options.map((option) => ({ key: `option:${option.id}`, label: option.label, to: option.next })), { key: "otherwise", label: "Otherwise", to: step.otherwise }];
    case "action":
      return [{ key: "next", label: "", to: step.next }];
    case "ask":
      return [
        { key: "approved", label: "Yes", to: step.approved },
        { key: "declined", label: "No", to: step.declined },
        { key: "timedOut", label: "No answer", to: step.timedOut },
      ];
    case "end":
      return [];
  }
}

/** The step with one of its ways out leading somewhere else. A way out it doesn't have changes nothing. */
export function withExit(step: Step, key: string, target: string | null): Step {
  if (!exitsOf(step).some((exit) => exit.key === key)) return step;
  if (step.kind === "choose" && key.startsWith("option:")) return { ...step, options: step.options.map((option) => (`option:${option.id}` === key ? { ...option, next: target } : option)) };
  return { ...step, [key]: target } as Step;
}

export const stepById = (def: Pick<Definition, "steps">, id: string | null | undefined): Step | undefined => (id ? def.steps.find((step) => step.id === id) : undefined);

/** What identifies a definition's behavior: the same words, rules and connections in any key order. Never the layout. */
export function definitionKey(def: Definition): string {
  const sorted = (value: unknown): unknown =>
    Array.isArray(value) ? value.map(sorted) : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).filter(([, one]) => one !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, one]) => [key, sorted(one)])) : value;
  const text = JSON.stringify(sorted({ ...def, steps: [...def.steps].sort((a, b) => (a.id < b.id ? -1 : 1)) }));
  // Two independent 32-bit FNV-1a passes: an identity for comparing drafts and tests, not a security boundary.
  let a = 0x811c9dc5;
  let b = 0xc9dc5118;
  for (let i = 0; i < text.length; i += 1) {
    a = Math.imul(a ^ text.charCodeAt(i), 0x01000193) >>> 0;
    b = Math.imul(b ^ text.charCodeAt(text.length - 1 - i), 0x01000193) >>> 0;
  }
  return `${a.toString(16).padStart(8, "0")}${b.toString(16).padStart(8, "0")}:${text.length}`;
}
