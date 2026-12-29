/**
 * The rows of a company's own workflows (docs/workflows/16-workspace-build.md, "How a record moves"): starting a run when
 * something happened, keeping what happened to it, and moving it on once an operation is settled. The other half,
 * which does the work, is runner.ts.
 *
 * Apart from it on purpose: this is called for every recorded event (lib/events.ts), so it loads none of the agents'
 * writers. A run it starts or moves is worked by its own appointment (convex/workflowRuns.ts), never here.
 */
import { internal } from "../../../_generated/api";
import type { Doc, Id } from "../../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../../_generated/server";
import { workflowsOn } from "../../dispatch/coverRule";
import { coverJob } from "../../dispatch/workflow";
import { recordEvent, type Actor, type EventData, type Subject } from "../../events";
import { businessSettingsOf } from "../../settings/business";
import { stopFollowUps } from "../../sales/agentFollowUps";
import type { Agent } from "../../statuses";
import { liveTaskByKey, openTask, setTaskState } from "../../taskState";
import { mayRunCustom } from "./access";
import { RECORD_TYPES, TRIGGERS, type RecordKind } from "./catalog";
import { claimsOf } from "./check";
import { keeps } from "./claims";
import { groupTruth, settle, startState, type Outcome, type Trail } from "./engine";
import { loadRecord, type Loaded } from "./records";
import { OPEN_RUNS, type Tally } from "./schema";
import { type Definition } from "./types";
import { wakeRunsFor } from "./wake";

/** Names one operation of one run, on the message or task that carries it out: asked for twice, it is done once. */
export const operationKey = (runId: string, opKey: string): string => `wf:${runId}:${opKey}`;

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export type Run = Doc<"customWorkflowRuns">;

export const actorFor = (agent: Agent): Actor => ({ kind: "agent", agent });
export const SYSTEM: Actor = { kind: "system" };
export const OFF_WORDS = "Workflows are switched off for your company, so this waits.";

export async function revisionOf(ctx: QueryCtx | MutationCtx, workflowId: Id<"customWorkflows">, revision: number): Promise<Doc<"customWorkflowRevisions"> | null> {
  return ctx.db
    .query("customWorkflowRevisions")
    .withIndex("by_workflow_revision", (q) => q.eq("workflowId", workflowId).eq("revision", revision))
    .unique();
}

export const contextOf = (company: Doc<"companies">, now: number) => ({ now, timezone: company.timezone, hours: businessSettingsOf(company).hours });

// ── Keeping what happened ──────────────────────────────────────────────────────────────────────────

export type Evidence = Partial<Pick<Doc<"customWorkflowSteps">, "opKey" | "messageId" | "approvalId" | "taskId" | "agentRunId" | "by" | "exit">>;

export async function note(ctx: MutationCtx, run: Pick<Run, "_id" | "companyId" | "workflowId">, row: { stepId: string | null; kind: string; words: string; at: number } & Evidence): Promise<void> {
  await ctx.db.insert("customWorkflowSteps", { companyId: run.companyId, runId: run._id, workflowId: run.workflowId, ...row, words: row.words.slice(0, 600) });
  if (row.kind === "started_wait") await count(ctx, run._id, "waits");
  if (row.kind === "person") await count(ctx, run._id, "people");
}

/** Counts one thing that happened to a run, for its results (results.ts). */
export async function count(ctx: MutationCtx, runId: Id<"customWorkflowRuns">, key: Tally, by = 1): Promise<void> {
  const run = await ctx.db.get(runId);
  if (run) await ctx.db.patch(runId, { tally: { ...run.tally, [key]: (run.tally?.[key] ?? 0) + by } });
}

/** Whether what this kind of record is worked for has happened. Null: not known, or there is no one thing. */
export function goalOf(loaded: Pick<Loaded, "kind" | "facts"> | null): boolean | null {
  const goal = loaded ? RECORD_TYPES[loaded.kind].goal : undefined;
  if (!goal || !loaded) return null;
  if (goal.facts.some((key) => loaded.facts[key] === true)) return true;
  return goal.facts.some((key) => typeof loaded.facts[key] !== "boolean") ? null : false;
}

export async function keep(ctx: MutationCtx, run: Run, trail: Trail[], evidence: Evidence = {}): Promise<void> {
  for (const row of trail) await note(ctx, run, { stepId: row.stepId, kind: row.kind, words: row.words, at: row.at, ...evidence, ...(row.exit ? { exit: row.exit } : {}) });
}

export async function watch(ctx: MutationCtx, run: Run, refs: readonly string[]): Promise<void> {
  const have = await ctx.db.query("customWorkflowWatches").withIndex("by_run", (q) => q.eq("runId", run._id)).take(60);
  for (const ref of new Set(refs)) if (!have.some((row) => row.ref === ref)) await ctx.db.insert("customWorkflowWatches", { companyId: run.companyId, runId: run._id, ref });
}

// ── Appointments ───────────────────────────────────────────────────────────────────────────────────

/** Saves the run with its next look, and books it. Any earlier appointment is void. */
export async function schedule(ctx: MutationCtx, run: Run, patch: Partial<Run>, at: number): Promise<void> {
  const epoch = run.epoch + 1;
  await ctx.db.patch(run._id, { ...patch, nextAt: at, epoch, updatedAt: Date.now() });
  await ctx.scheduler.runAt(at, internal.workflowRuns.tick, { runId: run._id, epoch });
}

/** Saves the run while something else will bring it back: an approval, or a message on its way. */
export async function park(ctx: MutationCtx, run: Run, patch: Partial<Run>): Promise<void> {
  await ctx.db.patch(run._id, { ...patch, nextAt: undefined, epoch: run.epoch + 1, updatedAt: Date.now() });
}

// ── Ending ─────────────────────────────────────────────────────────────────────────────────────────

/** Takes back whatever the run had asked for and not received: a question nobody answered, a message still waiting to go, an agent's work. */
export async function withdraw(ctx: MutationCtx, run: Run, why: string): Promise<void> {
  const pending = run.pending;
  if (!pending) return;
  const approval = pending.approvalId ? await ctx.db.get(pending.approvalId) : null;
  if (approval?.status === "pending") {
    await ctx.db.patch(approval._id, { status: "expired", note: `No longer needed: ${why}`.slice(0, 500), decidedAt: Date.now() });
    await recordEvent(ctx, { companyId: run.companyId, type: "approval.expired", actor: SYSTEM, subject: { table: "approvals", id: approval._id }, data: { action: approval.action } });
  }
  const message = pending.messageId ? await ctx.db.get(pending.messageId) : null;
  if (message && (message.status === "queued" || message.status === "held")) {
    await ctx.db.patch(message._id, { status: "not_sent", problem: why.slice(0, 300), refusal: "workflow_stopped" });
    await recordEvent(ctx, { companyId: run.companyId, type: "message.not_sent", actor: SYSTEM, subject: { table: "messages", id: message._id }, data: { purpose: message.purpose, reason: "workflow_stopped" } });
  }
  // Work it asked an agent for and still waits on is stopped, in its own transaction: ending it loads the agents (see the top).
  if (pending.agentRunId && pending.agentOwn) await ctx.scheduler.runAfter(0, internal.agents.collab.deliver.takeBack, { workflowRunId: run._id, runId: pending.agentRunId, why: why.slice(0, 300) });
}

const attentionKey = (runId: Id<"customWorkflowRuns">) => `workflow_attention:${runId}`;

/** The one task that puts a run in front of a person. */
export async function attentionTask(ctx: MutationCtx, run: Run, workflow: string, words: string, next: string, about: Loaded["about"] | undefined): Promise<void> {
  if (await liveTaskByKey(ctx, run.companyId, attentionKey(run._id))) return;
  const now = Date.now();
  const taskId = await openTask(ctx, {
    companyId: run.companyId,
    agent: run.agent as Agent,
    title: `“${workflow}” needs you: ${run.record.label}`.slice(0, 200),
    nextAction: `${words} ${next}`.trim().slice(0, 500),
    dueAt: now + DAY,
    completionCondition: "A person looked at the record and decided what happens next.",
    ...(about ? { about: about as never } : {}),
    key: attentionKey(run._id),
    actor: SYSTEM,
  });
  const task = await ctx.db.get(taskId);
  if (task) await setTaskState(ctx, task, "needs_decision", { openQuestion: `${words} ${next}`.trim().slice(0, 1000), dueAt: now + DAY, withPersonSince: now }, SYSTEM);
}

export async function closeAttention(ctx: MutationCtx, run: Run, outcome: string): Promise<void> {
  const task = await liveTaskByKey(ctx, run.companyId, attentionKey(run._id));
  if (task) await setTaskState(ctx, task, "done", { outcome: outcome.slice(0, 500), closedAt: Date.now(), withPersonSince: null }, SYSTEM);
}

/** The record is finished with this workflow. Nothing is sent for it again unless it starts again. */
export async function finish(ctx: MutationCtx, run: Run, status: "completed" | "stopped", words: string, by?: Id<"members">, keepTask = false): Promise<void> {
  const now = Date.now();
  const company = await ctx.db.get(run.companyId);
  const goal = company ? goalOf(await loadRecord(ctx, company, run.record.kind, run.record.id, run.startedAt, now)) : null;
  await ctx.db.patch(run._id, { status, words: words.slice(0, 500), doing: undefined, pending: undefined, nextAt: undefined, epoch: run.epoch + 1, endedAt: now, updatedAt: now, ...(goal === null ? {} : { goal }) });
  // Taken back after the run has ended, so what comes of it can't move the run again.
  await withdraw(ctx, run, words);
  for (const row of await ctx.db.query("customWorkflowWatches").withIndex("by_run", (q) => q.eq("runId", run._id)).take(100)) await ctx.db.delete(row._id);
  if (!keepTask) await closeAttention(ctx, run, by ? "A person ended it." : words);
  // A visit is never left without anybody looking for cover because a workflow ended first: Dispatch puts it to a person.
  if (run.record.kind === "cover") {
    const request = await ctx.db.get(run.record.id as Id<"coverageRequests">);
    if (request?.status === "open" && request.workflowRunId === run._id && !request.workflowSearch) await coverJob(ctx, request.jobId);
  }
}

/** Nothing more happens until a person decides: retry, skip the step, or end it. */
export async function needsPerson(ctx: MutationCtx, run: Run, words: string, options: { alreadyTold?: boolean; loaded?: Loaded | null; workflow: string }): Promise<void> {
  await park(ctx, run, { status: "needs_person", doing: undefined, words: words.slice(0, 500) });
  await recordEvent(ctx, { companyId: run.companyId, type: "custom_workflow.needs_person", actor: SYSTEM, subject: { table: "customWorkflowRuns", id: run._id }, data: { workflowId: run.workflowId, revision: run.revision } });
  if (options.alreadyTold) return;
  await attentionTask(ctx, run, options.workflow, words, "Open the workflow run to try again, skip the step or end it.", options.loaded?.about);
}

// ── Starting ───────────────────────────────────────────────────────────────────────────────────────

type Heard = { id: Id<"events">; companyId: Id<"companies">; type: string; subject: Subject; data?: EventData };

/** The record an event is about, as its trigger names it. */
async function recordIdFor(ctx: MutationCtx, kind: RecordKind, event: Heard): Promise<string | null> {
  const data = event.data ?? {};
  const named = (key: string) => (typeof data[key] === "string" ? (data[key] as string) : null);
  if (event.subject.table === "messages") return kind === "application" ? named("applicationId") ?? ((await ctx.db.get(event.subject.id))?.applicationId ?? null) : null;
  if (event.type === "prospector.handed_off") return named("opportunityId");
  if (event.subject.table === "retentionFeedback") return (await ctx.db.get(event.subject.id))?.customerId ?? null;
  if (event.subject.table === "retentionSignals") return (await ctx.db.get(event.subject.id))?.customerId ?? null;
  return event.subject.id;
}

/** Starts the live workflows this event sets off, in the event's own transaction. */
async function startRuns(ctx: MutationCtx, company: Doc<"companies">, event: Heard): Promise<void> {
  const now = Date.now();
  for (const trigger of TRIGGERS) {
    if (!trigger.events.some((row) => row.type === event.type && (!row.purpose || row.purpose === event.data?.purpose))) continue;
    const workflows = await ctx.db
      .query("customWorkflows")
      .withIndex("by_company_live_trigger", (q) => q.eq("companyId", company._id).eq("liveTrigger", trigger.key).eq("state", "live"))
      .take(50);
    if (!workflows.length) continue;
    const recordId = await recordIdFor(ctx, trigger.record, event);
    if (!recordId) continue;
    const loaded = await loadRecord(ctx, company, trigger.record, recordId, now, now);
    // An imported record not moved over yet keeps the rules it was imported under.
    if (!loaded || loaded.imported) continue;
    const earlier = await ctx.db.query("customWorkflowRuns").withIndex("by_company_record", (q) => q.eq("companyId", company._id).eq("recordId", recordId)).take(50);
    const live: { workflow: Doc<"customWorkflows">; revision: number; def: Definition }[] = [];
    for (const workflow of workflows) {
      const row = workflow.liveRevision ? await revisionOf(ctx, workflow._id, workflow.liveRevision) : null;
      if (row) live.push({ workflow, revision: row.revision, def: row.definition });
    }
    // The narrower rule goes first, then the one that has been live longer.
    const narrow = (def: Definition) => def.trigger.only?.conditions.length ?? 0;
    live.sort((a, b) => narrow(b.def) - narrow(a.def) || (a.workflow.liveSince ?? 0) - (b.workflow.liveSince ?? 0));
    const holding = earlier.filter((run) => run.status !== "skipped");
    for (const { workflow, revision, def } of live) {
      if (groupTruth(def.trigger.only, loaded.facts) !== "yes") continue;
      const mine = holding.filter((run) => run.workflowId === workflow._id);
      if (mine.length && (!def.settings.again || mine.some((run) => OPEN_RUNS.includes(run.status)))) continue;
      const key = `${workflow._id}:${recordId}:${def.settings.again ? event.id : "once"}`;
      if (await ctx.db.query("customWorkflowRuns").withIndex("by_company_key", (q) => q.eq("companyId", company._id).eq("key", key)).first()) continue;
      const claims = claimsOf(def);
      // Only a run still open, or one that keeps its record for good, stands in the way of another workflow.
      const taken = holding.find((run) => run.workflowId !== workflow._id && claims.some((claim) => keeps(run, claim)));
      const other = taken ? await ctx.db.get(taken.workflowId) : null;
      const runId = await ctx.db.insert("customWorkflowRuns", {
        companyId: company._id,
        workflowId: workflow._id,
        revision,
        record: { kind: trigger.record, id: recordId, label: loaded.label.slice(0, 160) },
        recordId,
        key,
        claims: taken ? [] : claims,
        status: taken ? "skipped" : "active",
        words: taken ? `Not started: “${other?.name ?? "another workflow"}” already does this for the record.` : "Starting",
        state: startState(def, now),
        epoch: 0,
        ...(taken ? {} : { nextAt: now }),
        agent: RECORD_TYPES[trigger.record].agent,
        ...(goalOf(loaded) ? { goalBefore: true } : {}),
        startedAt: now,
        updatedAt: now,
        ...(taken ? { endedAt: now } : {}),
      });
      if (taken) continue;
      const run = (await ctx.db.get(runId))!;
      holding.push(run);
      await note(ctx, run, { stepId: null, kind: "started", words: trigger.label, at: now });
      await watch(ctx, run, loaded.watch);
      await standAside(ctx, run, loaded, workflow.name);
      await ctx.db.patch(workflow._id, { lastRunAt: now });
      await schedule(ctx, run, {}, now);
    }
  }
}

/** What an agent's own path had already lined up for this record is taken back, so the work has one owner from here on. */
async function standAside(ctx: MutationCtx, run: Run, loaded: Loaded, name: string): Promise<void> {
  if (run.claims.includes("cover.search")) await ctx.db.patch(run.record.id as Id<"coverageRequests">, { workflowRunId: run._id });
  if ((run.claims.includes("quote.follow_up") || run.claims.includes("inquiry.follow_up")) && loaded.opportunity) await stopFollowUps(ctx, loaded.opportunity, `“${name}” follows up from here.`, SYSTEM, "cancelled");
}

/**
 * Called for every recorded event (lib/events.ts). A company that never published its own workflow costs one read of
 * its own row. Nothing here may undo the business change the event belongs to: what goes wrong is left for the sweep.
 */
export async function noticeCustomWorkflows(ctx: MutationCtx, event: Heard): Promise<void> {
  const company = await ctx.db.get(event.companyId);
  if (!company?.customWorkflows || company.closingAt || company.deletedAt) return;
  if (event.subject.table === "customWorkflows" || event.subject.table === "customWorkflowRuns") return;
  if (event.subject.table === "messages") await heardMessage(ctx, event.type, event.subject.id);
  if (!workflowsOn(company)) return;
  if (mayRunCustom(company).ok) {
    try {
      await startRuns(ctx, company, event);
    } catch (caught) {
      // The quote, the visit or the application is what matters here. What was started is picked up by the sweep.
      console.error("A workflow could not start for an event", event.type, caught instanceof Error ? caught.message : "unknown");
    }
  }
  // A run listening for this record looks at it again, once this has been saved.
  const refs = new Set<string>([event.subject.id]);
  for (const [key, value] of Object.entries(event.data ?? {})) if (key.endsWith("Id") && typeof value === "string" && refs.size < 8) refs.add(value);
  await wakeRunsFor(ctx, event.companyId, refs);
}

// ── What became of the work ────────────────────────────────────────────────────────────────────────

/** Why a message a run prepared did not go, when it was the run that said so. Read back by `heardMessage`. */
export const ON_HOLD = "workflow_on_hold";
export const STOPPED = "workflow_stop_condition";
export const CHANGED = "workflow_changed";

/** What became of an operation. The first answer counts; any later one for the same operation changes nothing. */
export async function settleRun(ctx: MutationCtx, given: Pick<Run, "_id">, opKey: string, outcome: Outcome, evidence: Evidence = {}): Promise<void> {
  const run = await ctx.db.get(given._id);
  if (!run || run.pending?.opKey !== opKey || !OPEN_RUNS.includes(run.status)) return;
  const revision = await revisionOf(ctx, run.workflowId, run.revision);
  const workflow = await ctx.db.get(run.workflowId);
  if (!revision || !workflow) return finish(ctx, run, "stopped", "The workflow was removed.");
  const now = Date.now();
  if (outcome.kind === "failed") await count(ctx, run._id, "failed");
  const settled = settle(revision.definition, run.state, outcome, now);
  await keep(ctx, run, settled.trail, { opKey, ...(run.pending.approvalId ? { approvalId: run.pending.approvalId } : {}), ...(run.pending.messageId ? { messageId: run.pending.messageId } : {}), ...evidence });
  await withdraw(ctx, { ...run, pending: { ...run.pending, messageId: undefined, ...(outcome.kind === "done" ? { agentRunId: undefined } : {}) } }, settled.trail.at(-1)?.words ?? "The workflow moved on.");
  const base: Partial<Run> = { state: settled.state, pending: undefined, doing: undefined };
  if (settled.ended !== null) {
    await ctx.db.patch(run._id, base);
    return finish(ctx, { ...run, pending: undefined }, "stopped", settled.ended);
  }
  if (settled.person !== null) {
    await ctx.db.patch(run._id, base);
    const message = run.pending.messageId || evidence.messageId ? await ctx.db.get((run.pending.messageId ?? evidence.messageId)!) : null;
    const company = await ctx.db.get(run.companyId);
    const loaded = company ? await loadRecord(ctx, company, run.record.kind, run.record.id, run.startedAt, now) : null;
    // Sales and Recruiter already put a failed message in front of a person, on the record itself.
    return needsPerson(ctx, { ...run, pending: undefined }, settled.person, { loaded, workflow: workflow.name, alreadyTold: Boolean(message && (message.applicationId || message.opportunityId) && message.status !== "queued") });
  }
  if (run.status === "held") return park(ctx, run, base);
  await schedule(ctx, run, { ...base, words: settled.trail.at(-1)?.words ?? run.words }, now);
}

// ── Messages on their way ──────────────────────────────────────────────────────────────────────────

const WENT: Record<string, string> = { "message.sent": "Sent", "message.delivered": "Delivered", "message.delivery_unconfirmed": "Sent; the phone network didn't confirm delivery" };

/** An event on a message a run sent. Called from the outbox's own event, after the message's row says what happened. */
async function heardMessage(ctx: MutationCtx, type: string, messageId: Id<"messages">): Promise<void> {
  const message = await ctx.db.get(messageId);
  const run = message?.workflowRunId ? await ctx.db.get(message.workflowRunId) : null;
  if (!message || !run) return;
  if (type === "message.delivered") await count(ctx, run._id, "delivered");
  if (type === "message.unconfirmed" || type === "message.delivery_unconfirmed") await count(ctx, run._id, "uncertain");
  const opKey = message.dedupeKey.slice(operationKey(run._id, "").length);
  const channel = (message.channel ?? "sms") === "email" ? "Email" : "Text";
  if (run.pending?.opKey !== opKey || run.pending.messageId !== messageId) {
    // The run has moved on: a delivery report is still evidence, kept beside the step that sent it.
    if (type === "message.delivered" || type === "message.bounced" || type === "message.failed") await note(ctx, run, { stepId: opKey.slice(0, opKey.lastIndexOf(":")) || null, kind: "receipt", words: type === "message.delivered" ? `${channel} delivered` : `${channel} not delivered. ${message.problem ?? ""}`.trim(), at: Date.now(), messageId });
    return;
  }
  if (type in WENT) return settleRun(ctx, run, opKey, { kind: "done", words: `${channel} ${WENT[type].charAt(0).toLowerCase()}${WENT[type].slice(1)}`, message: true }, { messageId });
  if (type === "message.held") return void (await ctx.db.patch(run._id, { words: message.problem ?? "Waiting to be sent", updatedAt: Date.now() }));
  if (type === "message.unconfirmed") return settleRun(ctx, run, opKey, { kind: "failed", words: "It isn't known whether this message went. It was not sent again.", message: true }, { messageId });
  if (type === "message.not_sent" && message.refusal === ON_HOLD) return rearm(ctx, run, "Not sent: this was put on hold before it went.", { messageId });
  if (type === "message.not_sent" && message.refusal === CHANGED) return rearm(ctx, run, message.problem ?? "The record changed, so it is prepared again.", { messageId });
  if (type === "message.not_sent" && message.refusal === STOPPED) {
    await note(ctx, run, { stepId: run.state.at, kind: "stopped", words: `Not sent. ${message.problem ?? ""}`.trim(), at: Date.now(), messageId, opKey });
    return finish(ctx, { ...run, pending: undefined }, "stopped", message.problem ?? "A reason to stop came first.");
  }
  if (type === "message.not_sent" || type === "message.failed" || type === "message.bounced" || type === "message.suppressed") return settleRun(ctx, run, opKey, { kind: "failed", words: `Not sent. ${message.problem ?? "The message could not be sent."}` }, { messageId });
}

/** Puts the step back as if just reached, so the next look prepares it again as a new operation. On hold, that look waits for the resume. */
export async function rearm(ctx: MutationCtx, run: Run, words: string, evidence: Evidence = {}): Promise<void> {
  const now = Date.now();
  await note(ctx, run, { stepId: run.state.at, kind: "held", words, at: now, ...evidence });
  const back: Partial<Run> = { pending: undefined, doing: undefined, state: { ...run.state, phase: "arrive", arrivedAt: now } };
  if (run.status === "held") return park(ctx, run, back);
  await schedule(ctx, run, { ...back, words: "Preparing it again" }, now);
}
