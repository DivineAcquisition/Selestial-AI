/**
 * What an agent run is doing, as a short plan the owner can follow: the actions that came back, the one it is
 * on now and the ones it already asked for. Every step comes from a recorded run step (convex/agentChat.ts
 * runView): a tool step that returned, or a label the model's last turn asked for that has not returned yet.
 * Nothing is predicted, estimated or invented, and the plan never shows the model's own words, inputs or ids.
 */

/** The parts of a run view (api.agentChat.thread) that the plan reads. */
export type RunLike = {
  id: string;
  status: string;
  result?: string | null;
  error?: string | null;
  steps: {
    id: string;
    kind: string;
    decision: string | null;
    asked?: string[];
    words: { title: string; detail?: string | null } | null;
    tool?: string | null;
    approval: { status: string } | null;
  }[];
};

export type StepState = "done" | "working" | "pending" | "approval" | "blocked" | "skipped";
export type PlanStep = { id: string; label: string; detail: string | null; state: StepState };

const BLOCKED = new Set(["refused", "blocked", "invalid", "error"]);
/** Decisions that changed or prepared something, as opposed to reading. Only these open the work preview. */
const WRITES = new Set(["executed", "executed_reported", "proposed"]);

export const ACTIVE = new Set(["queued", "running"]);

function toolLabel(name: string | null | undefined) {
  const words = (name ?? "action").replace(/^t_/, "").replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function stateOf(decision: string | null, approval: { status: string } | null): StepState {
  if (decision === "proposed") {
    if (!approval || approval.status === "pending") return "approval";
    return approval.status === "approved" ? "done" : "skipped";
  }
  if (decision && BLOCKED.has(decision)) return "blocked";
  return "done";
}

/** The run as plan steps, in order. Repeated actions that changed nothing are left out. */
export function executionSteps(run: RunLike): PlanStep[] {
  const steps: PlanStep[] = [];
  let lastTurn = -1;
  run.steps.forEach((step, index) => {
    if (step.kind === "model") lastTurn = index;
  });
  for (const step of run.steps) {
    if (step.kind !== "tool" || step.decision === "repeated") continue;
    steps.push({ id: step.id, label: step.words?.title ?? toolLabel(step.tool), detail: step.words?.detail ?? null, state: stateOf(step.decision, step.approval) });
  }
  // The actions the last model turn asked for that have not come back. Only while the run can still do them.
  if (lastTurn >= 0 && (ACTIVE.has(run.status) || run.status === "waiting_approval")) {
    const asked = run.steps[lastTurn].asked ?? [];
    const back = run.steps.slice(lastTurn + 1).filter((step) => step.kind === "tool").length;
    asked.slice(back).forEach((label, index) => {
      steps.push({ id: `${run.id}:asked:${back + index}`, label, detail: null, state: ACTIVE.has(run.status) && index === 0 ? "working" : "pending" });
    });
  }
  return steps;
}

/** True once the run changed or prepared something: the moment its work deserves the preview beside the chat. */
export function preparesWork(run: RunLike | null | undefined): boolean {
  return !!run?.steps.some((step) => step.kind === "tool" && step.decision !== null && WRITES.has(step.decision));
}

/**
 * Where the work preview stands, from the run's own status and whether a finished output is on screen.
 * "resting" is no run at all.
 */
export type Phase = "resting" | "generating" | "updating" | "awaiting_approval" | "reviewing" | "completed" | "failed" | "stopped";

export function phaseOf(run: RunLike | null | undefined, hasOutput: boolean): Phase {
  if (!run) return hasOutput ? "reviewing" : "resting";
  if (ACTIVE.has(run.status)) return hasOutput ? "updating" : "generating";
  if (run.status === "waiting_approval") return "awaiting_approval";
  if (run.status === "failed") return "failed";
  if (run.status === "stopped") return "stopped";
  return hasOutput ? "reviewing" : "completed";
}

export const PHASE: Record<Phase, { words: string; tone: "brand" | "warn" | "good" | "bad" | "quiet" }> = {
  resting: { words: "Ready", tone: "quiet" },
  generating: { words: "Preparing", tone: "brand" },
  updating: { words: "Updating", tone: "brand" },
  awaiting_approval: { words: "Needs your approval", tone: "warn" },
  reviewing: { words: "Ready to review", tone: "good" },
  completed: { words: "Done", tone: "good" },
  failed: { words: "Couldn't finish", tone: "bad" },
  stopped: { words: "Stopped", tone: "quiet" },
};

/** "3 of 5 done", for the compact strip and for a screen reader. Steps that will not run are not counted. */
export function progressWords(steps: PlanStep[]): string {
  const counted = steps.filter((step) => step.state !== "skipped" && step.state !== "blocked");
  const done = counted.filter((step) => step.state === "done").length;
  if (!counted.length) return "Getting started";
  return done === counted.length ? `${done} step${done === 1 ? "" : "s"} done` : `${done} of ${counted.length} done`;
}

/** The first line of what the person asked, short enough for a heading. */
export function requestWords(text: string | null | undefined, max = 90): string | null {
  const line = text?.trim().split(/\n/)[0]?.trim();
  if (!line) return null;
  return line.length > max ? line.slice(0, max - 1).trimEnd() + "…" : line;
}
