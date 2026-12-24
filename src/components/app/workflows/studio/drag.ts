import type { Point } from "@/lib/app/workflow-graph";

import type { Step } from "../../../../../convex/lib/workflows/custom/types";

/** What is shared by the canvas, the drawer and the outline without loading the canvas's library. */
export const STEP_DRAG = "application/x-selestial-step";
/** Where a new step goes: on a way out of a step (or of the trigger), or loose at a point. */
export type Spot = { from: string; exit: string } | { at: Point };
export type StepMark = { tone: "problem" | "warning"; words: string };
export type RunPath = { been: ReadonlySet<string>; lines: ReadonlySet<string>; here: string | null };

export type StepIcon = "trigger" | "message" | "wait" | "branch" | "person" | "agent" | "end";
export function iconOf(step: Step): StepIcon {
  if (step.kind === "wait" || step.kind === "wait_for") return "wait";
  if (step.kind === "check" || step.kind === "choose") return "branch";
  if (step.kind === "ask") return "person";
  if (step.kind === "end") return step.outcome === "person" ? "person" : "end";
  return step.action.startsWith("team.") ? (step.action === "team.ask_agent" ? "agent" : "person") : /message|email|follow_up|check_in/.test(step.action) ? "message" : "agent";
}
