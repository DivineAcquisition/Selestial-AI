/**
 * What a workflow did, by version (docs/workflows/16-workspace-build.md, "Results"). Counted from the runs of real
 * records only: a test makes no run, so none can be in here. Pure, except for the two readers at the end.
 *
 * What the words mean, everywhere they are shown:
 *   entered    different records that went into the workflow. One that went in twice is one record.
 *   worked     of the records that have finished and hadn't got there before they went in, those that had when they
 *              left. It says what happened while the workflow had them, not that the workflow caused it.
 *   sent       messages a provider accepted. Delivered only counts what the carrier or mailbox confirmed.
 */
import type { Doc, Id } from "../../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../../_generated/server";
import { RECORD_TYPES } from "./catalog";
import { TALLY, type Tally } from "./schema";

type Run = Doc<"customWorkflowRuns">;
export type RunFacts = Pick<Run, "recordId" | "revision" | "status" | "words" | "tally" | "goal" | "goalBefore" | "record"> & { state: Pick<Run["state"], "messages"> };
export type Why = { words: string; records: number };

export type Results = Record<Tally, number> & {
  entered: number;
  starts: number;
  inside: number;
  needsPerson: number;
  completed: number;
  stopped: number;
  skipped: number;
  sent: number;
  /** Null: this kind of record has no one outcome that says it worked. */
  worked: { label: string; reached: number; of: number } | null;
  stoppedWhy: Why[];
  skippedWhy: Why[];
};

const WHY = 5;
/** Reasons, most common first. A time inside the words ("at 9:57 am") is dropped, so the same reason counts as one. */
function reasons(rows: RunFacts[]): Why[] {
  const found = new Map<string, Set<string>>();
  for (const row of rows) {
    const words = row.words.replace(/\s+(on [A-Z][a-z]{2,8} \d{1,2},? )?at \d{1,2}:\d{2}\s?[ap]m/gi, "").replace(/^Skipped because /, "").trim();
    found.set(words, (found.get(words) ?? new Set()).add(row.recordId));
  }
  return [...found].map(([words, records]) => ({ words, records: records.size })).sort((a, b) => b.records - a.records || a.words.localeCompare(b.words)).slice(0, WHY);
}

export function resultsOf(rows: readonly RunFacts[]): Results {
  const ran = rows.filter((row) => row.status !== "skipped");
  const of = (...status: Run["status"][]) => rows.filter((row) => status.includes(row.status));
  const tally = Object.fromEntries(TALLY.map((key) => [key, ran.reduce((sum, row) => sum + (row.tally?.[key] ?? 0), 0)])) as Record<Tally, number>;
  const goal = rows.length ? RECORD_TYPES[rows[0].record.kind].goal : undefined;
  // One record counts once, however many times it went through.
  const eligible = ran.filter((row) => (row.status === "completed" || row.status === "stopped") && !row.goalBefore && row.goal !== undefined);
  return {
    ...tally,
    entered: new Set(ran.map((row) => row.recordId)).size,
    starts: ran.length,
    inside: of("active", "held", "needs_person").length,
    needsPerson: of("needs_person").length,
    completed: of("completed").length,
    stopped: of("stopped").length,
    skipped: of("skipped").length,
    sent: ran.reduce((sum, row) => sum + row.state.messages, 0),
    worked: goal ? { label: goal.label, reached: new Set(eligible.filter((row) => row.goal).map((row) => row.recordId)).size, of: new Set(eligible.map((row) => row.recordId)).size } : null,
    stoppedWhy: reasons(of("stopped")),
    skippedWhy: reasons(of("skipped")),
  };
}

export type Drafting = { tests: number; failed: number; publishes: number; /** From making it to its first passed test. Null: none has passed. */ firstPassMs: number | null };

export function draftingOf(workflow: Pick<Doc<"customWorkflows">, "createdAt">, tests: readonly Pick<Doc<"customWorkflowTests">, "passed" | "at">[], publishes: number): Drafting {
  const passed = tests.filter((row) => row.passed).map((row) => row.at);
  return { tests: tests.length, failed: tests.length - passed.length, publishes, firstPassMs: passed.length ? Math.max(0, Math.min(...passed) - workflow.createdAt) : null };
}

/** Names the charge for AI's words in one run, so what they cost can be traced back to the workflow and version. */
export const WRITING_TASK = "workflow.message_writing";
export const writingKey = (runId: string, opKey: string) => `workflow-writing:${runId}:${opKey}`;
export const writingRunOf = (key: string) => (key.startsWith("workflow-writing:") ? (key.split(":")[1] ?? "") : "");

/** How many runs one answer counts. Past it, the newest are counted and the answer says so. */
export const COUNTED = 1000;

export async function runsSince(ctx: QueryCtx | MutationCtx, workflowId: Id<"customWorkflows">, since: number): Promise<{ rows: Run[]; more: boolean }> {
  const rows = await ctx.db
    .query("customWorkflowRuns")
    .withIndex("by_workflow_started", (q) => q.eq("workflowId", workflowId).gte("startedAt", since))
    .order("desc")
    .take(COUNTED + 1);
  return { rows: rows.slice(0, COUNTED), more: rows.length > COUNTED };
}

/** A workflow's results since a moment: all of it, and each version on its own. */
export async function workflowResults(ctx: QueryCtx | MutationCtx, workflow: Doc<"customWorkflows">, since: number) {
  const { rows, more } = await runsSince(ctx, workflow._id, since);
  const versions = [...new Set(rows.map((row) => row.revision))].sort((a, b) => b - a);
  const tests = await ctx.db.query("customWorkflowTests").withIndex("by_workflow_at", (q) => q.eq("workflowId", workflow._id)).take(500);
  const published = await ctx.db.query("customWorkflowRevisions").withIndex("by_workflow_revision", (q) => q.eq("workflowId", workflow._id)).take(500);
  return {
    more,
    all: resultsOf(rows),
    versions: versions.map((revision) => ({ revision, results: resultsOf(rows.filter((row) => row.revision === revision)) })),
    drafting: draftingOf(workflow, tests, published.length),
  };
}
