/**
 * The order of an objective's steps (agent autonomy brief, workstream 3). Pure: no reads, no writes.
 *
 * A step's `dependsOn` names the steps that must be completed before it may start, and `startWhen` the conditions read
 * from the records that must also hold (Dispatch confirmed room in the schedule, a checkpoint passed, the parent target
 * still has a gap). A step with `completeWhen` is done once that condition holds; every other step is ongoing work that
 * runs on its cadence until the objective ends, and so never "unlocks" anything by finishing.
 *
 * The server decides, never the model: the plan is validated before it can be saved or started, and the engine asks
 * `stepStates` on every evaluation before it starts any run. A skipped or blocked prerequisite never counts as done, so
 * it can't unlock a protected step after it.
 */

export type StepCheck =
  /** Dispatch's capacity read: at least `minutes` of open cleaner time in the next `days` days. */
  | { kind: "capacity"; minutes: number; days: number }
  /** `afterDays` days have passed since the objective started (e.g. existing quotes had their chance). */
  | { kind: "checkpoint"; afterDays: number }
  /** The parent target still has a gap. */
  | { kind: "gap_open" }
  /** An assessment's section was submitted and accepted. */
  | { kind: "section"; section: string };

export type GraphStep = {
  key: string;
  agent: string;
  dependsOn: string[];
  maxRuns: number;
  startWhen?: StepCheck[];
  completeWhen?: StepCheck;
};

export const MAX_STEPS = 12;
/** The most steps one step may unlock directly: a plan that fans out wider is refused, not quietly trimmed. */
export const MAX_FAN_OUT = 6;

/** Everything wrong with a plan's steps, in the owner's words. Empty: valid. */
export function validateSteps(steps: readonly GraphStep[]): string[] {
  const errors: string[] = [];
  if (!steps.length) errors.push("The plan has no steps.");
  if (steps.length > MAX_STEPS) errors.push(`The plan has ${steps.length} steps; at most ${MAX_STEPS} are allowed.`);
  const keys = new Set<string>();
  for (const step of steps) {
    if (keys.has(step.key)) errors.push(`Two steps share the key "${step.key}".`);
    keys.add(step.key);
  }
  for (const step of steps) {
    for (const dep of step.dependsOn) {
      if (dep === step.key) errors.push(`"${step.key}" waits on itself.`);
      else if (!keys.has(dep)) errors.push(`"${step.key}" waits on "${dep}", which isn't in the plan.`);
    }
    if (new Set(step.dependsOn).size !== step.dependsOn.length) errors.push(`"${step.key}" names the same step twice.`);
    const unlocks = steps.filter((other) => other.dependsOn.includes(step.key)).length;
    if (unlocks > MAX_FAN_OUT) errors.push(`"${step.key}" starts ${unlocks} steps; at most ${MAX_FAN_OUT} may wait on one step.`);
    // A step others wait on must be able to finish, or they wait forever.
    if (unlocks && !step.completeWhen) errors.push(`Other steps wait on "${step.key}", but it has no condition that completes it.`);
    if (step.maxRuns === 0 && !step.completeWhen) errors.push(`"${step.key}" never runs and never completes.`);
    for (const check of [...(step.startWhen ?? []), ...(step.completeWhen ? [step.completeWhen] : [])]) {
      if (check.kind === "capacity" && (!(check.minutes > 0) || !(check.days >= 1 && check.days <= 30))) errors.push(`"${step.key}" has a capacity check outside its limits.`);
      if (check.kind === "checkpoint" && !(check.afterDays >= 0 && check.afterDays <= 365)) errors.push(`"${step.key}" has a checkpoint outside its limits.`);
    }
  }
  const cycle = findCycle(steps);
  if (cycle) errors.push(`The steps wait on each other in a circle: ${cycle.join(" → ")}.`);
  return errors;
}

/** One cycle, as the keys around it, or null. */
export function findCycle(steps: readonly GraphStep[]): string[] | null {
  const byKey = new Map(steps.map((s) => [s.key, s]));
  const state = new Map<string, "visiting" | "done">();
  const path: string[] = [];
  const visit = (key: string): string[] | null => {
    const mark = state.get(key);
    if (mark === "done") return null;
    if (mark === "visiting") return [...path.slice(path.indexOf(key)), key];
    state.set(key, "visiting");
    path.push(key);
    for (const dep of byKey.get(key)?.dependsOn ?? []) {
      if (!byKey.has(dep)) continue;
      const found = visit(dep);
      if (found) return found;
    }
    path.pop();
    state.set(key, "done");
    return null;
  };
  for (const step of steps) {
    const found = visit(step.key);
    if (found) return found;
  }
  return null;
}

export type StepState = "ready" | "waiting" | "completed" | "blocked" | "skipped";
export type CheckResult = { ok: boolean; words: string };

/**
 * Each step's state from what is known now: which steps are already completed (persisted, so a later dip never
 * un-completes them), which were skipped, and each check's result. Pure, and the only place the order is decided.
 */
export function stepStates(
  steps: readonly GraphStep[],
  known: { completed: ReadonlySet<string>; skipped: ReadonlySet<string> },
  check: (step: GraphStep, c: StepCheck) => CheckResult,
): Map<string, { state: StepState; why: string }> {
  const out = new Map<string, { state: StepState; why: string }>();
  const completed = new Set(known.completed);
  const pending = new Map<string, CheckResult>();
  for (const step of steps) {
    if (known.skipped.has(step.key)) out.set(step.key, { state: "skipped", why: "Skipped." });
    else if (completed.has(step.key)) out.set(step.key, { state: "completed", why: "Done." });
    else if (step.completeWhen) {
      const done = check(step, step.completeWhen);
      if (done.ok) {
        completed.add(step.key);
        out.set(step.key, { state: "completed", why: done.words });
      } else pending.set(step.key, done);
    }
  }
  for (const step of steps) {
    if (out.has(step.key)) continue;
    const skippedDep = step.dependsOn.find((dep) => known.skipped.has(dep));
    if (skippedDep) {
      out.set(step.key, { state: "blocked", why: `It waits on "${skippedDep}", which was skipped, so it doesn't start.` });
      continue;
    }
    const open = step.dependsOn.filter((dep) => !completed.has(dep));
    if (open.length) {
      out.set(step.key, { state: "waiting", why: `Waits until ${open.map((k) => `"${k}"`).join(" and ")} ${open.length === 1 ? "is" : "are"} done.` });
      continue;
    }
    const unmet = (step.startWhen ?? []).map((c) => check(step, c)).find((r) => !r.ok);
    if (unmet) {
      out.set(step.key, { state: "waiting", why: unmet.words });
      continue;
    }
    // A step with no runs of its own is only a check: it waits on its condition, in the condition's words.
    if (step.maxRuns === 0) out.set(step.key, { state: "waiting", why: pending.get(step.key)?.words ?? "Waiting on its condition." });
    else out.set(step.key, { state: "ready", why: step.completeWhen ? "Working until its condition is met." : "Working." });
  }
  return out;
}

/** Steps in an order where each comes after what it waits on: for a plain list view when the graph adds nothing. */
export function inOrder<T extends GraphStep>(steps: readonly T[]): T[] {
  const placed = new Set<string>();
  const out: T[] = [];
  let progress = true;
  while (out.length < steps.length && progress) {
    progress = false;
    for (const step of steps) {
      if (placed.has(step.key) || !step.dependsOn.every((d) => placed.has(d))) continue;
      placed.add(step.key);
      out.push(step);
      progress = true;
    }
  }
  return out.length === steps.length ? out : [...steps];
}

/** Whether a plan needs a graph to read, or a plain list says it all (no step waits on another). */
export const hasDependencies = (steps: readonly GraphStep[]) => steps.some((s) => s.dependsOn.length > 0 || (s.startWhen?.length ?? 0) > 0);
