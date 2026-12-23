/** Finished agent work whose own answers changed since. Kept apart so the read model and the engine use one rule. */
import type { Doc } from "../../_generated/dataModel";
import { inputsKeyOf, TEMPLATES, type Snapshot, type TemplateId } from "./plan";

/** Older tasks kept no fingerprint of their answers, so nothing is ever claimed about them, or redone. */
export function outdatedTasks(tasks: readonly Doc<"activationTasks">[], snapshot: Snapshot): Doc<"activationTasks">[] {
  return tasks.filter((task) => (task.state === "ready_for_review" || task.state === "completed") && task.inputsKey !== undefined && task.template in TEMPLATES && task.inputsKey !== inputsKeyOf(task.template as TemplateId, snapshot));
}
