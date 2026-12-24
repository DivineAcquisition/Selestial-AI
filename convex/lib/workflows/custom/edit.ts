/**
 * Every change to a draft, as one list of small operations. The canvas, the outline and AI all make the same ones, so
 * AI can't make a change a person couldn't, and a change either applies whole or says what is wrong with it.
 *
 * An operation is data, checked against the catalog; nothing in it is ever run as code. A draft may be unfinished
 * (publishing checks that), but it can never hold an action Selestial doesn't have, a setting that action doesn't
 * have, or a step a person locked and this person may not unlock. Pure, and safe to load in the browser.
 */
import { v } from "convex/values";

import { cleanDesign, messageDesignValidator } from "../messageDesign";
import { literals } from "../../statuses";
import { actionFits, actionOf, stopsOf, triggerOf, type RecordKind } from "./catalog";
import { conditionProblem } from "./check";
import { CONTROLS, definitionValidator, exitsOf, groupValidator, LIMITS, stepById, stepValidator, waitValidator, withExit, type Definition, type Group, type Step } from "./types";

const to = v.union(v.string(), v.null());

export const editValidator = v.union(
  v.object({ op: v.literal("rename"), name: v.string() }),
  v.object({ op: v.literal("set_trigger"), key: v.string(), only: v.optional(v.union(groupValidator, v.null())) }),
  /** Adds a step. `after` + `exit`: on that connection, which then leads on from the new step. Without them it is loose. */
  v.object({ op: v.literal("add_step"), step: stepValidator, after: v.optional(v.union(v.string(), v.null())), exit: v.optional(v.string()) }),
  /** Changes some of a step's settings. Its id and kind never change. */
  v.object({
    op: v.literal("edit_step"),
    stepId: v.string(),
    title: v.optional(v.union(v.string(), v.null())),
    wait: v.optional(waitValidator),
    when: v.optional(groupValidator),
    options: v.optional(v.array(v.object({ id: v.string(), label: v.string(), when: groupValidator }))),
    action: v.optional(v.string()),
    inputs: v.optional(v.record(v.string(), v.union(v.string(), v.number(), v.boolean(), v.null()))),
    message: v.optional(v.union(messageDesignValidator, v.null())),
    control: v.optional(literals(CONTROLS)),
    approvalOverCents: v.optional(v.union(v.number(), v.null())),
    onFailure: v.optional(v.union(v.literal("person"), v.literal("continue"), v.literal("stop"))),
    question: v.optional(v.string()),
    outcome: v.optional(v.union(v.literal("done"), v.literal("person"))),
    note: v.optional(v.union(v.string(), v.null())),
  }),
  v.object({ op: v.literal("connect"), from: v.string(), exit: v.string(), to }),
  v.object({ op: v.literal("set_start"), stepId: to }),
  /** Takes a step out. What led to it leads on to where its first way out went. */
  v.object({ op: v.literal("remove_step"), stepId: v.string() }),
  /** Swaps a step with the one before or after it, on a straight run. For the outline, where nothing is dragged. */
  v.object({ op: v.literal("move_step"), stepId: v.string(), direction: v.union(v.literal("up"), v.literal("down")) }),
  v.object({
    op: v.literal("settings"),
    stopWhen: v.optional(v.array(v.string())),
    window: v.optional(v.union(v.object({ fromMinute: v.number(), untilMinute: v.number(), days: v.array(v.number()) }), v.null())),
    maxMessages: v.optional(v.number()),
    endAfterDays: v.optional(v.number()),
    again: v.optional(v.boolean()),
  }),
  /** The whole draft at once: a template, an undo, or a new workflow AI wrote in one go. */
  v.object({ op: v.literal("replace"), definition: definitionValidator }),
);
export type Edit = typeof editValidator.type;

export type Draft = { name: string; definition: Definition };
export type Edited = { ok: true; draft: Draft; changed: string[] } | { ok: false; problem: string; at: number };

export const EMPTY: Definition = { trigger: { key: "" }, start: null, steps: [], settings: { stopWhen: [], maxMessages: 2, endAfterDays: 30, again: false } };

/** A new draft for a trigger, with the stops an owner nearly always wants already on. */
export function startFrom(key: string): Definition {
  const record = triggerOf(key)?.record;
  return { ...EMPTY, trigger: { key }, settings: { ...EMPTY.settings, stopWhen: record ? stopsOf(record, "offered").map((fact) => fact.key) : [] } };
}

/** An id nothing in the draft uses. */
export function freshId(def: Pick<Definition, "steps">, hint: string): string {
  const base = hint.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 24) || "step";
  if (!stepById(def, base)) return base;
  for (let i = 2; ; i += 1) if (!stepById(def, `${base}_${i}`)) return `${base}_${i}`;
}

/** The step's settings, without its connections: what a lock protects. */
export function lockedPart(step: Step): string {
  let bare: Step = step;
  for (const exit of exitsOf(step)) bare = withExit(bare, exit.key, null);
  return JSON.stringify(bare);
}

const groupsOf = (step: Step): Group[] => (step.kind === "check" ? [step.when] : step.kind === "wait_for" ? [step.until] : step.kind === "choose" ? step.options.map((option) => option.when) : []);

/** What a draft may never hold, even unfinished: things Selestial doesn't have, for the record it is about. */
function stepRefusal(step: Step, record: RecordKind | null): string | null {
  if (!/^[a-z0-9_-]{1,40}$/i.test(step.id)) return "Give the step a short id of letters, numbers, dashes or underscores.";
  if (step.kind === "action") {
    const action = actionOf(step.action);
    if (!action) return `Selestial doesn't have an action called “${step.action}”.`;
    if (action.status !== "supported") return `${action.label}: ${action.why}`;
    const known = new Set(action.inputs.map((input) => input.key));
    for (const key of Object.keys(step.inputs ?? {})) if (!known.has(key)) return `“${key}” isn't a setting of “${action.label}”.`;
    if (step.message && !action.message) return `“${action.label}” doesn't send a message.`;
    if (record) {
      const fits = actionFits(action, record);
      if (!fits.ok) return `${action.label}: ${fits.why}`;
    }
  }
  if (record) for (const group of groupsOf(step)) for (const condition of group.conditions) {
    const problem = conditionProblem(condition, record);
    // A half-typed value is an unfinished draft; a fact Selestial doesn't have is not.
    if (problem?.includes("isn't something Selestial knows")) return problem;
  }
  return null;
}

function applyOne(draft: Draft, edit: Edit): Draft | string {
  const def = draft.definition;
  const record = triggerOf(def.trigger.key)?.record ?? null;
  const put = (step: Step): Draft => ({ ...draft, definition: { ...def, steps: def.steps.map((one) => (one.id === step.id ? step : one)) } });
  const missing = (id: string) => `There is no step “${id}” in this draft.`;

  switch (edit.op) {
    case "rename": {
      const name = edit.name.trim();
      return name && name.length <= LIMITS.name ? { ...draft, name } : `Use a name of 1 to ${LIMITS.name} characters.`;
    }
    case "set_trigger": {
      const trigger = triggerOf(edit.key);
      if (!trigger) return `“${edit.key}” isn't something that can start a workflow.`;
      const only = edit.only === null ? undefined : (edit.only ?? (trigger.record === record ? def.trigger.only : undefined));
      const next: Definition = { ...def, trigger: { key: edit.key, ...(only ? { only } : {}) } };
      // Another kind of record: its own reasons to stop, and every step must still make sense for it.
      if (trigger.record !== record) next.settings = { ...def.settings, stopWhen: stopsOf(trigger.record, "offered").map((fact) => fact.key) };
      for (const step of next.steps) {
        const refusal = stepRefusal(step, trigger.record);
        if (refusal) return `${refusal} Change or remove that step first.`;
      }
      return { ...draft, definition: next };
    }
    case "add_step": {
      if (def.steps.length >= LIMITS.steps) return `A workflow can have at most ${LIMITS.steps} steps.`;
      if (stepById(def, edit.step.id)) return `There is already a step called “${edit.step.id}”.`;
      const refusal = stepRefusal(edit.step, record);
      if (refusal) return refusal;
      if (edit.after === undefined) return { ...draft, definition: { ...def, start: def.start ?? edit.step.id, steps: [...def.steps, edit.step] } };
      let step = edit.step;
      const lead = (target: string | null) => {
        const first = exitsOf(step)[0];
        if (first && first.to === null && target !== null) step = withExit(step, first.key, target);
      };
      if (edit.after === null) {
        lead(def.start);
        return { ...draft, definition: { ...def, start: step.id, steps: [...def.steps, step] } };
      }
      const before = stepById(def, edit.after);
      if (!before) return missing(edit.after);
      const exits = exitsOf(before);
      const exit = edit.exit ? exits.find((one) => one.key === edit.exit) : exits.length === 1 ? exits[0] : undefined;
      if (!exit) return edit.exit ? `“${before.id}” has no way out called “${edit.exit}”.` : exits.length ? `Say which way out of “${before.id}” to add this on: ${exits.map((one) => one.key).join(", ")}.` : `“${before.id}” is an end. Nothing comes after it.`;
      lead(exit.to);
      return { ...draft, definition: { ...def, steps: [...def.steps.map((one) => (one.id === before.id ? withExit(before, exit.key, step.id) : one)), step] } };
    }
    case "edit_step": {
      const step = stepById(def, edit.stepId);
      if (!step) return missing(edit.stepId);
      const allowed: Record<Step["kind"], readonly string[]> = {
        wait: ["wait"],
        wait_for: ["wait", "when"],
        check: ["when"],
        choose: ["options"],
        action: ["action", "inputs", "message", "control", "approvalOverCents", "onFailure"],
        ask: ["question", "wait"],
        end: ["outcome", "note"],
      };
      for (const key of Object.keys(edit)) if (!["op", "stepId", "title"].includes(key) && edit[key as keyof typeof edit] !== undefined && !allowed[step.kind].includes(key)) return `“${key}” isn't a setting of the step “${step.id}”.`;
      let next: Step = structuredClone(step);
      if (edit.title !== undefined) {
        if (edit.title === null || !edit.title.trim()) delete next.title;
        else next.title = edit.title.trim().slice(0, LIMITS.title);
      }
      if (next.kind === "wait" && edit.wait) next.wait = edit.wait;
      if (next.kind === "wait_for") {
        if (edit.wait) next.within = edit.wait;
        if (edit.when) next.until = edit.when;
      }
      if (next.kind === "check" && edit.when) next.when = edit.when;
      if (next.kind === "choose" && edit.options) {
        const old = next.options;
        next.options = edit.options.map((option) => ({ ...option, next: old.find((one) => one.id === option.id)?.next ?? null }));
      }
      if (next.kind === "ask") {
        if (edit.question !== undefined) next.question = edit.question;
        if (edit.wait) next.within = edit.wait;
      }
      if (next.kind === "end") {
        if (edit.outcome) next.outcome = edit.outcome;
        if (edit.note !== undefined) {
          if (edit.note === null || !edit.note.trim()) delete next.note;
          else next.note = edit.note;
        }
      }
      if (next.kind === "action") {
        if (edit.action !== undefined && edit.action !== next.action) {
          next = { ...next, action: edit.action, inputs: presetInputs(edit.action) };
          delete next.message;
        }
        if (edit.inputs) {
          const inputs = { ...next.inputs };
          for (const [key, value] of Object.entries(edit.inputs)) {
            if (value === null) delete inputs[key];
            else inputs[key] = value;
          }
          next.inputs = inputs;
        }
        if (edit.message !== undefined) {
          if (edit.message === null || cleanDesign(edit.message).mode === "standard") delete next.message;
          else next.message = edit.message;
        }
        if (edit.control) next.control = edit.control;
        if (edit.approvalOverCents !== undefined) {
          if (edit.approvalOverCents === null) delete next.approvalOver;
          else next.approvalOver = { amountCents: edit.approvalOverCents, currency: "USD" };
        }
        if (edit.onFailure) next.onFailure = edit.onFailure;
      }
      return stepRefusal(next, record) ?? put(next);
    }
    case "connect": {
      const step = stepById(def, edit.from);
      if (!step) return missing(edit.from);
      if (!exitsOf(step).some((exit) => exit.key === edit.exit)) return `“${edit.from}” has no way out called “${edit.exit}”.`;
      if (edit.to !== null && !stepById(def, edit.to)) return missing(edit.to);
      return put(withExit(step, edit.exit, edit.to));
    }
    case "set_start":
      return edit.stepId !== null && !stepById(def, edit.stepId) ? missing(edit.stepId) : { ...draft, definition: { ...def, start: edit.stepId } };
    case "remove_step": {
      const step = stepById(def, edit.stepId);
      if (!step) return missing(edit.stepId);
      const on = exitsOf(step).find((exit) => exit.to !== null && exit.to !== step.id)?.to ?? null;
      const steps = def.steps.filter((one) => one.id !== step.id).map((one) => exitsOf(one).reduce((kept, exit) => (exit.to === step.id ? withExit(kept, exit.key, on === one.id ? null : on) : kept), one));
      return { ...draft, definition: { ...def, start: def.start === step.id ? on : def.start, steps } };
    }
    case "move_step": {
      const [upper, lower] = edit.direction === "up" ? [leadsTo(def, edit.stepId), edit.stepId] : [edit.stepId, onlyNext(def, edit.stepId)];
      if (!stepById(def, edit.stepId)) return missing(edit.stepId);
      const a = stepById(def, upper);
      const b = stepById(def, lower);
      if (!a || !b || onlyNext(def, a.id) !== b.id || exitsOf(b).length !== 1 || leadsTo(def, b.id) !== a.id) return "This step can't move that way: paths meet or split there.";
      const after = exitsOf(b)[0].to;
      const steps = def.steps.map((one) => {
        if (one.id === a.id) return withExit(a, exitsOf(a)[0].key, after);
        if (one.id === b.id) return withExit(b, exitsOf(b)[0].key, a.id);
        return exitsOf(one).reduce((kept, exit) => (exit.to === a.id ? withExit(kept, exit.key, b.id) : kept), one);
      });
      return { ...draft, definition: { ...def, start: def.start === a.id ? b.id : def.start, steps } };
    }
    case "settings": {
      const settings = { ...def.settings };
      if (edit.stopWhen) {
        const offered = record ? new Set(stopsOf(record, "offered").map((fact) => fact.key)) : null;
        const wrong = offered ? edit.stopWhen.find((key) => !offered.has(key)) : undefined;
        if (wrong) return `“${wrong}” can't be a reason to stop here.`;
        settings.stopWhen = [...new Set(edit.stopWhen)];
      }
      if (edit.window === null) delete settings.window;
      else if (edit.window) settings.window = { ...edit.window, days: [...new Set(edit.window.days)].sort() };
      if (edit.maxMessages !== undefined) settings.maxMessages = edit.maxMessages;
      if (edit.endAfterDays !== undefined) settings.endAfterDays = edit.endAfterDays;
      if (edit.again !== undefined) settings.again = edit.again;
      return { ...draft, definition: { ...def, settings } };
    }
    case "replace": {
      const next = edit.definition;
      if (next.trigger.key && !triggerOf(next.trigger.key)) return `“${next.trigger.key}” isn't something that can start a workflow.`;
      if (next.steps.length > LIMITS.steps) return `A workflow can have at most ${LIMITS.steps} steps.`;
      const kind = triggerOf(next.trigger.key)?.record ?? null;
      for (const step of next.steps) {
        const refusal = stepRefusal(step, kind);
        if (refusal) return refusal;
      }
      if (new Set(next.steps.map((step) => step.id)).size !== next.steps.length) return "Two steps share an id.";
      return { ...draft, definition: next };
    }
  }
}

const onlyNext = (def: Definition, id: string | null): string | null => {
  const step = stepById(def, id);
  const exits = step ? exitsOf(step) : [];
  return exits.length === 1 ? exits[0].to : null;
};
/** The one step that leads here on its only way out. Null when paths meet here, or nothing or a branch leads here. */
const leadsTo = (def: Definition, id: string | null): string | null => {
  const from = def.steps.filter((step) => exitsOf(step).some((exit) => exit.to === id));
  return from.length === 1 && exitsOf(from[0]).length === 1 ? from[0].id : null;
};

/** Which way a step can move in the outline. */
export function canMove(def: Definition, stepId: string, direction: "up" | "down"): boolean {
  return typeof applyOne({ name: "x", definition: def }, { op: "move_step", stepId, direction }) !== "string";
}

export function presetInputs(key: string): Record<string, string | number | boolean> {
  return Object.fromEntries((actionOf(key)?.inputs ?? []).flatMap((input) => ("preset" in input && input.preset !== undefined ? [[input.key, input.preset]] : [])));
}

/**
 * Applies the operations in order, all or none. `locked`: steps this person (or the AI working for them) may not
 * change. Their settings must come out exactly as they went in; what leads to and from them may change.
 */
export function applyEdits(before: Draft, edits: readonly Edit[], locked: readonly string[] = []): Edited {
  let draft = before;
  for (const [at, edit] of edits.entries()) {
    const next = applyOne(draft, edit);
    if (typeof next === "string") return { ok: false, problem: next, at };
    draft = next;
    for (const id of locked) {
      const was = stepById(before.definition, id);
      const is = stepById(draft.definition, id);
      if (was && (!is || lockedPart(is) !== lockedPart(was))) return { ok: false, problem: `“${was.title ?? (was.kind === "action" ? (actionOf(was.action)?.label ?? id) : id)}” is locked. Someone who can publish has to unlock it first.`, at };
    }
  }
  const ids = new Set([...before.definition.steps, ...draft.definition.steps].map((step) => step.id));
  return { ok: true, draft, changed: [...ids].filter((id) => JSON.stringify(stepById(before.definition, id)) !== JSON.stringify(stepById(draft.definition, id))) };
}
