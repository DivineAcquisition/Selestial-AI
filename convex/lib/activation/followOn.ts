/**
 * How much room a batch has for more tasks. The first round holds up to MAX_TASKS. Once nothing in it is queued or
 * working, a follow-on round may add up to MAX_TASKS more, and never past MAX_BATCH_TASKS in all. Work waiting on the
 * Owner (an answer, a connection) doesn't hold the follow-on back: it is waiting, not running. Pure, so the rule is
 * tested without a database and setup describes it the way the server applies it.
 */
import { MAX_BATCH_TASKS, MAX_TASKS } from "./plan";
import type { TaskState } from "./schema";

const RUNNING: readonly TaskState[] = ["queued", "working"];

export function roomIn(existing: readonly { state: TaskState }[]): number {
  if (existing.length < MAX_TASKS) return MAX_TASKS - existing.length;
  if (existing.some((task) => RUNNING.includes(task.state))) return 0;
  return Math.max(0, Math.min(MAX_TASKS, MAX_BATCH_TASKS - existing.length));
}

/** Where a batch stands for work that has no room yet: the follow-on round is still to come, or the batch is at its limit. */
export function roomState(existing: readonly { state: TaskState }[]): "open" | "next_round" | "full" {
  if (existing.length >= MAX_BATCH_TASKS) return "full";
  return roomIn(existing) > 0 ? "open" : "next_round";
}
