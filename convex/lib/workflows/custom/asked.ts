/**
 * How AI writes a workflow. A model fills in a flat form (one row per step, plain values); this turns it into the same
 * operations the canvas makes (edit.ts) and back again, so what AI reads, writes and gets told is one shape, and
 * nothing it writes reaches a draft except through those operations.
 *
 * A model's input is untrusted: an action, a fact, a setting or a choice Selestial doesn't have is refused by name,
 * with what there is instead. Money is read as dollars and kept as whole cents. Pure.
 */
import type { Field } from "../../chat/fields";
import { cleanDesign, MESSAGE_MODES, type MessageDesign } from "../messageDesign";
import { actionOf, factOf, RECORD_TYPES, TRIGGERS, triggerOf, type ActionDef, type RecordKind } from "./catalog";
import { presetInputs, startFrom, type Edit } from "./edit";
import { CONTROLS, exitsOf, LIMITS, OPS, stepById, WAIT_UNITS, type Condition, type Definition, type Group, type Step, type StepOf, type Wait } from "./types";

export class AskProblem extends Error {}
const wrong = (words: string): never => {
  throw new AskProblem(words);
};

const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
const KINDS = ["wait", "wait_for", "check", "choose", "action", "ask", "end"] as const;
const EXITS = ["next", "yes", "no", "unknown", "happened", "timedOut", "approved", "declined", "otherwise"] as const;
/** Where a path may lead besides a step: finished, or finished and handed to a person. */
const DONE = "done";
const PERSON = "person";

// ── The form ────────────────────────────────────────────────────────────────

const condition: Field = {
  type: "object",
  properties: {
    fact: { type: "string", max: 40, description: "A fact's key from workflow_building_blocks." },
    is: { type: "string", enum: OPS, description: "How to compare." },
    value: { type: "string", max: 200, optional: true, description: "yes or no; a number; dollars for money (2000 or 1999.99); or the choice's value." },
    values: { type: "array", maxItems: 10, items: { type: "string", max: 200 }, optional: true, description: "For one_of only." },
  },
};
const group = (description: string): Field => ({
  type: "object",
  optional: true,
  description,
  properties: { match: { type: "string", enum: ["all", "any"] }, conditions: { type: "array", items: condition, maxItems: LIMITS.conditions, minItems: 1 } },
});

const stepProperties: Record<string, Field> = {
  id: { type: "string", max: 40, description: "Short and unique, for example wait_1." },
  kind: { type: "string", enum: KINDS, optional: true, description: "wait: a set time. wait_for: until something is true, at most a set time. check: yes, no or not known. choose: the first option that is true. action: does one thing. ask: a person answers yes or no. end: finishes." },
  title: { type: "string", max: LIMITS.title, optional: true, description: "Only when the usual name isn't clear enough." },
  amount: { type: "number", min: 0, max: 1000, optional: true, description: "wait, wait_for, ask: how long (at most, for the last two)." },
  unit: { type: "string", enum: WAIT_UNITS, optional: true },
  when: group("check: what to look at. wait_for: what it waits for."),
  options: { type: "array", maxItems: LIMITS.options, optional: true, description: "choose only, in order.", items: { type: "object", properties: { label: { type: "string", max: 60 }, match: { type: "string", enum: ["all", "any"] }, conditions: { type: "array", items: condition, maxItems: LIMITS.conditions, minItems: 1 }, to: { type: "string", max: 40, optional: true, description: "Where this option leads." } } } },
  action: { type: "string", max: 60, optional: true, description: "action only: an action's key from workflow_building_blocks." },
  settings: { type: "array", maxItems: 8, optional: true, description: "action only: that action's settings.", items: { type: "object", properties: { key: { type: "string", max: 40 }, value: { type: "string", max: LIMITS.text } } } },
  message: {
    type: "object",
    optional: true,
    description: "action only, for one that sends a message. standard: the agent's own words. exact: the person's words, nothing written by AI. personalize: their words, and AI writes one sentence at {personal_line}. instructions: AI writes it from what you say here. Use only the message's own {fields}; never type a price or a link.",
    properties: { mode: { type: "string", enum: MESSAGE_MODES }, subject: { type: "string", max: 160, optional: true }, body: { type: "string", max: 3000, optional: true }, instructions: { type: "string", max: 600, optional: true } },
  },
  control: { type: "string", enum: CONTROLS, optional: true, description: "action only. automatic (default), approval: a person approves each one first, manual: a person does it themselves." },
  askAboveDollars: { type: "number", min: 0, max: 10_000_000, optional: true, description: "action only: a person approves first when the record's amount is above this." },
  onFailure: { type: "string", enum: ["person", "continue", "stop"], optional: true, description: "action only, when it can't be done. Default person." },
  question: { type: "string", max: 300, optional: true, description: "ask only." },
  outcome: { type: "string", enum: ["done", "person"], optional: true, description: "end only." },
  note: { type: "string", max: 300, optional: true, description: "end only: what the person should know." },
  to: {
    type: "object",
    optional: true,
    description: `Where each way out leads: a step's id, "${DONE}" (finished) or "${PERSON}" (finished, a person takes it from here). wait and action: next (left out, it leads to the next step in the list). check: yes, no, unknown. wait_for: happened, timedOut. ask: approved, declined, timedOut. choose: otherwise.`,
    properties: Object.fromEntries(EXITS.map((key) => [key, { type: "string", max: 40, optional: true }])),
  },
};
const step = (description: string): Extract<Field, { type: "object" }> => ({ type: "object", description, properties: stepProperties });

const settings: Field = {
  type: "object",
  optional: true,
  description: "Rules for the whole workflow. Name only what should change.",
  properties: {
    stopWhen: { type: "array", maxItems: 12, optional: true, items: { type: "string", max: 40 }, description: "Extra reasons to stop, by fact key. The always-on ones apply anyway." },
    from: { type: "string", max: 5, optional: true, description: "Messages go from this time, company time, 24-hour (09:00). Needs until." },
    until: { type: "string", max: 5, optional: true },
    days: { type: "array", maxItems: 7, optional: true, items: { type: "string", enum: DAYS } },
    anyAllowedTime: { type: "boolean", optional: true, description: "true removes the workflow's own hours. The agent's sending hours still apply." },
    maxMessages: { type: "number", integer: true, min: 0, max: LIMITS.messages, optional: true, description: "The most messages one record gets." },
    endAfterDays: { type: "number", integer: true, min: 1, max: LIMITS.lifeDays, optional: true },
    again: { type: "boolean", optional: true, description: "Whether a record that finished may start again." },
  },
};

export const WORKFLOW_FORM: Record<string, Field> = {
  name: { type: "string", max: LIMITS.name, optional: true },
  trigger: { type: "string", enum: TRIGGERS.map((row) => row.key), optional: true, description: "What starts it. Required for a new workflow without a template." },
  only: group("Only start for records where this is true."),
  startForAll: { type: "boolean", optional: true, description: "true removes the only rule, so it starts for every record." },
  steps: { type: "array", maxItems: LIMITS.steps, minItems: 1, optional: true, description: "Every step, first one first. On an existing workflow this replaces all its steps: for a small change use changes.", items: step("One step.") },
  settings,
  changes: {
    type: "array",
    maxItems: 40,
    optional: true,
    description: "Small changes to an existing workflow, in order. Everything not named stays as it is.",
    items: {
      type: "object",
      properties: {
        do: { type: "string", enum: ["add", "edit", "remove", "connect", "start_at", "move_up", "move_down"], description: "add: put step on the path after another. edit: name the step's id and only what changes. connect: lead a way out somewhere else." },
        step: { ...step("add and edit."), optional: true },
        stepId: { type: "string", max: 40, optional: true, description: "remove, connect, start_at, move_up, move_down." },
        after: { type: "string", max: 40, optional: true, description: `add: the step it follows, or "start" to go first.` },
        exit: { type: "string", max: 60, optional: true, description: "add after a step with several ways out, and connect: which one (yes, no, unknown, happened, timedOut, approved, declined, otherwise, option:<id>)." },
        to: { type: "string", max: 40, optional: true, description: `connect: a step's id, "${DONE}" or "${PERSON}".` },
      },
    },
  },
};

// ── From the form to operations ──────────────────────────────────────────────

type Flat = {
  id: string;
  kind?: (typeof KINDS)[number];
  title?: string;
  amount?: number;
  unit?: Wait["unit"];
  when?: { match: "all" | "any"; conditions: FlatCondition[] };
  options?: { label: string; match: "all" | "any"; conditions: FlatCondition[]; to?: string }[];
  action?: string;
  settings?: { key: string; value: string }[];
  message?: MessageDesign;
  control?: (typeof CONTROLS)[number];
  askAboveDollars?: number;
  onFailure?: "person" | "continue" | "stop";
  question?: string;
  outcome?: "done" | "person";
  note?: string;
  to?: Partial<Record<(typeof EXITS)[number], string>>;
};
type FlatCondition = { fact: string; is: Condition["op"]; value?: string; values?: string[] };
type FlatSettings = { stopWhen?: string[]; from?: string; until?: string; days?: string[]; anyAllowedTime?: boolean; maxMessages?: number; endAfterDays?: number; again?: boolean };
export type Asked = {
  name?: string;
  trigger?: string;
  only?: { match: "all" | "any"; conditions: FlatCondition[] };
  startForAll?: boolean;
  steps?: Flat[];
  settings?: FlatSettings;
  changes?: { do: "add" | "edit" | "remove" | "connect" | "start_at" | "move_up" | "move_down"; step?: Flat; stepId?: string; after?: string; exit?: string; to?: string }[];
};

/** "1,999.99" → 199999. Whole cents only: a third decimal place is refused, never rounded. */
export function centsOf(text: string): number | null {
  const match = /^\$?\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/.exec(text.trim());
  return match ? Number(match[1].replaceAll(",", "")) * 100 + Number((match[2] ?? "").padEnd(2, "0")) : null;
}

function conditionFrom(row: FlatCondition, record: RecordKind): Condition {
  const fact = factOf(record, row.fact);
  if (!fact) return wrong(`“${row.fact}” isn't something Selestial knows about ${RECORD_TYPES[record].plural}. It knows: ${RECORD_TYPES[record].facts.map((one) => one.key).join(", ")}.`);
  if (row.is === "one_of") return { fact: fact.key, op: row.is, value: row.values?.length ? row.values : wrong(`Give “${fact.label}” the values to match.`) };
  const said = row.value?.trim() ?? "";
  if (!said) wrong(`Give “${fact.label}” a value.`);
  if (fact.type === "yes_no") {
    if (/^(yes|true)$/i.test(said)) return { fact: fact.key, op: row.is, value: true };
    if (/^(no|false)$/i.test(said)) return { fact: fact.key, op: row.is, value: false };
    return wrong(`“${fact.label}” is yes or no.`);
  }
  if (fact.type === "money") return { fact: fact.key, op: row.is, value: centsOf(said) ?? wrong(`“${fact.label}” needs an amount in dollars, such as 2000 or 1999.99.`) };
  if (fact.type === "number") {
    const number = Number(said);
    return { fact: fact.key, op: row.is, value: Number.isFinite(number) ? number : wrong(`“${fact.label}” needs a number.`) };
  }
  return { fact: fact.key, op: row.is, value: said };
}
const groupFrom = (rows: { match: "all" | "any"; conditions: FlatCondition[] }, record: RecordKind): Group => ({ match: rows.match, conditions: rows.conditions.map((row) => conditionFrom(row, record)) });

function inputsFrom(action: ActionDef, rows: { key: string; value: string }[]): Record<string, string | number | boolean> {
  return Object.fromEntries(
    rows.map(({ key, value }) => {
      const input = action.inputs.find((one) => one.key === key);
      if (!input) return wrong(`“${key}” isn't a setting of “${action.label}”.${action.inputs.length ? ` It has: ${action.inputs.map((one) => one.key).join(", ")}.` : " It has none."}`);
      if (input.type !== "number") return [key, value];
      const number = Number(value);
      return [key, Number.isFinite(number) ? number : wrong(`“${input.label}” needs a number.`)];
    }),
  );
}

const waitFrom = (flat: Flat): Wait => (flat.amount !== undefined && flat.unit ? { amount: flat.amount, unit: flat.unit } : wrong(`Say how long “${flat.id}” waits: an amount and a unit.`));

/** Makes the two shared endings when a path asks for one, so AI never has to write them. */
class Endings {
  readonly made: Step[] = [];
  private ids: Partial<Record<"done" | "person", string>> = {};
  constructor(private taken: Set<string>, existing: readonly Step[]) {
    for (const one of existing) if (one.kind === "end" && !one.note && !one.title) this.ids[one.outcome] ??= one.id;
  }
  lead(to: string | undefined): string | null {
    if (to === undefined) return null;
    if (this.taken.has(to)) return to;
    if (to !== DONE && to !== PERSON) return to;
    const known = this.ids[to];
    if (known) return known;
    this.made.push({ id: to, kind: "end", outcome: to });
    this.ids[to] = to;
    this.taken.add(to);
    return to;
  }
}

function stepFrom(flat: Flat, record: RecordKind, endings: Endings, following: () => string | null = () => null): Step {
  const base = { id: flat.id, ...(flat.title ? { title: flat.title } : {}) };
  const lead = (exit: (typeof EXITS)[number]) => endings.lead(flat.to?.[exit]);
  const straight = () => (flat.to?.next !== undefined ? lead("next") : following());
  switch (flat.kind) {
    case "wait":
      return { ...base, kind: "wait", wait: waitFrom(flat), next: straight() };
    case "wait_for":
      return { ...base, kind: "wait_for", until: groupFrom(flat.when ?? wrong(`Say what “${flat.id}” waits for.`), record), within: waitFrom(flat), happened: lead("happened"), timedOut: lead("timedOut") };
    case "check":
      return { ...base, kind: "check", when: groupFrom(flat.when ?? wrong(`Say what “${flat.id}” looks at.`), record), yes: lead("yes"), no: lead("no"), unknown: lead("unknown") };
    case "choose":
      return {
        ...base,
        kind: "choose",
        options: (flat.options ?? wrong(`Give “${flat.id}” its options.`)).map((option, at) => ({ id: `o${at + 1}`, label: option.label, when: groupFrom(option, record), next: endings.lead(option.to) })),
        otherwise: lead("otherwise"),
      };
    case "ask":
      return { ...base, kind: "ask", question: flat.question ?? wrong(`Say what “${flat.id}” asks.`), within: waitFrom(flat), approved: lead("approved"), declined: lead("declined"), timedOut: lead("timedOut") };
    case "end":
      return { ...base, kind: "end", outcome: flat.outcome ?? "done", ...(flat.note ? { note: flat.note } : {}) };
    case "action": {
      const action = actionOf(flat.action ?? "");
      if (!action) return wrong(`Selestial doesn't have an action called “${flat.action ?? ""}”. Read workflow_building_blocks for the ones it has.`);
      if (action.status !== "supported") return wrong(`${action.label}: ${action.why}`);
      const design = flat.message && cleanDesign(flat.message);
      const inputs = { ...presetInputs(action.key), ...inputsFrom(action, flat.settings ?? []) };
      return {
        ...base,
        kind: "action",
        action: action.key,
        ...(Object.keys(inputs).length ? { inputs } : {}),
        ...(design && design.mode !== "standard" ? { message: design } : {}),
        control: flat.control ?? "automatic",
        ...(flat.askAboveDollars !== undefined ? { approvalOver: { amountCents: wholeCents(flat.askAboveDollars), currency: "USD" as const } } : {}),
        next: straight(),
        onFailure: flat.onFailure ?? "person",
      };
    }
    default:
      return wrong(`Say what kind of step “${flat.id}” is.`);
  }
}

function wholeCents(dollars: number): number {
  const cents = Math.round(dollars * 100);
  return Math.abs(dollars * 100 - cents) < 1e-6 ? cents : wrong("An amount has at most two decimal places.");
}

function editFrom(flat: Flat, was: Step, record: RecordKind): Edit {
  if (flat.kind && flat.kind !== was.kind) return wrong(`“${was.id}” is a ${was.kind} step. Remove it and add another instead of changing its kind.`);
  if (flat.to || flat.options?.some((option) => option.to)) return wrong("Use connect to lead a step somewhere else.");
  const wait = flat.amount !== undefined || flat.unit ? waitFrom({ ...flat, ...waitOf(was, flat) }) : undefined;
  const action = was.kind === "action" ? actionOf(flat.action ?? was.action) : undefined;
  if (flat.settings && !action) return wrong(`“${was.id}” has no settings.`);
  return {
    op: "edit_step",
    stepId: was.id,
    ...(flat.title !== undefined ? { title: flat.title } : {}),
    ...(wait ? { wait } : {}),
    ...(flat.when ? { when: groupFrom(flat.when, record) } : {}),
    // An option keeps its place, and with it where it leads.
    ...(flat.options ? { options: flat.options.map((option, at) => ({ id: (was.kind === "choose" ? was.options[at]?.id : undefined) ?? `o${at + 1}`, label: option.label, when: groupFrom(option, record) })) } : {}),
    ...(flat.action ? { action: flat.action } : {}),
    ...(flat.settings && action ? { inputs: inputsFrom(action, flat.settings) } : {}),
    ...(flat.message ? { message: flat.message } : {}),
    ...(flat.control ? { control: flat.control } : {}),
    ...(flat.askAboveDollars !== undefined ? { approvalOverCents: wholeCents(flat.askAboveDollars) } : {}),
    ...(flat.onFailure ? { onFailure: flat.onFailure } : {}),
    ...(flat.question ? { question: flat.question } : {}),
    ...(flat.outcome ? { outcome: flat.outcome } : {}),
    ...(flat.note !== undefined ? { note: flat.note } : {}),
  };
}
/** Half a time ("make it 3") keeps the other half as it was. */
function waitOf(was: Step, flat: Flat): Partial<Flat> {
  const now = was.kind === "wait" ? was.wait : was.kind === "wait_for" || was.kind === "ask" ? was.within : null;
  return { amount: flat.amount ?? now?.amount, unit: flat.unit ?? now?.unit };
}

const minuteOf = (text: string): number => {
  const match = /^([01]?\d|2[0-4]):([0-5]\d)$/.exec(text.trim());
  const minute = match ? Number(match[1]) * 60 + Number(match[2]) : NaN;
  return minute <= 24 * 60 ? minute : wrong(`“${text}” isn't a time. Use 24-hour time, such as 09:00.`);
};

function settingsFrom(flat: FlatSettings, now: Definition["settings"]): Edit {
  const window = now.window;
  const timed = flat.from !== undefined || flat.until !== undefined || flat.days !== undefined;
  if (timed && !window && (flat.from === undefined || flat.until === undefined)) wrong("Give both a from and an until time.");
  return {
    op: "settings",
    ...(flat.stopWhen ? { stopWhen: flat.stopWhen } : {}),
    ...(flat.anyAllowedTime
      ? { window: null }
      : timed
        ? { window: { fromMinute: flat.from ? minuteOf(flat.from) : window!.fromMinute, untilMinute: flat.until ? minuteOf(flat.until) : window!.untilMinute, days: flat.days ? flat.days.map((day) => DAYS.indexOf(day as (typeof DAYS)[number])) : (window?.days ?? [1, 2, 3, 4, 5]) } }
        : {}),
    ...(flat.maxMessages !== undefined ? { maxMessages: flat.maxMessages } : {}),
    ...(flat.endAfterDays !== undefined ? { endAfterDays: flat.endAfterDays } : {}),
    ...(flat.again !== undefined ? { again: flat.again } : {}),
  };
}

/** The operations that make what was asked for, on top of the draft as it stands. */
export function editsFrom(asked: Asked, draft: Definition): { ok: true; edits: Edit[] } | { ok: false; words: string } {
  try {
    const edits: Edit[] = [];
    if (asked.name) edits.push({ op: "rename", name: asked.name });
    const key = asked.trigger ?? draft.trigger.key;
    const record = triggerOf(key)?.record;
    if (!record) return { ok: false, words: "Say what starts it: name a trigger from workflow_building_blocks." };
    if (asked.steps && asked.changes) return { ok: false, words: "Give either every step, or a list of changes, not both." };
    const only = asked.startForAll ? null : asked.only ? groupFrom(asked.only, record) : undefined;

    if (asked.steps) {
      const taken = new Set(asked.steps.map((row) => row.id));
      const endings = new Endings(taken, []);
      const rows = asked.steps;
      const steps = rows.map((row, at) => stepFrom(row, record, endings, () => rows[at + 1]?.id ?? endings.lead(DONE)));
      const same = triggerOf(draft.trigger.key)?.record === record;
      const trigger = { key, ...(only ? { only } : only === undefined && same && draft.trigger.only ? { only: draft.trigger.only } : {}) };
      const base = same ? draft.settings : startFrom(key).settings;
      edits.push({ op: "replace", definition: { trigger, start: steps[0].id, steps: [...steps, ...endings.made], settings: base } });
      if (asked.settings) edits.push(settingsFrom(asked.settings, base));
      return { ok: true, edits };
    }

    if (asked.trigger !== undefined || only !== undefined) edits.push({ op: "set_trigger", key, ...(only !== undefined ? { only } : {}) });
    const taken = new Set(draft.steps.map((row) => row.id));
    const endings = new Endings(taken, draft.steps);
    const lead = (to: string | undefined) => {
      const made = endings.made.length;
      const target = endings.lead(to);
      for (const end of endings.made.slice(made)) edits.push({ op: "add_step", step: end });
      return target;
    };
    for (const change of asked.changes ?? []) {
      const id = () => change.stepId ?? change.step?.id ?? wrong(`Say which step to ${change.do.replace("_", " ")}.`);
      switch (change.do) {
        case "add": {
          const flat = change.step ?? wrong("Give the step to add.");
          const made = endings.made.length;
          const next = stepFrom(flat, record, endings);
          for (const end of endings.made.slice(made)) edits.push({ op: "add_step", step: end });
          taken.add(next.id);
          edits.push({ op: "add_step", step: next, ...(change.after === undefined ? {} : { after: change.after === "start" && !taken.has("start") ? null : change.after }), ...(change.exit ? { exit: change.exit } : {}) });
          break;
        }
        case "edit": {
          const flat = change.step ?? wrong("Give the step's id and what changes.");
          const was = stepById(draft, flat.id) ?? edits.flatMap((edit) => (edit.op === "add_step" && edit.step.id === flat.id ? [edit.step] : []))[0];
          edits.push(editFrom(flat, was ?? wrong(`There is no step “${flat.id}”. The steps are: ${draft.steps.map((one) => one.id).join(", ")}.`), record));
          break;
        }
        case "remove":
          edits.push({ op: "remove_step", stepId: id() });
          break;
        case "connect":
          edits.push({ op: "connect", from: id(), exit: change.exit ?? "next", to: lead(change.to ?? wrong("Say where it leads.")) });
          break;
        case "start_at":
          edits.push({ op: "set_start", stepId: id() });
          break;
        case "move_up":
        case "move_down":
          edits.push({ op: "move_step", stepId: id(), direction: change.do === "move_up" ? "up" : "down" });
          break;
      }
    }
    if (asked.settings) edits.push(settingsFrom(asked.settings, draft.settings));
    return { ok: true, edits };
  } catch (error) {
    if (error instanceof AskProblem) return { ok: false, words: error.message };
    throw error;
  }
}

// ── And back: a draft as the form shows it ───────────────────────────────────

function flatCondition(row: Condition, record: RecordKind): FlatCondition {
  if (Array.isArray(row.value)) return { fact: row.fact, is: row.op, values: row.value };
  const type = factOf(record, row.fact)?.type;
  const value = typeof row.value === "boolean" ? (row.value ? "yes" : "no") : type === "money" ? String(Number(row.value) / 100) : String(row.value);
  return { fact: row.fact, is: row.op, value };
}
const flatGroup = (rows: Group, record: RecordKind) => ({ match: rows.match, conditions: rows.conditions.map((row) => flatCondition(row, record)) });
const clockOf = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;

/** A step's settings as written. One the step was saved without is written as what it does, so reading it back never changes it. */
function settingsOf(step: StepOf<"action">): { key: string; value: string }[] {
  const saved = Object.entries(step.inputs ?? {}).map(([key, value]) => ({ key, value: String(value) }));
  const silent = (actionOf(step.action)?.inputs ?? []).flatMap((input) => (input.type === "choice" && input.absent !== undefined && step.inputs?.[input.key] === undefined ? [{ key: input.key, value: input.absent }] : []));
  return [...saved, ...silent];
}

/** The draft in the shape `steps`, `only` and `settings` take, so AI edits what it read. */
export function askedFrom(def: Definition): Pick<Asked, "trigger" | "only" | "steps" | "settings"> {
  const record = triggerOf(def.trigger.key)?.record;
  if (!record) return { trigger: def.trigger.key };
  // The first step first, as the form is written.
  const steps = [...def.steps].sort((a, b) => Number(b.id === def.start) - Number(a.id === def.start)).map((one): Flat => {
    const to = Object.fromEntries(exitsOf(one).filter((exit) => !exit.key.startsWith("option:") && exit.to).map((exit) => [exit.key, exit.to!]));
    const base: Flat = { id: one.id, kind: one.kind, ...(one.title ? { title: one.title } : {}) };
    const led = Object.keys(to).length ? { to } : {};
    switch (one.kind) {
      case "wait":
        return { ...base, ...one.wait, ...led };
      case "wait_for":
        return { ...base, ...one.within, when: flatGroup(one.until, record), ...led };
      case "check":
        return { ...base, when: flatGroup(one.when, record), ...led };
      case "choose":
        return { ...base, options: one.options.map((option) => ({ label: option.label, ...flatGroup(option.when, record), ...(option.next ? { to: option.next } : {}) })), ...led };
      case "ask":
        return { ...base, ...one.within, question: one.question, ...led };
      case "end":
        return { ...base, outcome: one.outcome, ...(one.note ? { note: one.note } : {}) };
      case "action":
        return {
          ...base,
          action: one.action,
          ...(settingsOf(one).length ? { settings: settingsOf(one) } : {}),
          ...(one.message ? { message: one.message } : {}),
          control: one.control,
          ...(one.approvalOver ? { askAboveDollars: one.approvalOver.amountCents / 100 } : {}),
          onFailure: one.onFailure,
          ...led,
        };
    }
  });
  const { window, ...rest } = def.settings;
  return {
    trigger: def.trigger.key,
    ...(def.trigger.only ? { only: flatGroup(def.trigger.only, record) } : {}),
    steps,
    settings: { ...rest, ...(window ? { from: clockOf(window.fromMinute), until: clockOf(window.untilMinute), days: window.days.map((day) => DAYS[day]) } : {}) },
  };
}

