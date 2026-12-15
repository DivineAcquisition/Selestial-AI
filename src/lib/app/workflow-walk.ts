/**
 * A workflow's Preview: the owner walks one path through the definition, choosing what happens at each step that
 * goes more than one way. It reads the same definition the list and the map draw (./workflow-graph), so it cannot
 * show a step or a way forward the workflow does not have. It is a walk through words, not a run: nothing is
 * scheduled, sent, saved or changed, and no timing, customer or outcome is invented. The Test run (a workflow's
 * own backend check) is what runs the real rules over sample cases.
 *
 * Pure: no React, no Convex.
 */
import { nextSteps, type FlowDefinition, type FlowStep } from "./workflow-graph";

/** One stop on the path: the step, and the outcome that led there (none for the start or a plain "then"). */
export type WalkStop = { id: string; outcome?: string };
export type Walk = readonly WalkStop[];

/** A loop ("more reminders left") can be followed again and again; the walk stops offering it after this many. */
export const WALK_LIMIT = 40;

const stepOf = (flow: FlowDefinition, id: string | undefined) => (id === undefined ? null : (flow.steps.find((step) => step.id === id) ?? null));

/** The path's first stop: the workflow's start. Empty when the workflow has none. */
export function startWalk(flow: FlowDefinition): Walk {
  const start = flow.steps.find((step) => step.kind === "trigger");
  return start ? [{ id: start.id }] : [];
}

export function currentStep(flow: FlowDefinition, walk: Walk): FlowStep | null {
  return stepOf(flow, walk.at(-1)?.id);
}

/** Where the walk can go from where it is. None at an end, or once the path is as long as a walk may be. */
export function walkChoices(flow: FlowDefinition, walk: Walk): { outcome?: string; step: FlowStep }[] {
  const here = currentStep(flow, walk);
  if (!here || here.kind === "end" || walk.length >= WALK_LIMIT) return [];
  return nextSteps(flow, here.id);
}

/** One step on, to `to` by the outcome named. A way the workflow does not have leaves the walk as it was. */
export function advance(flow: FlowDefinition, walk: Walk, to: string, outcome?: string): Walk {
  const choice = walkChoices(flow, walk).find((entry) => entry.step.id === to && entry.outcome === outcome);
  return choice ? [...walk, { id: to, ...(choice.outcome ? { outcome: choice.outcome } : {}) }] : walk;
}

/** One step back. The start stays. */
export function stepBack(walk: Walk): Walk {
  return walk.length > 1 ? walk.slice(0, -1) : walk;
}

export type Trail = { visited: readonly string[]; current: string | null; links: readonly string[] };

/** What the map marks: the steps passed, the step the walk is on, and the ways taken ("from->to"). */
export function trailOf(walk: Walk): Trail {
  const links: string[] = [];
  for (let i = 1; i < walk.length; i++) links.push(`${walk[i - 1].id}->${walk[i].id}`);
  return { visited: [...new Set(walk.map((stop) => stop.id))], current: walk.at(-1)?.id ?? null, links: [...new Set(links)] };
}

/** Where the walk stands, in words: for a polite status and the panel's heading. */
export function walkWords(flow: FlowDefinition, walk: Walk): string {
  const here = currentStep(flow, walk);
  if (!here) return "This workflow has no start to preview.";
  if (here.kind === "end") return `The path ends: ${here.title}. ${walk.length} ${walk.length === 1 ? "step" : "steps"}.`;
  if (walk.length >= WALK_LIMIT) return `This path is ${WALK_LIMIT} steps long. Start over or go back to choose another way.`;
  return `Step ${walk.length}: ${here.title}.`;
}
