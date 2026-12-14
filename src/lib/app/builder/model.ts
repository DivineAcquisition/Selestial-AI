/**
 * The workflow builder's model (docs/workflows/11-builder-canvas.md): steps a person drags from the agent's palette
 * onto the canvas and joins together. Pure: no React, no layout library, no Convex.
 *
 * The canvas edits a graph. Each workflow's spec (./quote.ts, ./applications.ts, ./callout.ts) compiles that graph into
 * the settings the agent already runs, and says in words what it can't run. The canvas never runs anything itself:
 * what is saved is the agent's settings, checked again by the backend.
 */
import type { StepKind } from "../workflow-graph";

/** A drag from the palette carries the step's type under this name. */
export const DRAG_TYPE = "application/x-selestial-step";

/** How the palette groups what an agent can do. */
export type Category = "trigger" | "action" | "comms" | "timing" | "end";

export const CATEGORY_ORDER: readonly Category[] = ["trigger", "action", "comms", "timing", "end"];

export const CATEGORY_WORDS: Record<Category, { title: string; one: string; hint: string }> = {
  trigger: { title: "Triggers", one: "Trigger", hint: "What starts it" },
  action: { title: "Actions", one: "Action", hint: "What the agent does" },
  comms: { title: "Comms", one: "Message", hint: "Messages it sends or drafts" },
  timing: { title: "Timing", one: "Timing", hint: "Waits between steps" },
  end: { title: "Endings", one: "Ending", hint: "Where it finishes" },
};

export type Config = Record<string, string | boolean | string[]>;

/** One thing an agent can do, as the palette offers it. */
export type PaletteItem = {
  type: string;
  category: Category;
  /** Drawn with the same icons the workflow list uses. */
  kind: StepKind;
  title: string;
  /** One line: what it does, in the owner's terms. */
  description: string;
  /** Named ways forward, for a step that can go more than one way ("Someone accepts", "Nobody accepts"). */
  outcomes?: readonly string[];
  /** How many may be on the canvas. */
  min?: number;
  max?: number;
  /** Can't be taken off the canvas: the workflow means nothing without it. */
  fixed?: boolean;
  defaults: Config;
};

export type BuilderNode = { id: string; type: string; config: Config };
/** A way from one step to the next. `outcome` names which way, for a step with more than one. */
export type BuilderEdge = { from: string; to: string; outcome?: string };
export type BuilderGraph = { nodes: readonly BuilderNode[]; edges: readonly BuilderEdge[] };

/** What a workflow's builder knows: its palette, how to draw settings, and how to read them back. */
export type BuilderSpec<Value> = {
  /** Plain name, for labels: "Quote follow-up". */
  label: string;
  palette: readonly PaletteItem[];
  /** The graph that draws these settings. */
  toGraph: (value: Value) => BuilderGraph;
  /** The settings this graph describes, or what is wrong with it, in words. */
  compile: (graph: BuilderGraph) => { value: Value | null; problems: string[] };
  /** Where Add puts a step of this type when nobody says: after which step, on which way forward. */
  placement: (graph: BuilderGraph, type: string) => { after: string; outcome?: string } | null;
  /** What a step says on the canvas, given where it sits. */
  describe: (graph: BuilderGraph, node: BuilderNode) => { title: string; summary: string };
};

export const itemOf = (palette: readonly PaletteItem[], type: string): PaletteItem | undefined => palette.find((item) => item.type === type);

const outcomesOf = (palette: readonly PaletteItem[], node: BuilderNode): readonly (string | undefined)[] => {
  const item = itemOf(palette, node.type);
  if (!item || item.category === "end") return [];
  return item.outcomes?.length ? item.outcomes : [undefined];
};

export const countOf = (graph: BuilderGraph, type: string) => graph.nodes.filter((node) => node.type === type).length;

/** May another step of this type go on the canvas? Returns why not, or null. */
export function cannotAdd(graph: BuilderGraph, palette: readonly PaletteItem[], type: string): string | null {
  const item = itemOf(palette, type);
  if (!item) return "This agent can't do that.";
  if (item.max !== undefined && countOf(graph, type) >= item.max) return item.max === 1 ? `This workflow has its “${item.title}” already.` : `At most ${item.max} of “${item.title}”.`;
  return null;
}

/** A fresh id for a step of this type. Never shown to anyone. */
export function freshId(graph: BuilderGraph, type: string): string {
  const taken = new Set(graph.nodes.map((node) => node.id));
  for (let n = 1; ; n += 1) if (!taken.has(`${type}-${n}`)) return `${type}-${n}`;
}

/** The step a way forward leads to, or null. */
export function nextOf(graph: BuilderGraph, from: string, outcome?: string): BuilderNode | null {
  const edge = graph.edges.find((one) => one.from === from && (one.outcome ?? undefined) === (outcome ?? undefined));
  return edge ? (graph.nodes.find((node) => node.id === edge.to) ?? null) : null;
}

/** The trigger, then every step reachable from it, breadth first, each way forward in its palette order. */
export function readingOrder(graph: BuilderGraph, palette: readonly PaletteItem[]): BuilderNode[] {
  const start = graph.nodes.find((node) => itemOf(palette, node.type)?.category === "trigger");
  const order: BuilderNode[] = [];
  const seen = new Set<string>();
  const queue = start ? [start] : [];
  while (queue.length) {
    const node = queue.shift()!;
    if (seen.has(node.id)) continue;
    seen.add(node.id);
    order.push(node);
    for (const outcome of outcomesOf(palette, node)) {
      const next = nextOf(graph, node.id, outcome);
      if (next && !seen.has(next.id)) queue.push(next);
    }
  }
  // Steps not joined to anything yet come last, in the order they were added.
  return [...order, ...graph.nodes.filter((node) => !seen.has(node.id))];
}

/** The steps from the start along one way forward each time, until an end or a step that goes several ways. */
export function chainFrom(graph: BuilderGraph, palette: readonly PaletteItem[], startId: string, outcome?: string): BuilderNode[] {
  const out: BuilderNode[] = [];
  const seen = new Set<string>([startId]);
  let next = nextOf(graph, startId, outcome);
  while (next && !seen.has(next.id)) {
    out.push(next);
    seen.add(next.id);
    const ways = outcomesOf(palette, next);
    if (ways.length !== 1) break;
    next = nextOf(graph, next.id, ways[0]);
  }
  return out;
}

/** What is wrong with the drawing itself, whatever the workflow: in words, each once. */
export function shapeProblems(graph: BuilderGraph, palette: readonly PaletteItem[], describe: BuilderSpec<unknown>["describe"]): string[] {
  const problems: string[] = [];
  const name = (node: BuilderNode) => `“${describe(graph, node).title}”`;
  for (const item of palette) {
    const count = countOf(graph, item.type);
    if (item.min && count < item.min) problems.push(`Add “${item.title}”: this workflow needs it.`);
    if (item.max !== undefined && count > item.max) problems.push(`At most ${item.max} of “${item.title}”.`);
  }
  for (const node of graph.nodes) if (!itemOf(palette, node.type)) problems.push(`${name(node)} isn’t something this agent does.`);
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  for (const edge of graph.edges) {
    const to = byId.get(edge.to);
    if (to && itemOf(palette, to.type)?.category === "trigger") problems.push(`Nothing can lead back to ${name(to)}.`);
  }
  const order = readingOrder(graph, palette);
  const reached = new Set<string>();
  const start = order[0] && itemOf(palette, order[0].type)?.category === "trigger" ? order[0] : null;
  if (start) {
    const stack = [start.id];
    while (stack.length) {
      const id = stack.pop()!;
      if (reached.has(id)) continue;
      reached.add(id);
      for (const edge of graph.edges) if (edge.from === id) stack.push(edge.to);
    }
  }
  for (const node of order) {
    const item = itemOf(palette, node.type);
    if (!item) continue;
    if (start && !reached.has(node.id)) problems.push(`${name(node)} isn’t joined to the workflow. Join it after a step, or take it off.`);
    for (const outcome of outcomesOf(palette, node)) if (!nextOf(graph, node.id, outcome)) problems.push(outcome ? `${name(node)}: choose what happens when “${outcome}”.` : `${name(node)} needs a next step.`);
  }
  // A loop the agent doesn't run: every repeat this agent makes is inside one of its steps.
  const visiting = new Set<string>();
  const done = new Set<string>();
  let looped = false;
  const visit = (id: string) => {
    if (done.has(id) || looped) return;
    if (visiting.has(id)) {
      looped = true;
      return;
    }
    visiting.add(id);
    for (const edge of graph.edges) if (edge.from === id) visit(edge.to);
    visiting.delete(id);
    done.add(id);
  };
  for (const node of graph.nodes) visit(node.id);
  if (looped) problems.push("Steps lead back to an earlier step. Each repeat this agent makes is part of one step, so join the steps in one direction.");
  return [...new Set(problems)];
}

/** Puts a step on the canvas. With `after`, it goes between that step and what followed it on that way forward. */
export function addNode(graph: BuilderGraph, palette: readonly PaletteItem[], node: BuilderNode, after?: { after: string; outcome?: string } | null): BuilderGraph {
  const nodes = [...graph.nodes, node];
  if (!after) return { nodes, edges: graph.edges };
  const old = graph.edges.find((edge) => edge.from === after.after && (edge.outcome ?? undefined) === (after.outcome ?? undefined));
  const item = itemOf(palette, node.type);
  const into: BuilderEdge = { from: after.after, to: node.id, ...(after.outcome ? { outcome: after.outcome } : {}) };
  // An ending can't pass anything on, so it only goes where nothing followed.
  if (item?.category === "end") return old ? { nodes, edges: graph.edges } : { nodes, edges: [...graph.edges, into] };
  const edges = graph.edges.filter((edge) => edge !== old);
  edges.push(into);
  const first = item?.outcomes?.[0];
  if (old) edges.push({ from: node.id, to: old.to, ...(first ? { outcome: first } : {}) });
  return { nodes, edges };
}

/**
 * Takes a step off the canvas. A step with one way in and one way forward is closed up behind it, so taking a
 * reminder out of the middle keeps the rest joined.
 */
export function removeNode(graph: BuilderGraph, id: string): BuilderGraph {
  const incoming = graph.edges.filter((edge) => edge.to === id);
  const outgoing = graph.edges.filter((edge) => edge.from === id);
  const edges = graph.edges.filter((edge) => edge.from !== id && edge.to !== id);
  if (incoming.length === 1 && outgoing.length === 1) edges.push({ ...incoming[0], to: outgoing[0].to });
  return { nodes: graph.nodes.filter((node) => node.id !== id), edges };
}

/** Joins one way forward of a step to another step, replacing what that way led to. Returns why not, or the graph. */
export function connect(graph: BuilderGraph, palette: readonly PaletteItem[], from: string, to: string, outcome?: string): BuilderGraph | string {
  if (from === to) return "A step can’t lead to itself.";
  const source = graph.nodes.find((node) => node.id === from);
  const target = graph.nodes.find((node) => node.id === to);
  if (!source || !target) return "That step isn’t on the canvas.";
  const sourceItem = itemOf(palette, source.type);
  if (sourceItem?.category === "end") return "An ending has no next step.";
  if (itemOf(palette, target.type)?.category === "trigger") return "Nothing can lead back to the start.";
  const way = sourceItem?.outcomes?.length ? (outcome && sourceItem.outcomes.includes(outcome) ? outcome : sourceItem.outcomes[0]) : undefined;
  const edges = graph.edges.filter((edge) => !(edge.from === from && (edge.outcome ?? undefined) === way));
  edges.push({ from, to, ...(way ? { outcome: way } : {}) });
  return { nodes: graph.nodes, edges };
}

/** Takes away one way forward. */
export function disconnect(graph: BuilderGraph, from: string, outcome?: string): BuilderGraph {
  return { nodes: graph.nodes, edges: graph.edges.filter((edge) => !(edge.from === from && (edge.outcome ?? undefined) === (outcome ?? undefined))) };
}

export function updateConfig(graph: BuilderGraph, id: string, patch: Config): BuilderGraph {
  return { nodes: graph.nodes.map((node) => (node.id === id ? { ...node, config: { ...node.config, ...patch } } : node)), edges: graph.edges };
}

/** Same steps, same joins, same values: for knowing whether the canvas has unsaved edits. */
export function sameGraph(a: BuilderGraph, b: BuilderGraph): boolean {
  const key = (graph: BuilderGraph) => JSON.stringify([[...graph.nodes].map((node) => [node.id, node.type, node.config]).sort(), [...graph.edges].map((edge) => [edge.from, edge.to, edge.outcome ?? ""]).sort()]);
  return key(a) === key(b);
}

/** Reads a whole number typed into a step, or NaN. */
export const wholeNumber = (text: unknown): number => (typeof text === "string" && text.trim() !== "" && /^\d+$/.test(text.trim()) ? Number(text.trim()) : Number.NaN);

/**
 * Where a step added to a straight workflow goes by default: after the last step before its ending, on the way
 * forward given (or the only one). Null when there is no start yet.
 */
export function beforeTheEnd(graph: BuilderGraph, palette: readonly PaletteItem[], from?: { id: string; outcome?: string }): { after: string; outcome?: string } | null {
  const trigger = graph.nodes.find((node) => itemOf(palette, node.type)?.category === "trigger");
  const start: { id: string; outcome?: string } | null = from ?? (trigger ? { id: trigger.id } : null);
  if (!start) return null;
  const chain = chainFrom(graph, palette, start.id, start.outcome);
  const last = [...chain].reverse().find((node) => itemOf(palette, node.type)?.category !== "end");
  if (!last) return { after: start.id, ...(start.outcome ? { outcome: start.outcome } : {}) };
  const ways = itemOf(palette, last.type)?.outcomes;
  return { after: last.id, ...(ways?.length ? { outcome: ways[0] } : {}) };
}
