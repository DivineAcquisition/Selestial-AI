/**
 * How a workflow is drawn: its lines, where each step sits, which branches are folded away, the numbered outline a
 * phone and a screen reader use, and copying steps. Nothing here changes what the workflow does. Pure.
 */
import { layoutFlow } from "../workflow-layout";
import type { Point } from "../workflow-graph";
import { triggerOf, type RecordKind } from "../../../../convex/lib/workflows/custom/catalog";
import { applyEdits, freshId, type Draft, type Edit } from "../../../../convex/lib/workflows/custom/edit";
import { exitsOf, stepById, withExit, type Definition, type Layout, type Step } from "../../../../convex/lib/workflows/custom/types";

export const TRIGGER = "trigger";
export const NODE = { width: 264, height: 92 } as const;
export const GAP = 168;

export type Line = { id: string; from: string; exit: string; label: string; to: string };

/** Every connection, the trigger's included. */
export function linesOf(def: Definition): Line[] {
  const out: Line[] = [];
  if (def.start && stepById(def, def.start)) out.push({ id: `${TRIGGER}|start`, from: TRIGGER, exit: "start", label: "", to: def.start });
  for (const step of def.steps) for (const exit of exitsOf(step)) if (exit.to && stepById(def, exit.to)) out.push({ id: `${step.id}|${exit.key}`, from: step.id, exit: exit.key, label: exit.label, to: exit.to });
  return out;
}

/** The ways out that lead nowhere yet, the trigger's included. */
export function openEnds(def: Definition): { from: string; exit: string; label: string }[] {
  return [
    ...(def.trigger.key && !stepById(def, def.start) ? [{ from: TRIGGER, exit: "start", label: "" }] : []),
    ...def.steps.flatMap((step) => exitsOf(step).filter((exit) => !stepById(def, exit.to)).map((exit) => ({ from: step.id, exit: exit.key, label: exit.label }))),
  ];
}

/** Puts a step on a way out, or loose. The trigger isn't a step, so what comes after it is the workflow's first step. */
export const addEdit = (step: Step, at: { from: string; exit: string } | null): Edit => ({ op: "add_step", step, ...(!at ? {} : at.from === TRIGGER ? { after: null } : { after: at.from, exit: at.exit }) });
/** Leads a way out to a step, or to nothing. */
export const connectEdit = (from: string, exit: string, to: string | null): Edit => (from === TRIGGER ? { op: "set_start", stepId: to } : { op: "connect", from, exit, to });

function reach(def: Definition, stopAt: ReadonlySet<string>): Set<string> {
  const seen = new Set<string>();
  const queue = [def.start];
  while (queue.length) {
    const step = stepById(def, queue.pop());
    if (!step || seen.has(step.id)) continue;
    seen.add(step.id);
    if (!stopAt.has(step.id)) queue.push(...exitsOf(step).map((exit) => exit.to));
  }
  return seen;
}

/** Steps folded away: the ones only reached through a folded step. Steps joined to nothing always show. */
export function foldedAway(def: Definition, collapsed: readonly string[]): Set<string> {
  if (!collapsed.length) return new Set();
  const shown = reach(def, new Set(collapsed));
  return new Set([...reach(def, new Set())].filter((id) => !shown.has(id)));
}
/** How many steps folding this one hides. */
export const foldCount = (def: Definition, id: string): number => foldedAway(def, [id]).size;

/** Laid out top to bottom, as Tidy up does. Steps joined to nothing sit beside the rest. */
export function tidy(def: Definition, collapsed: readonly string[] = []): Record<string, Point> {
  const away = foldedAway(def, collapsed);
  const steps = def.steps.filter((step) => !away.has(step.id));
  const joined = reach(def, new Set(collapsed));
  const main = steps.filter((step) => joined.has(step.id));
  const at = layoutFlow(
    {
      steps: [{ id: TRIGGER, kind: "trigger", title: "" }, ...main.map((step) => ({ id: step.id, kind: "agent" as const, title: "" }))],
      links: linesOf(def).filter((line) => (line.from === TRIGGER || joined.has(line.from)) && !collapsed.includes(line.from) && joined.has(line.to)).map((line) => ({ from: line.from, to: line.to, ...(line.label ? { outcome: line.label } : {}) })),
    },
    NODE,
  ).steps;
  const right = Math.max(...Object.values(at).map((point) => point.x)) + NODE.width + 72;
  steps.filter((step) => !joined.has(step.id)).forEach((step, index) => (at[step.id] = { x: right, y: index * (NODE.height + 40) }));
  return at;
}

/** Where every step sits: where it was put, or, when nothing was ever moved, where Tidy up puts it. */
export function placesFor(def: Definition, layout: Pick<Layout, "positions" | "collapsed">): Record<string, Point> {
  const known = [TRIGGER, ...def.steps.map((step) => step.id)];
  if (!known.some((id) => layout.positions[id])) return tidy(def, layout.collapsed);
  const out: Record<string, Point> = Object.fromEntries(known.flatMap((id) => (layout.positions[id] ? [[id, layout.positions[id]]] : [])));
  if (!out[TRIGGER]) out[TRIGGER] = { x: 0, y: 0 };
  const lines = linesOf(def);
  const missing = def.steps.filter((step) => !out[step.id]).map((step) => step.id);
  while (missing.length) {
    // A new step goes under the one that leads to it, and what is there moves down to make room.
    const next = missing.findIndex((id) => lines.some((line) => line.to === id && out[line.from]));
    const id = missing.splice(Math.max(0, next), 1)[0];
    const line = lines.find((one) => one.to === id && out[one.from]);
    if (!line) {
      out[id] = { x: Math.max(...Object.values(out).map((point) => point.x)) + NODE.width + 72, y: 0 };
      continue;
    }
    const above = out[line.from];
    const from = stepById(def, line.from);
    const exits = from ? exitsOf(from) : [];
    const slot = exits.findIndex((exit) => exit.key === line.exit);
    const at = { x: above.x + (exits.length > 1 ? (slot - (exits.length - 1) / 2) * (NODE.width + 48) : 0), y: above.y + GAP };
    if (Object.entries(out).some(([other, point]) => other !== line.from && Math.abs(point.x - at.x) < NODE.width && Math.abs(point.y - at.y) < NODE.height + 24)) {
      for (const [other, point] of Object.entries(out)) if (other !== line.from && point.y >= at.y - 24 && Math.abs(point.x - at.x) < NODE.width * 1.5) out[other] = { x: point.x, y: point.y + GAP };
    }
    out[id] = at;
  }
  return out;
}

// ── The outline ──────────────────────────────────────────────────────────────

export type OutlineRow =
  | { kind: "step"; id: string; number: string; depth: number }
  /** One way out of a step that goes several ways. */
  | { kind: "way"; from: string; exit: string; label: string; depth: number }
  /** The path carries on at a step already listed. */
  | { kind: "goes_to"; from: string; exit: string; to: string; number: string; depth: number }
  /** Nothing here yet. */
  | { kind: "open"; from: string; exit: string; depth: number }
  | { kind: "loose" };

/** The whole workflow as a numbered list: 1, 2, then each way out of a branch as 2A.1, 2B.1. */
export function outlineOf(def: Definition): OutlineRow[] {
  const rows: OutlineRow[] = [];
  const numbers = new Map<string, string>();
  const walk = (from: string, exit: string, first: string | null, prefix: string, depth: number) => {
    let [via, out, at] = [from, exit, first];
    for (let place = 1; ; place += 1) {
      const step = stepById(def, at);
      if (!step) return void rows.push({ kind: "open", from: via, exit: out, depth });
      const known = numbers.get(step.id);
      if (known) return void rows.push({ kind: "goes_to", from: via, exit: out, to: step.id, number: known, depth });
      const number = `${prefix}${place}`;
      numbers.set(step.id, number);
      rows.push({ kind: "step", id: step.id, number, depth });
      const exits = exitsOf(step);
      if (!exits.length) return;
      if (exits.length > 1) {
        exits.forEach((one, index) => {
          rows.push({ kind: "way", from: step.id, exit: one.key, label: one.label, depth: depth + 1 });
          walk(step.id, one.key, one.to, `${number}${String.fromCharCode(65 + index)}.`, depth + 1);
        });
        return;
      }
      [via, out, at] = [step.id, exits[0].key, exits[0].to];
    }
  };
  if (def.trigger.key) walk(TRIGGER, "start", def.start, "", 0);
  const loose = def.steps.filter((step) => !numbers.has(step.id));
  if (loose.length) {
    rows.push({ kind: "loose" });
    // Those that start a loose run first, so each run reads in its own order.
    const led = new Set(loose.flatMap((step) => exitsOf(step).map((exit) => exit.to)));
    let count = 0;
    for (const step of [...loose.filter((one) => !led.has(one.id)), ...loose]) if (!numbers.has(step.id)) walk(step.id, "", step.id, `L${(count += 1)}.`, 0);
  }
  return rows;
}

// ── Copying ──────────────────────────────────────────────────────────────────

export type Clip = { steps: Step[] };

/** These steps with the connections between them. What led elsewhere is left open. */
export function copySteps(def: Definition, ids: readonly string[]): Clip {
  const chosen = new Set(ids);
  return { steps: def.steps.filter((step) => chosen.has(step.id)).map((step) => exitsOf(step).reduce((copy, exit) => (exit.to && !chosen.has(exit.to) ? withExit(copy, exit.key, null) : copy), step)) };
}

/** Pastes them loose, with new ids. A step that can't be used for this record is left out, with why. */
export function pasteSteps(draft: Draft, clip: Clip): { edits: Edit[]; ids: string[]; left: string[] } {
  const names = new Map<string, string>();
  let probe: Pick<Definition, "steps"> = draft.definition;
  for (const step of clip.steps) {
    const id = freshId(probe, step.id.replace(/_\d+$/, ""));
    names.set(step.id, id);
    probe = { steps: [...probe.steps, { ...step, id }] };
  }
  const edits: Edit[] = [];
  const left: string[] = [];
  let at = draft;
  const kept = new Set<string>();
  for (const step of clip.steps) {
    const bare = exitsOf(step).reduce((copy, exit) => withExit(copy, exit.key, null), { ...step, id: names.get(step.id)! } as Step);
    const made = applyEdits(at, [{ op: "add_step", step: bare }]);
    if (!made.ok) {
      left.push(made.problem);
      continue;
    }
    at = made.draft;
    kept.add(step.id);
    edits.push({ op: "add_step", step: bare });
  }
  for (const step of clip.steps) if (kept.has(step.id)) for (const exit of exitsOf(step)) if (exit.to && kept.has(exit.to)) edits.push({ op: "connect", from: names.get(step.id)!, exit: exit.key, to: names.get(exit.to)! });
  return { edits, ids: [...kept].map((id) => names.get(id)!), left };
}

export const recordOf = (def: Definition): RecordKind | null => triggerOf(def.trigger.key)?.record ?? null;

/** The steps that are new or do something else than before, to point out on the canvas. */
export function changedSteps(before: Definition, after: Definition): string[] {
  const old = new Map(before.steps.map((step) => [step.id, JSON.stringify(step)]));
  return after.steps.filter((step) => old.get(step.id) !== JSON.stringify(step)).map((step) => step.id);
}
