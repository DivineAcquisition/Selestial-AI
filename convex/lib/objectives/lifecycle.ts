/**
 * The objective's rules as pure functions: which lifecycle moves are allowed, how health is judged against time,
 * and how a deadline closes. Deterministic code decides these, never a model.
 */
import type { Health, ObjectiveState, Result } from "./schema";

export const MOVES: Record<ObjectiveState, readonly ObjectiveState[]> = {
  draft: ["active", "closed"],
  active: ["paused", "closed"],
  paused: ["active", "closed"],
  closed: [],
};

export function mayMove(from: ObjectiveState, to: ObjectiveState): boolean {
  return MOVES[from].includes(to);
}

/** Work for an objective may run only while it is active, on the revision a person started. */
export function mayWork(objective: { state: ObjectiveState; revision: number; activated?: { revision: number } }, revision: number): boolean {
  return objective.state === "active" && objective.activated?.revision === revision && objective.revision === revision;
}

/**
 * Health for a target with a deadline. Progress is compared with elapsed time only once there is enough of both
 * to say something supportable; before that it is `insufficient_data`, never a guessed "on track".
 */
export function healthOf(input: { actual: number; target: number; startedAt: number; deadlineAt?: number; now: number; blocked?: boolean }): Health {
  const { actual, target, startedAt, deadlineAt, now } = input;
  if (target > 0 && actual >= target) return "achieved";
  if (input.blocked) return "blocked";
  if (!deadlineAt || deadlineAt <= startedAt) return actual > 0 ? "on_track" : "insufficient_data";
  const elapsed = Math.min(1, Math.max(0, (now - startedAt) / (deadlineAt - startedAt)));
  // Too early to judge pace: under a fifth of the time gone and nothing counted yet.
  if (elapsed < 0.2 && actual === 0) return "insufficient_data";
  const expected = target * elapsed;
  if (actual >= expected) return "on_track";
  // Behind pace, but a single item away from it: at risk. Further: behind.
  if (expected - actual <= 1 || actual >= expected * 0.7) return "at_risk";
  return "behind";
}

/** How a target ends at its deadline. Unverified when nothing could be read from the records. */
export function resultAtDeadline(input: { actual: number; target: number; measured: boolean }): Result {
  if (!input.measured) return "unverified";
  if (input.actual >= input.target) return "achieved";
  if (input.actual > 0) return "partially_met";
  return "missed";
}

export const STATE_WORDS: Record<ObjectiveState, string> = { draft: "Draft", active: "Active", paused: "Paused", closed: "Closed" };
export const HEALTH_WORDS: Record<Health, string> = {
  insufficient_data: "Too early to tell",
  on_track: "On track",
  at_risk: "At risk",
  behind: "Behind",
  blocked: "Needs you",
  achieved: "Achieved",
};
export const RESULT_WORDS: Record<Result, string> = {
  achieved: "Achieved",
  partially_met: "Partly met",
  missed: "Missed",
  unverified: "Couldn't be verified",
  cancelled: "Cancelled",
};
