/**
 * What became of each outcome the Owner asked for: one answer per requested outcome, read from the tasks that
 * actually exist, never from the request itself. Pure, so setup, Home and the recap email agree.
 *
 * A requested outcome resolves to exactly one of:
 *   ready        a task for it finished with something to open (shared tasks count for every outcome they serve)
 *   working      a task for it is queued or running
 *   waiting      every task for it waits on something named (an answer, a connection, a resumed agent)
 *   not_added    the planner has work for it, but none is in the batch yet (no room, or it couldn't start then):
 *                re-checked whenever setup is built again or a prerequisite changes
 *   set_up_later the planner has no first-work template for it yet: its own workspace is the next step
 *   needs_plan   the verified plan doesn't open it (or no plan yet): nothing is prepared, nothing is promised
 *   paused       its agent is paused
 *   failed       its tasks failed and can be retried
 *
 * Recording a request never proves work exists: that was the gap behind extendActivation saving a secondary
 * priority with zero tasks and setup reporting it as included (platform review, December 2026).
 */
import type { Priority } from "../setup/schema";
import { OUTCOMES, outcomeOf, type OutcomeAccess, type OutcomeId } from "../setup/outcomes";
import { plannerCovers, supporting, wantedFor, type Snapshot, type TemplateId } from "./plan";
import type { TaskState } from "./schema";

export type OutcomeResolution = {
  priority: Priority;
  outcome: OutcomeId;
  /** True for the outcome setup leads with. */
  primary: boolean;
  state: "ready" | "working" | "waiting" | "not_added" | "set_up_later" | "needs_plan" | "paused" | "failed";
  /** The tasks that serve it, by template. A task shared by two outcomes is listed under both. */
  templates: string[];
  /** One line in the Owner's words. */
  words: string;
  /** The one next step, where there is one. */
  action: { label: string; href: string } | null;
  /** Whether the batch holds a task for it. Only this makes an outcome "included". */
  hasTask: boolean;
};

export type TaskLike = {
  template: string;
  state: TaskState;
  blocker?: { words: string; action: { label: string; href: string } } | null;
};

/** The templates that serve a priority: the focus's own work, or the one supporting task a secondary priority adds. */
export function templatesFor(priority: Priority, primary: boolean, s: Snapshot): TemplateId[] {
  if (!plannerCovers(priority)) return [];
  if (primary) return wantedFor(priority, s).map(([id]) => id);
  const id = supporting(priority, s);
  return id ? [id] : [];
}

const READY: readonly TaskState[] = ["ready_for_review", "completed"];
const RUNNING: readonly TaskState[] = ["queued", "working"];
// "unavailable" is work the plan left out when the batch was made: after an upgrade its blocker offers "Start this work".
const WAITING: readonly TaskState[] = ["waiting_info", "waiting_connection", "paused", "unavailable"];

/**
 * One answer for each requested outcome. `access` is setup's plan-aware answer (lib/setup/outcomes.ts outcomeAccess),
 * `tasks` the batch's real tasks (none when nothing was started).
 */
export function resolveOutcomes(input: {
  focus: Priority | null;
  secondary: readonly Priority[];
  access: readonly OutcomeAccess[];
  snapshot: Snapshot;
  tasks: readonly TaskLike[];
  batchFull?: boolean;
  planned?: readonly TaskLike[];
}): OutcomeResolution[] {
  const requested = [...new Set([input.focus, ...input.secondary].filter((value): value is Priority => value !== null && value !== undefined))];
  return requested.map((priority): OutcomeResolution => {
    const outcome = outcomeOf(priority);
    const info = OUTCOMES[outcome];
    const primary = priority === input.focus;
    const access = input.access.find((row) => row.id === outcome);
    const base = { priority, outcome, primary, hasTask: false };
    if (!access || access.state === "unavailable" || access.state === "waitlist")
      return {
        ...base,
        state: "needs_plan",
        templates: [],
        words: access?.words ?? "Not available on a plan you can choose today.",
        action: null,
      };
    if (access.state === "proposed" || access.state === "upgrade") {
      return {
        ...base,
        state: "needs_plan",
        templates: [],
        words: `Nothing is prepared for this until ${access.plan?.name ?? "a plan"} is active.`,
        action: {
          label: access.state === "upgrade" ? `Upgrade to ${access.plan?.name ?? "a plan that includes it"}` : `Choose ${access.plan?.name ?? "a plan"}`,
          href: "/app/settings/billing",
        },
      };
    }
    if (access.state === "paused")
      return {
        ...base,
        state: "paused",
        templates: [],
        words: access.words,
        action: {
          label: `Resume ${access.agentName}`,
          href: "/app/settings/agents",
        },
      };
    if (!plannerCovers(priority)) {
      return {
        ...base,
        state: "set_up_later",
        templates: [],
        words: `Setup doesn't prepare ${access.agentName}'s first draft yet. Start it in ${access.agentName}.`,
        action: { label: `Open ${access.agentName}`, href: info.href },
      };
    }
    const templates = templatesFor(priority, primary, input.snapshot);
    const mine = input.tasks.filter((task) => (templates as string[]).includes(task.template));
    if (!mine.length) {
      // Left out because it could only start blocked (setup trims those): say exactly what it waits for. It is outstanding,
      // so the event that unblocks it adds its task (lib/activation/wake.ts).
      const waits = (input.planned ?? []).find((row) => (templates as string[]).includes(row.template) && row.blocker);
      if (waits?.blocker)
        return {
          ...base,
          state: "waiting",
          templates,
          words: waits.blocker.words,
          action: waits.blocker.action,
        };
      // Never "soon": a full first batch has no room until follow-on batches exist, and nothing says otherwise.
      const words = input.batchFull
        ? "Not added: your first batch already holds its 8 tasks. Nothing was dropped silently; it's listed here until it has a task."
        : "Not added yet: it couldn't start when the batch was made. It's added as soon as what it needs is in place.";
      return { ...base, state: "not_added", templates, words, action: null };
    }
    const names = mine.map((task) => task.template);
    const withTask = { ...base, hasTask: true };
    if (mine.some((task) => READY.includes(task.state)))
      return {
        ...withTask,
        state: "ready",
        templates: names,
        words: "Ready for your review.",
        action: null,
      };
    if (mine.some((task) => RUNNING.includes(task.state)))
      return {
        ...withTask,
        state: "working",
        templates: names,
        words: "Being prepared now.",
        action: null,
      };
    const blocked = mine.find((task) => WAITING.includes(task.state));
    if (blocked)
      return {
        ...withTask,
        state: "waiting",
        templates: names,
        words: blocked.blocker?.words ?? "Waiting on something only you can give.",
        action: blocked.blocker?.action ?? null,
      };
    return {
      ...withTask,
      state: "failed",
      templates: names,
      words: "Couldn't be prepared. You can retry it.",
      action: null,
    };
  });
}

/** The requested priorities that have at least one task in the batch: what "included" may truthfully say. */
export function fulfilledOf(resolutions: readonly OutcomeResolution[]): Priority[] {
  return resolutions.filter((row) => row.hasTask).map((row) => row.priority);
}

/** The requested priorities the planner could serve but that have no task yet: what a rebuild or a wake should re-check. */
export function outstandingOf(resolutions: readonly OutcomeResolution[]): Priority[] {
  return resolutions.filter((row) => row.state === "not_added").map((row) => row.priority);
}
