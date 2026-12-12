/**
 * One workflow, two views. A workflow is defined once as steps and the links between them; the list
 * (`WorkflowSteps`) reads it in order and the map (`WorkflowMap`) lays it out top to bottom. Both come from
 * the same definition, so they cannot disagree.
 *
 * Pure: no React, no Convex, no layout library. Every screen that lists a workflow imports this, so the layout
 * (dagre) lives in ./workflow-layout and loads only with the map.
 */
export type StepKind = "trigger" | "message" | "wait" | "person" | "agent" | "end";

export type FlowStep = {
  /** Stable within the workflow. Never shown to the owner. */
  id: string;
  kind: StepKind;
  /** Plain words: "Offer the place", "Comes to you". */
  title: string;
  /** One line: when it happens, or what it does. */
  summary?: string;
  /** Set when the implementation decides this step; says why, in the owner's terms. */
  fixed?: string;
};

/**
 * A way from one step to the next. `outcome` names it when a step has more than one way forward. A step's first
 * link is its usual path: the map keeps it straight and draws the other outcomes branching off.
 */
export type FlowLink = { from: string; to: string; outcome?: string };

export type FlowDefinition = { steps: readonly FlowStep[]; links: readonly FlowLink[] };

export type Point = { x: number; y: number };

/** Every step on the map has the same size, so its layout does not depend on measuring text. */
export const STEP_SIZE = { width: 264, height: 104 } as const;

const byId = (flow: FlowDefinition) => new Map(flow.steps.map((step) => [step.id, step]));
const outOf = (flow: FlowDefinition, id: string) => flow.links.filter((link) => link.from === id);

/** What is wrong with a workflow's shape, in words. Empty when it is sound. */
export function flowProblems(flow: FlowDefinition): string[] {
  const problems: string[] = [];
  const steps = byId(flow);
  if (steps.size !== flow.steps.length) problems.push("Two steps share an id.");
  const starts = flow.steps.filter((step) => step.kind === "trigger");
  if (starts.length !== 1) problems.push(starts.length === 0 ? "Nothing starts this workflow." : "A workflow has exactly one start.");
  const seen = new Set<string>();
  for (const link of flow.links) {
    const from = steps.get(link.from);
    const to = steps.get(link.to);
    if (!from || !to) {
      problems.push("A link points at a step that does not exist.");
      continue;
    }
    if (to.kind === "trigger") problems.push(`Nothing can lead back to the start ("${to.title}").`);
    const key = `${link.from}->${link.to}`;
    if (seen.has(key)) problems.push(`"${from.title}" leads to "${to.title}" twice.`);
    seen.add(key);
  }
  for (const step of flow.steps) {
    const next = outOf(flow, step.id);
    if (step.kind === "end" && next.length > 0) problems.push(`"${step.title}" ends the workflow, so nothing can follow it.`);
    if (step.kind !== "end" && next.length === 0) problems.push(`"${step.title}" has no next step and is not an end.`);
    if (next.length > 1) {
      if (next.some((link) => !link.outcome?.trim())) problems.push(`"${step.title}" goes more than one way; each way needs its outcome named.`);
      const outcomes = next.map((link) => link.outcome?.trim().toLowerCase()).filter(Boolean);
      if (new Set(outcomes).size !== outcomes.length) problems.push(`"${step.title}" names the same outcome twice.`);
    }
  }
  if (starts.length === 1) {
    const reached = new Set(flowOrder(flow).map((step) => step.id));
    for (const step of flow.steps) if (!reached.has(step.id)) problems.push(`"${step.title}" can never be reached.`);
  }
  // Every step must be able to reach an end, so no run can go round for ever without a way out.
  const toEnd = new Set(flow.steps.filter((step) => step.kind === "end").map((step) => step.id));
  for (let grew = true; grew; ) {
    grew = false;
    for (const link of flow.links) {
      if (toEnd.has(link.to) && !toEnd.has(link.from)) {
        toEnd.add(link.from);
        grew = true;
      }
    }
  }
  for (const step of flow.steps) if (!toEnd.has(step.id) && steps.has(step.id)) problems.push(`"${step.title}" has no way to an end.`);
  return [...new Set(problems)];
}

/** The steps in reading order: from the start, each step's ways forward in the order they were given. */
export function flowOrder(flow: FlowDefinition): FlowStep[] {
  const steps = byId(flow);
  const start = flow.steps.find((step) => step.kind === "trigger");
  const order: FlowStep[] = [];
  const seen = new Set<string>();
  const queue = start ? [start.id] : [];
  while (queue.length > 0) {
    const id = queue.shift()!;
    if (seen.has(id)) continue;
    const step = steps.get(id);
    if (!step) continue;
    seen.add(id);
    order.push(step);
    for (const link of outOf(flow, id)) if (!seen.has(link.to)) queue.push(link.to);
  }
  return order;
}

/** Where a step can go next, with the outcome that takes it there. */
export function nextSteps(flow: FlowDefinition, id: string): { outcome?: string; step: FlowStep }[] {
  const steps = byId(flow);
  return outOf(flow, id).flatMap((link) => {
    const step = steps.get(link.to);
    return step ? [{ outcome: link.outcome, step }] : [];
  });
}
