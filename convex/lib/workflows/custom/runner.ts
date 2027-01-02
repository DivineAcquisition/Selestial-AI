/**
 * Runs a company's own workflows, one record at a time (docs/workflows/16-workspace-build.md, "How a record moves").
 *
 *   start      an event the company's live workflow listens for: `startRuns`, in the same transaction as the event, so
 *              the record is the workflow's before any other path looks at it
 *   advance    the shared evaluator says what comes next (engine.ts); this file waits, or hands the work over
 *   carry out  each agent's own writer does it (effects.ts), under the agent's own permission, once per operation
 *   settle     what became of it moves the record on: a message only when it has actually left
 *
 * Every step is a short transaction. What a run is waiting for is on its row, so a restart loses nothing: a job for an
 * appointment that has since changed does nothing (`epoch`), an operation is settled once (`opKey`), and the sweep
 * (workflowRuns.sweep) picks up any run whose moment passed. Before anything is done, and again as a message leaves
 * (`atSend`), the record is read afresh and the reasons to stop are asked again.
 */
import { internal } from "../../../_generated/api";
import type { Doc, Id } from "../../../_generated/dataModel";
import type { MutationCtx } from "../../../_generated/server";
import { authorityFor } from "../../authority";
import { requestApproval } from "../../approvalQueue";
import { workflowsOn } from "../../dispatch/coverRule";
import { recordEvent } from "../../events";
import type { Agent } from "../../statuses";
import { forDisplay } from "../messageDesign";
import { AGENT_WITHIN, workOf } from "./agentStep";
import { actionOf, AGENT_LABELS, RECORD_TYPES, triggerOf, type ActionDef, type RecordKind } from "./catalog";
import { stepWords } from "./describe";
import { aiPart, carryOut, RECORD_PERMISSION, statedIn, stillTrue, taskFor, wordsFor, type AiPart, type Words } from "./effects";
import { advance, stopAnswer, windowOpens } from "./engine";
import { loadRecord, type Loaded } from "./records";
import { actorFor, attentionTask, CHANGED, closeAttention, contextOf, count, DAY, finish, HOUR, keep, MINUTE, needsPerson, note, OFF_WORDS, ON_HOLD, park, rearm, revisionOf, schedule, settleRun, STOPPED, SYSTEM, watch, type Evidence, type Run } from "./runs";
import { OPEN_RUNS } from "./schema";
import { stepById, type Definition, type StepOf } from "./types";

/** How often a record is looked at again while its agent is paused or Workflows are off, and how long AI may take. */
const RECHECK = 15 * MINUTE;
const WRITING = 10 * MINUTE;
const DECIDE_WITHIN = 3 * DAY;

/** Why a message is prepared again: a day, a time or a date in it is not the record's any more. */
const WHAT_IT_SAYS = "What this message says about the record";

type Env = { company: Doc<"companies">; workflow: Doc<"customWorkflows">; run: Run; def: Definition; record: RecordKind; loaded: Loaded; now: number };

// ── Moving ─────────────────────────────────────────────────────────────────────────────────────────

async function envOf(ctx: MutationCtx, run: Run, now: number): Promise<Env | { gone: string }> {
  const [company, workflow, revision] = await Promise.all([ctx.db.get(run.companyId), ctx.db.get(run.workflowId), revisionOf(ctx, run.workflowId, run.revision)]);
  if (!company || company.closingAt || company.deletedAt) return { gone: "The company was closed." };
  if (!workflow || !revision) return { gone: "The workflow was removed." };
  const loaded = await loadRecord(ctx, company, run.record.kind, run.record.id, run.startedAt, now);
  if (!loaded) return { gone: "The record was removed." };
  return { company, workflow, run, def: revision.definition, record: run.record.kind, loaded, now };
}

/** Looks at one run now and does whatever comes next. Safe to call at any time and any number of times. */
export async function look(ctx: MutationCtx, runId: Id<"customWorkflowRuns">, epoch?: number): Promise<void> {
  const run = await ctx.db.get(runId);
  if (!run || !OPEN_RUNS.includes(run.status) || (epoch !== undefined && epoch !== run.epoch)) return;
  const now = Date.now();
  const env = await envOf(ctx, run, now);
  if ("gone" in env) return finish(ctx, run, "stopped", env.gone);
  const { company, workflow, def, record, loaded } = env;
  if (!workflowsOn(company)) return schedule(ctx, run, { words: OFF_WORDS }, now + HOUR);
  await watch(ctx, run, loaded.watch);

  // A reason to stop ends it whatever it was doing, on hold and waiting for a person included.
  const stop = stopAnswer(def, record, loaded.facts, run.state.own);
  if (stop.kind === "stop") {
    await note(ctx, run, { stepId: run.state.at, kind: "stopped", words: stop.words, at: now });
    return finish(ctx, run, "stopped", stop.words);
  }
  if (run.status === "needs_person") return;
  if (workflow.state === "held" || run.heldAlone) {
    if (run.status !== "held") await hold(ctx, run, "On hold");
    return;
  }
  if (run.status === "held") return;

  const pending = run.pending;
  if (pending) {
    const step = stepById(def, pending.stepId);
    if (step?.kind === "ask") {
      if (run.state.wakeAt !== undefined && now >= run.state.wakeAt) return settleRun(ctx, run, pending.opKey, { kind: "answered", answer: "timedOut", words: "Nobody answered in time" });
      return;
    }
    if (step?.kind !== "action") return needsPerson(ctx, run, "The step it was on isn't in this revision.", { loaded, workflow: workflow.name });
    if (pending.agentRunId) return agentWork(ctx, run, now);
    if (run.doing === "paused_agent") return perform(ctx, env, step);
    if (run.doing === "writing" && now >= pending.at + WRITING) {
      await wrote(ctx, run, pending.opKey, { written: null, why: "AI took too long to answer." });
      return;
    }
    // An approval or a message on its way brings it back, not a time.
    if (run.nextAt !== undefined && run.nextAt <= now) await ctx.db.patch(run._id, { nextAt: undefined });
    return;
  }

  const moved = advance(def, record, run.state, loaded.facts, contextOf(company, now), RECORD_TYPES[record].amount);
  await keep(ctx, run, moved.trail);
  const { move } = moved;
  const saved: Partial<Run> = { state: moved.state, record: { ...run.record, label: loaded.label.slice(0, 160) } };
  if (move.kind === "stop") return finish(ctx, { ...run, ...saved } as Run, "stopped", move.words);
  if (move.kind === "end") {
    await ctx.db.patch(run._id, saved);
    return finish(ctx, run, "completed", move.words);
  }
  if (move.kind === "person") {
    await ctx.db.patch(run._id, saved);
    // An end that hands the record to a person is still an end: the workflow is done with it, and a person has the task.
    if (stepById(def, moved.state.at)?.kind === "end") {
      await attentionTask(ctx, run, workflow.name, move.words, "", loaded.about);
      return finish(ctx, run, "completed", move.words, undefined, true);
    }
    return needsPerson(ctx, run, move.words, { loaded, workflow: workflow.name });
  }
  if (move.kind === "wait") return schedule(ctx, run, { ...saved, doing: "waiting", words: move.words }, Math.max(move.until, now + 1000));
  if (move.kind === "ask") return ask(ctx, { ...env, run: { ...run, ...saved } as Run }, move.step, move.opKey, move.until);
  await ctx.db.patch(run._id, { ...saved, pending: { opKey: move.opKey, stepId: move.step.id, kind: "action", at: now } });
  return perform(ctx, { ...env, run: (await ctx.db.get(run._id))! }, move.step);
}

const titleOf = (step: Parameters<typeof stepWords>[0], record: RecordKind) => stepWords(step, record).title;

/** Asks a person the question a step asks, and waits for the answer. */
async function ask(ctx: MutationCtx, env: Env, step: StepOf<"ask">, opKey: string, until: number): Promise<void> {
  const { run, workflow, loaded, now } = env;
  const approvalId = await requestApproval(ctx, {
    companyId: run.companyId,
    action: RECORD_PERMISSION[env.record],
    summary: `${step.question} (${loaded.label})`.slice(0, 1000),
    reason: `Your workflow “${workflow.name}” stops here for your answer.`,
    authorizes: "Yes takes the workflow's “Yes” path for this record. Nothing else changes.",
    ifWaiting: "Nothing happens for this record until you answer. If nobody does in time, it takes the “No answer” path.",
    decideBy: until,
    proposal: { kind: "workflow_step", runId: run._id, stepId: step.id, opKey },
    ...(loaded.about ? { about: loaded.about as never } : {}),
  });
  await count(ctx, run._id, "asked");
  await schedule(ctx, run, { state: run.state, record: run.record, doing: "question", words: `Waiting for your answer: ${step.question}`, pending: { opKey, stepId: step.id, kind: "ask", approvalId, at: now } }, until);
}

/** What the run is told when its agent may not do this by itself. */
type Allowed = { kind: "go" } | { kind: "ask"; why: string } | { kind: "wait"; words: string } | { kind: "no"; words: string };

async function allowed(ctx: MutationCtx, env: Env, action: ActionDef): Promise<Allowed> {
  if (!action.permission) return { kind: "go" };
  const name = action.agent ? AGENT_LABELS[action.agent] : "The agent";
  const authority = await authorityFor(ctx, env.company._id, action.permission, env.now, { revision: env.run.revision });
  if (authority.kind === "paused") return { kind: "wait", words: authority.by === "stop" ? "All agents are stopped, so this waits." : `${name} is paused, so this waits.` };
  if (authority.kind === "unavailable") return { kind: "no", words: authority.why };
  if (authority.kind !== "level") return { kind: "no", words: `This is a person's decision, not something ${name} may do.` };
  if (authority.level === "off") return { kind: "no", words: `${name} isn't allowed to do this. Agent Controls has it off.` };
  return authority.level === "propose" ? { kind: "ask", why: `${name} asks you first for this.` } : { kind: "go" };
}

/** Does the step the run is on: writes the words if AI has a part, asks first if somebody must decide, then hands it over. */
async function perform(ctx: MutationCtx, env: Env, step: StepOf<"action">, approvedBy?: Id<"members">): Promise<void> {
  const { company, workflow, run, record, loaded, now } = env;
  const pending = run.pending!;
  const { opKey } = pending;
  const action = actionOf(step.action);
  if (!action || action.status !== "supported") return settleRun(ctx, run, opKey, { kind: "failed", words: action?.why ?? "Selestial can't do this step." });
  const doer = { company, workflow, run, loaded, opKey, now };
  if (step.control === "manual") {
    const taskId = await taskFor(ctx, doer, { title: `${titleOf(step, record)}: ${loaded.label}`, note: `Do this yourself: ${action.detail}`, dueAt: now + DAY, agent: (action.agent ?? run.agent) as Agent, actor: SYSTEM });
    return settleRun(ctx, run, opKey, { kind: "done", words: "You do this step by hand, so a person has a task for it." }, { taskId });
  }
  const may = await allowed(ctx, env, action);
  if (may.kind === "wait") return schedule(ctx, run, { doing: "paused_agent", words: may.words }, now + RECHECK);
  if (may.kind === "no") return settleRun(ctx, run, opKey, { kind: "failed", words: may.words });

  // Words AI has a part in come first, so a person who is asked sees exactly what would go.
  let words: Words | null = pending.words ?? null;
  if (action.message && !words) {
    if (aiPart(step)) {
      await schedule(ctx, run, { doing: "writing", words: "AI is writing the message" }, now + WRITING);
      await ctx.scheduler.runAfter(0, internal.workflowRuns.write, { runId: run._id, opKey });
      return;
    }
    const made = await wordsFor(ctx, company, step, action, loaded, null);
    if ("problem" in made) return settleRun(ctx, run, opKey, { kind: "failed", words: made.problem });
    words = made.words;
  }
  const states = words ? (pending.states ?? (await statedIn(ctx, company, action, loaded, words))) : undefined;
  return decide(ctx, { ...env, run: { ...run, pending: { ...pending, ...(words ? { words, states } : {}) } } }, step, action, words, may.kind === "ask" ? may.why : null, approvedBy ?? pending.approvedBy);
}

function askReason(env: Env, step: StepOf<"action">, agentAsks: string | null): string | null {
  const amountFact = RECORD_TYPES[env.record].amount;
  if (step.control === "approval") return "You chose to approve this step each time.";
  if (step.approvalOver) {
    const amount = amountFact ? env.loaded.facts[amountFact] : undefined;
    if (typeof amount !== "number") return "The amount isn't known, so it needs your approval.";
    if (amount > step.approvalOver.amountCents) return `The amount is over your $${(step.approvalOver.amountCents / 100).toLocaleString("en-US", { minimumFractionDigits: step.approvalOver.amountCents % 100 ? 2 : 0 })} limit.`;
  }
  return agentAsks;
}

async function decide(ctx: MutationCtx, env: Env, step: StepOf<"action">, action: ActionDef, words: Words | null, agentAsks: string | null, approvedBy?: Id<"members">): Promise<void> {
  const { run, workflow, record, loaded, now, company, def } = env;
  const pending = run.pending!;
  const amountFact = RECORD_TYPES[record].amount;
  const amount = amountFact ? loaded.facts[amountFact] : undefined;
  const amountCents = typeof amount === "number" ? amount : undefined;
  const why = askReason(env, step, agentAsks);
  if (why && !approvedBy) {
    const shown = words ? `${words.subject ? `Subject: ${words.subject}\n\n` : ""}${forDisplay(words.body)}` : stepWords(step, record).detail;
    const approvalId = await requestApproval(ctx, {
      companyId: run.companyId,
      action: action.permission ?? RECORD_PERMISSION[record],
      summary: `${titleOf(step, record)}: ${loaded.label}`,
      reason: `${why} Your workflow “${workflow.name}” prepared it.${words?.note ? ` ${words.note}` : ""}`,
      authorizes: `${words ? `This goes to ${action.message!.to} exactly as written:\n\n` : ""}${shown}`.slice(0, 2000),
      ifWaiting: "Nothing goes until you decide. If nobody does in time, the step is not done.",
      decideBy: now + DECIDE_WITHIN,
      proposal: { kind: "workflow_step", runId: run._id, stepId: step.id, opKey: pending.opKey },
      ...(loaded.about ? { about: loaded.about as never } : {}),
    });
    await count(ctx, run._id, "asked");
    return park(ctx, run, { doing: "approval", words: `Waiting for your approval: ${titleOf(step, record)}`, pending: { ...pending, approvalId, ...(words ? { words } : {}), ...(amountCents !== undefined ? { amountCents } : {}) } });
  }
  // An answer that came at night waits for the workflow's own hours, with its words and its approval kept.
  if (action.message) {
    const opens = windowOpens(def.settings.window, now, company.timezone);
    if (opens !== null && opens > now) return schedule(ctx, run, { doing: "paused_agent", words: "Approved. Waiting for your sending hours", pending: { ...pending, ...(words ? { words } : {}), ...(approvedBy ? { approvedBy } : {}) } }, opens);
  }
  const actor = actorFor((action.agent ?? run.agent) as Agent);
  // The step is marked as under way before it is handed over, so what comes back finds it.
  await ctx.db.patch(run._id, { pending: { ...pending, ...(words ? { words } : {}), ...(approvedBy ? { approvedBy } : {}), ...(amountCents !== undefined ? { amountCents } : {}) } });
  const effect = await carryOut(ctx, { company, workflow, run, loaded, opKey: pending.opKey, now }, step, action, words, actor);
  const current = (await ctx.db.get(run._id))!;
  if (current.pending?.opKey !== pending.opKey) return;
  if (effect.kind === "failed") return settleRun(ctx, current, pending.opKey, { kind: "failed", words: effect.words });
  if (effect.kind === "done") return settleRun(ctx, current, pending.opKey, { kind: "done", words: effect.words }, { ...(effect.taskId ? { taskId: effect.taskId } : {}), ...(effect.agentRunId ? { agentRunId: effect.agentRunId } : {}), ...(approvedBy ? { by: approvedBy } : {}) });
  if (effect.kind === "agent") {
    const waiting = { ...current, pending: { ...current.pending!, agentRunId: effect.agentRunId, agentOwn: effect.own, at: now } };
    await ctx.db.patch(run._id, { pending: waiting.pending });
    await note(ctx, current, { stepId: step.id, kind: "agent", words: effect.words, opKey: pending.opKey, agentRunId: effect.agentRunId, at: now });
    return agentWork(ctx, waiting, now);
  }
  const { message } = effect;
  if (message.status === "not_sent") return settleRun(ctx, current, pending.opKey, { kind: "failed", words: `Not sent. ${message.problem ?? "It was refused."}` }, { messageId: message._id });
  await park(ctx, current, { doing: "sending", words: message.status === "held" ? (message.problem ?? "Waiting to be sent") : "Handed to be sent", pending: { ...current.pending!, messageId: message._id } });
}

/**
 * Reads how far the agent is that this step waits for, and moves on once its work has ended. Asked whenever one of its runs
 * ends or waits (wake.ts), and at the step's latest moment. Safe to ask at any time: an operation is settled once.
 */
async function agentWork(ctx: MutationCtx, run: Run, now: number): Promise<void> {
  const pending = run.pending!;
  const first = await ctx.db.get(pending.agentRunId!);
  if (!first) return settleRun(ctx, run, pending.opKey, { kind: "failed", words: "The agent's work was removed before it finished." });
  const work = await workOf(ctx, first, now);
  const evidence: Evidence = { ...(pending.approvedBy ? { by: pending.approvedBy } : {}) };
  if (work.kind !== "working") return settleRun(ctx, run, pending.opKey, { kind: work.kind, words: work.words }, { ...evidence, agentRunId: work.runId });
  const latest = pending.at + AGENT_WITHIN;
  if (now >= latest) return settleRun(ctx, run, pending.opKey, { kind: "failed", words: `${AGENT_LABELS[first.agent] ?? "The agent"} didn't finish within 3 days, so the workflow stopped waiting.` }, { ...evidence, agentRunId: first._id });
  await watch(ctx, run, work.refs);
  const at = Math.min(latest, work.again ?? latest);
  if (run.doing === "agent" && run.words === work.words && run.nextAt === at) return;
  await schedule(ctx, run, { doing: "agent", words: work.words }, at);
}

/** What AI wrote, or why it didn't. The step goes on with its words, or with the fallback the owner was shown. */
export async function wrote(ctx: MutationCtx, run: Run, opKey: string, input: { written: AiPart | null; why: string | null; executionId?: Id<"aiExecutions"> }): Promise<boolean> {
  if (run.status !== "active" || run.pending?.opKey !== opKey || run.doing !== "writing") return false;
  const env = await envOf(ctx, run, Date.now());
  if ("gone" in env) {
    await finish(ctx, run, "stopped", env.gone);
    return false;
  }
  const step = stepById(env.def, run.pending.stepId);
  const action = step?.kind === "action" ? actionOf(step.action) : undefined;
  if (step?.kind !== "action" || !action) return false;
  const stop = stopAnswer(env.def, env.record, env.loaded.facts, run.state.own);
  if (stop.kind === "stop") {
    await note(ctx, run, { stepId: step.id, kind: "stopped", words: stop.words, at: env.now });
    await finish(ctx, run, "stopped", stop.words);
    return false;
  }
  const made = await wordsFor(ctx, env.company, step, action, env.loaded, input.written);
  if ("problem" in made) {
    await settleRun(ctx, run, opKey, { kind: "failed", words: made.problem });
    return false;
  }
  const fallback = input.written ? undefined : `${input.why ?? "AI wrote nothing usable."} ${aiPart(step) === "line" ? "It goes without the personal line." : "It goes in the standard words."}`;
  if (fallback) await note(ctx, run, { stepId: step.id, kind: "writing", words: fallback, opKey, at: env.now });
  const pending = { ...run.pending, words: { ...made.words, ...(fallback ? { note: fallback } : {}) }, ...(input.executionId ? { executionId: input.executionId } : {}) };
  await park(ctx, run, { pending, doing: undefined });
  await perform(ctx, { ...env, run: (await ctx.db.get(run._id))! }, step);
  return Boolean(input.written);
}

export type AtSend = { ok: true } | { ok: false; code: string; problem: string } | { ok: false; code: "window"; problem: string; retryAt: number };

/**
 * Asked at the last moment, as a message is claimed for sending (messaging.ts): is the workflow still running, is the
 * record still open to it, and is what was approved still true? The outbox's own checks come on top of this.
 */
export async function atSend(ctx: MutationCtx, message: Doc<"messages">): Promise<AtSend> {
  const run = message.workflowRunId ? await ctx.db.get(message.workflowRunId) : null;
  const no = (code: string, problem: string): AtSend => ({ ok: false, code, problem });
  // A person asked the provider whether an uncertain message went. The run has moved on by then; only a reason to stop matters.
  if (message.reconcile && run) {
    const env = await envOf(ctx, run, Date.now());
    if ("gone" in env) return no("workflow_ended", env.gone);
    const stop = stopAnswer(env.def, env.record, env.loaded.facts, run.state.own);
    return stop.kind === "clear" ? { ok: true } : no(STOPPED, stop.words);
  }
  if (!run || !OPEN_RUNS.includes(run.status) || run.pending?.messageId !== message._id) return no("workflow_ended", "The workflow ended before this went out.");
  const env = await envOf(ctx, run, Date.now());
  if ("gone" in env) return no("workflow_ended", env.gone);
  if (!workflowsOn(env.company)) return no(ON_HOLD, OFF_WORDS);
  if (run.status === "held" || run.heldAlone || env.workflow.state === "held") return no(ON_HOLD, "The workflow was put on hold before this went out.");
  if (env.workflow.state === "stopped" || env.workflow.state === "deleted") return no("workflow_ended", "The workflow was stopped before this went out.");
  const stop = stopAnswer(env.def, env.record, env.loaded.facts, run.state.own);
  if (stop.kind === "stop") return no(STOPPED, stop.words);
  if (stop.kind === "unknown") return no("workflow_unknown", stop.words);
  const amountFact = RECORD_TYPES[env.record].amount;
  const amount = amountFact ? env.loaded.facts[amountFact] : undefined;
  if (run.pending.amountCents !== undefined && amount !== run.pending.amountCents) return no(CHANGED, "The amount changed after this message was prepared, so it did not go and is prepared again.");
  const step = stepById(env.def, run.pending.stepId);
  const action = step?.kind === "action" ? actionOf(step.action) : undefined;
  if (action && !(await stillTrue(ctx, env.company, action, env.loaded, run.pending.words, run.pending.states))) return no(CHANGED, `${WHAT_IT_SAYS} changed after this message was prepared, so it did not go and is prepared again.`);
  const opens = windowOpens(env.def.settings.window, env.now, env.company.timezone);
  if (opens === null) return no("workflow_window", "This workflow's sending hours never open.");
  if (opens > env.now) return { ok: false, code: "window", problem: "Waiting for your workflow's sending hours", retryAt: opens };
  return { ok: true };
}

// ── What a person does with one record ─────────────────────────────────────────────────────────────

/** Puts one run on hold where it is. A message already prepared doesn't go. */
export async function hold(ctx: MutationCtx, run: Run, words: string, alone = false): Promise<void> {
  if (run.status !== "active") return;
  await ctx.db.patch(run._id, { status: "held", words, ...(alone ? { heldAlone: true } : {}), nextAt: undefined, epoch: run.epoch + 1, updatedAt: Date.now() });
  const held = (await ctx.db.get(run._id))!;
  const message = held.pending?.messageId ? await ctx.db.get(held.pending.messageId) : null;
  if (message && (message.status === "queued" || message.status === "held")) {
    await ctx.db.patch(message._id, { status: "not_sent", problem: "The workflow was put on hold before this went out.", refusal: ON_HOLD });
    await recordEvent(ctx, { companyId: run.companyId, type: "message.not_sent", actor: SYSTEM, subject: { table: "messages", id: message._id }, data: { purpose: message.purpose, reason: ON_HOLD } });
  }
}

/** Takes one run off hold: it goes on from where it stood, asking everything again first. */
export async function resume(ctx: MutationCtx, run: Run): Promise<void> {
  if (run.status !== "held") return;
  const now = Date.now();
  // An approval still open stays open; AI writing that was cut off is asked for again.
  const waiting = run.pending && (run.doing === "approval" || run.doing === "question" || run.doing === "sending");
  if (run.pending && !waiting && run.doing === "writing") {
    await park(ctx, run, { status: "active", heldAlone: undefined, pending: undefined, doing: undefined, state: { ...run.state, phase: "arrive", arrivedAt: now } });
    return schedule(ctx, (await ctx.db.get(run._id))!, { words: "Resumed" }, now);
  }
  // Something decided while it was on hold is carried out now.
  if (run.pending?.approvedBy) return schedule(ctx, run, { status: "active", heldAlone: undefined, doing: "paused_agent", words: "Resumed" }, now);
  await schedule(ctx, run, { status: "active", heldAlone: undefined, words: waiting ? run.words : "Resumed" }, run.pending && run.state.wakeAt !== undefined ? Math.max(now, run.state.wakeAt) : now);
}

/** A person's decision on a run that stopped for them. */
export async function decideRun(ctx: MutationCtx, run: Run, choice: "retry" | "skip" | "end", member: Doc<"members">): Promise<{ ok: boolean; words: string }> {
  const now = Date.now();
  if (choice === "end") {
    if (!OPEN_RUNS.includes(run.status)) return { ok: false, words: "It already ended." };
    await note(ctx, run, { stepId: run.state.at, kind: "person", words: `${member.name} ended it for this record.`, at: now, by: member._id });
    await finish(ctx, run, "stopped", `${member.name} ended it.`, member._id);
    return { ok: true, words: "Ended for this record." };
  }
  if (run.status !== "needs_person") return { ok: false, words: "It isn't waiting for a decision." };
  const revision = await revisionOf(ctx, run.workflowId, run.revision);
  const step = revision ? stepById(revision.definition, run.state.at) : undefined;
  if (choice === "skip") {
    if (!step || (step.kind !== "action" && step.kind !== "wait")) return { ok: false, words: "This step has more than one way out, so it can't be skipped. Try it again or end it." };
    await note(ctx, run, { stepId: step.id, kind: "person", words: `${member.name} skipped this step.`, at: now, by: member._id, exit: "next" });
    await closeAttention(ctx, run, "The step was skipped.");
    await schedule(ctx, run, { status: "active", words: "Skipped a step", pending: undefined, doing: undefined, state: { ...run.state, at: step.next, phase: "arrive", arrivedAt: now, wakeAt: undefined } }, now);
    return { ok: true, words: "Skipped. It goes on with the next step." };
  }
  await note(ctx, run, { stepId: run.state.at, kind: "person", words: `${member.name} asked it to try again.`, at: now, by: member._id });
  await closeAttention(ctx, run, "It is being tried again.");
  await schedule(ctx, run, { status: "active", words: "Trying again", pending: undefined, doing: undefined, state: { ...run.state, phase: "arrive", arrivedAt: now, wakeAt: undefined } }, now);
  return { ok: true, words: "Trying again now." };
}

// ── Decisions on approvals ─────────────────────────────────────────────────────────────────────────

export type Decided = { ok: boolean; detail: string; at: number };

/** A person's answer to a step's approval or question. Everything is read again first; what was shown is what goes. */
export async function decided(ctx: MutationCtx, approval: Doc<"approvals">, decision: "approved" | "changed" | "skipped" | "expired", member: Doc<"members"> | null): Promise<Decided> {
  const now = Date.now();
  const say = (ok: boolean, detail: string): Decided => ({ ok, detail, at: now });
  const proposal = approval.proposal;
  const run = proposal?.kind === "workflow_step" ? await ctx.db.get(proposal.runId) : null;
  if (!run || run.pending?.approvalId !== approval._id || !OPEN_RUNS.includes(run.status)) return say(false, "The workflow has moved on, so nothing was done.");
  const { opKey } = run.pending;
  const who = member?.name ?? "A person";
  const evidence: Evidence = { approvalId: approval._id, ...(member ? { by: member._id } : {}) };
  if (decision === "approved") await count(ctx, run._id, "approved");
  if (decision === "skipped") await count(ctx, run._id, "declined");
  if (run.pending.kind === "ask") {
    const answer = decision === "approved" ? "approved" : decision === "expired" ? "timedOut" : "declined";
    await settleRun(ctx, run, opKey, { kind: "answered", answer, words: answer === "approved" ? `${who} said yes` : answer === "declined" ? `${who} said no` : "Nobody answered in time" }, evidence);
    return say(decision !== "expired", answer === "approved" ? "The workflow takes the Yes path." : answer === "declined" ? "The workflow takes the No path." : "Nobody answered in time.");
  }
  if (decision === "expired") {
    await settleRun(ctx, run, opKey, { kind: "failed", words: "Nobody approved it in time, so nothing went." }, evidence);
    return say(false, "Nobody approved it in time.");
  }
  if (decision === "changed") {
    await settleRun(ctx, run, opKey, { kind: "done", words: `${who} is doing this step their own way.` }, evidence);
    return say(true, "You are doing this one yourself. The workflow goes on with its next step.");
  }
  if (decision === "skipped") {
    await settleRun(ctx, run, opKey, { kind: "failed", words: `${who} said no, so nothing went.` }, evidence);
    return say(true, "Nothing was sent.");
  }
  const env = await envOf(ctx, run, now);
  if ("gone" in env) {
    await finish(ctx, run, "stopped", env.gone);
    return say(false, env.gone);
  }
  const stop = stopAnswer(env.def, env.record, env.loaded.facts, run.state.own);
  if (stop.kind === "stop") {
    await note(ctx, run, { stepId: run.state.at, kind: "stopped", words: stop.words, at: now, ...evidence });
    await finish(ctx, run, "stopped", stop.words);
    return say(false, `Not done. ${stop.words}`);
  }
  const step = stepById(env.def, run.pending.stepId);
  if (step?.kind !== "action") return say(false, "The step isn't in this revision.");
  const amountFact = RECORD_TYPES[env.record].amount;
  const amount = amountFact ? env.loaded.facts[amountFact] : undefined;
  if (run.pending.amountCents !== undefined && amount !== run.pending.amountCents) {
    // The amount they approved is not the amount any more. What went out would not be what they saw: it is prepared again and asked again.
    await rearm(ctx, run, "The amount changed after it was approved, so it is asked again.", evidence);
    return say(false, "The amount changed since this was prepared. You'll be asked again with the new amount.");
  }
  const action = actionOf(step.action);
  if (action && !(await stillTrue(ctx, env.company, action, env.loaded, run.pending.words, run.pending.states))) {
    // They read a day or a time the record no longer has. The same as an amount that changed: prepared again, asked again.
    await rearm(ctx, run, `${WHAT_IT_SAYS} changed before it was approved, so it is asked again.`, evidence);
    return say(false, `${WHAT_IT_SAYS} changed since this was prepared. You'll be asked again with it as it is now.`);
  }
  await note(ctx, run, { stepId: step.id, kind: "approved", words: `${who} approved it.`, at: now, opKey, ...evidence });
  const kept = { ...run.pending, approvedBy: member?._id };
  if (run.status === "held" || env.workflow.state === "held") {
    await ctx.db.patch(run._id, { pending: kept, updatedAt: now });
    return say(true, "Approved. The workflow is on hold, so it goes when it is resumed.");
  }
  await ctx.db.patch(run._id, { pending: kept });
  await perform(ctx, { ...env, run: (await ctx.db.get(run._id))! }, step, member?._id);
  const after = await ctx.db.get(run._id);
  if (after?.status === "needs_person" || after?.status === "stopped") return say(false, after.words);
  if (after?.doing === "agent") return say(true, `${after.words} The workflow goes on when it has finished.`);
  return say(true, after?.doing === "sending" ? "Handed to be sent. Delivery is shown on the workflow run." : "Done.");
}

export const triggerName = (key: string) => triggerOf(key)?.label ?? key;
