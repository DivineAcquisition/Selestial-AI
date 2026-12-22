/** What a person can add to a workflow: the building blocks, then what each agent can do, with why something can't be used. Pure. */
import { actionFits, actionOf, ACTIONS, AGENT_LABELS, RECORD_TYPES, type ActionDef } from "../../../../convex/lib/workflows/custom/catalog";
import { freshId, presetInputs } from "../../../../convex/lib/workflows/custom/edit";
import type { Definition, Step } from "../../../../convex/lib/workflows/custom/types";
import type { Availability } from "../../../../convex/workflowStudio";
import { recordOf } from "./canvas";

export type Block = "wait" | "wait_for" | "check" | "choose" | "ask" | "end" | "person";
export type PaletteItem = {
  key: string;
  group: string;
  label: string;
  detail: string;
  icon: "message" | "wait" | "branch" | "person" | "agent" | "dispatch" | "end";
  /** Who does it. */
  by: string | null;
  /** Null: it can be added. Otherwise why not. */
  blocked: string | null;
  /** It can be added, but something has to be seen to before it works. */
  note: string | null;
  href: string | null;
  make: (def: Definition) => Step;
};

const BLOCKS: { key: Block; group: string; label: string; detail: string; icon: PaletteItem["icon"]; step: (id: string) => Step }[] = [
  { key: "wait", group: "Timing", label: "Wait", detail: "Minutes, hours, days or business days. Everything is checked again afterwards.", icon: "wait", step: (id) => ({ id, kind: "wait", wait: { amount: 1, unit: "days" }, next: null }) },
  { key: "wait_for", group: "Timing", label: "Wait for something to happen", detail: "Goes on as soon as it happens, or when the time is up.", icon: "wait", step: (id) => ({ id, kind: "wait_for", until: { match: "any", conditions: [] }, within: { amount: 1, unit: "days" }, happened: null, timedOut: null }) },
  { key: "check", group: "Decisions", label: "Yes or no", detail: "Two ways on, and a third when it isn't known.", icon: "branch", step: (id) => ({ id, kind: "check", when: { match: "all", conditions: [] }, yes: null, no: null, unknown: null }) },
  { key: "choose", group: "Decisions", label: "Choose a path", detail: "Several ways on. The first that is true is taken.", icon: "branch", step: (id) => ({ id, kind: "choose", options: [{ id: "path_1", label: "First path", when: { match: "all", conditions: [] }, next: null }], otherwise: null }) },
  { key: "ask", group: "Your team", label: "Ask a person yes or no", detail: "Waits for someone's answer in Approvals.", icon: "person", step: (id) => ({ id, kind: "ask", question: "", within: { amount: 1, unit: "days" }, approved: null, declined: null, timedOut: null }) },
  { key: "person", group: "Ending", label: "Hand to a person and stop", detail: "The workflow ends and a person takes the record from there.", icon: "person", step: (id) => ({ id, kind: "end", outcome: "person" }) },
  { key: "end", group: "Ending", label: "End", detail: "The workflow is finished with this record.", icon: "end", step: (id) => ({ id, kind: "end", outcome: "done" }) },
];

const GROUP: Record<ActionDef["category"], string> = { message: "Messages", dispatch: "Dispatch", people: "Your team", agents: "Agents" };
export const PALETTE_GROUPS = ["Messages", "Timing", "Decisions", "Your team", "Agents", "Dispatch", "Ending", "Not available"] as const;

export function paletteFor(def: Definition, availability: readonly Availability[]): PaletteItem[] {
  const record = recordOf(def);
  const states = new Map(availability.map((row) => [row.key, row]));
  const blocks = BLOCKS.map((block): PaletteItem => ({ ...block, by: null, blocked: null, note: null, href: null, make: (at) => block.step(freshId(at, block.key)) }));
  const actions = ACTIONS.map((action): PaletteItem => {
    const state = states.get(action.key);
    const fits = record ? actionFits(action, record) : ({ ok: false, why: "Choose what starts the workflow first." } as const);
    const blocked = action.status !== "supported" ? (action.why ?? "Not available yet.") : !fits.ok ? fits.why : null;
    return {
      key: action.key,
      group: action.status === "supported" ? GROUP[action.category] : "Not available",
      label: action.label,
      detail: action.detail,
      icon: action.category === "message" ? "message" : action.category === "people" ? "person" : action.category === "dispatch" ? "dispatch" : "agent",
      by: action.agent ? AGENT_LABELS[action.agent] : null,
      blocked,
      note: !blocked && state && state.state !== "ready" ? state.why : null,
      href: !blocked && state && state.state !== "ready" ? state.href : null,
      make: (at) => ({ id: freshId(at, action.key.split(".")[1]), kind: "action", action: action.key, inputs: presetInputs(action.key), control: "automatic", next: null, onFailure: "person" }),
    };
  });
  // Blocks first within "Your team" and the endings last, in one fixed order.
  return PALETTE_GROUPS.flatMap((group) => [...blocks, ...actions].filter((item) => item.group === group));
}

/** The items a search finds. What can't be used stays in the list, after what can, with why. */
export function searchPalette(items: readonly PaletteItem[], query: string): PaletteItem[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const found = items.filter((item) => words.every((word) => `${item.label} ${item.detail} ${item.group} ${item.by ?? ""}`.toLowerCase().includes(word)));
  return [...found.filter((item) => !item.blocked), ...found.filter((item) => item.blocked)];
}

/** Why a step on the canvas would stand still today, if it would. */
export function standsStill(step: Step, availability: readonly Availability[]): { words: string; href: string | null } | null {
  if (step.kind !== "action") return null;
  const row = availability.find((one) => one.key === step.action);
  return row && row.state !== "ready" && row.state !== "asks" && row.why ? { words: row.why, href: row.href } : null;
}

export const whoFor = (step: Step): string | null => (step.kind === "action" ? (actionOf(step.action)?.message?.to ?? null) : null);
export const recordWords = (def: Definition) => {
  const record = recordOf(def);
  return record ? RECORD_TYPES[record] : null;
};
